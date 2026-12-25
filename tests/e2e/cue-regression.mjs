// MATA Sound — CUE / HOT CUE / Quantize regression suite (real browser, real AudioWorklets).
//
// Verifies the independent CUE / HOT CUE contract:
//   CUE      - the DJ-selected main cue reference point (SET CUE / Shift+C). Pressing CUE during
//              playback pauses playback and returns to the main cue; while paused/stopped it returns
//              to the main cue and previews while held; release pauses at the main cue; PLAY while
//              holding continues normal playback from the current position. The CUE button never
//              modifies the main cue, and never touches any hot cue.
//   HOT CUES - eight independent colour-coded pads A–H. Empty pad saves; assigned pad jumps & plays;
//              SHIFT/right-click deletes; Quantize snaps placement and triggering; markers on the
//              waveform and overview; saved per track and restored on load/reload; independent per
//              deck. Creating/triggering/modifying/deleting hot cues never moves or resets the main
//              cue; after ANY hot cue trigger, pressing main CUE returns playback to the original
//              main cue and pauses there.
import { chromium } from 'playwright-core'
import fs from 'node:fs'
import path from 'node:path'

const EXE = process.env.CHROME_PATH || '/home/hdlrocha/.cache/ms-playwright/chromium-1259/chrome-linux64/chrome'
const URL = process.env.APP_URL || 'http://127.0.0.1:4173/'
const FIX = path.join(process.cwd(), 'tests/e2e/fixtures')
const HOT_CUE_COLORS = ['#ff4d6d', '#ffb020', '#ffe14d', '#5dff8a', '#23d5ff', '#7b8cff', '#d47bff', '#ff7bd5']
const HOT_CUE_LABELS = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H']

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
const offGridPos = (k, grid, frac = 0.5) => grid.firstBeat + (k + frac) * (60 / grid.bpm)

const browser = await chromium.launch({
  executablePath: EXE,
  headless: true,
  args: ['--autoplay-policy=no-user-gesture-required', '--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--no-sandbox'],
})
const context = await browser.newContext({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1 })
const page = await context.newPage()
const consoleErrors = []
page.on('console', (m) => { if (m.type() === 'error') consoleErrors.push(m.text()) })
page.on('pageerror', (e) => consoleErrors.push(`pageerror: ${e.message}`))

const ev = (fn, arg) => page.evaluate(fn, arg)
const waitFn = (fn, arg, timeout = 20000) => page.waitForFunction(fn, arg, { timeout })
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const same = (a, b, eps = 1e-4) => Math.abs(a - b) <= eps

/** Snapshot of deck state for a given deck index (default 0). Runs in page. */
const snap = (deck = 0) =>
  ev((d) => {
    const { dj } = window.__mata
    const st = dj.deckStore.decks[d]
    const tel = dj.engine.telemetry[d]
    const flags = dj.transport[d]
    return {
      playing: st.playing,
      paused: st.paused,
      ended: st.ended,
      cuePressed: st.cuePressed,
      cuePoint: st.cuePoint,
      pos: tel.positionSec,
      interpPos: dj.engine.decks[d].currentPositionSec(),
      duration: st.duration,
      bpm: st.bpm,
      pitch: st.pitch,
      grid: st.grid ? { firstBeat: st.grid.firstBeat, bpm: st.grid.bpm } : null,
      storeLoop: st.loop.active,
      loopStart: st.loop.start,
      loopEnd: st.loop.end,
      wl: { playing: tel.playing, loopActive: tel.loopActive, loopStartSec: tel.loopStartSec, loopEndSec: tel.loopEndSec },
      flags: { ...flags },
      sync: st.sync,
      syncLeader: st.syncLeader,
      quantize: st.quantize,
      hotCues: st.hotCues.map((c) => (c ? { pos: c.position, color: c.color, label: c.label } : null)),
      intentSeq: dj.engine.decks[d].intentSeq,
      storeIntentSeq: dj.storeIntentSeq[d],
    }
  }, deck)

