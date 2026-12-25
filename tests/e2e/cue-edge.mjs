// MATA Sound — CUE / HOT CUE edge-case & multi-input regression suite.
// Covers keyboard controls, simulated DDJ-GRV6 hardware messages, Performance Pads panel,
// pointer drag/capture, loops + cue independence, SLIP-mode hot cues, seek while playing,
// end-of-track, track switching, engine restart, and a rapid-transition stress loop.
import { chromium } from 'playwright-core'
import fs from 'node:fs'
import path from 'node:path'

const EXE = process.env.CHROME_PATH || '/home/hdlrocha/.cache/ms-playwright/chromium-1259/chrome-linux64/chrome'
const URL = process.env.APP_URL || 'http://127.0.0.1:4173/'
const FIX = path.join(process.cwd(), 'tests/e2e/fixtures')

const results = []
const check = (name, ok, detail = '') => {
  results.push({ name, ok: !!ok, detail })
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  — ' + detail : ''}`)
}
if (!fs.existsSync(path.join(FIX, 'Neon Skyline - C Major Pulse.wav'))) {
  throw new Error('Fixtures missing — run: node tests/e2e/make-fixtures.mjs')
}

const snapToGrid = (pos, grid) => {
  const beatDur = 60 / grid.bpm
  return grid.firstBeat + Math.round((pos - grid.firstBeat) / beatDur) * beatDur
}
const same = (a, b, eps = 1e-4) => Math.abs(a - b) <= eps
const monotonic = (arr, eps = 0.008) => arr.every((v, i) => i === 0 || v > arr[i - 1] + eps)
const hotArraysEqual = (a, b) =>
  a.length === 8 &&
  b.length === 8 &&
  a.every((c, i) => {
    const o = b[i]
    if (!c || !o) return c === o
    return same(c.pos, o.pos, 0.002) && String(c.color).toLowerCase() === String(o.color).toLowerCase() && c.label === o.label
  })

const browser = await chromium.launch({
  executablePath: EXE,
  headless: true,
  args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--no-sandbox'],
})
const ctx = await browser.newContext({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1 })
const page = await ctx.newPage()
const consoleErrors = []
page.on('console', (m) => { if (m.type() === 'error') consoleErrors.push(m.text()) })
page.on('pageerror', (e) => consoleErrors.push(`pageerror: ${e.message}`))

const ev = (fn, arg) => page.evaluate(fn, arg)
const waitFn = (fn, arg, timeout = 20000) => page.waitForFunction(fn, arg, { timeout })
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

const snap = (deck = 0) =>
  ev((d) => {
    const { dj } = window.__mata
    const st = dj.deckStore.decks[d]
    const tel = dj.engine.telemetry[d]
    const flags = dj.transport[d]
    return {
      loaded: st.loaded,
      title: st.title,
      playing: st.playing,
      paused: st.paused,
      ended: st.ended,
      cuePoint: st.cuePoint,
      pos: tel.positionSec,
      interpPos: dj.engine.decks[d].currentPositionSec(),
      duration: st.duration,
      slipMode: st.slipMode,
      quantize: st.quantize,
      grid: st.grid ? { firstBeat: st.grid.firstBeat, bpm: st.grid.bpm } : null,
      storeLoop: st.loop.active,
      loopStart: st.loop.start,
      loopEnd: st.loop.end,
      wl: { playing: tel.playing, loopActive: tel.loopActive, loopStartSec: tel.loopStartSec, loopEndSec: tel.loopEndSec },
      flags: { ...flags },
      sync: st.sync,
      syncLeader: st.syncLeader,
      hotCues: st.hotCues.map((c) => (c ? { pos: c.position, color: c.color, label: c.label } : null)),
    }
  }, deck)

const hw = (bytes) => ev((b) => window.__mata.midi.sim.inject(b), bytes)
const hardwareTap = async (note, shift = false, deckChannel = 0) => {
  // deckChannel: 0 => deck A pads 0x97/0x98, 1 => deck B pads 0x99/0x9a
  const status = (shift ? 0x98 : 0x97) + deckChannel * 2
  await hw([status, note, 0x7f])
  await hw([status, note, 0x00])
}

