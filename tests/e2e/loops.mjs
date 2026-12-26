// MATA Sound — Manual Loop / Auto 4-Beat Loop interaction suite (real browser + real AudioWorklets).
//
// Verifies:
//  - short IN press: marks only the pending loop-IN point, playback continues, NO loop is activated;
//    OUT closes the manual loop and the audio engine loops between IN and OUT;
//  - long IN press (3000 ms): automatic 4-beat loop from the initial press position, exactly four
//    beats at the deck beat-grid BPM, auto-starts playback, clears pending manual IN, triggers once;
//  - IN/OUT blink together (shared CSS animation) only while an automatic 4-beat loop is active,
//    and stop immediately on exit; manual loops use a static active visual state;
//  - RELOOP/EXIT exits without jumping and re-uses the stored loop; RELOOP of an auto loop restores
//    the auto-loop state, RELOOP of a manual loop stays manual;
//  - Quantize ON snaps the auto-loop start to the beat grid, OFF keeps the exact captured position;
//  - each deck owns its loop state; pointercancel, lostpointercapture, deck switching, rapid presses
//    and keyboard activation keep gestures and timers clean;
//  - hardware MIDI IN/4 BEAT (note 16, with note-20 companion) uses the same short-press / 3 s hold
//    gesture; OUT without IN is rejected; BPM change, pause/resume, decks C/D and RELOOP/EXIT are checked.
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
const offGridPos = (beat, grid, frac = 0.37) => grid.firstBeat + (beat + frac) * (60 / grid.bpm)
const gridDistance = (pos, grid) => Math.abs(pos - snapToGrid(pos, grid))
const same = (a, b, eps = 1e-4) => Math.abs(a - b) <= eps
const monotonic = (arr, eps = 0.008) => arr.every((v, i) => i === 0 || v > arr[i - 1] + eps)

const browser = await chromium.launch({
  executablePath: EXE,
  headless: true,
  args: ['--autoplay-policy=no-user-gesture-required', '--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--no-sandbox'],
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
    return {
      loaded: st.loaded,
      playing: st.playing,
      paused: st.paused,
      ended: st.ended,
      pos: tel.positionSec,
      interpPos: dj.engine.decks[d].currentPositionSec(),
      duration: st.duration,
      bpm: st.bpm,
      pitch: st.pitch,
      tempoRate: tel.tempoRate,
      grid: st.grid ? { firstBeat: st.grid.firstBeat, bpm: st.grid.bpm } : null,
      quantize: st.quantize,
      loop: { ...st.loop },
      wl: { playing: tel.playing, loopActive: tel.loopActive, loopStartSec: tel.loopStartSec, loopEndSec: tel.loopEndSec },
      cuePoint: st.cuePoint,
      hotCues: st.hotCues.map((c) => (c ? { pos: c.position, label: c.label } : null)),
    }
  }, deck)

const loopUi = (deck = 0) =>
  ev((d) => {
    const root = document.querySelectorAll('.deck')[d]
    const row = root.querySelector('.loop-row')
    const inBtn = row.querySelector('.lb.in')
    const outBtn = row.querySelector('.lb.out')
    const autoBtn = row.querySelector('.lb.auto')
    const style = (el) => {
      const cs = getComputedStyle(el)
      return {
        animationName: cs.animationName,
        animationDuration: cs.animationDuration,
        animationIterationCount: cs.animationIterationCount,
        animationPlayState: cs.animationPlayState,
      }
    }
    const anim = (el) => {
      const a = el.getAnimations?.()[0]
      return a ? { currentTime: a.currentTime, startTime: a.startTime, playState: a.playState } : null
    }
    return {
      rowClass: row.className,
      dataState: row.getAttribute('data-loop-state'),
      loopInfo: root.querySelector('.loop-info')?.textContent ?? '',
      inClass: inBtn.className,
      outClass: outBtn.className,
      autoClass: autoBtn.className,
      inDisabled: inBtn.disabled,
      outDisabled: outBtn.disabled,
      outAvailable: !outBtn.disabled,
      inAriaPressed: inBtn.getAttribute('aria-pressed'),
      inStyle: style(inBtn),
      outStyle: style(outBtn),
      inAnim: anim(inBtn),
      outAnim: anim(outBtn),
    }
  }, deck)

const blinkOn = (ui) => {
  const a = ui.inStyle
  const b = ui.outStyle
  return (
    ui.rowClass.includes('loop-active') &&
    ui.inClass.includes('blink') &&
    ui.outClass.includes('blink') &&
    a.animationName === b.animationName &&
    a.animationName === 'led-blink' &&
    a.animationDuration === b.animationDuration &&
    a.animationIterationCount === 'infinite' &&
    b.animationIterationCount === 'infinite' &&
    a.animationPlayState === 'running' &&
    b.animationPlayState === 'running' &&
    Math.abs(Number(ui.inAnim?.currentTime ?? -1e9) - Number(ui.outAnim?.currentTime ?? 1e9)) < 40
  )
}
const blinkOff = (ui) => {
  const a = ui.inStyle
  const b = ui.outStyle
  return (
    !ui.rowClass.includes('loop-active') &&
    !ui.rowClass.includes('auto-loop-active') &&
    !ui.inClass.includes('blink') &&
    !ui.outClass.includes('blink') &&
    a.animationName === 'none' &&
    b.animationName === 'none'
  )
}
const seekDeck = (deck, pos) => ev(([d, p]) => window.__mata.dj.seekDeck(d, p), [deck, pos])
const ensurePlaying = async (deck, btn) => {
  const s = await snap(deck)
  if (!s.playing) {
    await btn.click()
    await sleep(200)
  }
}
const samplePositions = async (deck, count, gapMs) => {
  const out = []
  for (let i = 0; i < count; i++) {
    await sleep(gapMs)
    out.push((await snap(deck)).interpPos)
  }
  return out
}
const anyWrap = (positions, minDrop = 0.12) => positions.some((p, i) => i > 0 && p < positions[i - 1] - minDrop)