const samplePositions = async (deck, count, gapMs) => {
  const out = []
  for (let i = 0; i < count; i++) {
    await sleep(gapMs)
    out.push((await snap(deck)).pos)
  }
  return out
}
const monotonic = (arr, eps = 0.01) => arr.every((v, i) => i === 0 || v > arr[i - 1] + eps)
const hotArraysEqual = (a, b) =>
  a.length === 8 &&
  b.length === 8 &&
  a.every((c, i) => {
    const o = b[i]
    if (!c || !o) return c === o
    return same(c.pos, o.pos, 0.002) && String(c.color).toLowerCase() === String(o.color).toLowerCase() && c.label === o.label
  })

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
  const setCueBtn = deckA.locator('.jump-row .setcue')
  const hcPads = deckA.locator('.cue-row .hc')

  const hwNote = (bytes) => ev((b) => window.__mata.midi.sim.inject(b), bytes)
  // Synthetic pointer hold for CUE (independent of the real cursor, so Play can be clicked while held).
  const cueDown = (id = 1) => cueBtn.dispatchEvent('pointerdown', { button: 0, pointerId: id, pointerType: 'mouse', isPrimary: true })
  const cueUp = (id = 1) => cueBtn.dispatchEvent('pointerup', { button: 0, pointerId: id, pointerType: 'mouse', isPrimary: true })

  /** Reads the visible Play/Pause button state for deck A straight from the DOM. */
  const playIcon = () =>
    ev(() => {
      const btn = document.querySelector('.deck .t-btn.play')
      const d = btn?.querySelector('svg path')?.getAttribute('d') ?? ''
      return {
        label: btn?.getAttribute('aria-label') ?? '',
        icon: btn?.getAttribute('data-icon') ?? '',
        pressed: btn?.getAttribute('aria-pressed') ?? '',
        on: !!btn?.classList.contains('on'),
        glyph: d.startsWith('M5 3.5') ? 'play' : d.startsWith('M4.5 3.5') ? 'pause' : 'other',
      }
    })

  const gridA = (await snap()).grid
  const initSnap = await snap()
  check('setup. track A loaded with analysed beat grid; Quantize defaults ON; main cue 0, no hot cues', !!gridA && gridA.bpm > 120 && initSnap.quantize === true && initSnap.cuePoint === 0 && initSnap.hotCues.every((c) => c === null), `grid=${gridA?.bpm?.toFixed(2)} BPM firstBeat=${gridA?.firstBeat?.toFixed(3)}`)

  /* ============================================================ 1. Main CUE: paused CUE sets/saves cue + previews, release pauses, Play */
  const rawCue1 = offGridPos(8, gridA, 0.34)
  const expectedCue1 = snapToGrid(rawCue1, gridA)
  await ev((p) => window.__mata.dj.seekDeck(0, p), rawCue1)
  await sleep(170)
  let s = await snap()
  check('1.0. deck parked at an off-grid position with no main cue selected yet', !s.playing && s.flags.mode === 'stopped' && s.cuePoint === 0 && Math.abs(s.pos - rawCue1) < 0.02, `pos=${s.pos.toFixed(3)} cue=${s.cuePoint}`)

  await cueDown(1)
  await sleep(230)
  const held1 = await snap()
  const trackCue1 = await ev((id) => window.__mata.dj.libraryStore.trackById(id)?.cuePoint, ids.a)
  check('1a. Holding CUE while paused sets & saves the current position as the main cue (snapped with Quantize ON) and previews from it', held1.playing && held1.flags.cuePreview && held1.flags.cueHeld && held1.flags.mode === 'playing' && same(held1.cuePoint, expectedCue1, 0.004) && Math.abs(held1.cuePoint - rawCue1) > 0.08 && same(trackCue1, expectedCue1, 0.004) && held1.pos >= expectedCue1 - 0.02 && held1.pos <= expectedCue1 + 0.55 && !held1.storeLoop && !held1.wl.loopActive, `paused@${rawCue1.toFixed(3)} → main cue=${held1.cuePoint.toFixed(3)} (track ${Number(trackCue1).toFixed(3)}) · preview pos=${held1.pos.toFixed(3)}`)
  await sleep(230)
  const held1b = await snap()
  check('1b. CUE hold preview advances playback from the newly saved main cue', held1b.playing && held1b.flags.cuePreview && held1b.pos > held1.pos + 0.1 && held1b.pos < expectedCue1 + 1.2 && same(held1b.cuePoint, expectedCue1, 0.004), `pos ${held1.pos.toFixed(2)} → ${held1b.pos.toFixed(2)}`)

  await cueUp(1)
  await sleep(230)
  const rest1 = await snap()
  check('1c. Releasing CUE pauses playback at the main cue point', !rest1.playing && rest1.paused && rest1.flags.mode === 'paused' && !rest1.flags.cuePreview && !rest1.flags.cueHeld && Math.abs(rest1.pos - expectedCue1) < 0.04 && same(rest1.cuePoint, expectedCue1, 0.004) && !rest1.storeLoop && !rest1.wl.loopActive, `pos=${rest1.pos.toFixed(3)} paused=${rest1.paused} cue=${expectedCue1.toFixed(3)}`)

  const icon1 = await playIcon()
  check('1d. Play button is visible after CUE release', icon1.glyph === 'play' && icon1.label === 'Play' && icon1.on === false, JSON.stringify(icon1))

  await playBtn.click()
  const p1 = await samplePositions(0, 5, 180)
  const snap1 = await snap()
  check('1e. Play starts from the main cue and advances continuously beyond it', p1[0] >= expectedCue1 - 0.03 && p1[0] <= expectedCue1 + 0.45 && monotonic(p1) && snap1.playing && !snap1.paused && snap1.flags.mode === 'playing' && !snap1.flags.cuePreview && !snap1.storeLoop && !snap1.wl.loopActive, `${p1.map((x) => x.toFixed(2)).join(' → ')} (cue ${expectedCue1.toFixed(3)})`)
  const iconPlaying = await playIcon()
  check('1f. Play button shows Pause while playback is running', iconPlaying.glyph === 'pause' && iconPlaying.label === 'Pause' && iconPlaying.on === true, JSON.stringify(iconPlaying))

  await sleep(420)
  const audioOut = await ev(() => ({
    peak: window.__mata.dj.engine.meters.master?.peak ?? 0,
    ctx: window.__mata.dj.engine.ctx?.state,
    wlPlaying: window.__mata.dj.engine.telemetry[0].playing,
  }))
  check('1g. Real audio is rendering while playing from the cue (AudioContext running, master meter > 0)', audioOut.ctx === 'running' && audioOut.wlPlaying === true && audioOut.peak > 0.005, `peak=${audioOut.peak.toFixed(4)} state=${audioOut.ctx}`)

  /* ============================================================ 2. Play → Pause → Play resumes from paused position */
  await playBtn.click()
  await sleep(230)
  const paused2 = await snap()
  check('2a. Pause stops at the current position (not at the cue)', !paused2.playing && paused2.paused && paused2.flags.mode === 'paused' && paused2.pos > expectedCue1 + 0.7 && same(paused2.cuePoint, expectedCue1, 0.004), `paused at ${paused2.pos.toFixed(3)} s (cue ${expectedCue1.toFixed(3)})`)
  const iconPaused = await playIcon()
  check('2b. After Pause the Play button appears', iconPaused.glyph === 'play' && iconPaused.label === 'Play' && iconPaused.on === false, JSON.stringify(iconPaused))
  await playBtn.click()
  const p2 = await samplePositions(0, 5, 170)
  const snap2 = await snap()
  check('2c. Play after Pause resumes from the paused position, not from the cue', p2[0] >= paused2.pos - 0.03 && p2[0] <= paused2.pos + 0.45 && p2[0] > expectedCue1 + 0.6 && monotonic(p2) && snap2.playing, `paused ${paused2.pos.toFixed(3)} → ${p2.map((x) => x.toFixed(2)).join(' → ')}`)

  /* ============================================================ 3. CUE during playback → pause at main cue */
  const beforeCue3 = await snap()
  await cueBtn.click() // quick press + release
  await sleep(160)
  const cued3 = await snap()
  check('3a. CUE during playback pauses playback and returns to the main cue', !cued3.playing && cued3.paused && cued3.flags.mode === 'paused' && cued3.cuePressed === false && Math.abs(cued3.pos - expectedCue1) < 0.04 && same(cued3.cuePoint, expectedCue1, 0.004) && !cued3.storeLoop && !cued3.wl.loopActive, `was ${beforeCue3.pos.toFixed(2)} s → pos=${cued3.pos.toFixed(3)} paused=${cued3.paused} (cue ${expectedCue1.toFixed(3)})`)
  await sleep(280)
  const cued3b = await snap()
  check('3b. Releasing CUE afterwards keeps the deck paused at the main cue (no restart, no movement)', !cued3b.playing && cued3b.paused && Math.abs(cued3b.pos - cued3.pos) < 0.012 && cued3b.flags.mode === 'paused' && !cued3b.flags.cuePreview && !cued3b.storeLoop && same(cued3b.cuePoint, expectedCue1, 0.004), `pos ${cued3.pos.toFixed(3)} → ${cued3b.pos.toFixed(3)}`)
  const icon3 = await playIcon()
  check('3c. Play button appears and stays visible after CUE pauses the deck', icon3.glyph === 'play' && icon3.label === 'Play' && icon3.on === false, JSON.stringify(icon3))
  await playBtn.click()
  const p3 = await samplePositions(0, 4, 170)
  const snap3 = await snap()
  check('3d. Playing again after CUE starts from the main cue and advances (no loop)', p3[0] >= expectedCue1 - 0.03 && p3[0] <= expectedCue1 + 0.45 && monotonic(p3) && snap3.playing && !snap3.storeLoop && !snap3.wl.loopActive, p3.map((x) => x.toFixed(2)).join(' → '))

  /* ============================================================ 4. PLAY while holding CUE continues from current position */
  await cueBtn.click() // CUE during playback → paused at the main cue
  await sleep(220)
  const pausedAtCue = await snap()
  await cueDown(2)
  await sleep(240)
  const hold4 = await snap()
  const latchBefore = await snap()
  check('4a. Holding CUE at the main cue previews from it without modifying the main cue', pausedAtCue.paused && Math.abs(pausedAtCue.pos - expectedCue1) < 0.05 && hold4.playing && hold4.flags.cuePreview && hold4.flags.cueHeld && same(hold4.cuePoint, expectedCue1, 0.004) && latchBefore.pos > expectedCue1 + 0.15, `paused@${pausedAtCue.pos.toFixed(2)} → preview ${hold4.pos.toFixed(2)} → ${latchBefore.pos.toFixed(2)} (main cue ${hold4.cuePoint.toFixed(3)})`)
  await playBtn.click() // PLAY while CUE is still held → continue normal playback
  await sleep(150)
  const latched4 = await snap()
  const iconLatch = await playIcon()
  await sleep(270)
  const latched4b = await snap()
  await cueUp(2) // release CUE after PLAY latched → no-op
  await sleep(240)
  const afterRelease4 = await snap()
  const p4 = await samplePositions(0, 4, 170)
  check('4b. Pressing PLAY while holding CUE continues normal playback from the current position (no pause/rewind)', latched4.playing && !latched4.paused && latched4.flags.mode === 'playing' && !latched4.flags.cuePreview && !latched4.flags.cueHeld && latched4.pos >= latchBefore.pos - 0.05 && latched4.pos > expectedCue1 + 0.2 && latched4b.pos > latched4.pos + 0.15 && iconLatch.glyph === 'pause' && same(latched4.cuePoint, expectedCue1, 0.004), `preview ${latchBefore.pos.toFixed(2)} → latched ${latched4.pos.toFixed(2)} → ${latched4b.pos.toFixed(2)}`)
  check('4c. Releasing CUE after PLAY latched does not pause or rewind, and the main cue is unchanged', afterRelease4.playing && !afterRelease4.paused && afterRelease4.flags.mode === 'playing' && afterRelease4.pos >= latched4b.pos - 0.06 && monotonic(p4) && same(afterRelease4.cuePoint, expectedCue1, 0.004) && !afterRelease4.storeLoop, `released at ${afterRelease4.pos.toFixed(2)} → ${p4.map((x) => x.toFixed(2)).join(' → ')}`)

  /* ============================================================ 5. Main cue placement: paused CUE, SET CUE, Shift+C, quantize rules */
  await ev(() => window.__mata.dj.pauseDeck(0))
  await sleep(180)
  // Quantize ON: paused CUE at a new off-grid position sets the main cue to the snapped grid position and previews.
  const raw5a = offGridPos(20, gridA, 0.36)
  const snap5a = snapToGrid(raw5a, gridA)
  await ev((p) => window.__mata.dj.seekDeck(0, p), raw5a)
  await sleep(150)
  await cueDown(4)
  await sleep(220)
  const hold5a = await snap()
  await cueUp(4)
  await sleep(220)
  const rest5a = await snap()
  const trackCue5a = await ev((id) => window.__mata.dj.libraryStore.trackById(id)?.cuePoint, ids.a)
  check('5a. Quantize ON: paused CUE moves the main cue to the grid-snapped position, previews from it and release pauses there', hold5a.playing && hold5a.flags.cuePreview && same(hold5a.cuePoint, snap5a, 0.004) && Math.abs(hold5a.cuePoint - raw5a) > 0.05 && hold5a.pos >= snap5a - 0.02 && hold5a.pos <= snap5a + 0.55 && !rest5a.playing && rest5a.paused && rest5a.flags.mode === 'paused' && Math.abs(rest5a.pos - snap5a) < 0.04 && same(rest5a.cuePoint, snap5a, 0.004) && same(trackCue5a, snap5a, 0.004), `raw=${raw5a.toFixed(3)} → cue=${hold5a.cuePoint.toFixed(3)} preview ${hold5a.pos.toFixed(2)} → park ${rest5a.pos.toFixed(3)}`)

  // Quantize OFF: paused CUE stores the exact position and release pauses exactly there.
  await ev(() => window.__mata.dj.toggleQuantize(0)) // OFF
  await sleep(70)
  const raw5b = offGridPos(22, gridA, 0.13)
  await ev((p) => window.__mata.dj.seekDeck(0, p), raw5b)
  await sleep(150)
  await cueDown(5)
  await sleep(200)
  const hold5b = await snap()
  await cueUp(5)
  await sleep(210)
  const rest5b = await snap()
  check('5b. Quantize OFF: paused CUE stores the exact (unquantised) position as the main cue and release pauses exactly there', hold5b.quantize === false && Math.abs(hold5b.cuePoint - raw5b) < 0.003 && hold5b.playing && hold5b.flags.cuePreview && !rest5b.playing && rest5b.paused && Math.abs(rest5b.pos - raw5b) < 0.03 && Math.abs(rest5b.cuePoint - raw5b) < 0.003, `raw=${raw5b.toFixed(4)} cue=${hold5b.cuePoint.toFixed(4)} park=${rest5b.pos.toFixed(4)}`)

  // SET CUE button with Quantize ON: snapped main cue without changing playback.
  await ev(() => window.__mata.dj.toggleQuantize(0)) // ON
  await sleep(70)
  const raw5c = offGridPos(23, gridA, 0.36)
  const snap5c = snapToGrid(raw5c, gridA)
  await ev((p) => window.__mata.dj.seekDeck(0, p), raw5c)
  await sleep(150)
  await setCueBtn.click()
  await sleep(140)
  const set5 = await snap()
  check('5c. Quantize ON: SET CUE moves the main cue to the grid-snapped position without starting playback', same(set5.cuePoint, snap5c, 0.004) && Math.abs(set5.cuePoint - raw5c) > 0.05 && !set5.playing && set5.paused && set5.flags.mode === 'paused' && Math.abs(set5.pos - raw5c) < 0.02 && set5.hotCues.every((c) => c === null), `raw=${raw5c.toFixed(3)} → cue=${set5.cuePoint.toFixed(3)}`)

  // Shift+C with Quantize OFF: exact main cue.
  await ev(() => window.__mata.dj.toggleQuantize(0)) // OFF
  await sleep(70)
  const raw5d = offGridPos(24, gridA, 0.13)
  await ev((p) => window.__mata.dj.seekDeck(0, p), raw5d)
  await sleep(150)
  await page.keyboard.down('Shift')
  await page.keyboard.press('KeyC')
  await page.keyboard.up('Shift')
  await sleep(140)
  const set5b = await snap()
  check('5d. Quantize OFF: Shift+C manually stores the exact cue position', set5b.quantize === false && Math.abs(set5b.cuePoint - raw5d) < 0.003 && Math.abs(set5b.cuePoint - raw5c) > 0.2 && set5b.paused && !set5b.playing, `cue=${set5b.cuePoint.toFixed(4)} raw=${raw5d.toFixed(4)}`)

  // SET CUE while playing with Quantize ON: moves main cue without interrupting playback.
  await ev(() => window.__mata.dj.toggleQuantize(0)) // ON
  await sleep(70)
  await playBtn.click()
  await sleep(420)
  const beforeSetPlay = await snap()
  await setCueBtn.click()
  await sleep(140)
  const afterSetPlay = await snap()
  await sleep(220)
  const afterSetPlay2 = await snap()
  check('5e. SET CUE while playing moves the main cue (grid-aligned) without interrupting playback or touching loops/hot cues', beforeSetPlay.playing && afterSetPlay.playing && afterSetPlay2.playing && afterSetPlay2.pos > afterSetPlay.pos + 0.1 && same(afterSetPlay.cuePoint, snapToGrid(afterSetPlay.cuePoint, gridA), 0.003) && Math.abs(afterSetPlay.cuePoint - set5b.cuePoint) > 0.2 && afterSetPlay.hotCues.every((c) => c === null) && !afterSetPlay.storeLoop, `cue ${set5b.cuePoint.toFixed(2)} → ${afterSetPlay.cuePoint.toFixed(3)} · pos ${afterSetPlay.pos.toFixed(2)} → ${afterSetPlay2.pos.toFixed(2)}`)
  const mainCueRef = afterSetPlay.cuePoint
  await ev(() => window.__mata.dj.pauseDeck(0))
  await sleep(170)

  /* ============================================================ 6. HOT CUES A–H (independent of main CUE) */
  s = await snap()
  check('6.0. deck paused with Quantize ON, main cue set, no hot cues yet', s.paused && s.quantize === true && same(s.cuePoint, mainCueRef, 0.002) && s.hotCues.every((c) => c === null), `paused@${s.pos.toFixed(2)} mainCue=${s.cuePoint.toFixed(3)} quantize=${s.quantize}`)

  const domLabels = await ev(() =>
    Array.from(document.querySelector('.deck')?.querySelectorAll('.cue-row .hc') ?? []).map((b) => ({
      text: b.textContent.trim(),
      label: b.getAttribute('aria-label') ?? '',
      hotcue: b.getAttribute('data-hotcue') ?? '',
      filled: b.getAttribute('data-filled'),
    })),
  )
  const padPanelLabels = await ev(() => Array.from(document.querySelectorAll('.pads .pad-title')).map((e) => e.textContent.trim()))
  check('6a. Deck and Pads show eight hot cue pads labelled A–H', domLabels.length === 8 && domLabels.map((x) => x.text).join('') === 'ABCDEFGH' && domLabels.every((x, i) => x.hotcue === HOT_CUE_LABELS[i] && x.label.startsWith(`Hot Cue ${HOT_CUE_LABELS[i]}`) && x.filled === 'false') && padPanelLabels.length === 8 && padPanelLabels.join('') === 'ABCDEFGH', `deck=${domLabels.map((x) => x.text).join('')} pads=${padPanelLabels.join('')}`)

  // Save A–G while paused at chosen off-grid positions (Quantize ON → snapped placement).
  const rawHc = []
  const targetHc = []
  for (let i = 0; i < 7; i++) {
    const raw = offGridPos(6 + i * 4, gridA, 0.36)
    rawHc.push(raw)
    targetHc.push(snapToGrid(raw, gridA))
    await ev((p) => window.__mata.dj.seekDeck(0, p), raw)
    await sleep(120)
    await hcPads.nth(i).click()
    await sleep(100)
  }
  const hc7 = await snap()
  check('6b. Empty pads save the current position (snapped to the beat grid with Quantize ON) without changing transport', hc7.hotCues.slice(0, 7).every((c, i) => c && same(c.pos, targetHc[i], 0.004) && Math.abs(c.pos - rawHc[i]) > 0.05) && hc7.hotCues[7] === null && !hc7.playing && hc7.paused, `saved=${hc7.hotCues.slice(0, 7).map((c) => c?.pos.toFixed(2)).join(', ')}`)
  const trackAfterHc7 = await ev((id) => {
    const t = window.__mata.dj.libraryStore.trackById(id)
    return { cuePoint: t?.cuePoint, hotCues: (t?.hotCues ?? []).map((c) => (c ? { pos: c.position, color: c.color, label: c.label } : null)) }
  }, ids.a)
  check('6c. Creating hot cues never overwrites, moves or resets the main cue (deck + track record)', same(hc7.cuePoint, mainCueRef, 0.002) && same(trackAfterHc7.cuePoint, mainCueRef, 0.002) && trackAfterHc7.hotCues.slice(0, 7).every((c, i) => c && same(c.pos, targetHc[i], 0.004)) && trackAfterHc7.hotCues[7] === null, `main cue stays ${hc7.cuePoint.toFixed(3)} (track ${Number(trackAfterHc7.cuePoint).toFixed(3)})`)

  const colors7 = hc7.hotCues.slice(0, 7).map((c) => c.color.toLowerCase())
  check('6d. Each generated hot cue has its own colour and its A–H label', new Set(colors7).size === 7 && colors7.every((c, i) => c === HOT_CUE_COLORS[i]) && hc7.hotCues.slice(0, 7).every((c, i) => c.label === HOT_CUE_LABELS[i]), colors7.join(' '))

  const domFilled7 = await ev(() =>
    Array.from(document.querySelector('.deck')?.querySelectorAll('.cue-row .hc') ?? []).map((b) => ({
      text: b.textContent.trim(),
      filled: b.classList.contains('filled'),
      cue: b.style.getPropertyValue('--cue').trim().toLowerCase(),
      aria: b.getAttribute('aria-label') ?? '',
    })),
  )
  check('6e. Deck pads reflect filled state, colour and accessible position label in the DOM', domFilled7.slice(0, 7).every((p, i) => p.filled && p.cue === HOT_CUE_COLORS[i] && p.aria.includes('jump to')) && domFilled7[7].filled === false && domFilled7[7].aria.includes('empty'), domFilled7.map((p) => `${p.text}:${p.filled ? 'on' : 'off'}`).join(' '))

  // Empty pad H while PLAYING saves a cue without interrupting playback and without changing the main cue.
  await playBtn.click()
  await sleep(440)
  const beforeH = await snap()
  await hcPads.nth(7).click()
  await sleep(170)
  const afterH = await snap()
  await sleep(270)
  const afterH2 = await snap()
  check('6f. Empty pad pressed while playing saves a grid-aligned hot cue without interrupting playback or changing the main cue', afterH.hotCues[7] !== null && afterH.hotCues[7].label === 'H' && afterH.hotCues[7].color.toLowerCase() === HOT_CUE_COLORS[7] && same(afterH.hotCues[7].pos, snapToGrid(afterH.hotCues[7].pos, gridA), 0.003) && afterH.playing && afterH2.playing && afterH2.pos > afterH.pos + 0.12 && afterH.pos >= beforeH.pos - 0.02 && same(afterH.cuePoint, mainCueRef, 0.002) && new Set(afterH.hotCues.map((c) => c.color.toLowerCase())).size === 8, `H@${afterH.hotCues[7]?.pos.toFixed(3)} pos ${beforeH.pos.toFixed(2)} → ${afterH.pos.toFixed(2)} → ${afterH2.pos.toFixed(2)} · main cue ${afterH.cuePoint.toFixed(3)}`)

  // Assigned pad while playing jumps instantly and keeps playing; main cue + other hot cues untouched.
  const hotAfterH = (await snap()).hotCues
  const beforeJump = await snap()
  await hcPads.nth(2).click()
  await sleep(140)
  const afterJump = await snap()
  const pJump = await samplePositions(0, 4, 160)
  const endJump = await snap()
  check('6g. Assigned pad while playing jumps instantly to its hot cue and keeps playing (main cue and all hot cues unchanged)', afterJump.playing && afterJump.flags.mode === 'playing' && afterJump.pos >= targetHc[2] - 0.03 && afterJump.pos <= targetHc[2] + 0.5 && afterJump.pos < beforeJump.pos - 0.3 && monotonic(pJump) && endJump.playing && !endJump.storeLoop && !endJump.wl.loopActive && same(afterJump.cuePoint, mainCueRef, 0.002) && same(endJump.cuePoint, mainCueRef, 0.002) && hotArraysEqual(afterJump.hotCues, hotAfterH) && hotArraysEqual(endJump.hotCues, hotAfterH), `from ${beforeJump.pos.toFixed(2)} → cue C ${targetHc[2].toFixed(2)} → ${pJump.map((x) => x.toFixed(2)).join(' → ')} · main cue stays ${afterJump.cuePoint.toFixed(3)}`)
  const audioJump = await ev(() => ({ peak: window.__mata.dj.engine.meters.master?.peak ?? 0, ctx: window.__mata.dj.engine.ctx?.state }))
  check('6g2. Audio keeps rendering after the hot cue jump (master meter > 0)', audioJump.ctx === 'running' && audioJump.peak > 0.005, `peak=${audioJump.peak.toFixed(4)}`)

  // Rapid repeated triggering across all pads using simulated hardware MIDI messages.
  const rapid = await ev(async () => {
    const { dj } = window.__mata
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
    const d = dj.deckStore.decks[0]
    const bpmBefore = d.bpm
    const cueBefore = d.cuePoint
    const hw = (note) => {
      window.__mata.midi.sim.inject([0x97, note, 0x7f])
      window.__mata.midi.sim.inject([0x97, note, 0x00])
    }
    for (let r = 0; r < 4; r++) {
      for (let i = 0; i < 8; i++) {
        hw(i)
        await sleep(18)
      }
    }
    await sleep(140)
    const p0 = dj.engine.telemetry[0].positionSec
    await sleep(300)
    const p1 = dj.engine.telemetry[0].positionSec
    const cur = dj.deckStore.decks[0]
    return {
      playing: cur.playing,
      paused: cur.paused,
      mode: dj.transport[0].mode,
      flags: { ...dj.transport[0] },
      p0,
      p1,
      pitch: cur.pitch,
      bpmBefore,
      bpmAfter: cur.bpm,
      loop: cur.loop.active,
      wlLoop: dj.engine.telemetry[0].loopActive,
      cueBefore,
      cueAfter: cur.cuePoint,
    }
  })
  check('6h. Rapid repeated hot cue triggering (32 hardware pad presses) stays stable, playing and advancing; pitch/BPM/loop/main cue untouched', rapid.playing && !rapid.paused && rapid.mode === 'playing' && !rapid.flags.cuePreview && rapid.p1 > rapid.p0 + 0.15 && rapid.pitch === 0 && same(rapid.bpmBefore, rapid.bpmAfter, 1e-6) && !rapid.loop && !rapid.wlLoop && same(rapid.cueAfter, mainCueRef, 0.002), `pos ${rapid.p0.toFixed(2)} → ${rapid.p1.toFixed(2)} · BPM ${rapid.bpmAfter.toFixed(2)} · pitch ${rapid.pitch}% · main cue ${rapid.cueAfter.toFixed(3)}`)

  // Assigned pad while paused starts playback from the hot cue; release does nothing; main cue untouched.
  await ev(() => window.__mata.dj.pauseDeck(0))
  await sleep(190)
  const pausedHc = await snap()
  await hcPads.nth(4).click()
  await sleep(160)
  const afterTrig = await snap()
  const pTrig = await samplePositions(0, 4, 160)
  const endTrig = await snap()
  check('6i. Assigned pad while paused jumps to its hot cue and starts playback (release no-op, main cue unchanged)', pausedHc.paused && afterTrig.playing && !afterTrig.paused && afterTrig.flags.mode === 'playing' && afterTrig.pos >= targetHc[4] - 0.03 && afterTrig.pos <= targetHc[4] + 0.5 && monotonic(pTrig) && endTrig.playing && !endTrig.storeLoop && same(afterTrig.cuePoint, mainCueRef, 0.002) && same(endTrig.cuePoint, mainCueRef, 0.002), `paused@${pausedHc.pos.toFixed(2)} → cue E ${targetHc[4].toFixed(2)} → ${pTrig.map((x) => x.toFixed(2)).join(' → ')} · main cue ${endTrig.cuePoint.toFixed(3)}`)

  /* ============================================================ 7. Quantize OFF exact placement/trigger + SHIFT/right-click delete */
  await ev(() => window.__mata.dj.pauseDeck(0))
  await sleep(180)
  await ev(() => {
    const { dj } = window.__mata
    if (dj.deckStore.decks[0].quantize) dj.toggleQuantize(0)
  })
  await sleep(70)

  // Hardware SHIFT + pad deletes a saved hot cue — main cue and other hot cues untouched.
  await hwNote([0x98, 0x06, 0x7f])
  await hwNote([0x98, 0x06, 0x00])
  await sleep(160)
  const afterHwDel = await snap()
  check('7a. SHIFT + HOT CUE pad (hardware) deletes the corresponding hot cue without touching the main cue or other hot cues', afterHwDel.hotCues[6] === null && afterHwDel.hotCues.filter(Boolean).length === 7 && afterHwDel.hotCues[0] !== null && afterHwDel.hotCues[7] !== null && !afterHwDel.playing && same(afterHwDel.cuePoint, mainCueRef, 0.002), `G=${afterHwDel.hotCues[6]} filled=${afterHwDel.hotCues.filter(Boolean).length} · main cue ${afterHwDel.cuePoint.toFixed(3)}`)

  // Quantize OFF: empty pad stores the exact position; exact trigger.
  const raw6 = offGridPos(24, gridA, 0.5)
  const snap6 = snapToGrid(raw6, gridA)
  await ev((p) => window.__mata.dj.seekDeck(0, p), raw6)
  await sleep(150)
  await hcPads.nth(6).click()
  await sleep(140)
  const exactG = await snap()
  check('7b. Quantize OFF: empty pad stores the exact (unquantised) hot cue position; main cue unchanged', exactG.quantize === false && exactG.hotCues[6] !== null && Math.abs(exactG.hotCues[6].pos - raw6) < 0.003 && Math.abs(exactG.hotCues[6].pos - snap6) > 0.15 && exactG.hotCues[6].label === 'G' && exactG.hotCues[6].color.toLowerCase() === HOT_CUE_COLORS[6] && !exactG.playing && exactG.paused && same(exactG.cuePoint, mainCueRef, 0.002), `stored=${exactG.hotCues[6]?.pos.toFixed(4)} raw=${raw6.toFixed(4)} grid=${snap6.toFixed(4)} · main cue ${exactG.cuePoint.toFixed(3)}`)

  const exactTrigger = await ev(() => {
    const { dj } = window.__mata
    if (dj.deckStore.decks[0].quantize) dj.toggleQuantize(0) // ensure OFF
    dj.pauseDeck(0)
    const cueBefore = dj.deckStore.decks[0].cuePoint
    const hcBefore = dj.deckStore.decks[0].hotCues[6]?.position
    dj.hotCuePress(0, 6, false, true)
    const target = dj.engine.decks[0].currentPositionSec() // pending seek target, read synchronously
    dj.hotCueRelease(0, 6)
    return { target, quantize: dj.deckStore.decks[0].quantize, cue: dj.deckStore.decks[0].hotCues[6]?.position, cueBefore, hcBefore, cueAfter: dj.deckStore.decks[0].cuePoint }
  })
  check('7c. Quantize OFF: triggering the hot cue uses the exact saved position (main cue untouched)', exactTrigger.quantize === false && Math.abs(exactTrigger.target - raw6) < 0.003 && Math.abs(exactTrigger.cue - raw6) < 0.003 && same(exactTrigger.cueBefore, mainCueRef, 0.002) && same(exactTrigger.cueAfter, mainCueRef, 0.002), `trigger target=${exactTrigger.target.toFixed(4)} stored=${exactTrigger.cue.toFixed(4)} · main cue ${exactTrigger.cueAfter.toFixed(3)}`)
  await sleep(260)
  check('7c2. The exact-triggered hot cue starts playback', (await snap()).playing)

  // UI SHIFT-click deletes pad F; recreate it at an off-grid position with Quantize OFF.
  await ev(() => window.__mata.dj.pauseDeck(0))
  await sleep(160)
  await page.keyboard.down('Shift')
  await hcPads.nth(5).click()
  await page.keyboard.up('Shift')
  await sleep(160)
  const afterUiDel = await snap()
  check('7d. SHIFT + HOT CUE pad (UI) deletes the corresponding hot cue without touching the main cue', afterUiDel.hotCues[5] === null && afterUiDel.hotCues[6] !== null && afterUiDel.hotCues.filter(Boolean).length === 7 && same(afterUiDel.cuePoint, mainCueRef, 0.002), `F=${afterUiDel.hotCues[5]} · main cue ${afterUiDel.cuePoint.toFixed(3)}`)

  const raw7 = offGridPos(26, gridA, 0.5)
  const snap7 = snapToGrid(raw7, gridA)
  await ev((p) => window.__mata.dj.seekDeck(0, p), raw7)
  await sleep(150)
  await hcPads.nth(5).click()
  await sleep(140)
  const exactF = await snap()
  check('7e. Quantize OFF: a new hot cue on an emptied pad is stored exactly; main cue unchanged', exactF.quantize === false && exactF.hotCues[5] !== null && Math.abs(exactF.hotCues[5].pos - raw7) < 0.003 && Math.abs(exactF.hotCues[5].pos - snap7) > 0.15 && exactF.hotCues[5].label === 'F' && same(exactF.cuePoint, mainCueRef, 0.002), `F=${exactF.hotCues[5]?.pos.toFixed(4)} raw=${raw7.toFixed(4)} grid=${snap7.toFixed(4)} · main cue ${exactF.cuePoint.toFixed(3)}`)

  // Quantize ON: triggering an off-grid stored cue jumps to the beat-grid aligned target, without modifying the stored cue or main cue.
  await ev(() => window.__mata.dj.pauseDeck(0))
  await sleep(140)
  const qTrigger = await ev(() => {
    const { dj } = window.__mata
    if (!dj.deckStore.decks[0].quantize) dj.toggleQuantize(0) // ensure ON
    dj.pauseDeck(0)
    const cueBefore = dj.deckStore.decks[0].cuePoint
    dj.hotCuePress(0, 5, false, true)
    const target = dj.engine.decks[0].currentPositionSec()
    const stored = dj.deckStore.decks[0].hotCues[5]?.position
    const quantize = dj.deckStore.decks[0].quantize
    dj.hotCueRelease(0, 5)
    return { target, stored, quantize, cueBefore, cueAfter: dj.deckStore.decks[0].cuePoint }
  })
  check('7f. Quantize ON: hot cue triggering is synchronized with the beat grid (stored position and main cue untouched)', qTrigger.quantize === true && Math.abs(qTrigger.target - snap7) < 0.004 && Math.abs(qTrigger.target - raw7) > 0.15 && Math.abs(qTrigger.stored - raw7) < 0.003 && same(qTrigger.cueBefore, mainCueRef, 0.002) && same(qTrigger.cueAfter, mainCueRef, 0.002), `target=${qTrigger.target.toFixed(4)} grid=${snap7.toFixed(4)} raw/stored=${qTrigger.stored.toFixed(4)} · main cue ${qTrigger.cueAfter.toFixed(3)}`)
  await sleep(200)
  check('7f2. The grid-synchronized trigger starts playback', (await snap()).playing)

  // Right-click clears a pad too; restore pad D at its grid position. Main cue stays untouched.
  await ev(() => window.__mata.dj.pauseDeck(0))
  await sleep(160)
  await hcPads.nth(3).click({ button: 'right' })
  await sleep(160)
  const afterRightDel = await snap()
  await ev((p) => window.__mata.dj.seekDeck(0, p), targetHc[3])
  await sleep(140)
  await hcPads.nth(3).click()
  await sleep(150)
  const restoredD = await snap()
  check('7g. Right-click clears a hot cue; clicking at the grid position re-saves it — main cue unchanged throughout', afterRightDel.hotCues[3] === null && restoredD.hotCues[3] !== null && same(restoredD.hotCues[3].pos, targetHc[3], 0.004) && restoredD.hotCues[3].label === 'D' && restoredD.hotCues.filter(Boolean).length === 8 && !restoredD.playing && restoredD.paused && same(afterRightDel.cuePoint, mainCueRef, 0.002) && same(restoredD.cuePoint, mainCueRef, 0.002), `D=${afterRightDel.hotCues[3]} → ${restoredD.hotCues[3]?.pos.toFixed(3)} · main cue ${restoredD.cuePoint.toFixed(3)}`)
  const hotCueSnapshot = restoredD.hotCues

  /* ============================================================ 8. Waveform & overview hot cue markers (canvas pixels) */
  const waveProbePos = offGridPos(16, gridA, 0.0)
  await ev((p) => window.__mata.dj.seekDeck(0, p), waveProbePos)
  await sleep(240)
  const markers = await ev(() => {
    const { dj } = window.__mata
    const d = dj.deckStore.decks[0]
    const hexToRgb = (hex) => {
      const h = hex.replace('#', '')
      return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)]
    }
    const near = (r, g, b, rgb, tol = 30) => Math.abs(r - rgb[0]) <= tol && Math.abs(g - rgb[1]) <= tol && Math.abs(b - rgb[2]) <= tol
    const wave = document.querySelector('.deck .wave-canvas')
    const ov = document.querySelector('.deck .ov-canvas')
    const pos = dj.engine.decks[0].currentPositionSec()
    const zoom = dj.systemStore.settings.waveformZoom || 1
    const visibleSec = 14 / zoom
    const ww = wave.width
    const wh = wave.height
    const dprW = ww / wave.clientWidth
    const pxPerSec = ww / visibleSec
    const wctx = wave.getContext('2d')
    const yTop = Math.floor(24 * dprW)
    const yH = Math.max(1, wh - yTop - Math.floor(8 * dprW))
    const waveCues = []
    for (const c of d.hotCues) {
      if (!c) continue
      const x = ww / 2 + (c.position - pos) * pxPerSec
      if (x < 10 || x > ww - 10) continue
      const rgb = hexToRgb(c.color)
      const x0 = Math.max(0, Math.floor(x - 3))
      const x1 = Math.min(ww - 1, Math.ceil(x + 3))
      const img = wctx.getImageData(x0, yTop, x1 - x0 + 1, yH).data
      let found = false
      for (let i = 0; i < img.length; i += 4) {
        if (img[i + 3] > 180 && near(img[i], img[i + 1], img[i + 2], rgb)) {
          found = true
          break
        }
      }
      waveCues.push({ label: c.label, x: Math.round(x), found })
    }
    const cueX = ww / 2 + (d.cuePoint - pos) * pxPerSec
    let waveMainCue = null
    if (cueX >= 14 && cueX <= ww - 14) {
      const img = wctx.getImageData(Math.floor(cueX - 14), 0, 28, Math.floor(16 * dprW)).data
      const rgb = hexToRgb('#ffd34d')
      let found = false
      for (let i = 0; i < img.length; i += 4) {
        if (img[i + 3] > 180 && near(img[i], img[i + 1], img[i + 2], rgb, 22)) {
          found = true
          break
        }
      }
      waveMainCue = found
    }
    const oww = ov.width
    const oh = ov.height
    const odpr = oww / ov.clientWidth
    const octx = ov.getContext('2d')
    const ovCues = []
    for (const c of d.hotCues) {
      if (!c) continue
      const x = (c.position / d.duration) * oww
      const rgb = hexToRgb(c.color)
      const x0 = Math.max(0, Math.floor(x - 6))
      const x1 = Math.min(oww - 1, Math.ceil(x + 6))
      const img = octx.getImageData(x0, 0, x1 - x0 + 1, Math.max(1, oh)).data
      let found = false
      for (let i = 0; i < img.length; i += 4) {
        if (img[i + 3] > 180 && near(img[i], img[i + 1], img[i + 2], rgb)) {
          found = true
          break
        }
      }
      ovCues.push({ label: c.label, found })
    }
    const ovCueX = (d.cuePoint / d.duration) * oww
    const ovX0 = Math.max(0, Math.floor(ovCueX - 4))
    const ovX1 = Math.min(oww, Math.ceil(ovCueX + 4))
    const ovTopImg = octx.getImageData(ovX0, 0, Math.max(1, ovX1 - ovX0), oh).data
    const mainRgb = hexToRgb('#ffd34d')
    let ovMainCue = false
    for (let i = 0; i < ovTopImg.length; i += 4) {
      if (ovTopImg[i + 3] > 180 && near(ovTopImg[i], ovTopImg[i + 1], ovTopImg[i + 2], mainRgb, 22)) {
        ovMainCue = true
        break
      }
    }
    return { pos, waveCues, waveMainCue, ovCues, ovMainCue, ww, wh }
  })
  const visibleLabels = markers.waveCues.map((c) => c.label).join('')
  check('8a. Hot cue markers are drawn directly on the scrolling waveform with their individual colours', markers.waveCues.length >= 4 && markers.waveCues.every((c) => c.found), `visible cues ${visibleLabels} (${markers.waveCues.filter((c) => c.found).length}/${markers.waveCues.length} found)`)
  check('8b. The main cue marker is drawn on the waveform', markers.waveMainCue === true, `main cue marker found=${markers.waveMainCue}`)
  check('8c. All eight hot cue markers and the main cue are drawn on the track overview strip', markers.ovCues.length === 8 && markers.ovCues.every((c) => c.found) && markers.ovMainCue === true, `overview ${markers.ovCues.map((c) => `${c.label}:${c.found ? '✓' : '✗'}`).join(' ')}`)

  // Overview strip regression: it must span the deck width and support click-to-seek across the whole track.
  const ovBox = await deckA.locator('.ov-canvas').boundingBox()
  const ovWrapW = await ev(() => Math.round(document.querySelector('.deck .ov-wrap')?.getBoundingClientRect().width ?? 0))
  const durA = (await snap()).duration
  await page.mouse.click(ovBox.x + ovBox.width * 0.2, ovBox.y + ovBox.height / 2)
  await sleep(210)
  const ovLow = await snap()
  await page.mouse.click(ovBox.x + ovBox.width * 0.8, ovBox.y + ovBox.height / 2)
  await sleep(210)
  const ovHigh = await snap()
  check('8d. Overview strip spans the deck width and click-to-seek works across the track', ovWrapW > 150 && Math.abs(ovLow.pos - durA * 0.2) < 0.6 && Math.abs(ovHigh.pos - durA * 0.8) < 0.6 && ovHigh.pos > ovLow.pos + durA * 0.4 && !ovHigh.playing && ovHigh.paused, `overview ${ovWrapW}px · 20% → ${ovLow.pos.toFixed(2)} s · 80% → ${ovHigh.pos.toFixed(2)} s (duration ${durA.toFixed(1)} s)`)

  /* ============================================================ 9. CUE ↔ HOT CUE independence */
  // 9A: modifying the main cue (SET CUE / Shift+C) never affects any hot cue.
  const hotBeforeMainChange = (await snap()).hotCues
  // Pick a grid position at least ~1.2 s away from the current main cue so the move is unambiguous.
  const newMainCandidates = [28, 20, 12, 32].map((k) => offGridPos(k, gridA, 0.36))
  const rawNewMain1 = newMainCandidates.find((p) => Math.abs(snapToGrid(p, gridA) - mainCueRef) > 1.2) ?? newMainCandidates[0]
  const snapNewMain1 = snapToGrid(rawNewMain1, gridA)
  await ev((p) => window.__mata.dj.seekDeck(0, p), rawNewMain1)
  await sleep(150)
  await setCueBtn.click()
  await sleep(150)
  const mainChanged1 = await snap()
  check('9a. Changing the main cue with SET CUE never modifies, moves or deletes any hot cue', same(mainChanged1.cuePoint, snapNewMain1, 0.004) && Math.abs(mainChanged1.cuePoint - mainCueRef) > 0.5 && hotArraysEqual(mainChanged1.hotCues, hotBeforeMainChange) && !mainChanged1.playing && mainChanged1.paused, `main cue ${mainCueRef.toFixed(3)} → ${mainChanged1.cuePoint.toFixed(3)} · ${mainChanged1.hotCues.filter(Boolean).length}/8 hot cues identical`)

  await ev(() => window.__mata.dj.toggleQuantize(0)) // Quantize OFF
  await sleep(70)
  const rawNewMain2 = offGridPos(29, gridA, 0.13)
  await ev((p) => window.__mata.dj.seekDeck(0, p), rawNewMain2)
  await sleep(150)
  await page.keyboard.down('Shift')
  await page.keyboard.press('KeyC')
  await page.keyboard.up('Shift')
  await sleep(150)
  const mainChanged2 = await snap()
  check('9a2. Changing the main cue with Shift+C (Quantize OFF, exact) leaves every hot cue untouched', Math.abs(mainChanged2.cuePoint - rawNewMain2) < 0.003 && hotArraysEqual(mainChanged2.hotCues, hotBeforeMainChange) && !mainChanged2.playing && mainChanged2.paused, `main cue=${mainChanged2.cuePoint.toFixed(4)} · ${mainChanged2.hotCues.filter(Boolean).length}/8 hot cues identical`)
  await ev(() => {
    const { dj } = window.__mata
    if (!dj.deckStore.decks[0].quantize) dj.toggleQuantize(0)
  })
  await sleep(70)
  const mainCueFinal = (await snap()).cuePoint

  // 9B: trigger a hot cue while playing, then press main CUE → returns to the original main cue and pauses.
  await playBtn.click() // play from the parked paused position (new main cue is off-grid; not synced)
  await sleep(380)
  const playingBeforeHot = await snap()
  const targetB = snapToGrid(hotCueSnapshot[1].pos, gridA)
  await hcPads.nth(1).click()
  await sleep(160)
  const afterHotPlaying = await snap()
  check('9b. Triggering a hot cue during playback jumps there and keeps playing without touching the main cue or other hot cues', playingBeforeHot.playing && afterHotPlaying.playing && afterHotPlaying.flags.mode === 'playing' && afterHotPlaying.pos >= targetB - 0.03 && afterHotPlaying.pos <= targetB + 0.55 && afterHotPlaying.pos < playingBeforeHot.pos - 0.3 && same(afterHotPlaying.cuePoint, mainCueFinal, 0.002) && hotArraysEqual(afterHotPlaying.hotCues, hotCueSnapshot), `was ${playingBeforeHot.pos.toFixed(2)} → hot cue B ${targetB.toFixed(2)} (pos ${afterHotPlaying.pos.toFixed(2)}) · main cue ${afterHotPlaying.cuePoint.toFixed(3)}`)
  await cueBtn.click() // main CUE during that playback
  await sleep(170)
  const afterMainCue1 = await snap()
  check('9c. After triggering a hot cue, main CUE pauses playback and returns to the original main cue point', !afterMainCue1.playing && afterMainCue1.paused && afterMainCue1.flags.mode === 'paused' && Math.abs(afterMainCue1.pos - mainCueFinal) < 0.04 && same(afterMainCue1.cuePoint, mainCueFinal, 0.002) && hotArraysEqual(afterMainCue1.hotCues, hotCueSnapshot) && !afterMainCue1.storeLoop && !afterMainCue1.wl.loopActive, `hot cue B ${afterHotPlaying.pos.toFixed(2)} → CUE → pos ${afterMainCue1.pos.toFixed(3)} (main cue ${mainCueFinal.toFixed(3)}), paused=${afterMainCue1.paused}`)
  await sleep(260)
  const afterMainCue1b = await snap()
  check('9d. Releasing main CUE after that return keeps the deck paused at the main cue and preserves all hot cues', !afterMainCue1b.playing && afterMainCue1b.paused && Math.abs(afterMainCue1b.pos - afterMainCue1.pos) < 0.012 && same(afterMainCue1b.cuePoint, mainCueFinal, 0.002) && hotArraysEqual(afterMainCue1b.hotCues, hotCueSnapshot), `pos ${afterMainCue1.pos.toFixed(3)} → ${afterMainCue1b.pos.toFixed(3)}`)

  // 9d2/9d3: the classic CUE conflict — trigger a hot cue from paused, pause at the hot cue, press main CUE while paused.
  await hcPads.nth(2).click() // hot cue C from paused at main cue → starts playing at C
  await sleep(220)
  const hotCPlaying = await snap()
  await playBtn.click() // pause near the hot cue
  await sleep(200)
  const pausedAtHotCue = await snap()
  const targetC = snapToGrid(hotCueSnapshot[2].pos, gridA)
  check('9d2. Hot cue C triggered from paused starts playing there; pausing at the hot cue leaves the main cue untouched', hotCPlaying.playing && hotCPlaying.pos >= targetC - 0.03 && hotCPlaying.pos <= targetC + 0.55 && same(hotCPlaying.cuePoint, mainCueFinal, 0.002) && pausedAtHotCue.paused && !pausedAtHotCue.playing && Math.abs(pausedAtHotCue.pos - mainCueFinal) > 1 && same(pausedAtHotCue.cuePoint, mainCueFinal, 0.002) && hotArraysEqual(pausedAtHotCue.hotCues, hotCueSnapshot) && pausedAtHotCue.flags.fromHotCue === true, `C target ${targetC.toFixed(2)} → paused@${pausedAtHotCue.pos.toFixed(2)} · main cue stays ${pausedAtHotCue.cuePoint.toFixed(3)}`)
  await cueBtn.click() // main CUE while paused at the hot-cue position: must return to the ORIGINAL main cue, not overwrite it
  await sleep(260)
  const afterHotCuePausedCUE = await snap()
  check('9d3. After a hot cue, pressing main CUE while paused at the hot-cue position returns to the original main cue and pauses there without overwriting it', !afterHotCuePausedCUE.playing && afterHotCuePausedCUE.paused && afterHotCuePausedCUE.flags.mode === 'paused' && Math.abs(afterHotCuePausedCUE.pos - mainCueFinal) < 0.04 && same(afterHotCuePausedCUE.cuePoint, mainCueFinal, 0.002) && hotArraysEqual(afterHotCuePausedCUE.hotCues, hotCueSnapshot) && afterHotCuePausedCUE.flags.fromHotCue === false, `pos ${pausedAtHotCue.pos.toFixed(2)} → CUE → ${afterHotCuePausedCUE.pos.toFixed(3)} (main cue ${mainCueFinal.toFixed(3)}, unchanged=${afterHotCuePausedCUE.cuePoint.toFixed(3)})`)

  // 9C: For EVERY hot cue A–H: triggering from paused starts playback at that hot cue; pressing main CUE
  // always returns playback to the original main cue and pauses there; no hot cue or main cue changes.
  const cueAfterEachHot = await ev(async () => {
    const { dj } = window.__mata
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
    dj.pauseDeck(0)
    await sleep(140)
    const main = dj.deckStore.decks[0].cuePoint
    const cues0 = dj.deckStore.decks[0].hotCues.map((c) => (c ? { pos: c.position, color: c.color, label: c.label } : null))
    const rows = []
    for (let pad = 0; pad < 8; pad++) {
      const cueBefore = dj.deckStore.decks[0].cuePoint
      const triggerTarget = dj.deckStore.decks[0].hotCues[pad] ? dj.deckStore.decks[0].hotCues[pad].position : null
      dj.hotCuePress(0, pad, false, true)
      await sleep(95)
      dj.hotCueRelease(0, pad)
      const dHot = dj.deckStore.decks[0]
      const tHot = dj.engine.telemetry[0]
      const afterHot = {
        playing: dHot.playing,
        mode: dj.transport[0].mode,
        pos: tHot.positionSec,
        cue: dHot.cuePoint,
        cueBefore,
        triggerTarget,
      }
      dj.cuePress(0) // main CUE during the hot cue playback
      await sleep(95)
      dj.cueRelease(0)
      await sleep(110)
      const dCue = dj.deckStore.decks[0]
      const tCue = dj.engine.telemetry[0]
      rows.push({
        pad,
        afterHot,
        playing: dCue.playing,
        paused: dCue.paused,
        mode: dj.transport[0].mode,
        pos: tCue.positionSec,
        cue: dCue.cuePoint,
      })
    }
    const cues1 = dj.deckStore.decks[0].hotCues.map((c) => (c ? { pos: c.position, color: c.color, label: c.label } : null))
    return { main, rows, cues0, cues1, quantize: dj.deckStore.decks[0].quantize, grid: { firstBeat: dj.deckStore.decks[0].grid.firstBeat, bpm: dj.deckStore.decks[0].grid.bpm } }
  })
  const gridCue = cueAfterEachHot.grid
  const hotStarts = cueAfterEachHot.rows.every((r) => {
    const expected = snapToGrid(r.afterHot.triggerTarget, gridCue)
    return r.afterHot.playing && r.afterHot.mode === 'playing' && r.afterHot.pos >= expected - 0.05 && r.afterHot.pos <= expected + 0.55 && same(r.afterHot.cue, cueAfterEachHot.main, 0.002)
  })
  check('9e. Triggering ANY of the eight hot cues A–H from paused starts playback at that hot cue without changing the main cue', hotStarts && cueAfterEachHot.rows.length === 8 && cueAfterEachHot.quantize === true, cueAfterEachHot.rows.map((r) => `${HOT_CUE_LABELS[r.pad]}@${r.afterHot.pos.toFixed(2)}`).join(' '))
  const allReturn = cueAfterEachHot.rows.every((r) => !r.playing && r.paused && r.mode === 'paused' && Math.abs(r.pos - cueAfterEachHot.main) < 0.04 && same(r.cue, cueAfterEachHot.main, 0.002))
  check('9f. After triggering ANY hot cue, pressing main CUE always returns playback to the original main cue and pauses there', allReturn && hotArraysEqual(cueAfterEachHot.cues0, hotCueSnapshot) && hotArraysEqual(cueAfterEachHot.cues1, hotCueSnapshot), cueAfterEachHot.rows.map((r) => `${HOT_CUE_LABELS[r.pad]}→${r.pos.toFixed(2)}`).join(' ') + ` · main cue ${cueAfterEachHot.main.toFixed(3)} · hot cues identical`)

  /* ============================================================ 10. Beat Sync + independent decks */
  await playBtn.click() // deck A playing again as sync leader
  await sleep(350)
  await ev((id) => window.__mata.dj.loadTrackToDeck(id, 1), ids.b)
  await waitFn(() => window.__mata.dj.deckStore.decks[1].loaded === true && window.__mata.dj.deckStore.decks[1].loading === false, undefined, 30000)
  await sleep(300)

  const aHotBeforeB = (await snap(0)).hotCues
  await ev(() => window.__mata.dj.seekDeck(1, 5.0))
  await sleep(140)
  await hwNote([0x99, 0x00, 0x7f])
  await hwNote([0x99, 0x00, 0x00])
  await sleep(160)
  const bSnapAfterHc = await snap(1)
  const aSnapAfterB = await snap(0)
  check('10a. Hot cues operate independently per deck (deck B pad A does not affect deck A hot cues or either main cue)', bSnapAfterHc.hotCues[0] !== null && bSnapAfterHc.hotCues[0].label === 'A' && hotArraysEqual(aSnapAfterB.hotCues, aHotBeforeB) && same(aSnapAfterB.cuePoint, mainCueFinal, 0.002) && bSnapAfterHc.cuePoint === 0, `B A@${bSnapAfterHc.hotCues[0]?.pos.toFixed(2)} · A cues unchanged, A main cue ${aSnapAfterB.cuePoint.toFixed(3)}, B main cue ${bSnapAfterHc.cuePoint}`)
  await hwNote([0x9a, 0x00, 0x7f])
  await hwNote([0x9a, 0x00, 0x00])
  await sleep(140)

  await hwNote([0x91, 11, 0x7f])
  await hwNote([0x91, 11, 0x00]) // deck B PLAY
  await sleep(500)
  await hwNote([0x91, 88, 0x7f])
  await hwNote([0x91, 88, 0x00]) // deck B BEAT SYNC (leader = playing deck A)
  await sleep(1400)
  const syncOn = await snap(1)
  check('10b. Deck B is Beat-Synced to deck A', syncOn.sync === true && syncOn.syncLeader === 0 && syncOn.playing && syncOn.cuePoint === 0, `pitch=${syncOn.pitch.toFixed(3)}% leader=${syncOn.syncLeader}`)

  await hwNote([0x91, 11, 0x7f])
  await hwNote([0x91, 11, 0x00]) // pause B
  await sleep(230)
  const bPaused = await snap(1)
  await hwNote([0x91, 11, 0x7f])
  await hwNote([0x91, 11, 0x00]) // play B
  await sleep(90)
  const bResume0 = await snap(1)
  await sleep(300)
  const bResume1 = await snap(1)
  check('10c. Synced deck: Pause → Play resumes from the paused position (not the cue), still synced', bPaused.paused && bPaused.pos > 0.8 && bResume0.playing && bResume1.playing && bResume1.pos > bResume0.pos && bResume0.pos > 0.35 && bPaused.sync && bResume1.sync, `paused@${bPaused.pos.toFixed(2)} → resumed ${bResume0.pos.toFixed(2)} → ${bResume1.pos.toFixed(2)} (cue ${bPaused.cuePoint})`)

  await sleep(180)
  await hwNote([0x91, 12, 0x7f])
  await sleep(50)
  await hwNote([0x91, 12, 0x00]) // CUE B
  await sleep(300)
  const bCued = await snap(1)
  check('10d. Synced deck: CUE during playback pauses playback and returns to the saved cue (loop untouched)', !bCued.playing && bCued.paused && bCued.flags.mode === 'paused' && Math.abs(bCued.pos - bCued.cuePoint) < 0.04 && !bCued.storeLoop && !bCued.wl.loopActive, `pos=${bCued.pos.toFixed(3)} cue=${bCued.cuePoint.toFixed(3)} paused=${bCued.paused}`)

  await hwNote([0x91, 11, 0x7f])
  await hwNote([0x91, 11, 0x00]) // Play B after CUE
  await sleep(120)
  const bStart = await snap(1)
  await sleep(1700)
  const bLater = await snap(1)
  const bpmA = await ev(() => window.__mata.dj.effectiveBpmOf(0))
  const bpmB = await ev(() => window.__mata.dj.effectiveBpmOf(1))
  const phase = await ev(() => {
    const { dj } = window.__mata
    const a = dj.deckStore.decks[0]
    const b = dj.deckStore.decks[1]
    const ta = dj.engine.telemetry[0]
    const tb = dj.engine.telemetry[1]
    let err = ((ta.positionSec - a.grid.firstBeat) / (60 / a.bpm) - (tb.positionSec - b.grid.firstBeat) / (60 / b.bpm)) % 1
    if (err > 0.5) err -= 1
    if (err < -0.5) err += 1
    return err
  })
  const beatA = 60 / bpmA
  check('10e. Synced deck: Play after CUE starts from the cue (within one sync-aligned beat) and advances', bStart.playing && bStart.pos >= 0 && bStart.pos < beatA + 0.35 && bLater.pos > bStart.pos + 1.0 && bLater.playing && !bLater.storeLoop, `start=${bStart.pos.toFixed(3)} s → ${bLater.pos.toFixed(2)} s (beat ${beatA.toFixed(2)} s)`)
  // effectiveBpmOf includes the PLL sync trim (allowed up to ±1.2 % ≈ ±1.54 BPM at 128 BPM); phase must stay locked.
  check('10f. Synced playback stays tempo-locked after Cue → Play (BPM within PLL trim + phase locked)', Math.abs(bpmA - bpmB) < 1.6 && Math.abs(phase) < 0.12, `A=${bpmA.toFixed(2)} BPM · B=${bpmB.toFixed(2)} BPM (PLL trim within ±1.2%) · phase err=${phase.toFixed(3)} beats`)

  await hwNote([0x91, 11, 0x7f]); await hwNote([0x91, 11, 0x00])
  await hwNote([0x90, 11, 0x7f]); await hwNote([0x90, 11, 0x00])
  await sleep(240)

  /* ============================================================ 11. Persistence — unload/reload and full page reload */
  await sleep(350)
  const finalA = await snap(0)
  const libA = await ev((id) => {
    const t = window.__mata.dj.libraryStore.trackById(id)
    return { cuePoint: t?.cuePoint, hotCues: (t?.hotCues ?? []).map((c) => (c ? { pos: c.position, color: c.color, label: c.label } : null)) }
  }, ids.a)
  check('11a. Main cue and all 8 hot cues are saved to the track record in the library (and IndexedDB)', same(libA.cuePoint, finalA.cuePoint, 0.002) && same(finalA.cuePoint, mainCueFinal, 0.002) && hotArraysEqual(libA.hotCues, finalA.hotCues) && hotArraysEqual(finalA.hotCues, hotCueSnapshot) && libA.hotCues.every(Boolean), `cue=${Number(libA.cuePoint).toFixed(3)} hotCues=${libA.hotCues.filter(Boolean).length}/8`)

  await ev(() => window.__mata.dj.unloadDeck(0))
  await sleep(180)
  await ev((id) => window.__mata.dj.loadTrackToDeck(id, 0), ids.a)
  await waitFn(() => window.__mata.dj.deckStore.decks[0].loaded === true && window.__mata.dj.deckStore.decks[0].loading === false, undefined, 30000)
  await sleep(380)
  const reloadedA = await snap(0)
  check('11b. Reloading the track restores the main cue point and all 8 hot cues (positions, colours, labels) and parks at the main cue', hotArraysEqual(reloadedA.hotCues, finalA.hotCues) && same(reloadedA.cuePoint, finalA.cuePoint, 0.002) && !reloadedA.playing && !reloadedA.paused && Math.abs(reloadedA.interpPos - finalA.cuePoint) < 0.04, `cue=${reloadedA.cuePoint.toFixed(3)} park=${reloadedA.interpPos.toFixed(3)} cues=${reloadedA.hotCues.filter(Boolean).length}/8`)

  // Full page reload: library records come back from IndexedDB.
  await page.reload({ waitUntil: 'load' })
  await waitFn(() => window.__mata?.dj?.libraryStore?.tracks?.length >= 2, undefined, 30000)
  await sleep(300)
  const persistedReload = await ev(() => {
    const t = window.__mata.dj.libraryStore.tracks.find((x) => x.fileName.startsWith('Neon'))
    return {
      cuePoint: t?.cuePoint,
      hotCues: (t?.hotCues ?? []).map((c) => (c ? { pos: c.position, color: c.color, label: c.label } : null)),
      analysisStatus: t?.analysisStatus,
    }
  })
  check('11c. After a full page reload, the saved main cue and all 8 hot cues are restored from IndexedDB', same(persistedReload.cuePoint, finalA.cuePoint, 0.002) && hotArraysEqual(persistedReload.hotCues, finalA.hotCues) && persistedReload.hotCues.every(Boolean), `cue=${Number(persistedReload.cuePoint).toFixed(3)} cues=${persistedReload.hotCues.filter(Boolean).length}/8 status=${persistedReload.analysisStatus}`)

  // Load the track again after the full page reload: waveform analysis must still be intact and the cues visible.
  await page.keyboard.press('Escape') // user gesture → resume the audio context after reload
  await sleep(350)
  await ev((id) => window.__mata.dj.loadTrackToDeck(id, 0), ids.a)
  await waitFn(() => window.__mata.dj.deckStore.decks[0].loaded === true && window.__mata.dj.deckStore.decks[0].loading === false, undefined, 30000)
  await sleep(600)
  const afterPageReloadLoad = await ev(() => {
    const { dj } = window.__mata
    const d = dj.deckStore.decks[0]
    const wave = document.querySelector('.deck .wave-canvas')
    const wd = wave.getContext('2d').getImageData(0, 0, wave.width, wave.height).data
    let bright = 0
    for (let i = 0; i < wd.length; i += 4) if (wd[i] + wd[i + 1] + wd[i + 2] > 180) bright++
    return {
      loaded: d.loaded,
      playing: d.playing,
      cuePoint: d.cuePoint,
      parked: dj.engine.decks[0].currentPositionSec(),
      hotCues: d.hotCues.map((c) => (c ? { pos: c.position, color: c.color, label: c.label } : null)),
      waveIsView: ArrayBuffer.isView(d.analysis?.waveform?.low),
      waveLen: d.analysis?.waveform?.low?.length ?? 0,
      overviewIsView: ArrayBuffer.isView(d.analysis?.overview?.low),
      bright,
      pads: Array.from(document.querySelector('.deck')?.querySelectorAll('.cue-row .hc') ?? []).filter((b) => b.classList.contains('filled')).length,
    }
  })
  check('11d. After a full page reload and loading the track, waveform analysis is intact (typed peaks), the waveform renders and all 8 hot cues + main cue are restored', afterPageReloadLoad.loaded && afterPageReloadLoad.waveIsView && afterPageReloadLoad.waveLen > 100 && afterPageReloadLoad.overviewIsView && afterPageReloadLoad.bright > 300 && afterPageReloadLoad.pads === 8 && hotArraysEqual(afterPageReloadLoad.hotCues, finalA.hotCues) && same(afterPageReloadLoad.cuePoint, finalA.cuePoint, 0.002) && !afterPageReloadLoad.playing && Math.abs(afterPageReloadLoad.parked - finalA.cuePoint) < 0.04, `waveView=${afterPageReloadLoad.waveIsView} len=${afterPageReloadLoad.waveLen} brightPx=${afterPageReloadLoad.bright} pads=${afterPageReloadLoad.pads}/8 cue=${Number(afterPageReloadLoad.cuePoint).toFixed(3)} park=${afterPageReloadLoad.parked.toFixed(3)}`)

  /* ------------------------------------------------------------ final */
  check('no console errors or page errors during the Cue / Hot Cue regression run', consoleErrors.length === 0, consoleErrors.slice(0, 4).join(' | '))
} catch (err) {
  console.error('CUE REGRESSION RUN ERROR:', err)
  check('cue regression e2e completed without unexpected exception', false, String(err))
  try {
    await page.screenshot({ path: '/tmp/opencode/shots/cue-regression-error.png' })
  } catch { /* ignore */ }
} finally {
  await browser.close()
}

const failed = results.filter((r) => !r.ok)
console.log(`\nCue/Hot Cue regression: ${results.length - failed.length}/${results.length} checks passed`)
if (failed.length) {
  console.log('FAILED CHECKS:')
  for (const f of failed) console.log(' -', f.name, f.detail)
  process.exitCode = 1
}