try {
  /* ------------------------------------------------------------ setup */
  await page.goto(URL, { waitUntil: 'load' })
  await waitFn(() => window.__mata?.dj?.systemStore.booted === true, undefined, 20000)
  await ev(() => window.__mata.midi.setSimulated(true))
  const input = page.locator('input[type=file][multiple]:not([webkitdirectory])')
  await input.setInputFiles(['Neon Skyline - C Major Pulse.wav', 'Velvet Circuit - A Minor Drift.wav'].map((f) => path.join(FIX, f)))
  await waitFn(() => window.__mata.dj.libraryStore.analyzedCount >= 2, undefined, 120000)
  const ids = await ev(() => {
    const { dj } = window.__mata
    const pick = (p) => dj.libraryStore.tracks.find((t) => t.fileName.startsWith(p)).id
    return { a: pick('Neon'), b: pick('Velvet') }
  })
  await ev((id) => window.__mata.dj.loadTrackToDeck(id, 0), ids.a)
  await waitFn(() => window.__mata.dj.deckStore.decks[0].loaded === true && window.__mata.dj.deckStore.decks[0].loading === false)
  await sleep(350)

  const deckA = page.locator('.deck').first()
  const playBtn = deckA.locator('.t-btn.play')
  const cueBtn = deckA.locator('.t-btn.cue')
  const hcPads = deckA.locator('.cue-row .hc')
  const overview = deckA.locator('.ov-canvas')
  const waveform = deckA.locator('.wave-canvas')

  const seekOverview = async (frac) => {
    const b = await overview.boundingBox()
    await page.mouse.click(b.x + b.width * frac, b.y + b.height / 2)
    await sleep(190)
  }
  const clickPlay = async () => { await playBtn.click(); await sleep(180) }
  const pauseAll = async () => { await ev(() => window.__mata.dj.pauseDeck(0)); await sleep(160) }

  const gridA = (await snap()).grid
  check('E0. setup: track loaded with analysed grid, Quantize defaults ON, no hot cues', !!gridA && gridA.bpm > 120 && (await snap()).quantize === true && (await snap()).hotCues.every((c) => c === null), `grid=${gridA?.bpm?.toFixed(2)} BPM`)

  /* ============================================================ K. Keyboard controls */
  await page.keyboard.press('F1') // focus deck A
  await page.keyboard.press('Space')
  await sleep(680)
  const kPlaying = await snap()
  await page.keyboard.press('Space')
  await sleep(260)
  const kPaused = await snap()
  check('K1. keyboard Space starts and pauses playback on the focused deck', kPlaying.playing && kPaused.playing === false && kPaused.paused === true && kPaused.pos > 0.45 && kPaused.cuePoint === 0, `playing@${kPlaying.pos.toFixed(2)} → paused@${kPaused.pos.toFixed(2)}`)

  await page.keyboard.down('KeyC')
  await sleep(260)
  const kHeld = await snap()
  await page.keyboard.up('KeyC')
  await sleep(230)
  const kRest = await snap()
  const kTrackCue = await ev((id) => window.__mata.dj.libraryStore.trackById(id)?.cuePoint, ids.a)
  const kSnapped = snapToGrid(kHeld.cuePoint, gridA)
  check('K2. keyboard C down (paused) sets & saves the main cue and previews while held', kHeld.playing && kHeld.flags.cuePreview && kHeld.flags.cueHeld && kHeld.cuePoint > 0.3 && same(kHeld.cuePoint, kSnapped, 0.003) && same(kTrackCue, kHeld.cuePoint, 0.003) && kHeld.pos >= kHeld.cuePoint - 0.02 && kHeld.pos <= kHeld.cuePoint + 0.6, `paused@${kPaused.pos.toFixed(2)} → cue=${kHeld.cuePoint.toFixed(3)} preview=${kHeld.pos.toFixed(2)}`)
  check('K3. keyboard C up pauses playback at the main cue', !kRest.playing && kRest.paused && kRest.flags.mode === 'paused' && !kRest.flags.cuePreview && Math.abs(kRest.pos - kHeld.cuePoint) < 0.04 && same(kRest.cuePoint, kHeld.cuePoint, 0.002), `pos=${kRest.pos.toFixed(3)} cue=${kRest.cuePoint.toFixed(3)}`)
  let mainCue = kRest.cuePoint

  await page.keyboard.press('Space')
  await sleep(420)
  const kBeforeShift = await snap()
  await page.keyboard.down('Shift')
  await page.keyboard.press('KeyC')
  await page.keyboard.up('Shift')
  await sleep(190)
  const kAfterShift = await snap()
  check('K4. Shift+C while playing sets the main cue (grid-aligned) without stopping playback or touching hot cues', kAfterShift.playing && !kAfterShift.paused && kAfterShift.flags.mode === 'playing' && kAfterShift.pos > kBeforeShift.pos + 0.1 && same(kAfterShift.cuePoint, snapToGrid(kAfterShift.cuePoint, gridA), 0.003) && kAfterShift.cuePoint > mainCue + 0.15 && kAfterShift.hotCues.every((c) => c === null), `cue ${mainCue.toFixed(3)} → ${kAfterShift.cuePoint.toFixed(3)} · pos ${kBeforeShift.pos.toFixed(2)} → ${kAfterShift.pos.toFixed(2)}`)
  mainCue = kAfterShift.cuePoint
  await page.keyboard.press('Space')
  await sleep(260)

  // Digit 1–8 pads: create A/B/C via real keyboard.
  await seekOverview(0.2)
  await page.keyboard.press('Digit1')
  await sleep(160)
  await seekOverview(0.4)
  await page.keyboard.press('Digit2')
  await sleep(160)
  await seekOverview(0.6)
  await page.keyboard.press('Digit3')
  await sleep(180)
  const kCues = await snap()
  check('K5. Digit 1/2/3 create hot cues A/B/C while paused without changing the main cue', kCues.hotCues[0] !== null && kCues.hotCues[1] !== null && kCues.hotCues[2] !== null && kCues.hotCues[3] === null && kCues.hotCues.slice(0, 3).every((c, i) => c.label === 'ABC'[i] && same(c.pos, snapToGrid(c.pos, gridA), 0.003)) && kCues.hotCues[0].pos > 2 && kCues.hotCues[1].pos > kCues.hotCues[0].pos && kCues.hotCues[2].pos > kCues.hotCues[1].pos && same(kCues.cuePoint, mainCue, 0.002) && kCues.paused && !kCues.playing, `A@${kCues.hotCues[0]?.pos.toFixed(2)} B@${kCues.hotCues[1]?.pos.toFixed(2)} C@${kCues.hotCues[2]?.pos.toFixed(2)} · main cue ${kCues.cuePoint.toFixed(3)}`)
  const targetA = snapToGrid(kCues.hotCues[0].pos, gridA)
  const targetC = snapToGrid(kCues.hotCues[2].pos, gridA)

  // Shift+Digit2 deletes B, recreate it.
  await page.keyboard.down('Shift')
  await page.keyboard.press('Digit2')
  await page.keyboard.up('Shift')
  await sleep(180)
  const kDel = await snap()
  check('K6. Shift+Digit2 deletes hot cue B only (main cue and A/C untouched)', kDel.hotCues[1] === null && kDel.hotCues[0] !== null && kDel.hotCues[2] !== null && kDel.hotCues.filter(Boolean).length === 2 && same(kDel.cuePoint, mainCue, 0.002), `filled=${kDel.hotCues.filter(Boolean).length} · main cue ${kDel.cuePoint.toFixed(3)}`)
  await seekOverview(0.45)
  await page.keyboard.press('Digit2')
  await sleep(180)
  const kRecreated = await snap()
  check('K6b. recreating hot cue B via Digit2 works and leaves the main cue untouched', kRecreated.hotCues[1] !== null && kRecreated.hotCues.filter(Boolean).length === 3 && same(kRecreated.cuePoint, mainCue, 0.002), `B@${kRecreated.hotCues[1]?.pos.toFixed(2)}`)
  let hotRef = kRecreated.hotCues

  // Digit1 triggers hot cue A from paused; KeyC returns to main cue paused.
  await page.keyboard.press('Digit1')
  await sleep(200)
  const kHotPlay = await snap()
  check('K7. Digit1 triggers hot cue A from paused: jumps there and starts playback without touching the main cue', kHotPlay.playing && !kHotPlay.paused && kHotPlay.pos >= targetA - 0.04 && kHotPlay.pos <= targetA + 0.6 && same(kHotPlay.cuePoint, mainCue, 0.002) && hotArraysEqual(kHotPlay.hotCues, hotRef), `pos=${kHotPlay.pos.toFixed(2)} (A=${targetA.toFixed(2)}) · main cue ${kHotPlay.cuePoint.toFixed(3)}`)
  await page.keyboard.press('KeyC')
  await sleep(220)
  const kCueBack = await snap()
  check('K8. KeyC during playback after a hot cue pauses playback and returns to the original main cue', !kCueBack.playing && kCueBack.paused && Math.abs(kCueBack.pos - mainCue) < 0.04 && same(kCueBack.cuePoint, mainCue, 0.002) && hotArraysEqual(kCueBack.hotCues, hotRef), `pos=${kCueBack.pos.toFixed(3)} (main cue ${mainCue.toFixed(3)})`)

  // Q toggles Quantize.
  await page.keyboard.press('KeyQ')
  await sleep(120)
  const qOff = await snap()
  await page.keyboard.press('KeyQ')
  await sleep(120)
  const qOn = await snap()
  check('K9. KeyQ toggles Quantize OFF/ON', qOff.quantize === false && qOn.quantize === true)

  // Keyboard C hold + Space latch.
  await page.keyboard.down('KeyC')
  await sleep(230)
  const kPreview = await snap()
  await page.keyboard.press('Space')
  await sleep(180)
  const kLatched = await snap()
  await sleep(200)
  const kLatched2 = await snap()
  await page.keyboard.up('KeyC')
  await sleep(220)
  const kAfterKeyUp = await snap()
  check('K10. Space while holding key C continues normal playback from the current position; later C release is a no-op', kPreview.playing && kPreview.flags.cuePreview && kLatched.playing && kLatched.flags.mode === 'playing' && !kLatched.flags.cuePreview && !kLatched.flags.cueHeld && kLatched.pos >= kPreview.pos - 0.05 && kLatched2.pos > kLatched.pos + 0.1 && kAfterKeyUp.playing && kAfterKeyUp.pos > kLatched2.pos + 0.08 && same(kAfterKeyUp.cuePoint, mainCue, 0.002), `preview ${kPreview.pos.toFixed(2)} → latched ${kLatched.pos.toFixed(2)} → ${kAfterKeyUp.pos.toFixed(2)}`)
  await page.keyboard.press('KeyC')
  await sleep(220)
  const kBack2 = await snap()
  check('K10b. KeyC then pauses playback at the main cue', !kBack2.playing && kBack2.paused && Math.abs(kBack2.pos - mainCue) < 0.04)

  // Hot cue during CUE preview latches playback (keyboard).
  await page.keyboard.down('KeyC')
  await sleep(200)
  await page.keyboard.press('Digit3')
  await sleep(220)
  const kPreviewHot = await snap()
  await page.keyboard.up('KeyC')
  await sleep(230)
  const kPreviewHot2 = await snap()
  check('K11. Pressing a hot cue during a CUE hold preview jumps there and latches normal playback (C release is a no-op)', kPreviewHot.playing && kPreviewHot.flags.mode === 'playing' && !kPreviewHot.flags.cuePreview && kPreviewHot.flags.cueHeld === false && kPreviewHot.pos >= targetC - 0.04 && kPreviewHot.pos <= targetC + 0.65 && kPreviewHot2.playing && kPreviewHot2.pos > kPreviewHot.pos + 0.1 && same(kPreviewHot2.cuePoint, mainCue, 0.002) && hotArraysEqual(kPreviewHot2.hotCues, hotRef), `pos ${kPreviewHot.pos.toFixed(2)} → ${kPreviewHot2.pos.toFixed(2)} (C=${targetC.toFixed(2)}) · main cue ${kPreviewHot2.cuePoint.toFixed(3)}`)
  await page.keyboard.press('KeyC')
  await sleep(220)

  /* ============================================================ H. Simulated DDJ-GRV6 hardware messages */
  // Paused CUE via hardware sets & saves the main cue at a new position; note-off pauses there.
  await seekOverview(0.3)
  const hPausedAt = await snap()
  await hw([0x90, 12, 0x7f])
  await sleep(230)
  const hCueHeld = await snap()
  await hw([0x90, 12, 0x00])
  await sleep(230)
  const hCueRest = await snap()
  check('H1. hardware CUE down while paused sets & saves the main cue and previews; note-off pauses at the new main cue', hCueHeld.playing && hCueHeld.flags.cuePreview && hCueHeld.cuePoint > mainCue + 0.3 && same(hCueHeld.cuePoint, snapToGrid(hCueHeld.cuePoint, gridA), 0.003) && !hCueRest.playing && hCueRest.paused && Math.abs(hCueRest.pos - hCueHeld.cuePoint) < 0.04 && same(hCueRest.cuePoint, hCueHeld.cuePoint, 0.002) && hCueHeld.pos >= hCueHeld.cuePoint - 0.02 && hCueHeld.pos <= hCueHeld.cuePoint + 0.6, `paused@${hPausedAt.pos.toFixed(2)} → cue=${hCueHeld.cuePoint.toFixed(3)} → park ${hCueRest.pos.toFixed(3)}`)
  mainCue = hCueRest.cuePoint

  // hardware PLAY → playing; hardware CUE → pause at main cue.
  await hw([0x90, 11, 0x7f]); await hw([0x90, 11, 0x00])
  await sleep(320)
  const hPlay = await snap()
  await hw([0x90, 12, 0x7f]); await hw([0x90, 12, 0x00])
  await sleep(240)
  const hCuePlay = await snap()
  check('H2. hardware PLAY plays and hardware CUE during playback pauses playback at the main cue', hPlay.playing && !hCuePlay.playing && hCuePlay.paused && Math.abs(hCuePlay.pos - mainCue) < 0.04 && same(hCuePlay.cuePoint, mainCue, 0.002), `play@${hPlay.pos.toFixed(2)} → cue return ${hCuePlay.pos.toFixed(3)} (main ${mainCue.toFixed(3)})`)

  // hardware PLAY while CUE is held → latch; CUE note-off is a no-op.
  await hw([0x90, 12, 0x7f])
  await sleep(220)
  const hPreview = await snap()
  await hw([0x90, 11, 0x7f]); await hw([0x90, 11, 0x00])
  await sleep(190)
  const hLatch = await snap()
  await hw([0x90, 12, 0x00])
  await sleep(230)
  const hAfterOff = await snap()
  check('H3. hardware PLAY while holding hardware CUE continues normal playback from the current position; CUE note-off does nothing', hPreview.playing && hPreview.flags.cuePreview && hLatch.playing && hLatch.flags.mode === 'playing' && !hLatch.flags.cuePreview && !hLatch.flags.cueHeld && hLatch.pos >= hPreview.pos - 0.05 && hAfterOff.playing && hAfterOff.pos > hLatch.pos + 0.12 && same(hAfterOff.cuePoint, mainCue, 0.002), `preview ${hPreview.pos.toFixed(2)} → latch ${hLatch.pos.toFixed(2)} → after CUE off ${hAfterOff.pos.toFixed(2)}`)
  await hw([0x90, 12, 0x7f]); await hw([0x90, 12, 0x00])
  await sleep(240)

  // Hardware hot cue pad E creation, trigger from paused then hardware CUE, SHIFT+pad delete.
  await seekOverview(0.7)
  await hardwareTap(0x04, false, 0)
  await sleep(190)
  const hPadE = await snap()
  check('H4. hardware pad E (empty) saves a hot cue at the current position without changing the main cue', hPadE.hotCues[4] !== null && hPadE.hotCues[4].label === 'E' && same(hPadE.hotCues[4].pos, snapToGrid(hPadE.hotCues[4].pos, gridA), 0.003) && same(hPadE.cuePoint, mainCue, 0.002) && hPadE.paused && !hPadE.playing, `E@${hPadE.hotCues[4]?.pos.toFixed(2)} · main cue ${hPadE.cuePoint.toFixed(3)}`)
  const targetE = snapToGrid(hPadE.hotCues[4].pos, gridA)
  await hardwareTap(0x04, false, 0)
  await sleep(200)
  const hHotE = await snap()
  await hw([0x90, 12, 0x7f]); await hw([0x90, 12, 0x00])
  await sleep(240)
  const hHotECue = await snap()
  check('H5. hardware pad E from paused starts playback at E; hardware CUE returns to the original main cue paused', hHotE.playing && hHotE.pos >= targetE - 0.04 && hHotE.pos <= targetE + 0.6 && same(hHotE.cuePoint, mainCue, 0.002) && !hHotECue.playing && hHotECue.paused && Math.abs(hHotECue.pos - mainCue) < 0.04 && same(hHotECue.cuePoint, mainCue, 0.002), `E pos=${hHotE.pos.toFixed(2)} (target ${targetE.toFixed(2)}) → CUE ${hHotECue.pos.toFixed(3)}`)
  await hardwareTap(0x04, true, 0) // SHIFT + pad E deletes
  await sleep(190)
  const hPadEDel = await snap()
  check('H6. hardware SHIFT+pad E deletes hot cue E; main cue and other hot cues unchanged', hPadEDel.hotCues[4] === null && hPadEDel.hotCues.filter(Boolean).length === 3 && same(hPadEDel.cuePoint, mainCue, 0.002) && hotArraysEqual(hPadEDel.hotCues, hotRef), `filled=${hPadEDel.hotCues.filter(Boolean).length} · main cue ${hPadEDel.cuePoint.toFixed(3)}`)

  // Hardware QUANTIZE (note 53) toggles Quantize.
  await hw([0x90, 53, 0x7f]); await hw([0x90, 53, 0x00])
  await sleep(140)
  const hQOff = await snap()
  await hw([0x90, 53, 0x7f]); await hw([0x90, 53, 0x00])
  await sleep(140)
  const hQOn = await snap()
  check('H7. hardware QUANTIZE toggles Quantize OFF/ON', hQOff.quantize === false && hQOn.quantize === true)

  // Hardware deck B: independent hot cue + CUE return; deck A untouched.
  await ev((id) => window.__mata.dj.loadTrackToDeck(id, 1), ids.b)
  await waitFn(() => window.__mata.dj.deckStore.decks[1].loaded === true && window.__mata.dj.deckStore.decks[1].loading === false, undefined, 30000)
  await sleep(350)
  await ev(() => window.__mata.dj.seekDeck(1, 5.0))
  await sleep(150)
  await hardwareTap(0x00, false, 1) // deck B pad A (0x99)
  await sleep(190)
  const hB1 = await snap(1)
  const hA1 = await snap(0)
  check('H8. hardware deck B pad A creates a hot cue on deck B only; deck A main cue/hot cues untouched', hB1.hotCues[0] !== null && hB1.hotCues[0].label === 'A' && hB1.hotCues[0].pos > 4 && hB1.cuePoint === 0 && same(hA1.cuePoint, mainCue, 0.002) && hotArraysEqual(hA1.hotCues, hotRef), `B A@${hB1.hotCues[0]?.pos.toFixed(2)} cue=${hB1.cuePoint} · A main cue ${hA1.cuePoint.toFixed(3)}`)
  const gridB = (await snap(1)).grid
  const bTargetA = snapToGrid(hB1.hotCues[0].pos, gridB)
  await hw([0x91, 11, 0x7f]); await hw([0x91, 11, 0x00]) // hardware PLAY deck B
  await sleep(320)
  await hardwareTap(0x00, false, 1) // trigger deck B hot cue A while playing
  await sleep(200)
  const hB2 = await snap(1)
  await hw([0x91, 12, 0x7f]); await hw([0x91, 12, 0x00]) // hardware CUE deck B
  await sleep(240)
  const hB3 = await snap(1)
  const hA3 = await snap(0)
  check('H9. hardware deck B hot cue jumps & plays, then hardware CUE returns to deck B main cue paused; deck A untouched', hB2.playing && hB2.pos >= bTargetA - 0.04 && hB2.pos <= bTargetA + 0.65 && hB2.cuePoint === 0 && !hB3.playing && hB3.paused && Math.abs(hB3.pos) < 0.04 && hB3.hotCues[0] !== null && same(hA3.cuePoint, mainCue, 0.002) && hotArraysEqual(hA3.hotCues, hotRef), `B hot pos ${hB2.pos.toFixed(2)} (A=${bTargetA.toFixed(2)}) → CUE ${hB3.pos.toFixed(3)} · A main cue ${hA3.cuePoint.toFixed(3)}`)
  await ev(() => window.__mata.dj.unloadDeck(1))
  await sleep(180)

  // Hardware SHIFT+CUE (note 72) = back to start: pauses at 0 and sets main cue 0; hot cues unchanged.
  await hw([0x90, 72, 0x7f]); await hw([0x90, 72, 0x00])
  await sleep(240)
  const hBack = await snap()
  check('H10. hardware SHIFT+CUE pauses at 0 and sets the main cue to 0 without touching any hot cue', !hBack.playing && hBack.paused && Math.abs(hBack.pos) < 0.04 && hBack.cuePoint === 0 && hotArraysEqual(hBack.hotCues, hotRef), `pos=${hBack.pos.toFixed(3)} cue=${hBack.cuePoint} hot=${hBack.hotCues.filter(Boolean).length}`)
  mainCue = 0

  /* ============================================================ P. Performance Pads panel (bottom) */
  await page.keyboard.press('F1')
  await page.locator('.pads .mode-tab', { hasText: 'Hot Cue' }).click()
  await sleep(120)
  await seekOverview(0.8)
  const padPanel = page.locator('.pads .pad-grid .pad')
  await padPanel.nth(5).click() // pad F
  await sleep(190)
  const pCreate = await snap()
  check('P1. Pads panel empty pad F click saves a hot cue at the current position; main cue unchanged', pCreate.hotCues[5] !== null && pCreate.hotCues[5].label === 'F' && same(pCreate.hotCues[5].pos, snapToGrid(pCreate.hotCues[5].pos, gridA), 0.003) && same(pCreate.cuePoint, mainCue, 0.002) && pCreate.paused && !pCreate.playing, `F@${pCreate.hotCues[5]?.pos.toFixed(2)} · main cue ${pCreate.cuePoint.toFixed(3)}`)
  const targetF = snapToGrid(pCreate.hotCues[5].pos, gridA)
  await playBtn.click()
  await sleep(320)
  await padPanel.nth(5).click()
  await sleep(190)
  const pTrigger = await snap()
  check('P2. Pads panel assigned pad F while playing jumps there and keeps playing; main cue unchanged', pTrigger.playing && pTrigger.pos >= targetF - 0.04 && pTrigger.pos <= targetF + 0.6 && same(pTrigger.cuePoint, mainCue, 0.002), `F pos=${pTrigger.pos.toFixed(2)} (target ${targetF.toFixed(2)}) · main cue ${pTrigger.cuePoint.toFixed(3)}`)
  await playBtn.click()
  await sleep(180)
  await page.keyboard.down('Shift')
  await padPanel.nth(5).click()
  await page.keyboard.up('Shift')
  await sleep(190)
  const pDel = await snap()
  check('P3. Shift-click on Pads panel pad F deletes it; main cue and A/B/C unchanged', pDel.hotCues[5] === null && pDel.hotCues.filter(Boolean).length === 3 && same(pDel.cuePoint, mainCue, 0.002) && hotArraysEqual(pDel.hotCues, hotRef), `F=${pDel.hotCues[5]} filled=${pDel.hotCues.filter(Boolean).length}`)

  /* ============================================================ D. Programmatic / keyboard / mouse-only activation */
  await playBtn.click()
  await sleep(250)
  await cueBtn.click() // play → CUE returns paused at the main cue, clearing fromHotCue
  await sleep(230)

  // D1: DOM element.click() (detail=0) on CUE while paused at a new position sets & saves the main cue.
  await seekOverview(0.5)
  const dBefore = await snap()
  await ev(() => document.querySelector('.deck .t-btn.cue').click())
  await sleep(260)
  const d1 = await snap()
  check('D1. programmatic element.click() on CUE while paused sets & saves the main cue at the paused position and parks there', d1.paused && !d1.playing && same(d1.cuePoint, snapToGrid(dBefore.pos, gridA), 0.004) && Math.abs(d1.cuePoint - dBefore.pos) < 0.3 && d1.cuePoint > mainCue + 0.5 && Math.abs(d1.pos - d1.cuePoint) < 0.05 && hotArraysEqual(d1.hotCues, hotRef), `paused@${dBefore.pos.toFixed(2)} → cue=${d1.cuePoint.toFixed(3)} pos=${d1.pos.toFixed(3)}`)
  mainCue = d1.cuePoint

  // D2: DOM element.click() on an empty hot cue pad creates it; D3: DOM click on assigned pad while playing jumps.
  await seekOverview(0.65)
  const d2a = await snap()
  await ev(() => document.querySelectorAll('.deck .cue-row .hc')[3].click()) // pad D (empty)
  await sleep(200)
  const d2 = await snap()
  check('D2. programmatic element.click() on empty pad D saves the hot cue without changing the main cue or transport', d2.hotCues[3] !== null && d2.hotCues[3].label === 'D' && same(d2.hotCues[3].pos, snapToGrid(d2a.pos, gridA), 0.004) && same(d2.cuePoint, mainCue, 0.002) && d2.paused && !d2.playing && hotRef.slice(0, 3).every((c, i) => c && d2.hotCues[i] && same(c.pos, d2.hotCues[i].pos, 0.002) && c.label === d2.hotCues[i].label) && d2.hotCues.slice(5).every((c) => c === null), `D@${d2.hotCues[3]?.pos.toFixed(2)} · main cue ${d2.cuePoint.toFixed(3)}`)
  const targetD = d2.hotCues[3].pos
  await playBtn.click()
  await sleep(300)
  await ev(() => document.querySelectorAll('.deck .cue-row .hc')[3].click()) // pad D assigned → jump while playing
  await sleep(210)
  const d3 = await snap()
  check('D3. programmatic element.click() on assigned pad D while playing jumps there and keeps playing; main cue unchanged', d3.playing && d3.pos >= targetD - 0.05 && d3.pos <= targetD + 0.7 && same(d3.cuePoint, mainCue, 0.002), `D pos=${d3.pos.toFixed(2)} (D=${targetD.toFixed(2)}) · main cue ${d3.cuePoint.toFixed(3)}`)
  // Let playback continue well past the hot cue, pause manually (no seek), then activate CUE via keyboard Enter (click detail=0).
  await sleep(1500)
  await playBtn.click()
  await sleep(240)
  const d4pre = await snap()
  await cueBtn.focus()
  await page.keyboard.press('Enter')
  await sleep(260)
  const d4 = await snap()
  check('D4. keyboard Enter on the focused CUE button (programmatic click) while paused away from any hot cue sets a new main cue even after hot-cue usage, preserving every hot cue', d4.paused && !d4.playing && d4pre.paused && Math.abs(d4pre.pos - mainCue) > 1 && same(d4.cuePoint, snapToGrid(d4pre.pos, gridA), 0.004) && Math.abs(d4.pos - d4.cuePoint) < 0.05 && hotArraysEqual(d4.hotCues, d2.hotCues), `paused@${d4pre.pos.toFixed(2)} → new main cue ${d4.cuePoint.toFixed(3)} · hot cues identical`)
  mainCue = d4.cuePoint

  // D5: mousedown/mouseup-only event sequence (no pointer events) on CUE: press previews, release pauses at the main cue.
  await ev(() => document.querySelector('.deck .t-btn.cue').dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0 })))
  await sleep(220)
  const d5hold = await snap()
  await ev(() => document.querySelector('.deck .t-btn.cue').dispatchEvent(new MouseEvent('mouseup', { bubbles: true, button: 0 })))
  await sleep(230)
  const d5up = await snap()
  check('D5. mousedown/mouseup-only activation of CUE previews from the main cue while held and pauses there on release', d5hold.playing && d5hold.flags.cuePreview && same(d5hold.cuePoint, mainCue, 0.002) && !d5up.playing && d5up.paused && Math.abs(d5up.pos - mainCue) < 0.05 && same(d5up.cuePoint, mainCue, 0.002), `held preview ${d5hold.pos.toFixed(2)} → released ${d5up.pos.toFixed(3)}`)

  // D6: mousedown/mouseup-only on an empty pad creates a hot cue; synthetic Shift+click deletes it.
  await seekOverview(0.35)
  const d6a = await snap()
  await ev(() => {
    const pad = document.querySelectorAll('.deck .cue-row .hc')[5]
    pad.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0 }))
    pad.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, button: 0 }))
  })
  await sleep(210)
  const d6b = await snap()
  check('D6. mousedown/mouseup-only on empty pad F creates the hot cue; main cue untouched', d6b.hotCues[5] !== null && d6b.hotCues[5].label === 'F' && same(d6b.hotCues[5].pos, snapToGrid(d6a.pos, gridA), 0.004) && same(d6b.cuePoint, mainCue, 0.002), `F@${d6b.hotCues[5]?.pos.toFixed(2)} · main cue ${d6b.cuePoint.toFixed(3)}`)
  await ev(() => {
    const pad = document.querySelectorAll('.deck .cue-row .hc')[5]
    pad.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 0, shiftKey: true }))
  })
  await sleep(200)
  const d6c = await snap()
  check('D7. Shift+click (programmatic) on pad F deletes only that hot cue; main cue and other hot cues unchanged', d6c.hotCues[5] === null && d6c.hotCues[3] !== null && same(d6c.cuePoint, mainCue, 0.002) && hotArraysEqual(d6c.hotCues, d2.hotCues), `F=${d6c.hotCues[5]} filled=${d6c.hotCues.filter(Boolean).length} · main cue ${d6c.cuePoint.toFixed(3)}`)
  hotRef = d2.hotCues // now A, B, C and D are assigned

  // Return to the main cue and pause there before the pointer-capture test.
  await playBtn.click()
  await sleep(240)
  await cueBtn.click()
  await sleep(240)

  /* ============================================================ C. CUE pointer capture / drag off the button */
  const cueBox = await cueBtn.boundingBox()
  await page.mouse.move(cueBox.x + cueBox.width / 2, cueBox.y + cueBox.height / 2)
  await page.mouse.down()
  await sleep(220)
  const cPressed = await snap()
  await page.mouse.move(cueBox.x + cueBox.width / 2 + 140, cueBox.y + cueBox.height / 2 + 25, { steps: 6 })
  await sleep(220)
  const cDragged = await snap()
  await page.mouse.up()
  await sleep(230)
  const cReleased = await snap()
  check('C1. holding CUE at the main cue previews and keeps previewing while the pointer is dragged off the button', cPressed.playing && cPressed.flags.cuePreview && cDragged.playing && cDragged.flags.cuePreview && cDragged.pos > cPressed.pos + 0.1 && same(cDragged.cuePoint, mainCue, 0.002), `preview ${cPressed.pos.toFixed(2)} → ${cDragged.pos.toFixed(2)}`)
  check('C2. releasing the pointer outside the CUE button still ends the preview and pauses at the main cue', !cReleased.playing && cReleased.paused && !cReleased.flags.cuePreview && Math.abs(cReleased.pos - mainCue) < 0.04 && same(cReleased.cuePoint, mainCue, 0.002), `pos=${cReleased.pos.toFixed(3)} (main ${mainCue.toFixed(3)})`)

  /* ============================================================ L. Loops + CUE / HOT CUE independence */
  await playBtn.click()
  await sleep(320)
  const loopBtn = deckA.locator('.loop-row .lb', { hasText: '4 BEAT' })
  await loopBtn.click()
  await sleep(260)
  const lOn = await snap()
  check('L1. explicit 4-beat loop activation sets store + worklet loop state; main cue/hot cues unchanged', lOn.storeLoop && lOn.wl.loopActive && lOn.loopEnd > lOn.loopStart + 1 && same(lOn.cuePoint, mainCue, 0.002) && hotArraysEqual(lOn.hotCues, hotRef), `loop [${lOn.loopStart.toFixed(2)}, ${lOn.loopEnd.toFixed(2)}] · main cue ${lOn.cuePoint.toFixed(3)}`)
  await hcPads.nth(0).click()
  await sleep(200)
  const lHot = await snap()
  check('L2. triggering a hot cue while a loop is active keeps the loop active and the main cue/hot cues untouched', lHot.playing && lHot.storeLoop && lHot.wl.loopActive && Math.abs(lHot.loopEnd - lOn.loopEnd) < 0.001 && same(lHot.cuePoint, mainCue, 0.002) && hotArraysEqual(lHot.hotCues, hotRef), `hot pos=${lHot.pos.toFixed(2)} loop=${lHot.storeLoop}/${lHot.wl.loopActive}`)
  await cueBtn.click()
  await sleep(240)
  const lCue = await snap()
  check('L3. CUE during playback with a loop active pauses at the main cue and leaves the loop untouched', !lCue.playing && lCue.paused && Math.abs(lCue.pos - mainCue) < 0.04 && lCue.storeLoop && lCue.wl.loopActive && same(lCue.cuePoint, mainCue, 0.002) && hotArraysEqual(lCue.hotCues, hotRef), `pos=${lCue.pos.toFixed(3)} loop=${lCue.storeLoop}/${lCue.wl.loopActive}`)
  await loopBtn.click() // deactivate loop while paused
  await sleep(220)
  const lOff = await snap()
  check('L4. explicit loop deactivation clears loop state without touching the main cue or hot cues', !lOff.storeLoop && !lOff.wl.loopActive && same(lOff.cuePoint, mainCue, 0.002) && hotArraysEqual(lOff.hotCues, hotRef), `loop=${lOff.storeLoop}/${lOff.wl.loopActive}`)
  const oldLoopEnd = lOn.loopEnd
  await ev((p) => window.__mata.dj.seekDeck(0, p), lOn.loopStart)
  await sleep(180)
  await playBtn.click()
  const lPositions = []
  for (let i = 0; i < 14; i++) { await sleep(160); lPositions.push((await snap()).pos) }
  const lAfter = await snap()
  check('L5. after loop deactivation, playback from the old loop start runs past the old loop end (no hidden loop)', lPositions[lPositions.length - 1] > oldLoopEnd + 0.1 && monotonic(lPositions) && lAfter.playing && !lAfter.storeLoop && !lAfter.wl.loopActive, `loopEnd ${oldLoopEnd.toFixed(2)} → pos ${lPositions[lPositions.length - 1].toFixed(2)} s`)
  await pauseAll()
  await ev(() => {
    const d = window.__mata.dj.engine.decks[0]
    d.seek(9.0)
    d.setLoop(true, 9.0, 9.00005) // 2 samples at 48k → must be rejected by the worklet
  })
  await sleep(180)
  await playBtn.click()
  const degPositions = []
  for (let i = 0; i < 5; i++) { await sleep(160); degPositions.push((await snap()).pos) }
  const degSnap = await snap()
  await ev(() => window.__mata.dj.exitLoop(0))
  await pauseAll()
  check('L6. degenerate mini-loop (< 64 samples) is rejected and playback advances normally; main cue/hot cues untouched', !degSnap.wl.loopActive && degPositions[0] >= 8.9 && monotonic(degPositions) && degPositions[degPositions.length - 1] > 9.5 && same(degSnap.cuePoint, mainCue, 0.002) && hotArraysEqual(degSnap.hotCues, hotRef), degPositions.map((x) => x.toFixed(2)).join(' → '))

  /* ============================================================ S. SLIP mode hot cue (pointer hold/release) */
  const slipBtn = deckA.locator('.tg', { hasText: 'SLIP' })
  await slipBtn.click()
  await sleep(120)
  const slipOn = await snap()
  await playBtn.click()
  await sleep(320)
  const sBefore = await snap()
  const padABox = await hcPads.nth(0).boundingBox()
  await page.mouse.move(padABox.x + padABox.width / 2, padABox.y + padABox.height / 2)
  await page.mouse.down()
  await sleep(170)
  const sHeld = await snap()
  await page.mouse.up()
  await sleep(240)
  const sReleased = await snap()
  check('S1. SLIP mode: holding a hot cue momentarily jumps to it while playback keeps running', slipOn.slipMode === true && sBefore.playing && sHeld.playing && sHeld.pos >= targetA - 0.06 && sHeld.pos <= targetA + 0.65 && same(sHeld.cuePoint, mainCue, 0.002), `before ${sBefore.pos.toFixed(2)} → held ${sHeld.pos.toFixed(2)} (A=${targetA.toFixed(2)})`)
  check('S2. SLIP mode: releasing the pad returns to the virtual playhead and keeps playing; main cue/hot cues unchanged', sReleased.playing && sReleased.pos > sBefore.pos + 0.15 && sReleased.pos < sBefore.pos + 1.4 && same(sReleased.cuePoint, mainCue, 0.002) && hotArraysEqual(sReleased.hotCues, hotRef), `before ${sBefore.pos.toFixed(2)} → released ${sReleased.pos.toFixed(2)}`)
  await cueBtn.click()
  await sleep(230)
  const sCue = await snap()
  check('S3. CUE during a synced/SLIP context returns to the main cue paused and clears slip state', !sCue.playing && sCue.paused && Math.abs(sCue.pos - mainCue) < 0.04 && sCue.flags.hotCueSlipPad === -1 && same(sCue.cuePoint, mainCue, 0.002), `pos=${sCue.pos.toFixed(3)} slipPad=${sCue.flags.hotCueSlipPad}`)
  await slipBtn.click()
  await sleep(100)

  /* ============================================================ W. Seek while playing (waveform & overview) */
  await playBtn.click()
  await sleep(300)
  const wb = await waveform.boundingBox()
  await page.mouse.click(wb.x + wb.width * 0.62, wb.y + wb.height / 2)
  await sleep(210)
  const wWave = await snap()
  await seekOverview(0.4)
  const wOv = await snap()
  check('W1. waveform click while playing seeks without pausing and leaves main cue/hot cues untouched', wWave.playing && !wWave.paused && wWave.flags.mode === 'playing' && same(wWave.cuePoint, mainCue, 0.002) && hotArraysEqual(wWave.hotCues, hotRef), `pos=${wWave.pos.toFixed(2)} playing=${wWave.playing}`)
  check('W2. overview click while playing jumps across the track while keeping playback running', wOv.playing && Math.abs(wOv.pos - wOv.duration * 0.4) < 0.9 && same(wOv.cuePoint, mainCue, 0.002) && hotArraysEqual(wOv.hotCues, hotRef), `pos=${wOv.pos.toFixed(2)} (40% of ${wOv.duration.toFixed(1)} s)`)
  await pauseAll()

  /* ============================================================ E. End of track */
  const dur = (await snap()).duration
  await ev((p) => window.__mata.dj.seekDeck(0, p), dur - 0.25)
  await sleep(170)
  await playBtn.click()
  await waitFn(() => window.__mata.dj.deckStore.decks[0].ended === true, undefined, 5000)
  await sleep(160)
  const ended = await snap()
  check('E1. track reaches the end: stops with ended flag; main cue/hot cues unchanged', ended.ended && !ended.playing && !ended.paused && ended.flags.mode === 'stopped' && ended.pos > dur - 0.12 && same(ended.cuePoint, mainCue, 0.002) && hotArraysEqual(ended.hotCues, hotRef), `pos=${ended.pos.toFixed(2)}/${dur.toFixed(2)} · main cue ${ended.cuePoint.toFixed(3)}`)
  await cueBtn.dispatchEvent('pointerdown', { button: 0, pointerId: 9, pointerType: 'mouse', isPrimary: true })
  await sleep(230)
  const ePreview = await snap()
  await cueBtn.dispatchEvent('pointerup', { button: 0, pointerId: 9, pointerType: 'mouse', isPrimary: true })
  await sleep(230)
  const eRest = await snap()
  check('E2. CUE on an ended deck previews from the original main cue; release pauses there (end position never overwrites it)', ePreview.playing && ePreview.flags.cuePreview && ePreview.pos >= mainCue - 0.03 && ePreview.pos <= mainCue + 0.65 && ePreview.flags.ended === false && !eRest.playing && eRest.paused && Math.abs(eRest.pos - mainCue) < 0.05 && same(eRest.cuePoint, mainCue, 0.002), `preview ${ePreview.pos.toFixed(2)} → park ${eRest.pos.toFixed(3)} (main ${mainCue.toFixed(3)})`)
  // Play from ended restarts from the main cue.
  await ev((p) => window.__mata.dj.seekDeck(0, p), dur - 0.25)
  await sleep(150)
  await playBtn.click()
  await waitFn(() => window.__mata.dj.deckStore.decks[0].ended === true, undefined, 5000)
  await sleep(140)
  await playBtn.click()
  await sleep(230)
  const eReplay = await snap()
  check('E3. Play from the ended state restarts playback from the main cue', eReplay.playing && !eReplay.ended && eReplay.pos >= mainCue - 0.05 && eReplay.pos <= mainCue + 0.55 && same(eReplay.cuePoint, mainCue, 0.002), `pos=${eReplay.pos.toFixed(2)} (main cue ${mainCue.toFixed(2)})`)
  await pauseAll()
  // Hot cue from ended starts playback at the hot cue; main cue untouched.
  await ev((p) => window.__mata.dj.seekDeck(0, p), dur - 0.25)
  await sleep(150)
  await playBtn.click()
  await waitFn(() => window.__mata.dj.deckStore.decks[0].ended === true, undefined, 5000)
  await sleep(140)
  await hcPads.nth(0).click()
  await sleep(210)
  const eHot = await snap()
  check('E4. triggering a hot cue after the track ended starts playback at the hot cue without changing the main cue', eHot.playing && !eHot.ended && eHot.pos >= targetA - 0.05 && eHot.pos <= targetA + 0.7 && same(eHot.cuePoint, mainCue, 0.002) && hotArraysEqual(eHot.hotCues, hotRef), `pos=${eHot.pos.toFixed(2)} (A=${targetA.toFixed(2)}) · main cue ${eHot.cuePoint.toFixed(3)}`)
  await cueBtn.click()
  await sleep(230)
  await pauseAll()

  /* ============================================================ T. Track switching restores per-track cues */
  const beforeSwitch = await snap()
  const loadRowA = page.locator('.track-row', { hasText: 'Neon Skyline' }).locator('.load-btn').first()
  const loadRowB = page.locator('.track-row', { hasText: 'Velvet Circuit' }).locator('.load-btn').first()
  await loadRowB.click()
  await waitFn(() => window.__mata.dj.deckStore.decks[0].loaded === true && window.__mata.dj.deckStore.decks[0].loading === false && window.__mata.dj.deckStore.decks[0].title.includes('Drift'), undefined, 20000)
  await sleep(400)
  const tB = await snap()
  check('T1. loading another track on deck A shows that track\'s own persistent state (deck B\'s hot cue saved on track B, not deck A\'s cues)', tB.title.includes('Drift') && tB.cuePoint === 0 && tB.hotCues[0] !== null && tB.hotCues[0].label === 'A' && Math.abs(tB.hotCues[0].pos - hB1.hotCues[0].pos) < 0.05 && tB.hotCues[1] === null && tB.hotCues.filter(Boolean).length === 1 && !tB.playing, `title=${tB.title} cue=${tB.cuePoint} hot=${tB.hotCues.filter(Boolean).length} A@${tB.hotCues[0]?.pos.toFixed(2)}`)
  await loadRowA.click()
  await waitFn(() => window.__mata.dj.deckStore.decks[0].loaded === true && window.__mata.dj.deckStore.decks[0].loading === false && window.__mata.dj.deckStore.decks[0].title.includes('Pulse'), undefined, 20000)
  await sleep(450)
  const tA = await snap()
  check('T2. loading the original track back restores its main cue and hot cues and parks at the main cue', hotArraysEqual(tA.hotCues, hotRef) && same(tA.cuePoint, beforeSwitch.cuePoint, 0.002) && !tA.playing && Math.abs(tA.interpPos - beforeSwitch.cuePoint) < 0.05, `cue=${tA.cuePoint.toFixed(3)} park=${tA.interpPos.toFixed(3)} hot=${tA.hotCues.filter(Boolean).length}/8`)
  const libA = await ev((id) => {
    const t = window.__mata.dj.libraryStore.trackById(id)
    return { cue: t?.cuePoint, hot: (t?.hotCues ?? []).filter(Boolean).length }
  }, ids.a)
  check('T3. per-track record for track A keeps its main cue and hot cues after switching', same(libA.cue, beforeSwitch.cuePoint, 0.002) && libA.hot === 4, `cue=${Number(libA.cue).toFixed(3)} hot=${libA.hot}`)

  /* ============================================================ R. Engine restart keeps cues + waveform analysis */
  const beforeRestart = await snap()
  await ev(() => window.__mata.dj.restartAudioEngine({ sampleRate: 44100 }))
  await waitFn(() => window.__mata.dj.engine.ctx?.sampleRate === 44100 && window.__mata.dj.deckStore.decks[0].loaded === true && window.__mata.dj.deckStore.decks[0].loading === false, undefined, 30000)
  // The restart was triggered programmatically (not by a user gesture), so under the browser's
  // default autoplay policy the new AudioContext starts suspended; a real gesture resumes it.
  await page.keyboard.press('Escape')
  await sleep(700)
  const rRestart = await ev(() => {
    const { dj } = window.__mata
    const d = dj.deckStore.decks[0]
    const w = document.querySelector('.deck .wave-canvas')
    const wd = w.getContext('2d').getImageData(0, 0, w.width, w.height).data
    let bright = 0
    for (let i = 0; i < wd.length; i += 4) if (wd[i] + wd[i + 1] + wd[i + 2] > 180) bright++
    return {
      loaded: d.loaded, playing: d.playing, paused: d.paused,
      cuePoint: d.cuePoint, pos: dj.engine.decks[0].currentPositionSec(), sampleRate: dj.engine.ctx?.sampleRate,
      hotCues: d.hotCues.map((c) => (c ? { pos: c.position, color: c.color, label: c.label } : null)),
      waveIsView: ArrayBuffer.isView(d.analysis?.waveform?.low), waveLen: d.analysis?.waveform?.low?.length ?? 0,
      bright,
    }
  })
  check('R1. after an audio-engine restart at 44.1 kHz, the deck reloads with main cue + hot cues restored and waveform analysis intact', rRestart.loaded && rRestart.sampleRate === 44100 && hotArraysEqual(rRestart.hotCues, beforeRestart.hotCues) && same(rRestart.cuePoint, beforeRestart.cuePoint, 0.002) && rRestart.waveIsView && rRestart.waveLen > 100 && rRestart.bright > 300 && Math.abs(rRestart.pos - beforeRestart.cuePoint) < 0.08 && !rRestart.playing, `cue=${rRestart.cuePoint.toFixed(3)} pos=${rRestart.pos.toFixed(3)} hot=${rRestart.hotCues.filter(Boolean).length}/8 waveView=${rRestart.waveIsView} bright=${rRestart.bright}`)
  await playBtn.click()
  await sleep(320)
  await cueBtn.click()
  await sleep(250)
  const rCue = await snap()
  check('R2. CUE and hot cues still work after the engine restart', !rCue.playing && rCue.paused && Math.abs(rCue.pos - beforeRestart.cuePoint) < 0.05 && same(rCue.cuePoint, beforeRestart.cuePoint, 0.002) && hotArraysEqual(rCue.hotCues, beforeRestart.hotCues), `pos=${rCue.pos.toFixed(3)} cue=${rCue.cuePoint.toFixed(3)}`)

  /* ============================================================ X. Rapid transition stress loop */
  const stress = await ev(async () => {
    const { dj } = window.__mata
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
    const d0 = dj.deckStore.decks[0]
    if (!d0.quantize) dj.toggleQuantize(0)
    dj.pauseDeck(0)
    await sleep(140)
    const main = d0.cuePoint
    const cues = d0.hotCues.map((c) => (c ? { pos: c.position, color: c.color, label: c.label } : null))
    const rows = []
    for (let i = 0; i < 18; i++) {
      const pad = [0, 1, 2][i % 3]
      dj.hotCuePress(0, pad, false, true)
      await sleep(45)
      dj.hotCueRelease(0, pad)
      if (i % 3 === 0) {
        dj.pauseDeck(0) // pause at the hot cue first (classic conflict path)
        await sleep(40)
      }
      dj.cuePress(0)
      await sleep(50)
      dj.cueRelease(0)
      await sleep(75)
      const d = dj.deckStore.decks[0]
      const t = dj.engine.telemetry[0]
      rows.push({
        i,
        playing: d.playing,
        paused: d.paused,
        mode: dj.transport[0].mode,
        pos: t.positionSec,
        cue: d.cuePoint,
        fromHotCue: dj.transport[0].fromHotCue,
        cuesOk: d.hotCues.every((c, j) => {
          const o = cues[j]
          if (!c || !o) return (!c && !o)
          return Math.abs(c.position - o.pos) < 0.002 && c.label === o.label
        }),
      })
    }
    return { main, rows }
  })
  const stressBad = stress.rows.filter((r) => !(r.playing === false && r.paused === true && r.mode === 'paused' && Math.abs(r.pos - stress.main) < 0.07 && Math.abs(r.cue - stress.main) < 0.002 && r.fromHotCue === false && r.cuesOk))
  check('X1. 18 rapid hot-cue → (optional Pause) → CUE cycles always settle paused at the original main cue with hot cues unchanged', stress.rows.length === 18 && stressBad.length === 0, stressBad.length ? JSON.stringify(stressBad.slice(0, 2)) : `18/18 settled at main cue ${stress.main.toFixed(3)} s`)

  // After the CUE has returned to the main cue (fromHotCue cleared), classic paused-CUE placement works again.
  await playBtn.click()
  await sleep(520)
  await playBtn.click()
  await sleep(240)
  const beforeManual = await snap()
  await cueBtn.click()
  await sleep(260)
  const manualCue = await snap()
  check('X2. after a CUE return, a manual pause + CUE selects a new main cue at the paused position (grid-aligned) without touching hot cues', manualCue.paused && !manualCue.playing && same(manualCue.cuePoint, snapToGrid(manualCue.cuePoint, gridA), 0.003) && manualCue.cuePoint > 0.3 && Math.abs(manualCue.pos - manualCue.cuePoint) < 0.05 && hotArraysEqual(manualCue.hotCues, hotRef), `paused@${beforeManual.pos.toFixed(2)} → new main cue ${manualCue.cuePoint.toFixed(3)} · hot cues identical`)

  /* ------------------------------------------------------------ final */
  check('no console errors or page errors during the CUE edge-case / multi-input run', consoleErrors.length === 0, consoleErrors.slice(0, 4).join(' | '))
} catch (err) {
  console.error('CUE EDGE RUN ERROR:', err)
  check('cue edge-case e2e completed without unexpected exception', false, String(err))
  try {
    await page.screenshot({ path: '/tmp/opencode/shots/cue-edge-error.png' })
  } catch { /* ignore */ }
} finally {
  await browser.close()
}

const failed = results.filter((r) => !r.ok)
console.log(`\nCue edge-case / multi-input regression: ${results.length - failed.length}/${results.length} checks passed`)
if (failed.length) {
  console.log('FAILED CHECKS:')
  for (const f of failed) console.log(' -', f.name, f.detail)
  process.exitCode = 1
}