try {
  /* ------------------------------------------------------------ setup */
  await page.goto(URL, { waitUntil: 'load' })
  await waitFn(() => window.__mata?.dj?.systemStore.booted === true, undefined, 20000)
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
  const deckB = page.locator('.deck').nth(1)
  const playA = deckA.locator('.t-btn.play')
  const playB = deckB.locator('.t-btn.play')
  const inA = deckA.locator('.loop-row .lb.in')
  const outA = deckA.locator('.loop-row .lb.out')
  const reloopA = deckA.locator('.loop-row .lb.reloop')
  const autoA = deckA.locator('.loop-row .lb.auto')
  const inB = deckB.locator('.loop-row .lb.in')
  const outB = deckB.locator('.loop-row .lb.out')
  const reloopB = deckB.locator('.loop-row .lb.reloop')
  const quantA = deckA.locator('.tg', { hasText: 'QUANT' })

  const s0 = await snap(0)
  const gridA = s0.grid
  const beatA = 60 / gridA.bpm
  check(
    'setup. track loaded with an analysed beat grid, Quantize ON, no loop yet, IN/OUT/RELOOP controls present',
    s0.loaded && !!gridA && gridA.bpm > 120 && s0.quantize === true && !s0.loop.active && s0.loop.pendingIn === null && s0.loop.auto === false,
    `grid ${gridA?.bpm?.toFixed(2)} BPM firstBeat ${gridA?.firstBeat?.toFixed(3)}`,
  )

  /* ============================================================ 1. Manual loop — short IN then OUT (Quantize ON) */
  await seekDeck(0, offGridPos(8, gridA, 0.37))
  await sleep(160)
  await ensurePlaying(0, playA)
  await sleep(220)
  const beforeIn = await snap(0)

  await inA.click() // real pointer click = short press
  await sleep(180)
  const pending = await snap(0)
  const pendingUi = await loopUi(0)
  const preCue = beforeIn.cuePoint
  const preHot = JSON.stringify(beforeIn.hotCues)
  check(
    'M1. short IN press records only the pending loop-IN point (quantized), playback continues and no loop is active',
    pending.playing && !pending.paused && pending.loop.pendingIn !== null && pending.loop.active === false && pending.loop.mode === 'manual-in' && pending.loop.auto === false && !pending.wl.loopActive && gridDistance(pending.loop.pendingIn, gridA) < 0.006 && pending.loop.pendingIn >= beforeIn.pos - beatA / 2 - 0.08 && pending.loop.pendingIn <= pending.pos + 0.08 && pending.pos > beforeIn.pos - 0.02 && pending.cuePoint === preCue && JSON.stringify(pending.hotCues) === preHot,
    `pending IN ${pending.loop.pendingIn?.toFixed(3)} s · mode ${pending.loop.mode} · playing ${pending.playing} · pos ${beforeIn.pos.toFixed(2)}→${pending.pos.toFixed(2)}`,
  )
  check(
    'M2. pending visual: IN shows the pending state, OUT stays available, no blinking animation is applied',
    pendingUi.dataState === 'pending-in' && pendingUi.inClass.includes('pending') && !pendingUi.inClass.includes('blink') && !pendingUi.outClass.includes('on') && pendingUi.outAvailable && pendingUi.loopInfo.includes('LOOP IN SET') && blinkOff(pendingUi),
    `state=${pendingUi.dataState} in="${pendingUi.inClass}" outAvailable=${pendingUi.outAvailable} label="${pendingUi.loopInfo}"`,
  )

  await sleep(720)
  const stillPending = await snap(0)
  const stillPendingUi = await loopUi(0)
  check(
    'M3. while IN is pending playback keeps running uninterrupted; no 2/4/8-beat loop is auto-created',
    stillPending.playing && !stillPending.loop.active && stillPending.loop.pendingIn === pending.loop.pendingIn && !stillPending.wl.loopActive && stillPending.pos > pending.pos + 0.4 && stillPending.loop.beats === 4 && blinkOff(stillPendingUi),
    `pending stays ${stillPending.loop.pendingIn.toFixed(3)} · pos ${pending.pos.toFixed(2)}→${stillPending.pos.toFixed(2)} · worklet loop=${stillPending.wl.loopActive}`,
  )

  const pendingInPoint = pending.loop.pendingIn
  await outA.click()
  await sleep(220)
  const manual = await snap(0)
  const manualUi = await loopUi(0)
  const manualLen = manual.loop.end - manual.loop.start
  check(
    'M4. OUT sets the loop-out point from the current position and activates the manual loop in store + audio worklet',
    manual.playing && manual.loop.active && manual.loop.pendingIn === null && manual.loop.mode === 'manual-out' && manual.loop.auto === false && same(manual.loop.start, pendingInPoint, 1e-6) && manual.loop.end > manual.loop.start + 0.1 && manual.wl.loopActive && same(manual.wl.loopStartSec, manual.loop.start, 0.002) && same(manual.wl.loopEndSec, manual.loop.end, 0.002) && gridDistance(manual.loop.end, gridA) < 0.006 && Math.abs(manual.loop.beats - manualLen / beatA) < 1e-6 && Math.abs(manualLen / beatA - Math.round(manualLen / beatA)) < 0.03,
    `loop [${manual.loop.start.toFixed(3)}, ${manual.loop.end.toFixed(3)}] · len ${manualLen.toFixed(3)} s = ${(manualLen / beatA).toFixed(3)} beats · worklet ${manual.wl.loopActive}`,
  )
  check(
    'M5. manual loop activates the synchronized IN/OUT LEDs (global blinking = ON convention) while remaining labelled manual (not auto)',
    manualUi.dataState === 'manual-active' && manualUi.inClass.includes('on') && !manualUi.inClass.includes('pending') && manualUi.inClass.includes('blink') && manualUi.outClass.includes('on') && manualUi.outClass.includes('blink') && blinkOn(manualUi) && !manualUi.rowClass.includes('auto-loop-active') && manualUi.loopInfo.startsWith('LOOP ') && !manualUi.loopInfo.startsWith('AUTO') && !manualUi.autoClass.includes('on'),
    `state=${manualUi.dataState} label="${manualUi.loopInfo}" anim=${manualUi.inStyle.animationName}/${manualUi.outStyle.animationName} in="${manualUi.inClass}" out="${manualUi.outClass}"`,
  )

  const manualSamples = await samplePositions(0, 13, 170)
  const manualWithin = manualSamples.every((p) => p >= manual.loop.start - 0.1 && p <= manual.loop.end + 0.1)
  check(
    'M6. audio engine enforces the manual loop boundaries and wraps playback between IN and OUT',
    manualWithin && anyWrap(manualSamples) && manualSamples.length === 13,
    `${manualSamples.map((x) => x.toFixed(2)).join(' → ')} in [${manual.loop.start.toFixed(2)}, ${manual.loop.end.toFixed(2)}]`,
  )

  // RELOOP/EXIT while active: stop looping, keep playing past the old loop-out, no jump.
  const manualOldEnd = manual.loop.end
  await reloopA.click()
  await sleep(160)
  const manualExit = await snap(0)
  const manualExitUi = await loopUi(0)
  check(
    'M7. RELOOP/EXIT deactivates the manual loop without discarding its bounds; no jump occurs and blinking stays off',
    !manualExit.loop.active && manualExit.loop.mode === 'none' && manualExit.loop.pendingIn === null && manualExit.loop.auto === false && same(manualExit.loop.start, manual.loop.start, 1e-6) && same(manualExit.loop.end, manual.loop.end, 1e-6) && !manualExit.wl.loopActive && manualExit.playing && manualExitUi.dataState === 'stored' && blinkOff(manualExitUi) && (manualExitUi.loopInfo.includes('RELOOP') || manualExitUi.loopInfo.startsWith('LOOP')),
    `active=${manualExit.loop.active} worklet=${manualExit.wl.loopActive} stored [${manualExit.loop.start.toFixed(2)}, ${manualExit.loop.end.toFixed(2)}]`,
  )
  const afterExitSamples = await samplePositions(0, 14, 160)
  const afterExit = await snap(0)
  check(
    'M8. after exiting the loop playback continues normally past the old loop-out point with no hidden loop',
    monotonic(afterExitSamples) && afterExitSamples[afterExitSamples.length - 1] > manualOldEnd + 0.1 && afterExit.playing && !afterExit.loop.active && !afterExit.wl.loopActive,
    `${afterExitSamples.map((x) => x.toFixed(2)).join(' → ')} (old end ${manualOldEnd.toFixed(2)})`,
  )

  await reloopA.click() // RELOOP inactive manual loop
  await sleep(220)
  const manualReloop = await snap(0)
  const manualReloopUi = await loopUi(0)
  check(
    'M9. RELOOP restores the previously defined manual loop (same bounds, manual identity, engine active, IN/OUT blinking again)',
    manualReloop.loop.active && manualReloop.loop.mode === 'manual-out' && manualReloop.loop.auto === false && same(manualReloop.loop.start, manual.loop.start, 1e-6) && same(manualReloop.loop.end, manual.loop.end, 1e-6) && manualReloop.wl.loopActive && manualReloop.playing && manualReloop.pos >= manualReloop.loop.start - 0.08 && manualReloop.pos <= manualReloop.loop.end + 0.08 && manualReloopUi.dataState === 'manual-active' && blinkOn(manualReloopUi),
    `reloop [${manualReloop.loop.start.toFixed(2)}, ${manualReloop.loop.end.toFixed(2)}] pos ${manualReloop.pos.toFixed(2)} worklet ${manualReloop.wl.loopActive} anim=${manualReloopUi.inStyle.animationName}/${manualReloopUi.outStyle.animationName}`,
  )
  await reloopA.click() // leave the manual loop exited before the auto-loop test
  await sleep(140)

  /* ============================================================ 2. Automatic 4-beat loop — hold IN for 3 s (Quantize ON) */
  await seekDeck(0, offGridPos(19, gridA, 0.2))
  await sleep(170)
  await ensurePlaying(0, playA)
  await sleep(220)
  const beforeHold = await snap(0)
  const inBox = await inA.boundingBox()
  await page.mouse.move(inBox.x + inBox.width / 2, inBox.y + inBox.height / 2)
  // Capture the exact playhead immediately before mouse-down (the pointer handler captures it on down;
  // boundingBox/mouse.move above may take variable time and push a beat-quantized press across a boundary).
  const pressPosition = await ev(() => window.__mata.dj.exactPosition(0))
  await page.mouse.down()

  await sleep(650)
  const holdingEarly = await snap(0)
  const holdingEarlyUi = await loopUi(0)
  check(
    'A1. pressing IN does not commit the manual IN point or activate anything before the threshold',
    holdingEarly.playing && !holdingEarly.loop.active && holdingEarly.loop.pendingIn === null && !holdingEarly.wl.loopActive && holdingEarlyUi.dataState === 'stored' && holdingEarlyUi.inClass.includes('holding') && !holdingEarlyUi.inClass.includes('blink') && blinkOff(holdingEarlyUi) && holdingEarly.pos > beforeHold.pos + 0.3,
    `held ${holdingEarlyUi.inClass} · loop active=${holdingEarly.loop.active} pending=${holdingEarly.loop.pendingIn} pos ${holdingEarly.pos.toFixed(2)}`,
  )

  await sleep(2650) // > 3000 ms total since mouse down
  const autoHeld = await snap(0)
  const autoHeldUi = await loopUi(0)
  const autoLen = autoHeld.loop.end - autoHeld.loop.start
  const expectedPressStart = snapToGrid(pressPosition, gridA)
  check(
    'A2. holding IN for 3 s activates an automatic 4-beat loop from the press position (grid-aligned), exactly four beats, auto-starts playback and clears pending manual state',
    autoHeld.playing && autoHeld.loop.active && autoHeld.loop.mode === 'auto' && autoHeld.loop.auto === true && autoHeld.loop.beats === 4 && autoHeld.loop.pendingIn === null && autoHeld.wl.loopActive && same(autoHeld.wl.loopStartSec, autoHeld.loop.start, 0.002) && same(autoHeld.wl.loopEndSec, autoHeld.loop.end, 0.002) && Math.abs(autoLen - 4 * beatA) < 0.004 && gridDistance(autoHeld.loop.start, gridA) < 0.006 && Math.abs(autoHeld.loop.start - expectedPressStart) < 0.06 && autoHeld.loop.end > autoHeld.loop.start + 1.5,
    `loop [${autoHeld.loop.start.toFixed(3)}, ${autoHeld.loop.end.toFixed(3)}] len ${autoLen.toFixed(4)} s (4 beats = ${(4 * beatA).toFixed(4)} s) press≈${expectedPressStart.toFixed(3)}`,
  )
  check(
    'A3. automatic loop starts with BOTH IN and OUT blinking via the same synchronized CSS animation',
    autoHeldUi.dataState === 'auto-active' && autoHeldUi.rowClass.includes('auto-loop-active') && autoHeldUi.loopInfo.startsWith('AUTO LOOP 4') && autoHeldUi.inClass.includes('on') && autoHeldUi.outClass.includes('on') && autoHeldUi.autoClass.includes('on') && blinkOn(autoHeldUi) && autoHeldUi.inAnim !== null && autoHeldUi.outAnim !== null,
    `state=${autoHeldUi.dataState} label="${autoHeldUi.loopInfo}" anim=${autoHeldUi.inStyle.animationName}/${autoHeldUi.outStyle.animationName} dur=${autoHeldUi.inStyle.animationDuration} times=${autoHeldUi.inAnim?.currentTime}/${autoHeldUi.outAnim?.currentTime}`,
  )

  await sleep(550) // still held, well past 3 s
  const autoHeldLong = await snap(0)
  check(
    'A4. holding longer than 3 s keeps the same loop active and never retriggers/creates multiple loops',
    autoHeldLong.loop.active && same(autoHeldLong.loop.start, autoHeld.loop.start, 1e-6) && same(autoHeldLong.loop.end, autoHeld.loop.end, 1e-6) && autoHeldLong.loop.beats === 4 && autoHeldLong.loop.pendingIn === null && autoHeldLong.wl.loopActive,
    `bounds unchanged [${autoHeldLong.loop.start.toFixed(3)}, ${autoHeldLong.loop.end.toFixed(3)}]`,
  )

  await page.mouse.up()
  await sleep(260)
  const autoReleased = await snap(0)
  const autoReleasedUi = await loopUi(0)
  check(
    'A5. releasing IN after the automatic loop started does NOT cancel it; loop and synchronized blink remain active',
    autoReleased.playing && autoReleased.loop.active && autoReleased.loop.mode === 'auto' && autoReleased.loop.auto === true && same(autoReleased.loop.start, autoHeld.loop.start, 1e-6) && same(autoReleased.loop.end, autoHeld.loop.end, 1e-6) && autoReleased.wl.loopActive && blinkOn(autoReleasedUi) && !autoReleasedUi.inClass.includes('holding'),
    `active=${autoReleased.loop.active} worklet=${autoReleased.wl.loopActive} in="${autoReleasedUi.inClass}"`,
  )

  const autoSamples = await samplePositions(0, 15, 170)
  const autoWithin = autoSamples.every((p) => p >= autoReleased.loop.start - 0.1 && p <= autoReleased.loop.end + 0.1)
  check(
    'A6. the automatic loop is four beats (not two) and the audio engine repeatedly wraps inside the loop bounds',
    autoWithin && anyWrap(autoSamples) && Math.abs(autoReleased.loop.end - autoReleased.loop.start - 4 * beatA) < 0.004 && Math.abs(autoReleased.loop.end - autoReleased.loop.start - 2 * beatA) > 0.5,
    `${autoSamples.map((x) => x.toFixed(2)).join(' → ')} in [${autoReleased.loop.start.toFixed(2)}, ${autoReleased.loop.end.toFixed(2)}] (2-beat would be ${(2 * beatA).toFixed(3)} s)`,
  )

  // Tempo change (pitch +8%) must keep the same track-time loop bounds and still wrap musically.
  await ev(() => window.__mata.dj.setPitch(0, 8))
  await sleep(160)
  const pitched = await snap(0)
  const pitchedSamples = await samplePositions(0, 13, 155)
  check(
    'A6b. changing playback speed (pitch +8%) preserves the loop bounds/length and the engine still wraps inside them at the new tempo',
    same(pitched.pitch, 8, 1e-6) && same(pitched.tempoRate, 1.08, 0.01) && pitched.loop.active && pitched.loop.auto === true && same(pitched.loop.start, autoReleased.loop.start, 1e-6) && same(pitched.loop.end, autoReleased.loop.end, 1e-6) && same(pitched.loop.end - pitched.loop.start, 4 * beatA, 0.004) && pitchedSamples.every((p) => p >= pitched.loop.start - 0.1 && p <= pitched.loop.end + 0.1) && anyWrap(pitchedSamples, 0.15) && pitched.wl.loopActive,
    `tempoRate ${pitched.tempoRate.toFixed(3)} · bounds [${pitched.loop.start.toFixed(2)}, ${pitched.loop.end.toFixed(2)}] · ${pitchedSamples.map((x) => x.toFixed(2)).join(' → ')}`,
  )
  await ev(() => window.__mata.dj.setPitch(0, 0))
  await sleep(120)

  // Exit auto loop: blink stops immediately, playback runs past loop-out, RELOOP restores auto identity + blink.
  const autoOldEnd = autoReleased.loop.end
  await reloopA.click()
  await sleep(150)
  const autoExit = await snap(0)
  const autoExitUi = await loopUi(0)
  check(
    'A7. exiting the automatic loop deactivates audio loop playback immediately and stops IN/OUT blinking',
    !autoExit.loop.active && autoExit.loop.mode === 'none' && autoExit.wl.loopActive === false && autoExit.loop.auto === true && same(autoExit.loop.start, autoReleased.loop.start, 1e-6) && same(autoExit.loop.end, autoReleased.loop.end, 1e-6) && autoExitUi.dataState === 'stored' && blinkOff(autoExitUi) && autoExit.playing,
    `active=${autoExit.loop.active} worklet=${autoExit.wl.loopActive} inAnim=${autoExitUi.inStyle.animationName}/${autoExitUi.outStyle.animationName}`,
  )
  const autoAfterExitSamples = await samplePositions(0, 15, 160)
  const autoAfterExit = await snap(0)
  check(
    'A8. after exiting, playback continues beyond the automatic loop-out point without jumping backwards',
    monotonic(autoAfterExitSamples) && autoAfterExitSamples[autoAfterExitSamples.length - 1] > autoOldEnd + 0.12 && autoAfterExit.playing && !autoAfterExit.loop.active && !autoAfterExit.wl.loopActive,
    `${autoAfterExitSamples.map((x) => x.toFixed(2)).join(' → ')} (old end ${autoOldEnd.toFixed(2)})`,
  )

  await reloopA.click() // RELOOP inactive automatic loop
  await sleep(230)
  const autoReloop = await snap(0)
  const autoReloopUi = await loopUi(0)
  check(
    'A9. RELOOP restores the automatic loop (same four-beat bounds, engine active, both buttons blinking again)',
    autoReloop.loop.active && autoReloop.loop.mode === 'auto' && autoReloop.loop.auto === true && autoReloop.loop.beats === 4 && same(autoReloop.loop.start, autoReleased.loop.start, 1e-6) && same(autoReloop.loop.end, autoReleased.loop.end, 1e-6) && autoReloop.wl.loopActive && autoReloop.playing && autoReloop.pos >= autoReloop.loop.start - 0.08 && autoReloop.pos <= autoReloop.loop.end + 0.08 && blinkOn(autoReloopUi) && autoReloopUi.dataState === 'auto-active',
    `reloop [${autoReloop.loop.start.toFixed(2)}, ${autoReloop.loop.end.toFixed(2)}] pos ${autoReloop.pos.toFixed(2)} blink=${autoReloopUi.inStyle.animationName}/${autoReloopUi.outStyle.animationName}`,
  )
  await reloopA.click() // exit again
  await sleep(120)
  const autoExit2Ui = await loopUi(0)
  check('A10. blinking stops again as soon as the restored automatic loop is exited', blinkOff(autoExit2Ui), `inAnim=${autoExit2Ui.inStyle.animationName}/${autoExit2Ui.outStyle.animationName}`)

  /* ============================================================ 3. Quantize OFF — exact captured initial press position */
  await quantA.click()
  await sleep(120)
  const quantOffSnap = await snap(0)
  check('Q0. Quantize toggled OFF through the UI', quantOffSnap.quantize === false)
  await seekDeck(0, offGridPos(25, gridA, 0.42))
  await sleep(180)
  await ensurePlaying(0, playA)
  await sleep(180)
  await playA.click() // pause before the press: the automatic loop must start playback by itself
  await sleep(180)
  const pausedBeforeOff = await snap(0)
  const pressOff = await ev(() => {
    const { dj } = window.__mata
    const btn = document.querySelector('.deck .loop-row .lb.in')
    const pos = dj.exactPosition(0)
    btn.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, button: 0, pointerId: 42, pointerType: 'mouse', isPrimary: true }))
    return { pos, focus: dj.deckStore.focusedDeck }
  })
  await sleep(3200)
  const autoOff = await snap(0)
  const autoOffUi = await loopUi(0)
  const autoOffLen = autoOff.loop.end - autoOff.loop.start
  check(
    'Q1. Quantize OFF + paused deck: automatic 4-beat loop starts at the exact position captured on IN press, is exactly four beats long and starts playback by itself',
    !pausedBeforeOff.playing && autoOff.loop.active && autoOff.loop.mode === 'auto' && autoOff.loop.auto === true && autoOff.loop.beats === 4 && autoOff.loop.pendingIn === null && autoOff.wl.loopActive && autoOff.playing && autoOff.wl.playing && autoOff.pos >= autoOff.loop.start - 0.08 && autoOff.pos <= autoOff.loop.end + 0.1 && same(autoOff.loop.start, pressOff.pos, 0.02) && gridDistance(autoOff.loop.start, gridA) > 0.05 && Math.abs(autoOffLen - 4 * beatA) < 0.004 && blinkOn(autoOffUi),
    `paused@${pressOff.pos.toFixed(4)} → loop start ${autoOff.loop.start.toFixed(4)} (off-grid by ${gridDistance(autoOff.loop.start, gridA).toFixed(3)} s) · len ${autoOffLen.toFixed(4)} s · playing ${autoOff.playing} pos ${autoOff.pos.toFixed(2)}`,
  )
  await ev(() => window.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, button: 0, pointerId: 42, pointerType: 'mouse', isPrimary: true })))
  await sleep(220)
  const autoOffReleased = await snap(0)
  check(
    'Q2. releasing (window-level pointerup fallback) keeps the automatic loop active and unchanged',
    autoOffReleased.loop.active && autoOffReleased.loop.auto === true && same(autoOffReleased.loop.start, autoOff.loop.start, 1e-6) && same(autoOffReleased.loop.end, autoOff.loop.end, 1e-6) && autoOffReleased.wl.loopActive && autoOffReleased.playing,
    `bounds [${autoOffReleased.loop.start.toFixed(3)}, ${autoOffReleased.loop.end.toFixed(3)}]`,
  )
  await reloopA.click() // exit
  await sleep(120)
  await quantA.click() // Quantize back ON
  await sleep(120)
  check('Q3. Quantize toggled back ON; auto loop exited', (await snap(0)).quantize === true && !(await snap(0)).loop.active)

  /* ============================================================ 4. Gesture safety: pointercancel / lostpointercapture / deck switch */
  const beforeCancel = await snap(0)
  await ev(() => {
    const btn = document.querySelector('.deck .loop-row .lb.in')
    btn.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, button: 0, pointerId: 77, pointerType: 'touch', isPrimary: true }))
  })
  await sleep(450)
  const duringCancelUi = await loopUi(0)
  await ev(() => {
    const btn = document.querySelector('.deck .loop-row .lb.in')
    btn.dispatchEvent(new PointerEvent('pointercancel', { bubbles: true, cancelable: true, button: 0, pointerId: 77, pointerType: 'touch', isPrimary: true }))
  })
  await sleep(200)
  const afterCancel = await snap(0)
  const afterCancelUi = await loopUi(0)
  check(
    'G1. pointercancel aborts the pending IN gesture immediately: no pending IN, no holding class, no loop activated',
    !afterCancel.loop.active && afterCancel.loop.pendingIn === beforeCancel.loop.pendingIn && !afterCancel.wl.loopActive && !afterCancelUi.inClass.includes('holding') && afterCancelUi.dataState === 'stored' && blinkOff(afterCancelUi),
    `pending=${afterCancel.loop.pendingIn} in="${afterCancelUi.inClass}" during="${duringCancelUi.inClass}"`,
  )
  await sleep(3000)
  const afterCancelWait = await snap(0)
  check(
    'G2. the cancelled gesture left no timer behind: well past 3 s nothing triggers and the button is not stuck',
    !afterCancelWait.loop.active && afterCancelWait.loop.pendingIn === beforeCancel.loop.pendingIn && !afterCancelWait.wl.loopActive && !(await loopUi(0)).inClass.includes('holding'),
    `active=${afterCancelWait.loop.active} pending=${afterCancelWait.loop.pendingIn}`,
  )

  // Lost pointer capture also cancels a pending gesture.
  await ev(() => {
    const btn = document.querySelector('.deck .loop-row .lb.in')
    btn.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, button: 0, pointerId: 88, pointerType: 'mouse', isPrimary: true }))
  })
  await sleep(350)
  await ev(() => {
    const btn = document.querySelector('.deck .loop-row .lb.in')
    btn.dispatchEvent(new PointerEvent('lostpointercapture', { bubbles: true, button: 0, pointerId: 88, pointerType: 'mouse', isPrimary: true }))
  })
  await sleep(220)
  const lostCapture = await snap(0)
  const lostCaptureUi = await loopUi(0)
  check(
    'G3. lostpointercapture aborts the pending gesture safely (no pending IN, no stuck holding state, timer cleared)',
    !lostCapture.loop.active && lostCapture.loop.pendingIn === beforeCancel.loop.pendingIn && !lostCaptureUi.inClass.includes('holding'),
    `pending=${lostCapture.loop.pendingIn} in="${lostCaptureUi.inClass}"`,
  )

  /* ============================================================ 5. Rapid repeated IN presses + deck switching */
  const rapidPositions = []
  for (let i = 0; i < 4; i++) {
    await ev(() => {
      const btn = document.querySelector('.deck .loop-row .lb.in')
      btn.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, button: 0, pointerId: 90 + 0, pointerType: 'mouse', isPrimary: true }))
    })
    await sleep(70)
    await ev(() => {
      const btn = document.querySelector('.deck .loop-row .lb.in')
      btn.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, cancelable: true, button: 0, pointerId: 90, pointerType: 'mouse', isPrimary: true }))
    })
    await sleep(90)
    const r = await snap(0)
    rapidPositions.push({ pending: r.loop.pendingIn, active: r.loop.active, playing: r.playing })
  }
  check(
    'G4. rapid repeated short IN presses stay pending/manual, never auto-activate and keep playback running',
    rapidPositions.every((r) => r.pending !== null && r.active === false && r.playing) && new Set(rapidPositions.map((r) => r.pending.toFixed(3))).size >= 2,
    rapidPositions.map((r) => `${r.pending?.toFixed(2)}${r.active ? '!' : ''}`).join(' → '),
  )
  // Clear the pending IN by starting a long gesture and switching decks before the 3 s threshold: must cancel.
  await ev(() => {
    const { dj } = window.__mata
    const btn = document.querySelector('.deck .loop-row .lb.in')
    dj.setFocusedDeck(0)
    btn.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, button: 0, pointerId: 99, pointerType: 'mouse', isPrimary: true }))
  })
  await sleep(420)
  const pendingBeforeSwitch = await snap(0)
  // Clicking deck B switches focus through the real UI while deck A still holds a pending gesture.
  await deckB.locator('.deck-title').click()
  await sleep(160)
  const afterSwitch = await snap(0)
  const afterSwitchUi = await loopUi(0)
  check(
    'G5. switching decks cancels the pending IN gesture on the previous deck cleanly (no stuck holding state, no loop)',
    pendingBeforeSwitch.loop.pendingIn !== null && !afterSwitch.loop.active && !afterSwitch.wl.loopActive && !afterSwitchUi.inClass.includes('holding') && blinkOff(afterSwitchUi) && !(await snap(1)).loop.active,
    `focused=${await ev(() => window.__mata.dj.deckStore.focusedDeck)} pending ${pendingBeforeSwitch.loop.pendingIn?.toFixed(2)}→${afterSwitch.loop.pendingIn?.toFixed(2)} in="${afterSwitchUi.inClass}"`,
  )
  await sleep(2750) // > 3 s since the cancelled press
  const afterSwitchWait = await snap(0)
  check(
    'G6. no delayed activation occurs after the deck switch (timer was cancelled: pending point unchanged, no auto loop, no blink)',
    !afterSwitchWait.loop.active && !afterSwitchWait.wl.loopActive && afterSwitchWait.loop.pendingIn === afterSwitch.loop.pendingIn && blinkOff(await loopUi(0)),
    `active=${afterSwitchWait.loop.active} pending=${afterSwitchWait.loop.pendingIn?.toFixed(2)}`,
  )
  await ev(() => window.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, button: 0, pointerId: 99, pointerType: 'mouse', isPrimary: true })))
  await sleep(120)

  /* ============================================================ 6. Independent deck state */
  await ev((id) => window.__mata.dj.loadTrackToDeck(id, 1), ids.b)
  await waitFn(() => window.__mata.dj.deckStore.decks[1].loaded === true && window.__mata.dj.deckStore.decks[1].loading === false)
  await sleep(320)
  await seekDeck(1, 5.0)
  await sleep(120)
  await ensurePlaying(1, playB)
  await sleep(200)

  // Deck A automatic 4-beat loop via the 4 BEAT button.
  await autoA.click()
  await sleep(200)
  const aAuto = await snap(0)
  const aAutoUi = await loopUi(0)
  const bBefore = await snap(1)
  // Deck B short IN (pending only).
  await inB.click()
  await sleep(200)
  const bPending = await snap(1)
  const bPendingUi = await loopUi(1)
  const aWhileBPending = await snap(0)
  check(
    'I1. deck A automatic loop blinking does not leak into deck B; deck B short IN only sets deck B pending IN',
    aAuto.loop.active && aAuto.loop.auto === true && aAuto.wl.loopActive && blinkOn(aAutoUi) && bPending.loop.pendingIn !== null && !bPending.loop.active && bPending.loop.mode === 'manual-in' && bPendingUi.dataState === 'pending-in' && blinkOff(bPendingUi) && aWhileBPending.loop.active && same(aWhileBPending.loop.start, aAuto.loop.start, 1e-6) && same(aWhileBPending.loop.end, aAuto.loop.end, 1e-6) && aWhileBPending.wl.loopActive && bPending.playing,
    `A auto [${aAuto.loop.start.toFixed(2)}, ${aAuto.loop.end.toFixed(2)}] blink=${aAutoUi.inStyle.animationName}/${aAutoUi.outStyle.animationName} · B pending ${bPending.loop.pendingIn.toFixed(2)} blink=${bPendingUi.inStyle.animationName}/${bPendingUi.outStyle.animationName}`,
  )
  await sleep(520)
  const bStillPending = await snap(1)
  const aDuring = await snap(0)
  check(
    'I2. deck B playback continues while its IN is pending and deck A keeps looping/blinking independently',
    bStillPending.playing && !bStillPending.loop.active && bStillPending.loop.pendingIn === bPending.loop.pendingIn && bStillPending.pos > bPending.pos + 0.25 && aDuring.loop.active && aDuring.wl.loopActive && aDuring.pos >= aDuring.loop.start - 0.1 && aDuring.pos <= aDuring.loop.end + 0.1 && blinkOn(await loopUi(0)) && blinkOff(await loopUi(1)),
    `B pending ${bPending.pos.toFixed(2)}→${bStillPending.pos.toFixed(2)} · A pos ${aDuring.pos.toFixed(2)} in [${aDuring.loop.start.toFixed(2)}, ${aDuring.loop.end.toFixed(2)}]`,
  )

  // Deck B OUT -> manual loop active (static), A unchanged.
  await outB.click()
  await sleep(200)
  const bManual = await snap(1)
  const bManualUi = await loopUi(1)
  const aAfterBManual = await snap(0)
  check(
    'I3. deck B OUT creates an independent manual loop (manual label + synchronized blink, not auto); deck A auto loop stays active and blinking',
    bManual.loop.active && bManual.loop.mode === 'manual-out' && bManual.loop.auto === false && bManual.wl.loopActive && bManualUi.dataState === 'manual-active' && bManualUi.loopInfo.startsWith('LOOP ') && !bManualUi.loopInfo.startsWith('AUTO') && !bManualUi.rowClass.includes('auto-loop-active') && blinkOn(bManualUi) && aAfterBManual.loop.active && aAfterBManual.loop.auto === true && same(aAfterBManual.loop.start, aAuto.loop.start, 1e-6) && same(aAfterBManual.loop.end, aAuto.loop.end, 1e-6) && blinkOn(await loopUi(0)),
    `B loop [${bManual.loop.start.toFixed(2)}, ${bManual.loop.end.toFixed(2)}] mode ${bManual.loop.mode} anim=${bManualUi.inStyle.animationName}/${bManualUi.outStyle.animationName} · A active ${aAfterBManual.loop.active}`,
  )

  // Deck B exit/reloop does not touch A; A exit does not touch B stored/active state.
  await reloopB.click()
  await sleep(160)
  const bExit = await snap(1)
  const aAfterBExit = await snap(0)
  check(
    'I4. exiting deck B loop leaves deck A automatic loop and blinking untouched',
    !bExit.loop.active && !bExit.wl.loopActive && bExit.loop.auto === false && aAfterBExit.loop.active && aAfterBExit.loop.auto === true && aAfterBExit.wl.loopActive && blinkOn(await loopUi(0)) && blinkOff(await loopUi(1)) && same(aAfterBExit.loop.start, aAuto.loop.start, 1e-6) && same(aAfterBExit.loop.end, aAuto.loop.end, 1e-6),
    `B active=${bExit.loop.active} · A active=${aAfterBExit.loop.active} auto=${aAfterBExit.loop.auto} blink=${(await loopUi(0)).inStyle.animationName}`,
  )
  await reloopB.click() // restore manual loop on B
  await sleep(200)
  const bReloop = await snap(1)
  const aStill = await snap(0)
  check(
    'I5. deck B RELOOP restores its manual loop (blinking, manual identity) without affecting deck A',
    bReloop.loop.active && bReloop.loop.auto === false && bReloop.loop.mode === 'manual-out' && bReloop.wl.loopActive && same(bReloop.loop.start, bManual.loop.start, 1e-6) && same(bReloop.loop.end, bManual.loop.end, 1e-6) && blinkOn(await loopUi(1)) && aStill.loop.active && aStill.loop.auto === true && aStill.wl.loopActive && blinkOn(await loopUi(0)),
    `B reloop manual active=${bReloop.loop.active} auto=${bReloop.loop.auto} anim=${(await loopUi(1)).inStyle.animationName} · A active=${aStill.loop.active}`,
  )
  await reloopB.click() // exit B
  await sleep(140)
  await reloopA.click() // exit A
  await sleep(160)
  const bothExit = await snap(0)
  const bothExitB = await snap(1)
  check(
    'I6. exiting deck A stops its blinking and leaves deck B state intact; both decks have independent stored loops',
    !bothExit.loop.active && !bothExit.wl.loopActive && blinkOff(await loopUi(0)) && !bothExitB.loop.active && !bothExitB.wl.loopActive && blinkOff(await loopUi(1)) && bothExit.playing && bothExitB.playing,
    `A active=${bothExit.loop.active} stored [${bothExit.loop.start.toFixed(2)}, ${bothExit.loop.end.toFixed(2)}] · B active=${bothExitB.loop.active} stored [${bothExitB.loop.start.toFixed(2)}, ${bothExitB.loop.end.toFixed(2)}]`,
  )

  /* ============================================================ 7. Keyboard activation (Enter short, Space long) */
  // Clear deck B pending/active state: we have an inactive stored manual loop. Focus deck B IN button and tap Enter.
  const bBeforeKey = await snap(1)
  await inB.focus()
  await page.keyboard.press('Enter')
  await sleep(200)
  const bKeyShort = await snap(1)
  const bKeyUi = await loopUi(1)
  check(
    'K1. keyboard activation on the focused IN button (Enter short press) marks the pending manual IN point without starting an auto loop',
    bKeyShort.loop.pendingIn !== null && !bKeyShort.loop.active && bKeyShort.loop.mode === 'manual-in' && bKeyShort.playing && bKeyShort.pos > bBeforeKey.pos && bKeyUi.dataState === 'pending-in' && blinkOff(bKeyUi),
    `pending ${bKeyShort.loop.pendingIn?.toFixed(3)} active=${bKeyShort.loop.active} pos ${bBeforeKey.pos.toFixed(2)}→${bKeyShort.pos.toFixed(2)}`,
  )
  // Close the pending manual loop on B (wait >1 beat so the quantized OUT differs from IN), exit it,
  // then hold Space for >3s on the focused IN button.
  await sleep(620)
  await outB.click()
  await sleep(180)
  await reloopB.click()
  await sleep(160)
  const beforeLongKeyB = await snap(1)
  await inB.focus()
  const bBeforeLongKey = await snap(1)
  check(
    'K1b. deck B is ready for the keyboard long-press test: previous manual loop exited, no pending IN, deck playing',
    !beforeLongKeyB.loop.active && beforeLongKeyB.loop.pendingIn === null && beforeLongKeyB.playing && !beforeLongKeyB.wl.loopActive,
    `active=${beforeLongKeyB.loop.active} pending=${beforeLongKeyB.loop.pendingIn} playing=${beforeLongKeyB.playing}`,
  )
  await page.keyboard.down('Space')
  await sleep(700)
  const bHoldingKey = await snap(1)
  await sleep(2550)
  const bKeyAuto = await snap(1)
  const bKeyAutoUi = await loopUi(1)
  check(
    'K2. holding Space on the focused IN button for 3 s does not toggle Play/Pause; it activates the automatic 4-beat loop on deck B with blinking',
    !bHoldingKey.loop.active && bHoldingKey.playing && bKeyAuto.playing && bKeyAuto.loop.active && bKeyAuto.loop.mode === 'auto' && bKeyAuto.loop.auto === true && bKeyAuto.loop.beats === 4 && bKeyAuto.loop.pendingIn === null && Math.abs(bKeyAuto.loop.end - bKeyAuto.loop.start - 4 * (60 / bKeyAuto.grid.bpm)) < 0.006 && bKeyAuto.wl.loopActive && blinkOn(bKeyAutoUi),
    `holding active=${bHoldingKey.loop.active} · auto [${bKeyAuto.loop.start.toFixed(2)}, ${bKeyAuto.loop.end.toFixed(2)}] len ${(bKeyAuto.loop.end - bKeyAuto.loop.start).toFixed(3)} s · blink=${bKeyAutoUi.inStyle.animationName}/${bKeyAutoUi.outStyle.animationName} · pos ${bBeforeLongKey.pos.toFixed(2)}→${bKeyAuto.pos.toFixed(2)}`,
  )
  await page.keyboard.up('Space')
  await sleep(220)
  const bKeyReleased = await snap(1)
  const bKeyReleasedUi = await loopUi(1)
  check(
    'K3. releasing Space after the automatic loop started does not cancel it; deck A loop state remains untouched',
    bKeyReleased.loop.active && bKeyReleased.loop.auto === true && bKeyReleased.wl.loopActive && blinkOn(bKeyReleasedUi) && !bKeyReleasedUi.inClass.includes('holding') && !(await snap(0)).loop.active,
    `B active=${bKeyReleased.loop.active} worklet=${bKeyReleased.wl.loopActive}`,
  )
  await reloopB.click()
  await sleep(150)
  const bFinalUi = await loopUi(1)
  check(
    'K4. exiting deck B automatic loop stops its blinking immediately; deck A stays quiet',
    !(await snap(1)).loop.active && !(await snap(1)).wl.loopActive && blinkOff(bFinalUi) && blinkOff(await loopUi(0)) && !(await snap(0)).loop.active,
    `A anim=${(await loopUi(0)).inStyle.animationName}/${(await loopUi(0)).outStyle.animationName} · B anim=${bFinalUi.inStyle.animationName}/${bFinalUi.outStyle.animationName}`,
  )

  /* ============================================================ 8. OUT without IN, hardware MIDI IN/OUT, BPM change, stop/restart */
  const beforeOutNoIn = await snap(1)
  await outB.click()
  await sleep(160)
  const afterOutNoIn = await snap(1)
  check(
    'E1. pressing OUT without a pending IN point is rejected: no loop is created, the stored loop is preserved and playback continues',
    !beforeOutNoIn.loop.active && beforeOutNoIn.loop.pendingIn === null &&
      afterOutNoIn.playing && !afterOutNoIn.loop.active && afterOutNoIn.loop.pendingIn === null &&
      same(afterOutNoIn.loop.start, beforeOutNoIn.loop.start, 1e-6) && same(afterOutNoIn.loop.end, beforeOutNoIn.loop.end, 1e-6) &&
      !afterOutNoIn.wl.loopActive && blinkOff(await loopUi(1)),
    `stored [${beforeOutNoIn.loop.start.toFixed(2)}, ${beforeOutNoIn.loop.end.toFixed(2)}] → [${afterOutNoIn.loop.start.toFixed(2)}, ${afterOutNoIn.loop.end.toFixed(2)}] active=${afterOutNoIn.loop.active}`,
  )

  await ev(() => window.__mata.midi.setSimulated(true))
  const hw = (bytes) => ev((b) => window.__mata.midi.sim.inject(b), bytes)
  // Hardware IN/4 BEAT (note 16, channel 2 = deck B): quick press/release = manual IN only.
  const hwShortBefore = await snap(1)
  const hwShortPress = await ev(() => {
    const { dj, midi } = window.__mata
    const pos = dj.exactPosition(1)
    midi.sim.inject([0x91, 16, 0x7f])
    return pos
  })
  await sleep(70)
  await hw([0x91, 16, 0x00])
  await sleep(220)
  const hwPending = await snap(1)
  const hwPendingUi = await loopUi(1)
  check(
    'H1. hardware IN/4 BEAT short press (note 16) records only the pending manual IN point at the press position; no loop activates and playback continues',
    hwShortBefore.playing && hwPending.playing && hwPending.loop.pendingIn !== null && !hwPending.loop.active &&
      hwPending.loop.mode === 'manual-in' && !hwPending.wl.loopActive &&
      gridDistance(hwPending.loop.pendingIn, hwPending.grid) < 0.006 &&
      Math.abs(hwPending.loop.pendingIn - snapToGrid(hwShortPress, hwPending.grid)) < 0.06 &&
      hwPending.pos > hwShortBefore.pos + 0.08 && hwPendingUi.dataState === 'pending-in' && blinkOff(hwPendingUi),
    `press ${hwShortPress.toFixed(3)} → pending ${hwPending.loop.pendingIn?.toFixed(3)} · active=${hwPending.loop.active} playing=${hwPending.playing} pos ${hwShortBefore.pos.toFixed(2)}→${hwPending.pos.toFixed(2)}`,
  )

  await sleep(620)
  const hwOutAt = await ev(() => {
    const { dj, midi } = window.__mata
    const pos = dj.exactPosition(1)
    midi.sim.inject([0x91, 17, 0x7f])
    midi.sim.inject([0x91, 17, 0x00])
    return pos
  })
  await sleep(230)
  const hwManual = await snap(1)
  const hwManualUi = await loopUi(1)
  const hwBeat = 60 / hwManual.grid.bpm
  const hwExpectedEnd = snapToGrid(hwOutAt, hwManual.grid)
  check(
    'H2. hardware OUT (note 17) closes the manual loop using the stored IN point and the current OUT position, and the audio engine wraps inside those bounds',
    hwManual.playing && hwManual.loop.active && hwManual.loop.mode === 'manual-out' && hwManual.loop.auto === false && hwManual.loop.pendingIn === null &&
      same(hwManual.loop.start, hwPending.loop.pendingIn, 1e-6) && same(hwManual.loop.end, hwExpectedEnd, 0.02) &&
      hwManual.loop.end > hwManual.loop.start + 0.1 && Math.abs(hwManual.loop.beats - (hwManual.loop.end - hwManual.loop.start) / hwBeat) < 1e-5 &&
      hwManual.wl.loopActive && same(hwManual.wl.loopStartSec, hwManual.loop.start, 0.002) && same(hwManual.wl.loopEndSec, hwManual.loop.end, 0.002) &&
      hwManualUi.dataState === 'manual-active' && blinkOn(hwManualUi) && !hwManualUi.loopInfo.startsWith('AUTO'),
    `loop [${hwManual.loop.start.toFixed(3)}, ${hwManual.loop.end.toFixed(3)}] (OUT≈${hwOutAt.toFixed(3)}→${hwExpectedEnd.toFixed(3)}) · ${hwManual.loop.beats.toFixed(2)} beats · anim=${hwManualUi.inStyle.animationName}`,
  )

  /* ============================================================ 9. BPM change while looping */
  const origBpmB = hwManual.bpm
  await ev((bpm) => window.__mata.dj.setDeckBpm(1, bpm), origBpmB * 0.9)
  await sleep(160)
  const bpmChanged = await snap(1)
  const bpmSamples = await samplePositions(1, 15, 100)
  const bpmSamplesWithin = bpmSamples.every((p) => p >= hwManual.loop.start - 0.1 && p <= hwManual.loop.end + 0.1)
  await ev((bpm) => window.__mata.dj.setDeckBpm(1, bpm), origBpmB)
  await sleep(160)
  const bpmRestored = await snap(1)
  check(
    'B1. changing the deck BPM while a loop is active preserves the loop boundaries/length and playback keeps wrapping inside them',
    Math.abs(bpmChanged.bpm - origBpmB * 0.9) < 0.01 &&
      bpmChanged.loop.active && bpmChanged.wl.loopActive &&
      same(bpmChanged.loop.start, hwManual.loop.start, 1e-6) && same(bpmChanged.loop.end, hwManual.loop.end, 1e-6) &&
      same(bpmChanged.loop.beats, hwManual.loop.beats, 1e-6) &&
      bpmSamplesWithin && anyWrap(bpmSamples, 0.08) &&
      bpmRestored.loop.active && same(bpmRestored.loop.start, hwManual.loop.start, 1e-6) && same(bpmRestored.loop.end, hwManual.loop.end, 1e-6) &&
      same(bpmRestored.wl.loopStartSec, hwManual.loop.start, 0.002) && same(bpmRestored.wl.loopEndSec, hwManual.loop.end, 0.002),
    `bpm ${origBpmB.toFixed(2)}→${bpmChanged.bpm.toFixed(2)} · bounds [${bpmRestored.loop.start.toFixed(2)}, ${bpmRestored.loop.end.toFixed(2)}] · samples ${bpmSamples.map((x) => x.toFixed(2)).join(' → ')}`,
  )

  // Hardware RELOOP/EXIT (note 77): exit without changing bounds; reloop restores exact bounds; exit again.
  await hw([0x91, 77, 0x7f])
  await hw([0x91, 77, 0x00])
  await sleep(180)
  const hwExit = await snap(1)
  const hwExitUi = await loopUi(1)
  await hw([0x91, 77, 0x7f])
  await hw([0x91, 77, 0x00])
  await sleep(230)
  const hwReloop = await snap(1)
  const hwReloopUi = await loopUi(1)
  await hw([0x91, 77, 0x7f])
  await hw([0x91, 77, 0x00])
  await sleep(160)
  const hwExit2 = await snap(1)
  check(
    'H3. hardware RELOOP/EXIT leaves the manual loop, restores the identical stored bounds on reloop, and stops blinking immediately on each exit',
    !hwExit.loop.active && !hwExit.wl.loopActive && hwExit.playing &&
      same(hwExit.loop.start, hwManual.loop.start, 1e-6) && same(hwExit.loop.end, hwManual.loop.end, 1e-6) && blinkOff(hwExitUi) &&
      hwReloop.loop.active && hwReloop.loop.mode === 'manual-out' && hwReloop.loop.auto === false && hwReloop.wl.loopActive && hwReloop.playing &&
      same(hwReloop.loop.start, hwManual.loop.start, 1e-6) && same(hwReloop.loop.end, hwManual.loop.end, 1e-6) && blinkOn(hwReloopUi) &&
      !hwExit2.loop.active && !hwExit2.wl.loopActive && blinkOff(await loopUi(1)),
    `exit active=${hwExit.loop.active} reloop pos ${hwReloop.pos.toFixed(2)} in [${hwReloop.loop.start.toFixed(2)}, ${hwReloop.loop.end.toFixed(2)}] exit2 active=${hwExit2.loop.active}`,
  )

  // Hardware long press: hold note 16 for >3 s (with a repeated note-on and the firmware note-20 alias) → auto 4-beat loop.
  const hwLongStart = await ev(() => {
    const { dj, midi } = window.__mata
    const pos = dj.exactPosition(1)
    midi.sim.inject([0x91, 16, 0x7f])
    return pos
  })
  await sleep(300)
  await hw([0x91, 16, 0x7f]) // repeated note-on while held must be ignored
  await hw([0x91, 20, 0x7f]) // firmware long-press companion
  await sleep(720)
  const hwLongMid = await snap(1)
  await sleep(2200) // > 3000 ms since the initial note-16 press
  const hwAuto = await snap(1)
  const hwAutoUi = await loopUi(1)
  await hw([0x91, 16, 0x00])
  await sleep(70)
  await hw([0x91, 20, 0x00])
  await sleep(230)
  const hwAutoReleased = await snap(1)
  const hwAutoReleasedUi = await loopUi(1)
  check(
    'H4. holding hardware IN/4 BEAT (note 16) for 3 s creates exactly one automatic 4-beat loop at the press position; releasing note 16/20 afterwards leaves it active',
    hwLongStart >= 0 && !hwLongMid.loop.active && hwLongMid.loop.pendingIn === null && !hwLongMid.wl.loopActive &&
      hwAuto.playing && hwAuto.loop.active && hwAuto.loop.mode === 'auto' && hwAuto.loop.auto === true && hwAuto.loop.beats === 4 &&
      hwAuto.loop.pendingIn === null && hwAuto.wl.loopActive &&
      Math.abs((hwAuto.loop.end - hwAuto.loop.start) - 4 * (60 / hwAuto.grid.bpm)) < 0.008 &&
      gridDistance(hwAuto.loop.start, hwAuto.grid) < 0.006 &&
      Math.abs(hwAuto.loop.start - snapToGrid(hwLongStart, hwAuto.grid)) < 0.06 &&
      hwAutoUi.dataState === 'auto-active' && hwAutoUi.loopInfo.startsWith('AUTO LOOP 4') && blinkOn(hwAutoUi) &&
      hwAutoReleased.loop.active && hwAutoReleased.loop.auto === true && hwAutoReleased.wl.loopActive &&
      same(hwAutoReleased.loop.start, hwAuto.loop.start, 1e-6) && same(hwAutoReleased.loop.end, hwAuto.loop.end, 1e-6) &&
      blinkOn(hwAutoReleasedUi) && !hwAutoReleasedUi.inClass.includes('holding'),
    `press≈${hwLongStart.toFixed(2)} → auto [${hwAuto.loop.start.toFixed(2)}, ${hwAuto.loop.end.toFixed(2)}] len ${(hwAuto.loop.end - hwAuto.loop.start).toFixed(3)} s (4 beats=${(4 * (60 / hwAuto.grid.bpm)).toFixed(3)} s) · released active=${hwAutoReleased.loop.active}`,
  )

  // Stop and restart playback while the automatic loop is active: bounds/state persist and wrapping resumes.
  await playB.click()
  await sleep(200)
  const hwPaused = await snap(1)
  const hwPausedUi = await loopUi(1)
  await playB.click()
  await sleep(220)
  const hwResumed = await snap(1)
  const hwResumeSamples = await samplePositions(1, 16, 150)
  const hwResumeWithin = hwResumeSamples.every((p) => p >= hwAutoReleased.loop.start - 0.1 && p <= hwAutoReleased.loop.end + 0.1)
  check(
    'H5. pausing and restarting playback while the automatic loop is active keeps the same loop/bounds, keeps both LEDs blinking and resumes looping inside them',
    !hwPaused.playing && hwPaused.loop.active && hwPaused.loop.auto === true && hwPaused.wl.loopActive &&
      same(hwPaused.loop.start, hwAutoReleased.loop.start, 1e-6) && same(hwPaused.loop.end, hwAutoReleased.loop.end, 1e-6) && blinkOn(hwPausedUi) &&
      hwResumed.playing && hwResumed.wl.playing && hwResumed.loop.active && hwResumed.loop.auto === true && hwResumed.wl.loopActive &&
      same(hwResumed.loop.start, hwAutoReleased.loop.start, 1e-6) && same(hwResumed.loop.end, hwAutoReleased.loop.end, 1e-6) &&
      hwResumeWithin && anyWrap(hwResumeSamples, 0.1) && blinkOn(await loopUi(1)),
    `paused playing=${hwPaused.playing} active=${hwPaused.loop.active} → resumed pos ${hwResumed.pos.toFixed(2)} · samples ${hwResumeSamples.map((x) => x.toFixed(2)).join(' → ')}`,
  )
  await reloopB.click()
  await sleep(160)

  /* ============================================================ 10. Loop behaviour on decks C and D */
  await ev(async (ids) => {
    const { dj } = window.__mata
    await dj.loadTrackToDeck(ids.a, 2)
    await dj.loadTrackToDeck(ids.b, 3)
  }, ids)
  await waitFn(
    () => window.__mata.dj.deckStore.decks[2].loaded && !window.__mata.dj.deckStore.decks[2].loading && window.__mata.dj.deckStore.decks[3].loaded && !window.__mata.dj.deckStore.decks[3].loading,
    undefined,
    30000,
  )
  await sleep(320)
  await ev(async () => {
    const { dj } = window.__mata
    dj.seekDeck(2, 4)
    dj.seekDeck(3, 4)
    await dj.playDeck(2)
    await dj.playDeck(3)
  })
  await sleep(320)
  const deckC = page.locator('.deck').nth(2)
  const deckD = page.locator('.deck').nth(3)
  const inC = deckC.locator('.loop-row .lb.in')
  const outC = deckC.locator('.loop-row .lb.out')
  const reloopC = deckC.locator('.loop-row .lb.reloop')
  const autoD = deckD.locator('.loop-row .lb.auto')
  const reloopD = deckD.locator('.loop-row .lb.reloop')
  await inC.click()
  await sleep(170)
  const cPending = await snap(2)
  const cPendingUi = await loopUi(2)
  await sleep(540)
  await outC.click()
  await sleep(230)
  const cManual = await snap(2)
  const cManualUi = await loopUi(2)
  await reloopC.click()
  await sleep(150)
  const cExit = await snap(2)
  await autoD.click()
  await sleep(240)
  const dAuto = await snap(3)
  const dAutoUi = await loopUi(3)
  await reloopD.click()
  await sleep(170)
  const dExit = await snap(3)
  check(
    'D1. decks C and D independently create and exit loops: C via manual short IN/OUT, D via an automatic 4-beat loop',
    cPending.loop.pendingIn !== null && !cPending.loop.active && cPendingUi.dataState === 'pending-in' && blinkOff(cPendingUi) &&
      cManual.loop.active && cManual.loop.mode === 'manual-out' && cManual.loop.auto === false && cManual.wl.loopActive &&
      same(cManual.loop.start, cPending.loop.pendingIn, 1e-6) && cManual.loop.end > cManual.loop.start + 0.1 &&
      blinkOn(cManualUi) && cManualUi.loopInfo.startsWith('LOOP ') &&
      !cExit.loop.active && !cExit.wl.loopActive && blinkOff(await loopUi(2)) &&
      dAuto.loop.active && dAuto.loop.auto === true && dAuto.loop.beats === 4 && dAuto.loop.mode === 'auto' &&
      Math.abs((dAuto.loop.end - dAuto.loop.start) - 4 * (60 / dAuto.grid.bpm)) < 0.008 && dAuto.wl.loopActive &&
      dAutoUi.dataState === 'auto-active' && blinkOn(dAutoUi) &&
      !dExit.loop.active && !dExit.wl.loopActive && blinkOff(await loopUi(3)),
    `C manual [${cManual.loop.start.toFixed(2)}, ${cManual.loop.end.toFixed(2)}] exit=${!cExit.loop.active} · D auto [${dAuto.loop.start.toFixed(2)}, ${dAuto.loop.end.toFixed(2)}] beats=${dAuto.loop.beats} exit=${!dExit.loop.active}`,
  )

  /* ------------------------------------------------------------ final */
  check('no console errors or page errors during the loop run', consoleErrors.length === 0, consoleErrors.slice(0, 4).join(' | '))
} catch (err) {
  console.error('LOOP RUN ERROR:', err)
  check('loop e2e completed without unexpected exception', false, String(err))
  try {
    await page.screenshot({ path: '/tmp/opencode/loops-error.png' })
  } catch { /* ignore */ }
} finally {
  await browser.close()
}

const failed = results.filter((r) => !r.ok)
console.log(`\nLoop interaction suite: ${results.length - failed.length}/${results.length} checks passed`)
if (failed.length) {
  console.log('FAILED CHECKS:')
  for (const f of failed) console.log(' -', f.name, f.detail)
  process.exitCode = 1
}
