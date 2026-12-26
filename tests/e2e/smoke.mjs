// MATA Sound — browser end-to-end smoke test (Chromium via playwright-core).
// Runs the real production build in a real browser: imports generated WAV fixtures,
// lets the workers analyse them, then drives the app through the simulated DDJ-GRV6
// MIDI messages and verifies the engine telemetry, meters, recording and UI.
import { chromium } from 'playwright-core'
import fs from 'node:fs'
import path from 'node:path'

const EXE = process.env.CHROME_PATH || '/home/hdlrocha/.cache/ms-playwright/chromium-1259/chrome-linux64/chrome'
const URL = process.env.APP_URL || 'http://127.0.0.1:4173/'
const SHOT_DIR = process.env.SHOT_DIR || '/tmp/opencode/shots'
const FIX_DIR = path.join(process.cwd(), 'tests/e2e/fixtures')
fs.mkdirSync(SHOT_DIR, { recursive: true })

const results = []
const check = (name, ok, detail = '') => {
  results.push({ name, ok: !!ok, detail })
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  — ' + detail : ''}`)
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

if (!fs.existsSync(path.join(FIX_DIR, 'Neon Skyline - C Major Pulse.wav'))) {
  throw new Error('Fixtures missing — run: node tests/e2e/make-fixtures.mjs')
}

const browser = await chromium.launch({
  executablePath: EXE,
  headless: true,
  args: [
    '--autoplay-policy=no-user-gesture-required',
    '--use-fake-ui-for-media-stream',
    '--use-fake-device-for-media-stream',
    '--no-sandbox',
  ],
})
const context = await browser.newContext({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1 })
const page = await context.newPage()
const consoleErrors = []
page.on('console', (m) => {
  if (m.type() === 'error') consoleErrors.push(m.text())
})
page.on('pageerror', (e) => consoleErrors.push(`pageerror: ${e.message}`))

const ev = (fn, arg) => page.evaluate(fn, arg)
const waitFn = (fn, arg, timeout = 20000) => page.waitForFunction(fn, arg, { timeout })

try {
  /* ---------------------------------------------------------------- boot */
  await page.goto(URL, { waitUntil: 'load' })
  await waitFn(() => window.__mata?.dj?.systemStore.booted === true, undefined, 20000)
  const boot = await ev(() => {
    const { dj } = window.__mata
    return {
      ctx: dj.engine.ctx?.state,
      sr: dj.engine.ctx?.sampleRate,
      crossOriginIsolated: window.crossOriginIsolated,
      decks: dj.deckStore.decks.length,
    }
  })
  check('app boots and AudioContext is running', boot.ctx === 'running', `state=${boot.ctx} sr=${boot.sr} coi=${boot.crossOriginIsolated}`)
  check('four decks exist', boot.decks === 4)

  /* ---------------------------------------------------------------- simulated MIDI device */
  await ev(() => window.__mata.midi.setSimulated(true))
  const sim = await ev(() => {
    const { dj } = window.__mata
    return { simulated: dj.midiStore.simulated, connected: dj.midiStore.connected, inputs: dj.midiStore.inputs.map((i) => i.name) }
  })
  check('simulated DDJ-GRV6 connects through the MIDI layer', sim.simulated && sim.connected && sim.inputs[0].includes('simulated'), sim.inputs.join(', '))

  /* ---------------------------------------------------------------- library import + analysis */
  const input = page.locator('input[type=file][multiple]:not([webkitdirectory])')
  const fixtureNames = [
    'Neon Skyline - C Major Pulse.wav',
    'Velvet Circuit - A Minor Drift.wav',
    'Hyperdrive - F Major Rush.wav',
    'Sunset Tape - D Minor Warmup.wav',
  ]
  await input.setInputFiles(fixtureNames.map((f) => path.join(FIX_DIR, f)))
  await waitFn(() => window.__mata.dj.libraryStore.analyzedCount >= 4, undefined, 120000)
  const analysis = await ev(() => {
    const { dj } = window.__mata
    return dj.libraryStore.tracks.map((t) => ({
      id: t.id,
      name: t.title,
      status: t.analysisStatus,
      bpm: t.analysis?.grid.bpm,
      firstBeat: t.analysis?.grid.firstBeat,
      key: t.analysis?.key?.name,
      camelot: t.analysis?.key?.camelot,
      conf: t.analysis?.key?.confidence,
      dur: t.duration,
      cols: t.analysis?.waveform.low.length,
      lowMax: t.analysis ? Math.max(...t.analysis.waveform.low) : 0,
      ovLen: t.analysis?.overview.low.length,
    }))
  })
  const expectedBpm = { 'C Major': 128, 'A Minor': 124, 'F Major': 140, 'D Minor': 100 }
  for (const a of analysis) {
    const exp = Object.entries(expectedBpm).find(([k]) => a.name.startsWith(k))?.[1]
    check(`analysed "${a.name}" (${a.status})`, a.status === 'done' && Math.abs((a.bpm ?? 0) - exp) < 1.0, `${a.bpm} BPM (expected ${exp}) · ${a.key} ${a.camelot} · ${a.dur?.toFixed(1)}s · cols ${a.cols} · lowMax ${a.lowMax} · overview ${a.ovLen}`)
    check(`real waveform peaks present — ${a.name}`, a.cols > 500 && a.lowMax > 40 && a.ovLen > 100)
  }
  await page.screenshot({ path: path.join(SHOT_DIR, '01-library.png') })

  const ids = await ev(() => {
    const { dj } = window.__mata
    const pick = (prefix) => dj.libraryStore.tracks.find((t) => t.fileName.startsWith(prefix))?.id
    return {
      neon: pick('Neon'),
      velvet: pick('Velvet'),
      hyper: pick('Hyperdrive'),
      sunset: pick('Sunset'),
    }
  })

  /* ---------------------------------------------------------------- load + play via simulated hardware PLAY button */
  await ev((id) => window.__mata.dj.loadTrackToDeck(id, 0), ids.neon)
  await waitFn(() => window.__mata.dj.deckStore.decks[0].loaded === true, undefined, 15000)
  const loadInfo = await ev(() => {
    const d = window.__mata.dj.deckStore.decks[0]
    return { ms: d.loadTimeMs, dur: d.duration, bpm: d.bpm, title: d.title }
  })
  check('track loaded to deck A', loadInfo.dur > 20, `${loadInfo.title} · ${loadInfo.dur.toFixed(1)}s · load ${loadInfo.ms} ms`)
  await ev(() => window.__mata.midi.sim.inject([0x90, 11, 0x7f]))
  await sleep(1100)
  const play1 = await ev(() => {
    const { dj } = window.__mata
    return { playing: dj.deckStore.decks[0].playing, pos: dj.engine.telemetry[0].positionSec, master: dj.engine.meters.master.peak, ch0: dj.engine.meters.channels[0].peak }
  })
  check('hardware PLAY/PAUSE message starts deck A playback', play1.playing && play1.pos > 0.5, `pos=${play1.pos.toFixed(2)}s`)
  check('real audio flows through the mixer to the master output (meters)', play1.master > 0.01 && play1.ch0 > 0.01, `master peak=${play1.master.toFixed(3)} ch0 peak=${play1.ch0.toFixed(3)}`)

  /* ---------------------------------------------------------------- deck B + beat sync via hardware SYNC */
  await ev((id) => window.__mata.dj.loadTrackToDeck(id, 1), ids.velvet)
  await waitFn(() => window.__mata.dj.deckStore.decks[1].loaded === true)
  await ev(() => window.__mata.midi.sim.inject([0x91, 11, 0x7f])) // play deck 2 (ch 2)
  await sleep(400)
  await ev(() => window.__mata.midi.sim.inject([0x91, 88, 0x7f])) // BEAT SYNC ch 2
  await sleep(1800)
  const syncState = await ev(() => {
    const { dj } = window.__mata
    const a = dj.deckStore.decks[0]
    const b = dj.deckStore.decks[1]
    const ta = dj.engine.telemetry[0]
    const tb = dj.engine.telemetry[1]
    const beatA = (ta.positionSec - a.grid.firstBeat) / (60 / a.bpm)
    const beatB = (tb.positionSec - b.grid.firstBeat) / (60 / b.bpm)
    let err = (beatA - beatB) % 1
    if (err > 0.5) err -= 1
    if (err < -0.5) err += 1
    return { sync: b.sync, leader: b.syncLeader, pitch: b.pitch, bpmA: a.bpm, bpmB: b.bpm, effA: dj.effectiveBpmOf(0), err, trim: tb.syncTrimPercent, bpmA2: dj.engine.telemetry[0].tempoRate }
  })
  const expectedPitch = (syncState.effA / syncState.bpmB - 1) * 100
  check('BEAT SYNC on deck B locks to the sync leader (deck A)', syncState.sync && syncState.leader === 0, `pitch=${syncState.pitch}% leader=${syncState.leader}`)
  check('sync pitch matches the leader BPM (128.30 / 124.45)', Math.abs(syncState.pitch - expectedPitch) < 0.04, `pitch=${syncState.pitch}% target=${expectedPitch.toFixed(3)}% (phase trim ${syncState.trim.toFixed(3)}%)`)
  check('beat phase alignment within 0.15 beat after 1.8 s', Math.abs(syncState.err) < 0.15, `phase error=${syncState.err.toFixed(3)} beats`)
  // toggle sync off again via the hardware SYNC button (ch 2) and confirm the trim is cleared
  const syncOff = await ev(async () => {
    const { dj, midi } = window.__mata
    midi.sim.inject([0x91, 88, 0x7f]); midi.sim.inject([0x91, 88, 0x00])
    await new Promise((r) => setTimeout(r, 350))
    return { sync: dj.deckStore.decks[1].sync, trim: dj.engine.telemetry[1].syncTrimPercent, errTrim: dj.engine.decks[1].telemetry.syncTrimPercent }
  })
  check('BEAT SYNC toggles off and clears the sync trim', syncOff.sync === false && Math.abs(syncOff.trim) < 1e-6, JSON.stringify(syncOff))

  /* ---------------------------------------------------------------- decks C + D and four decks simultaneously */
  await ev(
    ([c, d]) => {
      const { dj } = window.__mata
      return Promise.all([dj.loadTrackToDeck(c, 2), dj.loadTrackToDeck(d, 3)])
    },
    [ids.hyper, ids.sunset],
  )
  await waitFn(() => window.__mata.dj.deckStore.decks[2].loaded && window.__mata.dj.deckStore.decks[3].loaded, undefined, 20000)
  await ev(() => {
    const { dj } = window.__mata
    return Promise.all([dj.playDeck(2), dj.playDeck(3)])
  })
  const posC0 = await ev(() => window.__mata.dj.engine.telemetry[2].positionSec)
  const posD0 = await ev(() => window.__mata.dj.engine.telemetry[3].positionSec)
  await sleep(1600)
  const four = await ev(() => {
    const { dj } = window.__mata
    return {
      playing: dj.deckStore.decks.map((d) => d.playing),
      pos: dj.engine.telemetry.map((t) => t.positionSec),
      master: dj.engine.meters.master.peak,
      loads: dj.engine.telemetry.map((t) => t.load),
    }
  })
  check('four decks play simultaneously', four.playing.every(Boolean), four.playing.join(','))
  check('decks C and D advance', four.pos[2] > posC0 + 0.5 && four.pos[3] > posD0 + 0.5, `C ${posC0.toFixed(2)}→${four.pos[2].toFixed(2)} · D ${posD0.toFixed(2)}→${four.pos[3].toFixed(2)}`)
  check('master output carries the four-deck mix', four.master > 0.02, `peak=${four.master.toFixed(3)}`)
  await page.screenshot({ path: path.join(SHOT_DIR, '02-playing.png') })

  /* ---------------------------------------------------------------- deck C (ch 3): hot cues, loops, beat jump via MIDI */
  const hc = await ev(async () => {
    const { dj, midi } = window.__mata
    const sim = midi.sim
    dj.engine.decks[2].seek(3)
    await new Promise((r) => setTimeout(r, 250))
    sim.inject([0x9b, 0x00, 0x7f]) // deck 3 hot cue pad 1 (pad channel 12 = 0x9B in 0-based)
    sim.inject([0x9b, 0x00, 0x00])
    await new Promise((r) => setTimeout(r, 700))
    const cue = dj.deckStore.decks[2].hotCues[0]
    const before = dj.engine.telemetry[2].positionSec
    sim.inject([0x9b, 0x00, 0x7f]) // jump back to the cue
    sim.inject([0x9b, 0x00, 0x00])
    await new Promise((r) => setTimeout(r, 250))
    const after = dj.engine.telemetry[2].positionSec
    sim.inject([0x9c, 0x00, 0x7f]) // shift + pad 1 clears
    sim.inject([0x9c, 0x00, 0x00])
    await new Promise((r) => setTimeout(r, 150))
    return { cue, before, after, cleared: dj.deckStore.decks[2].hotCues[0] === null, mode: dj.deckStore.decks[2].padMode }
  })
  check('hardware Hot Cue pad sets a hot cue (quantized)', !!hc.cue && hc.cue.position > 2.5, `cue at ${hc.cue?.position?.toFixed(2)}s`)
  check('Hot Cue pad jumps back to the cue point', hc.after < hc.before - 0.3 && Math.abs(hc.after - hc.cue.position) < 0.6, `from ${hc.before.toFixed(2)}s → ${hc.after.toFixed(2)}s`)
  check('SHIFT + Hot Cue pad clears the cue', hc.cleared)

  const loop = await ev(async () => {
    const { dj, midi } = window.__mata
    const sim = midi.sim
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
    const d = () => dj.deckStore.decks[2]
    sim.inject([0x92, 16, 0x7f]) // IN / 4 BEAT (ch 3) quick press/release = manual IN only
    await sleep(70)
    sim.inject([0x92, 16, 0x00])
    await sleep(180)
    const pendingOnly = { pending: d().loop.pendingIn, active: d().loop.active, mode: d().loop.mode }
    sim.inject([0x92, 16, 0x7f]) // hold > 3 s: automatic 4-beat loop from the press position
    await sleep(3100)
    sim.inject([0x92, 16, 0x00])
    await sleep(200)
    const s1 = { active: d().loop.active, beats: d().loop.beats, len: d().loop.end - d().loop.start, pending: d().loop.pendingIn, mode: d().loop.mode, auto: d().loop.auto, gridBpm: d().grid.bpm }
    sim.inject([0x92, 98, 0x7f]); sim.inject([0x92, 98, 0x00]) // SHIFT + CUE/LOOP CALL ▶ = double
    await sleep(200)
    const s2 = { beats: d().loop.beats, len: d().loop.end - d().loop.start }
    sim.inject([0x92, 97, 0x7f]); sim.inject([0x92, 97, 0x00]) // SHIFT + CUE/LOOP CALL ◀ = halve
    await sleep(200)
    const s3 = { beats: d().loop.beats }
    const wasPos = dj.engine.telemetry[2].positionSec
    await sleep(1200)
    const posAfter = dj.engine.telemetry[2].positionSec
    const withinLoop = posAfter >= d().loop.start - 0.05 && posAfter <= d().loop.end + 0.05
    sim.inject([0x92, 77, 0x7f]); sim.inject([0x92, 77, 0x00]) // RELOOP/EXIT
    await sleep(150)
    const s4 = { active: d().loop.active }
    return { pendingOnly, s1, s2, s3, s4, wasPos, posAfter, withinLoop, start: d().loop.start, end: d().loop.end }
  })
  const expectedAutoLen = 4 * (60 / loop.s1.gridBpm)
  check(
    'IN/4 BEAT short press only marks manual IN; holding 3 s starts a 4-beat auto loop (real engine loop)',
    loop.pendingOnly.pending !== null && loop.pendingOnly.active === false &&
      loop.s1.active && loop.s1.beats === 4 && loop.s1.mode === 'auto' && loop.s1.auto === true && loop.s1.pending === null &&
      Math.abs(loop.s1.len - expectedAutoLen) < 0.01 && loop.s1.len > 1.5,
    `pending=${loop.pendingOnly.pending?.toFixed(2)} active=${loop.pendingOnly.active} → auto len ${loop.s1.len.toFixed(3)} s (4 beats=${expectedAutoLen.toFixed(3)} s)`,
  )
  check('SHIFT + CUE/LOOP CALL doubles / halves the loop', Math.abs(loop.s2.beats - 8) < 0.01 && Math.abs(loop.s3.beats - 4) < 0.01, `${loop.s1.beats} → ${loop.s2.beats} → ${loop.s3.beats}`)
  check('playback stays inside the active loop', loop.withinLoop, `pos ${loop.posAfter.toFixed(2)}s in [${loop.start.toFixed(2)}, ${loop.end.toFixed(2)}]`)
  check('RELOOP/EXIT exits the loop', !loop.s4.active)

  const jump = await ev(async () => {
    const { dj, midi } = window.__mata
    const sim = midi.sim
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
    sim.inject([0x92, 32, 0x7f]); sim.inject([0x92, 32, 0x00]) // P11 Beat Jump mode (ch 3)
    await sleep(150)
    const mode = dj.deckStore.decks[2].padMode
    const before = dj.engine.telemetry[2].positionSec
    sim.inject([0x9b, 0x24, 0x7f]); sim.inject([0x9b, 0x24, 0x00]) // pad 5 = +1 beat
    await sleep(180)
    const after = dj.engine.telemetry[2].positionSec
    return { mode, before, after, beatSec: 60 / dj.effectiveBpmOf(2) }
  })
  check('BEAT JUMP mode + pad forward jumps one beat', jump.mode === 'beatJump' && jump.after > jump.before + jump.beatSec * 0.6, `+${(jump.after - jump.before).toFixed(3)}s vs beat ${jump.beatSec.toFixed(3)}s`)

  /* ---------------------------------------------------------------- jog wheel on deck A via CC messages */
  const jog = await ev(async () => {
    const { dj, midi } = window.__mata
    const sim = midi.sim
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
    const p0 = dj.engine.telemetry[0].positionSec
    sim.inject([0x90, 54, 0x7f]) // platter touch
    await sleep(60)
    for (let i = 0; i < 6; i++) sim.cc(0, 34, 0x45) // +5 ticks each
    await sleep(260)
    const pScratch = dj.engine.telemetry[0].positionSec
    sim.inject([0x90, 54, 0x00]) // release
    await sleep(400)
    const pAfter = dj.engine.telemetry[0].positionSec
    // fast search via SHIFT+platter rotate CC41
    sim.cc(0, 41, 0x60)
    await sleep(200)
    const pSearch = dj.engine.telemetry[0].positionSec
    // pitch bend via wheel side
    sim.cc(0, 33, 0x50)
    await sleep(150)
    return { p0, pScratch, pAfter, pSearch, playing: dj.deckStore.decks[0].playing, bend: dj.engine.telemetry[0].tempoRate }
  })
  check('platter touch + rotation scratches the deck (position moves while transport holds)', Math.abs(jog.pScratch - jog.p0) > 0.05, `Δ=${(jog.pScratch - jog.p0).toFixed(3)}s`)
  check('releasing the platter resumes playback', jog.playing && jog.pAfter > jog.pScratch + 0.1)
  check('SHIFT + platter (CC41) performs fast search', jog.pSearch > jog.pAfter + 0.8, `Δ=${(jog.pSearch - jog.pAfter).toFixed(2)}s`)

  /* ---------------------------------------------------------------- mixer via CC messages */
  const mix = await ev(async () => {
    const { dj, midi } = window.__mata
    const sim = midi.sim
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
    const cc14 = (ch, msb, lsb, v) => { sim.cc(ch, msb, (v >> 7) & 0x7f); sim.cc(ch, lsb, v & 0x7f) }
    cc14(0, 7, 39, (0.5 - 0.30) * 16383) // EQ HI ch1 down (CC7/39 on deck channel 1)
    cc14(0, 4, 36, 0.5 * 16383) // TRIM ch1 → 0 dB
    cc14(1, 19, 51, 0) // CH FADER ch2 to zero
    const afterFader = (await sleep(500), dj.engine.meters.channels[1].peak)
    cc14(1, 19, 51, 0.8 * 16383) // restore ch2 fader
    cc14(6, 31, 63, 0) // crossfader hard left
    sim.inject([0x90, 84, 0x7f]); sim.inject([0x90, 84, 0x00]) // CH CUE ch1
    cc14(6, 13, 45, 0.7 * 16383) // headphone level
    cc14(6, 12, 44, 0 * 16383) // headphone mix = full cue
    cc14(6, 8, 40, 0.85 * 16383) // master level
    cc14(6, 9, 41, 0.6 * 16383) // booth level
    await sleep(350)
    // route headphone output in split-cue mode so the cue bus becomes measurable in headless too
    await dj.applyAudioRouting({ ...dj.systemStore.settings.audio, headphoneMode: 'split' })
    // Let the meter timer pick up the re-routed cue bus (allow extra polls under software WebGL load).
    for (let i = 0; i < 30; i++) {
      await sleep(100)
      if (dj.engine.meters.headphones.peak > 0.005) break
    }
    const ch = dj.mixerStore.mixer.channels
    return {
      eqHigh: ch[0].eqHigh,
      trim: ch[0].trimDb,
      cross: dj.mixerStore.mixer.crossfader,
      cue: ch[0].cue,
      hpMix: dj.mixerStore.mixer.headphoneMix,
      master: dj.mixerStore.mixer.masterLevel,
      boothLevel: dj.mixerStore.mixer.boothLevel,
      ch2PeakAfterFaderDown: afterFader,
      headphonesPeak: dj.engine.meters.headphones.peak,
      hpRouted: dj.engine.output.isHeadphoneRouted,
      masterPeak: dj.engine.meters.master.peak,
    }
  })
  check('EQ HI / TRIM CCs map 14-bit values into the mixer', Math.abs(mix.eqHigh - 0.2) < 0.01 && Math.abs(mix.trim - 0) < 0.05, `eqHigh=${mix.eqHigh.toFixed(3)} trim=${mix.trim.toFixed(2)} dB`)
  check('channel fader CC19 silences that channel (post-fader meter → 0)', mix.ch2PeakAfterFaderDown < 0.005, `peak=${mix.ch2PeakAfterFaderDown.toFixed(4)}`)
  check('crossfader CC31/63 and level knobs update the mixer state', mix.cross === 0 && Math.abs(mix.master - 0.85) < 0.01 && Math.abs(mix.boothLevel - 0.6) < 0.01, `cross=${mix.cross} master=${mix.master.toFixed(2)}`)
  check('CH CUE (note 84) enables PFL on channel 1', mix.cue === true)
  check('headphone output routed (split-cue) and carrying the cue signal', mix.hpRouted && mix.headphonesPeak > 0.005, `headphones peak=${mix.headphonesPeak.toFixed(4)}`)
  // Restore crossfader to centre, undo EQ cut, switch routing back off for now
  await ev(async () => {
    const { dj, midi } = window.__mata
    const sim = midi.sim
    sim.cc(6, 31, 0x40); sim.cc(6, 63, 0x00)
    sim.cc(0, 7, 0x40); sim.cc(0, 39, 0x00)
    await dj.applyAudioRouting({ ...dj.systemStore.settings.audio, headphoneMode: 'off' })
  })

  /* ---------------------------------------------------------------- Beat FX via MIDI */
  const fx = await ev(async () => {
    const { dj, midi } = window.__mata
    const sim = midi.sim
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
    sim.inject([0x94, 37, 0x7f]); sim.inject([0x94, 37, 0x00]) // hardware selector pos 5 = REVERB
    sim.cc(4, 2, 0x60); sim.cc(4, 34, 0x00) // LEVEL/DEPTH
    sim.inject([0x94, 71, 0x7f]); sim.inject([0x94, 71, 0x00]) // ON/OFF
    await sleep(250)
    const s1 = { effect: dj.fxStore.beat.effect, active: dj.fxStore.beat.active, depth: dj.fxStore.beat.levelDepth, beatSec: dj.engine.beatFx.current.beatSec, activeUnit: dj.engine.beatFx.current.active }
    sim.inject([0x94, 75, 0x7f]); sim.inject([0x94, 75, 0x00]) // BEAT ▶ doubles 1/2 → 1
    await sleep(150)
    const s2 = { beats: dj.fxStore.beat.beats, indicator: dj.fxStore.beat.beatIndicator, beatSec: dj.engine.beatFx.current.beatSec }
    sim.inject([0x94, 20, 0x7f]); sim.inject([0x94, 20, 0x00]) // CH SELECT MST
    sim.inject([0x94, 67, 0x7f]) // SHIFT ON/OFF hold = release (tail only)
    await sleep(150)
    const s3 = { route: dj.fxStore.beat.route, release: dj.fxStore.releaseHold }
    sim.inject([0x94, 67, 0x00])
    await sleep(500)
    const peak = dj.engine.meters.master.peak
    sim.inject([0x94, 71, 0x7f]); sim.inject([0x94, 71, 0x00]) // off
    await sleep(150)
    return { s1, s2, s3, peak, off: dj.fxStore.beat.active }
  })
  check('BEAT FX SELECT (hardware note 37) chooses Reverb and ON/OFF engages the DSP unit', fx.s1.effect === 'reverb' && fx.s1.active && fx.s1.activeUnit && fx.s1.beatSec > 0.1, JSON.stringify(fx.s1))
  check('BEAT ▶ steps the beat division up (1/2 → 3/4) and updates the sync time + indicator', fx.s2.beats === '3/4' && fx.s2.indicator === 0x21 && Math.abs(fx.s2.beatSec / fx.s1.beatSec - 1.5) < 0.05, JSON.stringify(fx.s2))
  check('CH SELECT MST + SHIFT ON/OFF release hold', fx.s3.route === 'master' && fx.s3.release === true)
  check('Beat FX passes real processed audio (master still sounding, then switched off)', fx.peak > 0.005 && fx.off === false, `peak=${fx.peak.toFixed(4)}`)

  /* ---------------------------------------------------------------- Sound Color FX via MIDI */
  const scfx = await ev(async () => {
    const { dj, midi } = window.__mata
    const sim = midi.sim
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
    sim.cc(6, 25, 0x20); sim.cc(6, 57, 0x10) // SC FX knob CH3 → ~0.25
    sim.inject([0x96, 8, 0x7f]); sim.inject([0x96, 8, 0x00]) // SHIFT + F2 → next type on all channels
    await sleep(200)
    const a = { value: dj.mixerStore.mixer.channels[2].colorFx, type: dj.mixerStore.mixer.channels[0].colorFxType, unitEffect: dj.engine.scFx[0].current.effect }
    sim.inject([0x96, 0, 0x7f]); sim.inject([0x96, 0, 0x00]) // F2 toggle
    await sleep(120)
    const b = { global: dj.systemStore.settings.colorFxGlobalEnabled, unitEnabled: dj.engine.scFx[0].current.enabled }
    sim.inject([0x96, 0, 0x7f]); sim.inject([0x96, 0, 0x00])
    sim.cc(6, 25, 0x40); sim.cc(6, 57, 0x00) // centre
    return { a, b }
  })
  check('SOUND COLOR FX knobs (CC23-26 / LSB) map to the channel strip', Math.abs(scfx.a.value - 0.25) < 0.01, `knob=${scfx.a.value.toFixed(3)}`)
  check('SHIFT + F2 cycles the SC FX type on all channels', scfx.a.type === 'dubEcho' && scfx.a.unitEffect === 'sc:dubEcho', `${scfx.a.type} → ${scfx.a.unitEffect}`)
  check('F2 toggles Sound Color FX processing', scfx.b.global === false && scfx.b.unitEnabled === false)

  /* ---------------------------------------------------------------- Groove Circuit via MIDI */
  const groove = await ev(async () => {
    const { dj, midi } = window.__mata
    const sim = midi.sim
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
    const gs = () => dj.grooveStore.decks[0]
    sim.cc(0, 18, 0x40); sim.cc(0, 50, 0x00) // GAIN knob centre
    sim.inject([0x90, 0, 0x7f]); sim.inject([0x90, 0, 0x00]) // DRUM SWAP 1 (bank A: kick)
    await sleep(150)
    const a = { knob: gs().drumGainKnob, swapA0: gs().swapBankA[0], drumsSwapped: gs().layers.drums.swapped, layerEnabledInWorklet: dj.engine.grooves[0].node.numberOfOutputs > 0 }
    sim.inject([0x90, 0, 0x7f]); sim.inject([0x90, 0, 0x00]) // undo
    sim.inject([0x90, 45, 0x7f]); sim.inject([0x90, 45, 0x00]) // SHIFT + SWAP 2 → Bank B
    sim.inject([0x90, 0, 0x7f]); sim.inject([0x90, 0, 0x00]) // Bank B swap 1 = bass
    await sleep(150)
    const b = { bank: gs().swapBank, swapB0: gs().swapBankB[0], bassSwapped: gs().layers.bass.swapped, drumsSwapped: gs().layers.drums.swapped }
    sim.inject([0x90, 0, 0x7f]); sim.inject([0x90, 0, 0x00]) // undo bass
    sim.inject([0x90, 47, 0x7f]); sim.inject([0x90, 47, 0x00]) // SHIFT + SWAP 4 → Multi
    sim.inject([0x90, 46, 0x7f]); sim.inject([0x90, 46, 0x00]) // SHIFT + SWAP 3 → Single
    sim.inject([0x90, 43, 0x7f]); sim.inject([0x90, 43, 0x00]) // SHIFT + CAPTURE → cycle length
    const capLen = gs().captureBars
    sim.inject([0x90, 4, 0x7f]) // DRUM ROLL 1 hold
    await sleep(200)
    const rollOn = { roll: gs().drumRollBeats, trans: gs().drumTransBeats }
    sim.inject([0x90, 4, 0x00])
    sim.inject([0x90, 48, 0x7f]) // SHIFT + DRUM ROLL 1 = DRUM TRANS hold
    await sleep(150)
    const transOn = { roll: gs().drumRollBeats, trans: gs().drumTransBeats }
    sim.inject([0x90, 48, 0x00])
    sim.inject([0x90, 36, 0x7f]) // DRUM RELEASE hold
    await sleep(180)
    const rel = gs().drumRelease
    sim.inject([0x90, 36, 0x00])
    sim.inject([0x90, 38, 0x7f]) // SHIFT + release = reverb hold
    await sleep(100)
    const relMode = gs().drumRelease
    sim.inject([0x90, 38, 0x00])
    sim.inject([0x90, 8, 0x7f]); sim.inject([0x90, 8, 0x00]) // CAPTURE: grab last bars & loop
    await sleep(500)
    const cap = { active: gs().captureActive, hasData: gs().captureHasData }
    sim.inject([0x90, 8, 0x7f]); sim.inject([0x90, 8, 0x00]) // stop capture loop
    await sleep(300)
    const capOff = gs().captureActive
    return { a, b, capLen, rollOn, transOn, rel, relMode, cap, capOff, master: dj.engine.meters.master.peak }
  })
  check('Groove GAIN knob (CC18/50) and DRUM SWAP 1 affect the drums layer', Math.abs(groove.a.knob - 0.5) < 0.01 && groove.a.swapA0 && groove.a.drumsSwapped, JSON.stringify(groove.a))
  check('SHIFT + DRUM SWAP selects Bank B and swaps the bass layer without affecting drums', groove.b.bank === 'B' && groove.b.swapB0 && groove.b.bassSwapped && !groove.b.drumsSwapped, JSON.stringify(groove.b))
  check('SHIFT + CAPTURE cycles capture length', groove.capLen === 4, `bars=${groove.capLen}`)
  check('DRUM ROLL / SHIFT = DRUM TRANS momentary states', groove.rollOn.roll === 0.125 && groove.transOn.trans === 0.125 && groove.rollOn.trans === 0 && groove.transOn.roll === 0, JSON.stringify({ rollOn: groove.rollOn, transOn: groove.transOn }))
  check('DRUM RELEASE hold (echo / SHIFT = reverb)', groove.rel === 1 && groove.relMode === 2)
  check('CAPTURE grabs the last bars into a loop and stops on second press', groove.cap.active && groove.cap.hasData && groove.capOff === false, JSON.stringify(groove.cap))
  check('audio still healthy after Groove processing', groove.master > 0.005, `master peak=${groove.master.toFixed(4)}`)

  /* ---------------------------------------------------------------- pads: sampler, Pad FX, beat loop, key shift, key sync */
  const pads = await ev(async () => {
    const { dj, midi } = window.__mata
    const sim = midi.sim
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
    const neon = dj.libraryStore.tracks.find((t) => t.fileName.startsWith('Neon'))
    await dj.loadTrackToSampler(neon.id, 0)
    sim.inject([0x90, 34, 0x7f]); sim.inject([0x90, 34, 0x00]) // P12 SAMPLER MODE (ch 1)
    await sleep(120)
    sim.inject([0x97, 0x30, 0x7f]) // deck 1 sampler pad 1 = note 0x30 on pad channel 8 (status 0x97, 0-based channel 7)
    await sleep(150)
    const samplerPlaying = !!dj.engine.sampler.slots[0].source
    sim.inject([0x97, 0x30, 0x00])
    await sleep(80)
    const samplerStopped = !dj.engine.sampler.slots[0].source
    sim.inject([0x90, 107, 0x7f]); sim.inject([0x90, 107, 0x00]) // SHIFT + P10 = PAD FX mode
    await sleep(120)
    sim.inject([0x97, 0x51, 0x7f]) // pad 2 = Reverb preset (note 0x50 + 1 on deck 1 non-shift pad channel)
    await sleep(150)
    const padFxOn = { active: dj.fxStore.activePadFx[0], unit: dj.engine.padFx[0].current.active, effect: dj.engine.padFx[0].current.effect, mode: dj.deckStore.decks[0].padMode }
    sim.inject([0x97, 0x51, 0x00])
    await sleep(100)
    const padFxOff = dj.engine.padFx[0].current.active
    sim.inject([0x90, 109, 0x7f]); sim.inject([0x90, 109, 0x00]) // SHIFT + P11 = BEAT LOOP mode
    await sleep(100)
    sim.inject([0x97, 0x62, 0x7f]); sim.inject([0x97, 0x62, 0x00]) // pad 3 = 1/2 beat loop (0x60 + 2)
    await sleep(200)
    const beatLoop = { active: dj.deckStore.decks[0].loop.active, beats: dj.deckStore.decks[0].loop.beats, padMode: dj.deckStore.decks[0].padMode }
    sim.inject([0x92, 77, 0x7f]); sim.inject([0x92, 77, 0x00]) // exit loop on deck 3
    sim.inject([0x90, 111, 0x7f]); sim.inject([0x90, 111, 0x00]) // SHIFT + P12 = KEY SHIFT mode
    await sleep(100)
    sim.inject([0x97, 0x73, 0x7f]); sim.inject([0x97, 0x73, 0x00]) // pad 4 = -1 semitone (0x70 + 3)
    await sleep(150)
    const keyShift = { shift: dj.deckStore.decks[0].keyShift, mode: dj.deckStore.decks[0].padMode }
    sim.inject([0x90, 100, 0x7f]); sim.inject([0x90, 100, 0x00]) // SHIFT + KEY SYNC = key reset
    await sleep(100)
    const keyReset = dj.deckStore.decks[0].keyShift
    // Key Sync on deck B (ch 2, note 101): match key of the leader deck A (C maj)
    const keysBefore = { a: dj.deckStore.decks[0].key?.name, b: dj.deckStore.decks[1].key?.name }
    sim.inject([0x91, 101, 0x7f]); sim.inject([0x91, 101, 0x00])
    await sleep(150)
    return { samplerPlaying, samplerStopped, padFxOn, padFxOff, beatLoop, keyShift, keyReset, keysBefore, keyShiftB: dj.deckStore.decks[1].keyShift }
  })
  check('Sampler pad triggers and releases a real sample', pads.samplerPlaying && pads.samplerStopped)
  check('Pad FX pad applies a momentary deck effect (Reverb preset)', pads.padFxOn.mode === 'padFx' && pads.padFxOn.active === 1 && pads.padFxOn.unit && pads.padFxOn.effect === 'reverb' && pads.padFxOff === false, JSON.stringify(pads.padFxOn))
  check('Beat Loop pad starts a 1/2-beat loop', pads.beatLoop.padMode === 'beatLoop' && pads.beatLoop.active && Math.abs(pads.beatLoop.beats - 0.5) < 0.001, JSON.stringify(pads.beatLoop))
  check('Key Shift pad (-1 st) and SHIFT+KEY SYNC reset', pads.keyShift.mode === 'keyShift' && pads.keyShift.shift === -1 && pads.keyReset === 0, JSON.stringify(pads.keyShift))
  // A minor and C major are relative keys (same key signature, harmonically compatible) → Key Sync needs no shift (semitoneDistance returns 0)
  check('KEY SYNC resolves relative major/minor as compatible (no shift needed)', pads.keysBefore.a === 'C maj' && pads.keysBefore.b === 'A min' && pads.keyShiftB === 0, `${pads.keysBefore.b} → ${pads.keysBefore.a}: shift ${pads.keyShiftB} st`)

  /* ---------------------------------------------------------------- recording (real master output → WAV) */
  const rec = await ev(async () => {
    const { dj } = window.__mata
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
    // ensure some volume is present
    await dj.startRecording()
    await sleep(1700)
    dj.pauseRecording()
    await sleep(400)
    dj.resumeRecording()
    await sleep(900)
    dj.stopRecording()
    for (let i = 0; i < 40 && !dj.engine.recorder.lastBlob; i++) await sleep(100)
    const blob = dj.engine.recorder.lastBlob
    if (!blob) return { error: 'no blob' }
    const buf = await blob.arrayBuffer()
    const dv = new DataView(buf)
    const str = (o, n) => String.fromCharCode(...new Uint8Array(buf, o, n))
    const header = { riff: str(0, 4), wave: str(8, 4), channels: dv.getUint16(22, true), sr: dv.getUint32(24, true), bits: dv.getUint16(34, true), dataBytes: dv.getUint32(40, true) }
    const pcm = new Int16Array(buf, 44, header.dataBytes / 2)
    let peak = 0
    let nonZero = 0
    for (let i = 0; i < pcm.length; i += 7) {
      const a = Math.abs(pcm[i])
      if (a > peak) peak = a
      if (a > 30) nonZero++
    }
    const duration = header.dataBytes / (header.channels * 2 * header.sr)
    const state = JSON.parse(JSON.stringify(dj.systemStore.recording))
    const exported = dj.exportRecording()
    return { size: blob.size, header, peak, nonZero, duration, state, exported }
  })
  check('recording captures the real master output as 16-bit stereo WAV', !rec.error && rec.header.riff === 'RIFF' && rec.header.wave === 'WAVE' && rec.header.channels === 2 && rec.header.bits === 16 && rec.header.sr === 48000, JSON.stringify(rec.header))
  check('recorded signal is non-silent and spans record + pause + resume', rec.peak > 500 && rec.nonZero > 1000 && rec.duration > 2.2 && rec.duration < 3.6, `peak=${rec.peak} nonZero≈${rec.nonZero} dur=${rec.duration?.toFixed(2)}s size=${rec.size}`)
  check('WAV export produces a filename and the recording state is consistent', !!rec.exported && rec.exported.endsWith('.wav') && rec.state.hasRecording === true, `${rec.exported}`)

  /* ---------------------------------------------------------------- audio engine restart with a new sample rate */
  const restart = await ev(async () => {
    const { dj } = window.__mata
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
    const beforeIds = dj.deckStore.decks.map((d) => d.trackId)
    const beforePos0 = dj.engine.telemetry[0].positionSec
    const beforePlaying = dj.deckStore.decks.map((d) => d.playing)
    await dj.restartAudioEngine({ sampleRate: 44100 })
    await sleep(1200)
    const d0 = dj.deckStore.decks[0]
    // give the reloaded PCM a moment to start producing sound
    for (let i = 0; i < 20; i++) {
      if (dj.engine.meters.master.peak > 0.005) break
      await sleep(150)
    }
    return {
      sr: dj.engine.ctx?.sampleRate,
      state: dj.engine.ctx?.state,
      beforeIds,
      afterIds: dj.deckStore.decks.map((d) => d.trackId),
      loaded: dj.deckStore.decks.map((d) => d.loaded),
      pos0: dj.engine.telemetry[0].positionSec,
      beforePos0,
      beforePlaying,
      playing: dj.deckStore.decks.map((d) => d.playing),
      master: dj.engine.meters.master.peak,
      title0: d0.title,
      eqApplied: dj.engine.mixer.eqHigh[0].gain.value,
    }
  })
  check('Audio engine restarts at a new sample rate (44.1 kHz)', restart.sr === 44100 && restart.state === 'running', `sr=${restart.sr} state=${restart.state}`)
  check('decks reload automatically after the restart (same tracks, positions preserved, playback resumed)', JSON.stringify(restart.afterIds) === JSON.stringify(restart.beforeIds) && restart.loaded.every(Boolean) && Math.abs(restart.pos0 - restart.beforePos0) < 4 && restart.playing[0] === restart.beforePlaying[0], `pos ${restart.beforePos0.toFixed(2)} → ${restart.pos0.toFixed(2)}s · playing ${restart.playing}`)
  check('rebuilt engine produces audio again', restart.master > 0.003, `master peak=${restart.master.toFixed(4)}`)

  /* ---------------------------------------------------------------- UI: settings, monitor, mapping editor, hardware test mode */
  await page.screenshot({ path: path.join(SHOT_DIR, '03-playing-panels.png') })
  await page.locator('button.tb', { hasText: 'Settings' }).click()
  await page.waitForTimeout(500)
  await page.screenshot({ path: path.join(SHOT_DIR, '04-settings-audio.png') })
  await page.locator('button.tab', { hasText: 'Mapping Editor' }).click()
  await page.waitForTimeout(400)
  await page.screenshot({ path: path.join(SHOT_DIR, '05-mapping-editor.png') })
  const mappingRows = await page.locator('.variant-row').count()
  check('MIDI mapping editor lists official profile variants', mappingRows > 100, `${mappingRows} rows shown`)
  await page.locator('button.tab', { hasText: 'MIDI Monitor' }).click()
  await page.waitForTimeout(400)
  await page.screenshot({ path: path.join(SHOT_DIR, '06-midi-monitor.png') })
  const monitorRows = await page.locator('.mono-table tbody tr').count()
  check('MIDI monitor shows real incoming/outgoing messages', monitorRows > 20, `${monitorRows} rows`)
  await page.locator('button.tab', { hasText: 'Hardware Test' }).click()
  await page.waitForTimeout(400)
  await page.locator('button', { hasText: 'Run simulated test sequence' }).click()
  await waitFn(() => document.querySelector('.all-ok') !== null || document.querySelectorAll('.step.done').length >= 25, undefined, 20000)
  await page.waitForTimeout(500)
  const hw = await ev(() => ({ done: document.querySelectorAll('.step.done').length, total: document.querySelectorAll('.step').length, ok: !!document.querySelector('.all-ok') }))
  check('hardware integration test mode recognises the simulated controller sequence', hw.done >= 25 && hw.ok, `${hw.done}/${hw.total}`)
  await page.screenshot({ path: path.join(SHOT_DIR, '07-hardware-test.png') })
  await page.locator('button.tab', { hasText: 'Diagnostics' }).click()
  await page.waitForTimeout(400)
  await page.screenshot({ path: path.join(SHOT_DIR, '08-diagnostics.png') })
  await page.locator('button', { hasText: 'Back to decks' }).click()
  await page.waitForTimeout(700)

  /* ---------------------------------------------------------------- unsynced / pause / ended sanity + no console errors */
  const end = await ev(async () => {
    const { dj } = window.__mata
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
    // cue behaviour on deck A via hardware CUE button (pause + return to cue point)
    window.__mata.midi.sim.inject([0x90, 12, 0x7f]); window.__mata.midi.sim.inject([0x90, 12, 0x00])
    await sleep(500)
    const d1 = dj.deckStore.decks[0]
    return { d1Playing: d1.playing, d1Pos: dj.engine.telemetry[0].positionSec, cue: d1.cuePoint, loads: dj.engine.telemetry.map((t) => Number(t.load.toFixed(4))), state: dj.engine.ctx.state }
  })
  check('hardware CUE pauses the playing deck and returns to its cue point', !end.d1Playing && Math.abs(end.d1Pos - end.cue) < 0.1, `pos=${end.d1Pos.toFixed(3)} cue=${end.cue.toFixed(3)}`)
  check('audio context still running after the full session', end.state === 'running')
  check('no console errors or page errors during the whole session', consoleErrors.length === 0, consoleErrors.slice(0, 5).join(' | '))
  console.log('worklet load samples', end.loads)
} catch (err) {
  console.error('E2E RUN ERROR:', err)
  check('e2e completed without unexpected exception', false, String(err))
  try {
    await page.screenshot({ path: path.join(SHOT_DIR, 'error.png') })
  } catch {}
} finally {
  await browser.close()
}

const failed = results.filter((r) => !r.ok)
console.log(`\n${results.length - failed.length}/${results.length} checks passed`)
if (failed.length) {
  console.log('FAILED CHECKS:')
  for (const f of failed) console.log(' -', f.name, f.detail)
  process.exitCode = 1
}
