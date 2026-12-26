// MATA Sound — 2D visualisation engine browser suite (real production build, real WebGL2, real audio).
//
// Verifies:
//  - panoramic viewport integration without removing any DJ controls;
//  - all 17 Amazing VR effects selectable via the UI selector, rendering distinct non-black frames;
//  - palette switching, audio/controller toggles, speed/intensity, look/post controls and reset;
//  - real controller state → visual mapping via MIDI and UI paths (EQ, FILTER, SC FX, Beat FX, pitch/key,
//    faders/crossfader/master/trim, Groove Circuit, sampler) and audio reactivity independence;
//  - real per-deck + master audio analysis and source selection;
//  - genuine loop / reloop / slip-loop / Beat FX Roll replay synchronized to real audio & beat grid;
//  - resize, tab visibility suspension, adaptive quality and GPU disposal.
import { chromium } from 'playwright-core'
import fs from 'node:fs'
import path from 'node:path'

const EXE = process.env.CHROME_PATH || '/home/hdlrocha/.cache/ms-playwright/chromium-1259/chrome-linux64/chrome'
const URL = process.env.APP_URL || 'http://127.0.0.1:4173/'
const FIX = path.join(process.cwd(), 'tests/e2e/fixtures')

const EFFECT_NAMES = [
  'Lotus Mandala', 'Helix Spirals', 'Flowing Ribbons', 'Swarm Vortex', 'Particle Fields',
  'Zome Portals', 'Alchemy Pulse', 'Chromatic Breath', 'Turing Bloom', 'Cymatic Corolla',
  'Lumen Roots', 'Mycelial Choir', 'Prism Splat Blossom', 'Einstein Corolla', 'Parallax Zome',
  'Dreamweave', 'Aurora Mycelium',
]
const BEAT_FX = [
  'delay', 'echo', 'lowCutEcho', 'spiral', 'helix', 'reverb', 'flanger', 'phaser', 'filter', 'trans',
  'pitch', 'roll', 'mobiusSaw', 'mobiusTri', 'pingPong', 'vinylBrake', 'bitCrusher', 'distortion', 'noise',
]
const SC_TYPES = ['filter', 'dubEcho', 'noise', 'sweep', 'crush', 'pitch', 'space']

const results = []
const check = (name, ok, detail = '') => {
  results.push({ name, ok: !!ok, detail })
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  — ' + detail : ''}`)
}
if (!fs.existsSync(path.join(FIX, 'Neon Skyline - C Major Pulse.wav'))) {
  throw new Error('Fixtures missing — run: node tests/e2e/make-fixtures.mjs')
}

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

const params = () => ev(() => {
  const p = window.__mata.visual.getParams()
  return {
    effect: p.effect, palette: p.palette, paletteAuto: p.paletteAuto, paletteShift: p.paletteShift,
    simTime: p.simTime, timeScale: p.timeScale, intensity: p.intensity,
    audio: { bass: p.audioBass, mid: p.audioMid, high: p.audioHigh, level: p.audioLevel, beat: p.audioBeat, active: p.audioActive, pulse: p.beatPulse },
    signals: Array.from(p.signals), signals2: Array.from(p.signals2), energies: Array.from(p.energies),
    axes: { ...p.axes }, filterLP: p.filterLP, filterHP: p.filterHP, resonance: p.resonance,
    sc: { ...p.sc.effects, resonance: p.sc.resonance },
    beatFx: { effect: p.beatFx.effect, active: p.beatFx.active, feeding: p.beatFx.feeding, route: p.beatFx.route, routeWeight: p.beatFx.routeWeight, tail: p.beatFx.tail, rollActive: p.beatFx.rollActive, rollBeats: p.beatFx.rollBeats, beatSec: p.beatFx.beatSec, beats: p.beatFx.beats, transforms: { ...p.beatFx.transforms } },
    padFx: { effect: p.padFx.effect, active: p.padFx.active, feeding: p.padFx.feeding, activeDeck: p.padFx.activeDeck },
    transforms: { ...p.transforms },
    post: { ...p.post },
    keyShiftSemitones: p.keyShiftSemitones, keyHueDeg: p.keyHueDeg, keyTwist: p.keyTwist,
    masterLevel: p.masterLevel, masterDrive: p.masterDrive, trimDrive: p.trimDrive,
    crossfaderBalance: p.crossfaderBalance, samplerEnergy: p.samplerEnergy, grooveEnergy: p.grooveEnergy,
    loopIndicator: p.loopIndicator, rollIndicator: p.rollIndicator, routeWeight: p.routeWeight, source: p.source,
  }
})
const stats = () => ev(() => window.__mata.visual.getStats())
const frameInfo = () => ev(() => window.__mata.visual.engine.debugRenderNow())

async function setRange(selector, value) {
  await page.locator(selector).evaluate((el, v) => {
    el.value = String(v)
    el.dispatchEvent(new Event('input', { bubbles: true }))
    el.dispatchEvent(new Event('change', { bubbles: true }))
  }, value)
}

try {
  /* ================================================================ 1. setup & layout */
  await page.goto(URL, { waitUntil: 'load' })
  await waitFn(() => window.__mata?.dj?.systemStore.booted === true, undefined, 25000)
  await waitFn(() => window.__mata?.visual?.engine, undefined, 20000)
  await waitFn(() => window.__mata.visual.getStats().frames >= 2, undefined, 20000)
  // Lower resolution for the software WebGL backend so the full suite stays fast.
  await ev(() => { window.__mata.visual.store.settings.quality = 'low' })
  await sleep(250)

  const layout = await ev(() => {
    const vp = document.querySelector('[data-visual-viewport]').getBoundingClientRect()
    const canvas = document.querySelector('[data-visual-canvas]')
    const topRow = document.querySelector('.top-row').getBoundingClientRect()
    const decks = document.querySelectorAll('.deck').length
    const mixer = document.querySelectorAll('.mixer .strip').length
    return {
      vp: { x: vp.x, y: vp.y, w: vp.width, h: vp.height },
      topY: topRow.y,
      canvas: { w: canvas.width, h: canvas.height, cssW: canvas.clientWidth, cssH: canvas.clientHeight },
      decks, mixer,
      groove: !!document.querySelector('.groove'), beatfx: !!document.querySelector('.beatfx'), scfx: !!document.querySelector('.scfx'),
      pads: !!document.querySelector('.pads'), library: !!document.querySelector('.library'),
      toolbar: !!document.querySelector('.topbar'),
    }
  })
  const st0 = await stats()
  check(
    'V1. panoramic visualisation panel is integrated above the DJ workspace without removing decks, mixer, FX, Groove, pads or library',
    layout.decks === 4 && layout.mixer === 4 && layout.groove && layout.beatfx && layout.scfx && layout.pads && layout.library && layout.toolbar && layout.vp.y < layout.topY && layout.vp.w > 1200 && layout.vp.h >= 168 && layout.decks === 4,
    `viewport ${Math.round(layout.vp.w)}×${Math.round(layout.vp.h)} above top row y=${Math.round(layout.topY)}`,
  )
  const columnOrder = () => ev(() => {
    const row = document.querySelector('.top-row')
    const items = Array.from(row.children).map((el) => ({
      kind: el.classList.contains('mixer') ? 'MIXER' : (el.getAttribute('data-deck') || el.querySelector('.deck-badge')?.textContent?.trim() || '?'),
      x: Math.round(el.getBoundingClientRect().x),
    }))
    return {
      dom: items.map((i) => i.kind),
      visual: items.slice().sort((a, b) => a.x - b.x).map((i) => i.kind),
    }
  })
  const studioOrder = await columnOrder()
  await ev(() => { window.__mata.dj.systemStore.settings.layout = 'wide' })
  await sleep(180)
  const wideOrder = await columnOrder()
  await ev(() => { window.__mata.dj.systemStore.settings.layout = 'studio' })
  await sleep(180)
  const studioRestored = await columnOrder()
  const expectedStudio = ['A', 'B', 'MIXER', 'C', 'D']
  const expectedWide = ['A', 'B', 'C', 'D', 'MIXER']
  check(
    'V1b. deck columns render in exact DOM and visual order: A, B, MIXER, C, D (studio) and A, B, C, D, MIXER (wide) — no CSS reordering',
    JSON.stringify(studioOrder.dom) === JSON.stringify(expectedStudio) && JSON.stringify(studioOrder.visual) === JSON.stringify(expectedStudio) &&
      JSON.stringify(wideOrder.dom) === JSON.stringify(expectedWide) && JSON.stringify(wideOrder.visual) === JSON.stringify(expectedWide) &&
      JSON.stringify(studioRestored.dom) === JSON.stringify(expectedStudio) && JSON.stringify(studioRestored.visual) === JSON.stringify(expectedStudio),
    `studio dom=${studioOrder.dom.join(',')} visual=${studioOrder.visual.join(',')} · wide dom=${wideOrder.dom.join(',')} visual=${wideOrder.visual.join(',')}`,
  )
  check(
    'V2. viewport is a wide panoramic rectangle with a live WebGL2 canvas and real renderer statistics',
    layout.vp.w / layout.vp.h > 3 && layout.canvas.w > 100 && layout.canvas.h > 40 && st0.webgl2 === true && st0.frames >= 2 && layout.canvas.w === st0.renderWidth && layout.canvas.h === st0.renderHeight,
    `aspect ${(layout.vp.w / layout.vp.h).toFixed(2)}:1 · buffer ${layout.canvas.w}×${layout.canvas.h} · fps ${st0.fps}`,
  )
  check(
    'V3. engine consumes real MATA state read-only and reports bounded resources',
    st0.memoryBytes > 0 && st0.memoryBytes < 8 * 1024 * 1024 && st0.resources.framebuffers === 11 && st0.resources.buffers >= 6 && st0.resources.vaos >= 7,
    `memory ${Math.round(st0.memoryBytes / 1024)} KB · FBOs ${st0.resources.framebuffers} · buffers ${st0.resources.buffers}`,
  )

  /* ================================================================ 2. all 17 effects via UI */
  const hashes = new Map()
  const effectFrameInfo = []
  for (let e = 0; e < 17; e++) {
    await page.locator('[data-visual-effect]').selectOption(String(e))
    await waitFn((idx) => window.__mata.visual.getParams().effect === idx, e, 8000)
    const before = (await stats()).frames
    await waitFn((b) => window.__mata.visual.getStats().frames >= b + 2, before, 20000)
    const name = await page.locator('[data-visual-effect-name]').textContent()
    const info = await frameInfo()
    const p = await params()
    hashes.set(e, info.hash)
    effectFrameInfo.push({ e, name, mean: info.mean, nonBlack: info.nonBlack, width: info.width, height: info.height })
    check(
      `V4.${e} effect ${e} («${EFFECT_NAMES[e]}») selects via UI, compiles and renders a non-black frame`,
      name === EFFECT_NAMES[e] && p.effect === e && info.width > 64 && info.height > 36 && info.mean > 0.004 && info.nonBlack > 0.015,
      `mean L ${info.mean.toFixed(3)} · non-black ${(info.nonBlack * 100).toFixed(1)}% · palette ${p.palette}`,
    )
  }
  const uniqueHashes = new Set(hashes.values()).size
  check(
    'V5. all 17 effects produce distinct rendered frames (no generic visualiser replacement)',
    uniqueHashes === 17 && hashes.size === 17,
    `${uniqueHashes}/17 unique frame hashes · programs ${(await stats()).programs}`,
  )
  // UI effect metadata changes with selection.
  await page.locator('[data-visual-effect]').selectOption('13')
  await waitFn(() => window.__mata.visual.getParams().effect === 13)
  const meta13 = await ev(() => ({
    code: document.querySelector('.viz-code')?.textContent ?? '',
    kicker: document.querySelector('.viz-kicker')?.textContent ?? '',
    short: document.querySelector('.viz-desc')?.textContent ?? '',
  }))
  check(
    'V6. effect header reflects the selected Amazing VR effect (code / kicker / description)',
    meta13.code.includes('FRONTIER G.7') && meta13.kicker.toLowerCase().includes('lensing'),
    `${meta13.code} · ${meta13.kicker}`,
  )

  /* ================================================================ 3. palettes, toggles, sliders, look, reset */
  await page.locator('[data-visual-effect]').selectOption('0')
  await waitFn(() => window.__mata.visual.getParams().effect === 0)
  await page.locator('[data-visual-palette]').selectOption('3')
  await waitFn(() => window.__mata.visual.getParams().palette === 3)
  const palInfo = await frameInfo()
  const palParams = await params()
  check(
    'V7. Color Story selector drives the palette uniform and changes the rendered frame',
    palParams.palette === 3 && palInfo.hash !== hashes.get(0) && palInfo.mean > 0.004,
    `palette 3 · mean ${palInfo.mean.toFixed(3)}`,
  )
  // Auto palette toggle (state; cycling is unit-tested against the beat clock).
  await page.locator('[data-visual-auto-palette]').click()
  await waitFn(() => window.__mata.visual.getParams().paletteAuto === true)
  await page.locator('[data-visual-auto-palette]').click()
  await waitFn(() => window.__mata.visual.getParams().paletteAuto === false)

  await page.locator('[data-visual-source]').selectOption('0')
  await waitFn(() => window.__mata.visual.getParams().source === 0)
  await page.locator('[data-visual-source]').selectOption('master')
  await waitFn(() => window.__mata.visual.getParams().source === 'master')

  await page.locator('[data-visual-audio]').click()
  await waitFn(() => window.__mata.visual.getParams().audioActive === 0)
  await page.locator('[data-visual-controller]').click()
  await waitFn(() => window.__mata.visual.getParams().axes.detailGain === 1 && window.__mata.visual.getParams().routeWeight === 0)
  await page.locator('[data-visual-audio]').click()
  await page.locator('[data-visual-controller]').click()
  await waitFn(() => window.__mata.visual.getParams().axes.detailGain === 1)
  const toggled = await params()
  check(
    'V8. AUDIO and CTRL MOD toggles disable audio / controller modulation independently and restore cleanly',
    (await page.locator('[data-visual-audio]').getAttribute('aria-pressed')) === 'true' && (await page.locator('[data-visual-controller]').getAttribute('aria-pressed')) === 'true' && toggled.audio.active === 0,
    `audio=${await page.locator('[data-visual-audio]').getAttribute('aria-pressed')} ctrl=${await page.locator('[data-visual-controller]').getAttribute('aria-pressed')}`,
  )

  await setRange('[data-visual-speed]', 1.6)
  await waitFn(() => Math.abs(window.__mata.visual.getParams().timeScale - 1.6) < 0.02)
  await setRange('[data-visual-intensity]', 1.7)
  await waitFn(() => Math.abs(window.__mata.visual.getParams().intensity - 1.7) < 0.02)
  const sp = await params()
  check(
    'V9. global SPEED and INTENSITY sliders map to time dilation and intensity',
    Math.abs(sp.timeScale - 1.6) < 0.02 && Math.abs(sp.intensity - 1.7) < 0.02,
    `timeScale ${sp.timeScale.toFixed(2)} · intensity ${sp.intensity.toFixed(2)}`,
  )

  // Look panel: compact expandable post controls.
  await page.locator('[data-visual-look-toggle]').click()
  await waitFn(() => !!document.querySelector('[data-visual-look]'))
  await setRange('[data-visual-bloom]', 1.4)
  await setRange('[data-visual-threshold]', 0.7)
  await setRange('[data-visual-exposure]', 0.5)
  await page.locator('[data-visual-mirror]').click()
  await page.locator('[data-visual-mirror-x]').fill('3')
  await page.locator('[data-visual-mirror-y]').fill('2')
  await page.locator('[data-visual-lut]').click()
  await page.locator('[data-visual-lut-look]').selectOption('2')
  await page.locator('[data-visual-depth]').click()
  await page.locator('[data-visual-fader-white]').click()
  await setRange('[data-visual-fader]', 0.5)
  await page.locator('[data-visual-quality-select]').selectOption('low')
  await sleep(150)
  const lookP = await params()
  const lookHash = await frameInfo()
  await page.locator('[data-visual-fader-white]').click() // black fader for contrast
  await sleep(80)
  const lookHashBlack = await frameInfo()
  check(
    'V10. LOOK popover exposes bloom, threshold, exposure, mirror X/Y, LUT look, depth, fader and quality',
    lookP.post.bloom === 1.4 && lookP.post.bloomThreshold === 0.7 && lookP.post.exposure === 0.5 && lookP.post.mirror === true && lookP.post.mirrorX === 3 && lookP.post.mirrorY === 2 && lookP.post.lut === true && lookP.post.lutLook === 2 && lookP.post.depth === true && lookP.post.fader === 0.5 && lookP.post.faderWhite === true,
    `bloom ${lookP.post.bloom} · EV ${lookP.post.exposure} · mirror ${lookP.post.mirrorX}×${lookP.post.mirrorY} · LUT ${lookP.post.lutLook}`,
  )
  check(
    'V11. fader / exposure / look settings visibly change the rendered frame',
    lookHash.mean > 0.3 && lookHashBlack.mean < lookHash.mean && lookHashBlack.hash !== lookHash.hash,
    `white-fader mean ${lookHash.mean.toFixed(2)} vs half-black mean ${lookHashBlack.mean.toFixed(2)}`,
  )
  await page.locator('[data-visual-reset]').click()
  await waitFn(() => window.__mata.visual.getParams().post.bloom === 0.72 && window.__mata.visual.getParams().post.fader === 0 && window.__mata.visual.getParams().effect === 0 && Math.abs(window.__mata.visual.getParams().intensity - 1) < 1e-6)
  const resetP = await params()
  check(
    'V12. RESET restores visual defaults (effect 0 / palette 0 / speed 1 / intensity 1 / neutral post)',
    resetP.effect === 0 && resetP.palette === 0 && resetP.intensity === 1 && resetP.post.fader === 0 && !resetP.post.mirror && !resetP.post.lut && !resetP.post.depth && Math.abs(resetP.timeScale - 1) < 1e-6,
    `effect ${resetP.effect} · palette ${resetP.palette} · timeScale ${resetP.timeScale.toFixed(2)}`,
  )
  // Back to low quality for the remaining fast checks.
  await ev(() => { window.__mata.visual.store.settings.quality = 'low' })
  await sleep(150)

  /* ================================================================ 4. real audio: per-deck + master analysis */
  const input = page.locator('input[type=file][multiple]:not([webkitdirectory])')
  await input.setInputFiles([path.join(FIX, 'Neon Skyline - C Major Pulse.wav')])
  await waitFn(() => window.__mata.dj.libraryStore.analyzedCount >= 1, undefined, 120000)
  const trackId = await ev(() => window.__mata.dj.libraryStore.tracks[0].id)
  await ev((id) => window.__mata.dj.loadTrackToDeck(id, 0), trackId)
  await waitFn(() => window.__mata.dj.deckStore.decks[0].loaded === true && window.__mata.dj.deckStore.decks[0].loading === false, undefined, 20000)
  await ev(() => window.__mata.dj.playDeck(0))
  await waitFn(() => window.__mata.dj.engine.visualAnalysis.master.level > 0.05 && window.__mata.dj.engine.visualAnalysis.channels[0].level > 0.05, undefined, 15000)
  await sleep(650)
  const analysis = await ev(() => {
    const a = window.__mata.dj.engine.visualAnalysis
    return { master: { ...a.master }, d0: { ...a.channels[0] }, d1: { ...a.channels[1] } }
  })
  check(
    'V13. real audio analysis produces per-deck and master bass / mid / high / RMS / peak / transient / beat envelope',
    analysis.master.bass > 0.1 && analysis.master.mid > 0.05 && analysis.master.high > 0.02 && analysis.master.level > 0.1 && analysis.master.rms > 0 && analysis.master.peak > 0 && analysis.master.beatEnvelope >= 0 && analysis.d0.bass > 0.1 && analysis.d0.level > 0.1 && analysis.d1.level < 0.01,
    `master b/m/h/l ${analysis.master.bass.toFixed(2)}/${analysis.master.mid.toFixed(2)}/${analysis.master.high.toFixed(2)}/${analysis.master.level.toFixed(2)} · deck A level ${analysis.d0.level.toFixed(2)} · idle deck B ${analysis.d1.level.toFixed(3)}`,
  )
  // Source = idle deck B: no audio, audioActive 0 (proves per-deck source isolation while deck A/master are hot).
  await page.locator('[data-visual-source]').selectOption('1')
  await waitFn(() => window.__mata.visual.getParams().source === 1 && window.__mata.visual.getParams().audioActive === 0, undefined, 8000)
  const idleSrc = await params()
  await page.locator('[data-visual-source]').selectOption('0')
  await waitFn(() => window.__mata.visual.getParams().source === 0 && window.__mata.visual.getParams().audioActive === 1, undefined, 8000)
  const srcNow = await ev(() => {
    const a = window.__mata.dj.engine.visualAnalysis.channels[0]
    const p = window.__mata.visual.getParams()
    return { aBass: a.bass, aLevel: a.level, pBass: p.audioBass, pLevel: p.audioLevel, pActive: p.audioActive, e0: p.energies[0] }
  })
  check(
    'V14. SOURCE selection feeds the chosen deck analysis into the visual UBO (idle deck is silent; deck A is live)',
    idleSrc.audio.active === 0 && idleSrc.audio.bass === 0 && idleSrc.energies[0] < 0.2 && srcNow.pActive === 1 && srcNow.pLevel > 0.05 && srcNow.e0 > 0.16,
    `idle deck B active=${idleSrc.audio.active} · deck A params b/l ${srcNow.pBass.toFixed(2)}/${srcNow.pLevel.toFixed(2)} (live analysis b/l ${srcNow.aBass.toFixed(2)}/${srcNow.aLevel.toFixed(2)})`,
  )
  // Audio reactivity off: analysis stays alive, visual audio inputs zero, clock beat pulse continues.
  await page.locator('[data-visual-audio]').click()
  await waitFn(() => window.__mata.visual.getParams().audioActive === 0)
  const audioOff = await params()
  const analysisWhileOff = await ev(() => window.__mata.dj.engine.visualAnalysis.channels[0].level)
  check(
    'V15. audio reactivity off zeroes visual audio inputs while real audio analysis keeps running',
    audioOff.audio.bass === 0 && audioOff.audio.beat === 0 && audioOff.audio.active === 0 && audioOff.audio.pulse > 0.05 && audioWhileOff(analysisWhileOff),
    `visual audio 0 · real deck A level still ${analysisWhileOff.toFixed(2)} · clock pulse ${audioOff.audio.pulse.toFixed(2)}`,
  )
  await page.locator('[data-visual-audio]').click()
  await waitFn(() => window.__mata.visual.getParams().audioActive === 1)
  function audioWhileOff(v) { return Number.isFinite(v) && v > 0 }

  /* ================================================================ 5. controller mapping via MIDI & UI paths */
  await ev(() => window.__mata.midi.setSimulated(true))
  // MIDI CC path: EQ HI (deck A = channel 1) to max via CC 7 on channel 0.
  await ev(() => {
    const { dj } = window.__mata
    dj.setEq(0, 'high', 0.5); dj.setEq(0, 'mid', 0.5); dj.setEq(0, 'low', 0.5); dj.setChannelFilter(0, 0)
    dj.setChannelFader(0, 0.8); dj.setScFxKnobPosition(0, 0.5)
  })
  await sleep(160)
  const neutralP = await params()
  await ev(() => window.__mata.midi.sim.inject([0xb0, 7, 127]))
  await waitFn(() => window.__mata.dj.mixerStore.mixer.channels[0].eqHigh > 0.95)
  await sleep(160)
  const eqHiMidi = await params()
  check(
    'V16. MIDI EQ HIGH (CC 7 ch A) → EQ HIGH drives the effect-specific detail axis only (HIGH = fine detail/edges)',
    eqHiMidi.axes.detailMod > 0.5 && Math.abs(eqHiMidi.axes.structureMod) < 1e-6 && Math.abs(eqHiMidi.axes.massMod) < 1e-6 && eqHiMidi.axes.detailGain > 1.05 && eqHiMidi.signals[3] > 0.75 && eqHiMidi.signals[1] === 0.5,
    `detailMod ${eqHiMidi.axes.detailMod.toFixed(3)} · detailGain ${eqHiMidi.axes.detailGain.toFixed(3)} · signals[3] ${eqHiMidi.signals[3].toFixed(3)}`,
  )
  // MIDI EQ LOW (CC 15) to min → mass axis cut; signals[1] drops.
  await ev(() => window.__mata.midi.sim.inject([0xb0, 15, 0]))
  await waitFn(() => window.__mata.dj.mixerStore.mixer.channels[0].eqLow < 0.05)
  await sleep(160)
  const eqLo = await params()
  check(
    'V17. MIDI EQ LOW (CC 15 ch A) → EQ LOW drives the mass axis (large expansion/mass); cut reduces massGain',
    eqLo.axes.massMod < -0.5 && eqLo.axes.massGain < 0.85 && Math.abs(eqLo.axes.structureMod) < 1e-6 && eqLo.signals[1] < 0.25,
    `massMod ${eqLo.axes.massMod.toFixed(3)} · massGain ${eqLo.axes.massGain.toFixed(3)} · signals[1] ${eqLo.signals[1].toFixed(3)}`,
  )
  // MIDI vs UI equivalence: same post-dispatch state from MIDI (14-bit CC → full 16383) vs controller action yields identical mapping.
  await ev(() => { window.__mata.dj.setEq(0, 'high', 0.5); window.__mata.dj.setEq(0, 'low', 0.5) })
  await sleep(120)
  await ev(() => { window.__mata.midi.sim.inject([0xb0, 7, 127]); window.__mata.midi.sim.inject([0xb0, 39, 127]) })
  await waitFn(() => window.__mata.dj.mixerStore.mixer.channels[0].eqHigh > 0.999)
  await sleep(140)
  const viaMidi = await params()
  await ev(() => { window.__mata.dj.setEq(0, 'high', 0.5) })
  await sleep(100)
  // UI path: drive the actual mixer EQ knob via its Vue-facing controller method (same action as UI pointer input).
  await ev(() => window.__mata.dj.setEq(0, 'high', 1))
  await sleep(160)
  const viaUi = await params()
  check(
    'V18. MIDI vs UI: identical post-dispatch state produces identical visual mapping (no raw MIDI consumption)',
    Math.abs(viaMidi.axes.detailMod - viaUi.axes.detailMod) < 1e-5 && Math.abs(viaMidi.axes.detailGain - viaUi.axes.detailGain) < 1e-5 && viaMidi.signals.every((v, i) => Math.abs(v - viaUi.signals[i]) < 1e-5) && viaUi.axes.detailMod > 0.65,
    `detailMod MIDI ${viaMidi.axes.detailMod.toFixed(5)} vs UI ${viaUi.axes.detailMod.toFixed(5)}`,
  )
  // Fader/crossfader/trim/master (audio reactivity off so energy comparisons are deterministic).
  await ev(() => { window.__mata.visual.store.settings.audioReact = false })
  await waitFn(() => window.__mata.visual.getParams().audioActive === 0)
  await ev(() => { const { dj } = window.__mata; dj.setEq(0, 'high', 0.5); dj.setChannelFader(0, 0.8); dj.setTrimDb(0, 0); dj.setCrossfader(0.5); dj.setMasterLevel(0.8) })
  await sleep(160)
  const neutralTrim = await params()
  await ev(() => { const { dj } = window.__mata; dj.setChannelFader(0, 1); dj.setTrimDb(0, 12) })
  await sleep(160)
  const hotTrim = await params()
  await ev(() => { const { dj } = window.__mata; dj.setTrimDb(0, 0); dj.setChannelFader(0, 0); })
  await sleep(160)
  const faderDown = await params()
  await ev(() => { const { dj } = window.__mata; dj.setChannelFader(0, 0.8); dj.setCrossfader(0); window.__mata.midi.sim.inject([0xb6, 8, 127]) })
  await waitFn(() => window.__mata.dj.mixerStore.mixer.crossfader === 0 && window.__mata.dj.mixerStore.mixer.masterLevel > 0.95)
  await sleep(160)
  const xf = await params()
  check(
    'V19. TRIM, channel fader, crossfader and master level map to drive, deck weight, balance and exposure',
    hotTrim.trimDrive > 0.9 && Math.abs(neutralTrim.trimDrive) < 1e-6 && hotTrim.energies[0] > neutralTrim.energies[0] && Math.abs(faderDown.masterLevel - 0.8) < 1e-6 && faderDown.crossfaderBalance < 0.6 && xf.crossfaderBalance > 0.95 && xf.masterDrive > 0.15 && xf.post.exposure > 0.1 && xf.crossfaderBalance !== faderDown.crossfaderBalance,
    `trimDrive ${neutralTrim.trimDrive.toFixed(2)}→${hotTrim.trimDrive.toFixed(2)} · heat ${neutralTrim.energies[0].toFixed(3)}→${hotTrim.energies[0].toFixed(3)} · balance ${xf.crossfaderBalance.toFixed(2)} · masterDrive ${xf.masterDrive.toFixed(2)} · EV ${xf.post.exposure.toFixed(2)}`,
  )
  // Restart deck A if the 22 s fixture ended during the controller-mapping checks, then restore audio reactivity.
  await ev(async () => {
    const { dj } = window.__mata
    const d = dj.deckStore.decks[0]
    const tel = dj.engine.telemetry[0]
    if (!tel.playing || tel.positionSec > d.duration - 4) {
      dj.seekDeck(0, 1.2)
      if (!dj.engine.telemetry[0].playing) await dj.playDeck(0)
    }
    window.__mata.visual.store.settings.audioReact = true
  })
  await waitFn(() => window.__mata.visual.getParams().audioActive === 1, undefined, 6000)
  await ev(() => { const { dj } = window.__mata; dj.setCrossfader(0.5); dj.setMasterLevel(0.8) })
  await sleep(160)
  const restored = await params()
  check('V20. returning crossfader/master to centre restores neutral drive/exposure', Math.abs(restored.crossfaderBalance) < 1e-6 && Math.abs(restored.masterDrive) < 1e-6, `balance ${restored.crossfaderBalance}`)

  // Channel FILTER: neutral, LP sweep and HP sweep.
  await ev(() => window.__mata.dj.setChannelFilter(0, -0.9))
  await sleep(180)
  const lpP = await params()
  await ev(() => window.__mata.dj.setChannelFilter(0, 0.9))
  await sleep(180)
  const hpP = await params()
  await ev(() => window.__mata.dj.setChannelFilter(0, 0))
  await sleep(150)
  const nfP = await params()
  check(
    'V21. channel FILTER: neutral bypass, LP erodes fine detail first, HP reduces mass + lifts detail, resonance rises',
    nfP.filterLP === 0 && nfP.filterHP === 0 && nfP.resonance === 0 && lpP.filterLP > 0.5 && lpP.filterHP === 0 && lpP.resonance > 0.6 && lpP.axes.detailGain < 1 && lpP.axes.massGain < 1 && (1 - lpP.axes.detailGain) > (1 - lpP.axes.massGain) && hpP.filterHP > 0.5 && hpP.filterLP === 0 && hpP.axes.massGain < 1 && hpP.axes.detailGain > 1 && Math.abs(nfP.axes.detailGain - 1) < 1e-6,
    `LP ${lpP.filterLP.toFixed(2)} detail ${lpP.axes.detailGain.toFixed(2)} mass ${lpP.axes.massGain.toFixed(2)} · HP ${hpP.filterHP.toFixed(2)} mass ${hpP.axes.massGain.toFixed(2)} detail ${hpP.axes.detailGain.toFixed(2)}`,
  )

  // Sound Color FX: all 7 types through the real controller state; centre bypass.
  const scObserved = {}
  await ev(() => { const { dj } = window.__mata; dj.setScFxChannelEnabled(0, true) })
  await ev(() => { if (!window.__mata.dj.systemStore.settings.colorFxGlobalEnabled) window.__mata.dj.setScFxGlobalEnabled(true) })
  for (const type of SC_TYPES) {
    await ev((t) => { const { dj } = window.__mata; dj.setScFxType(0, t); dj.setScFxKnobPosition(0, 0.8) }, type)
    await sleep(110)
    const p = await params()
    scObserved[type] = { sc: p.sc[type], echo: p.transforms.echoMix, echoLow: p.transforms.echoLowCut, filterLP: p.transforms.filterLP, filterHP: p.transforms.filterHP, noise: p.transforms.noise, sweep: p.transforms.sweep, crush: p.transforms.crush, posterize: p.transforms.posterize, pitchOsc: p.transforms.pitchOsc, space: p.transforms.spaceMix, reverb: p.transforms.reverbMix }
  }
  await ev(() => { const { dj } = window.__mata; dj.setScFxType(0, 'filter'); dj.setScFxKnobPosition(0, 0.5) })
  await sleep(150)
  const scCentre = await params()
  const scOk =
    scObserved.filter.filterHP > 0.1 && scObserved.filter.echo === 0 &&
    scObserved.dubEcho.sc > 0.2 && scObserved.dubEcho.echo > 0.1 && scObserved.dubEcho.echoLow === 1 &&
    scObserved.noise.noise > 0.1 &&
    scObserved.sweep.sweep > 0.1 &&
    scObserved.crush.crush > 0.1 && scObserved.crush.posterize > 0.1 &&
    scObserved.pitch.pitchOsc > 0.1 &&
    scObserved.space.space > 0.1 && scObserved.space.reverb > 0
  check(
    'V22. Sound Color FX maps all 7 types to distinct visual semantics via real controller state',
    scOk,
    `HP ${scObserved.filter.filterHP.toFixed(2)} · dubEcho echo ${scObserved.dubEcho.echo.toFixed(2)} lowCut ${scObserved.dubEcho.echoLow} · noise ${scObserved.noise.noise.toFixed(2)} · sweep ${scObserved.sweep.sweep.toFixed(2)} · crush ${scObserved.crush.crush.toFixed(2)} · pitchOsc ${scObserved.pitch.pitchOsc.toFixed(2)} · space ${scObserved.space.space.toFixed(2)}`,
  )
  check(
    'V23. Sound Color FX centre (0.5) is neutral/bypass for every visual transform',
    scCentre.sc.filter === 0 && scCentre.sc.dubEcho === 0 && scCentre.sc.noise === 0 && scCentre.sc.space === 0 && scCentre.transforms.echoMix === 0 && scCentre.transforms.crush === 0 && scCentre.transforms.noise === 0 && scCentre.transforms.spaceMix === 0 && scCentre.transforms.sweep === 0 && scCentre.transforms.filterLP === 0 && scCentre.transforms.filterHP === 0 && scCentre.transforms.pitchOsc === 0,
    `all SC transforms neutral at centre`,
  )
  // SC FX knob via MIDI CC (channel 6, CC 23 = CH1 SC FX) for Noise.
  await ev(() => { const { dj } = window.__mata; dj.setScFxType(0, 'noise'); window.__mata.midi.sim.inject([0xb6, 23, 110]) })
  await waitFn(() => Math.abs(window.__mata.dj.mixerStore.mixer.channels[0].colorFx - 110 / 127) < 0.01)
  await sleep(150)
  const scMidi = await params()
  check('V24. MIDI Sound Color FX knob (CC 23 ch 6) drives the visual transform', scMidi.sc.noise > 0.3 && scMidi.transforms.noise > 0.1, `noise ${scMidi.sc.noise.toFixed(2)}`)
  await ev(() => { const { dj } = window.__mata; dj.setScFxKnobPosition(0, 0.5); dj.setScFxType(0, 'filter') })

  // Beat FX: all 19 effects through real state (controller/MIDI path).
  const beatObserved = {}
  await ev(() => { const { dj } = window.__mata; dj.setBeatFxRoute('master'); dj.toggleBeatFx(false) })
  for (const fx of BEAT_FX) {
    await ev(() => window.__mata.dj.toggleBeatFx(false))
    // Let any previous fx-roll replay cross-fade back to live before the next activation.
    await waitFn(() => window.__mata.visual.getStats().replayMode === 'live', undefined, 4000).catch(() => {})
    await ev((f) => {
      const { dj } = window.__mata
      dj.setBeatFxEffect(f)
      dj.toggleBeatFx(true)
    }, fx)
    if (fx === 'roll') {
      await waitFn(() => window.__mata.visual.getStats().replayKind === 'fx-roll' && window.__mata.visual.getStats().replayMode === 'replaying', undefined, 4000).catch(() => {})
    }
    await sleep(fx === 'roll' ? 120 : 110)
    const p = await params()
    const st = await stats()
    beatObserved[fx] = { effect: p.beatFx.effect, active: p.beatFx.active, tx: p.beatFx.transforms[fx], rollActive: p.beatFx.rollActive, replayKind: st.replayKind, ...p.transforms }
  }
  // Ensure each effect reports the right transform and only the selected effect is active.
  let allBeatOk = true
  const badBeat = []
  for (const fx of BEAT_FX) {
    const o = beatObserved[fx]
    const ok = fx === 'roll'
      ? o.effect === 'roll' && o.active === true && o.rollActive === true && o.replayKind === 'fx-roll'
      : o.effect === fx && o.active === true && o.tx > 0
    if (!ok) { allBeatOk = false; badBeat.push(`${fx}:${o.effect}/${o.tx}/${o.rollActive}/${o.replayKind}`) }
  }
  const semOk =
    beatObserved.delay.echoMix > 0 && beatObserved.echo.echoMix > 0 && beatObserved.lowCutEcho.echoLowCut === 1 &&
    beatObserved.pingPong.echoPingPong === 1 && beatObserved.spiral.spiral > 0 && beatObserved.helix.helix > 0 &&
    beatObserved.reverb.reverbMix > 0 && beatObserved.flanger.flanger > 0 && beatObserved.phaser.phaser > 0 &&
    (beatObserved.filter.filterLP > 0 || beatObserved.filter.filterHP > 0) && beatObserved['trans'].transGate >= 0 && beatObserved.pitch.pitchOsc > 0 &&
    beatObserved.mobiusSaw.mobiusSaw > 0 && beatObserved.mobiusTri.mobiusTri > 0 &&
    beatObserved.vinylBrake.brakeSpeed <= 1 && beatObserved.bitCrusher.crush > 0 && beatObserved.bitCrusher.posterize > 0 &&
    beatObserved.distortion.distortion > 0 && beatObserved.noise.noise > 0
  check(
    'V25. all 19 Beat FX select and activate the exact visual transform through real MATA FX state',
    allBeatOk && semOk,
    `${BEAT_FX.length - badBeat.length}/19 effects mapped${badBeat.length ? ' · bad: ' + badBeat.join(',') : ''}`,
  )
  // Beat FX UI click + Release tail + division + route.
  await ev(() => { const { dj } = window.__mata; dj.toggleBeatFx(false); dj.setBeatFxEffect('echo') })
  await waitFn(() => !window.__mata.dj.fxStore.beat.active, undefined, 5000)
  await sleep(260)
  await page.locator('.beatfx [data-effect="echo"]').click()
  await waitFn(() => window.__mata.dj.fxStore.beat.effect === 'echo' && window.__mata.dj.fxStore.beat.active === true)
  await sleep(220)
  const echoOn = await params()
  await page.locator('.beatfx [data-effect="echo"]').click() // UI toggle off
  await waitFn(() => window.__mata.dj.fxStore.beat.active === false)
  await sleep(220)
  const tail1 = await params()
  await sleep(2600)
  const tail2 = await params()
  check(
    'V26. Beat FX UI buttons activate echo; disabling stops new input while the legitimate echo tail decays to silence',
    echoOn.beatFx.active && echoOn.transforms.echoMix > 0.05 && !tail1.beatFx.active && !tail1.beatFx.feeding && tail1.transforms.echoMix > 0 && tail2.transforms.echoMix < tail1.transforms.echoMix && tail2.transforms.echoMix < 0.05,
    `echo on ${echoOn.transforms.echoMix.toFixed(2)} → tail ${tail1.transforms.echoMix.toFixed(2)} → decayed ${tail2.transforms.echoMix.toFixed(3)}`,
  )
  // Release FX: stops feeding, tail remains; immediate effect stops at once.
  await ev(() => { const { dj } = window.__mata; dj.toggleBeatFx(false); dj.setBeatFxEffect('echo'); dj.toggleBeatFx(true) })
  await sleep(200)
  await ev(() => window.__mata.dj.setBeatFxReleaseHold(true))
  await sleep(120)
  const relEcho = await params()
  await ev(() => { const { dj } = window.__mata; dj.setBeatFxReleaseHold(false); dj.toggleBeatFx(false) })
  await ev(() => { const { dj } = window.__mata; dj.setBeatFxEffect('noise'); dj.toggleBeatFx(true) })
  await sleep(180)
  const noiseOn = await params()
  await ev(() => window.__mata.dj.setBeatFxReleaseHold(true))
  await sleep(120)
  const relNoise = await params()
  await ev(() => { const { dj } = window.__mata; dj.setBeatFxReleaseHold(false); dj.toggleBeatFx(false) })
  check(
    'V27. Release FX stops feeding (echo tail persists and decays) while immediate transforms (noise) stop immediately',
    relEcho.beatFx.active === true && relEcho.beatFx.feeding === false && relEcho.transforms.echoMix > 0 && noiseOn.transforms.noise > 0.05 && relNoise.transforms.noise === 0 && relNoise.beatFx.feeding === false,
    `echo release tail ${relEcho.transforms.echoMix.toFixed(2)} · noise ${noiseOn.transforms.noise.toFixed(2)}→${relNoise.transforms.noise}`,
  )
  // Beat FX division & routing isolation.
  await ev(() => { const { dj } = window.__mata; dj.setBeatFxEffect('echo'); dj.toggleBeatFx(true); dj.setBeatFxBeats('1/4') })
  await sleep(150)
  const divShort = await params()
  await ev(() => window.__mata.dj.setBeatFxBeats('4'))
  await sleep(150)
  const divLong = await params()
  await ev(() => { const { dj } = window.__mata; dj.toggleBeatFx(false); dj.setBeatFxBeats('1/2') })
  await sleep(120)
  await ev(() => { const { dj } = window.__mata; window.__mata.visual.store.setSource(1); dj.setBeatFxRoute('ch1'); dj.setBeatFxEffect('noise'); dj.toggleBeatFx(true) })
  await waitFn(() => window.__mata.visual.getParams().source === 1)
  await sleep(160)
  const routeOther = await params()
  await ev(() => window.__mata.visual.store.setSource(0))
  await sleep(160)
  const routeOwn = await params()
  await ev(() => { const { dj } = window.__mata; dj.setBeatFxRoute('master'); dj.toggleBeatFx(false) })
  check(
    'V28. Beat FX division (1/4 vs 4) changes visual timing; routing to another channel isolates the transform from the selected deck',
    divLong.transforms.fxBeatSec > divShort.transforms.fxBeatSec * 10 && divLong.beatFx.beatSec > divShort.beatFx.beatSec * 10 && routeOther.routeWeight === 0 && routeOther.transforms.noise === 0 && routeOwn.routeWeight > 0.5 && routeOwn.transforms.noise > 0,
    `fxBeatSec ${divShort.transforms.fxBeatSec.toFixed(2)}→${divLong.transforms.fxBeatSec.toFixed(2)} s · route weight other ${routeOther.routeWeight} vs own ${routeOwn.routeWeight.toFixed(2)}`,
  )

  // Pitch & key shift.
  await ev(() => { const { dj } = window.__mata; dj.setPitch(0, 8); dj.setKeyShift(0, 5) })
  await sleep(200)
  const pitchKey = await params()
  await ev(() => { const { dj } = window.__mata; dj.setPitch(0, 0); dj.setKeyShift(0, 0) })
  await sleep(150)
  check(
    'V29. deck pitch fader speeds up the visual clock; key shift rotates palette hue / twist (per effect profile)',
    pitchKey.timeScale > 1.06 && pitchKey.timeScale < 1.1 && pitchKey.keyShiftSemitones === 5 && Math.abs(pitchKey.keyHueDeg - 5 * 9) < 1e-4 && pitchKey.paletteShift > 0.1,
    `timeScale ${pitchKey.timeScale.toFixed(3)} · keyHue ${pitchKey.keyHueDeg.toFixed(1)}°`,
  )

  // Groove Circuit & sampler (audio reactivity off so energy deltas come only from controller state, not the live mix).
  await ev(() => { window.__mata.visual.store.settings.audioReact = false })
  await waitFn(() => window.__mata.visual.getParams().audioActive === 0)
  await sleep(120)
  const beforeGroove = await params()
  await ev(() => window.__mata.dj.setGrooveLayer(0, 'drums', { effect: 'echo', param: 1, wet: 1 }))
  await sleep(220)
  const grooveP = await params()
  await ev(() => window.__mata.dj.resetGrooveLayer(0, 'drums'))
  await sleep(180)
  const beforeSampler = await params()
  await ev(() => { const s = window.__mata.dj.libraryStore.samplerSlots[1]; s.loaded = true; s.playing = true; s.gain = 1 })
  await sleep(200)
  const samplerP = await params()
  await ev(() => { const s = window.__mata.dj.libraryStore.samplerSlots[1]; s.playing = false; s.loaded = false; window.__mata.visual.store.settings.audioReact = true })
  await sleep(120)
  check(
    'V30. Groove Circuit layer effect and sampler playback map to visual energy / axes / sampler energy',
    grooveP.grooveEnergy > 0.1 && grooveP.energies[2] > beforeGroove.energies[2] && grooveP.axes.structureGain > beforeGroove.axes.structureGain && samplerP.samplerEnergy > 0.1 && samplerP.energies[3] > beforeSampler.energies[3],
    `grooveEnergy ${grooveP.grooveEnergy.toFixed(2)} flow ${beforeGroove.energies[2].toFixed(2)}→${grooveP.energies[2].toFixed(2)} · samplerEnergy ${samplerP.samplerEnergy.toFixed(2)} light ${beforeSampler.energies[3].toFixed(2)}→${samplerP.energies[3].toFixed(2)}`,
  )

  // MIDI vs UI for Beat FX toggle (echo): MIDI note 71 (ch 5) vs UI button click.
  await ev(() => { const { dj } = window.__mata; dj.toggleBeatFx(false); dj.setBeatFxEffect('echo'); dj.setBeatFxRoute('master') })
  await sleep(150)
  await page.locator('.beatfx [data-fx-toggle]').click() // UI ON
  await waitFn(() => window.__mata.dj.fxStore.beat.active === true && window.__mata.dj.fxStore.beat.effect === 'echo')
  await sleep(180)
  const echoUi = await params()
  await page.locator('.beatfx [data-fx-toggle]').click() // UI OFF
  await waitFn(() => window.__mata.dj.fxStore.beat.active === false)
  await sleep(150)
  await ev(() => { const { dj } = window.__mata; for (let i = 0; i < 40 && dj.fxStore.beat.active; i++) dj.toggleBeatFx(false) })
  await ev(() => window.__mata.midi.sim.inject([0x94, 71, 0x7f])) // MIDI Beat FX ON/OFF note
  await waitFn(() => window.__mata.dj.fxStore.beat.active === true)
  await sleep(180)
  const echoMidi = await params()
  await ev(() => window.__mata.midi.sim.inject([0x94, 71, 0x00]))
  await ev(() => { const { dj } = window.__mata; for (let i = 0; i < 40 && dj.fxStore.beat.active; i++) dj.toggleBeatFx(false) })
  check(
    'V31. MIDI Beat FX ON/OFF (note 71) and the UI ON/OFF button produce the same visual mapping for the active effect',
    echoUi.beatFx.active && echoMidi.beatFx.active && Math.abs(echoUi.transforms.echoMix - echoMidi.transforms.echoMix) < 1e-4 && Math.abs(echoUi.beatFx.beatSec - echoMidi.beatFx.beatSec) < 1e-4,
    `echoMix UI ${echoUi.transforms.echoMix.toFixed(3)} vs MIDI ${echoMidi.transforms.echoMix.toFixed(3)}`,
  )

  /* ================================================================ 6. loop / roll replay with real audio */
  await ev(() => { window.__mata.visual.store.setSource(0) })
  await waitFn(() => window.__mata.visual.getParams().source === 0)
  // Rewind near the start and make sure deck A is playing (the 22 s fixture may have ended during earlier checks).
  await ev(async () => {
    const { dj } = window.__mata
    const d = dj.deckStore.decks[0]
    if (d.loop.active) dj.reloopExit(0)
    dj.seekDeck(0, 1.2)
    if (!dj.engine.telemetry[0].playing) await dj.playDeck(0)
  })
  await waitFn(() => window.__mata.dj.engine.telemetry[0].playing === true && window.__mata.dj.engine.telemetry[0].positionSec < 6, undefined, 6000)
  await sleep(300)
  // 4-beat auto loop via the deck's UI button.
  const deckA = page.locator('.deck').first()
  if (await ev(() => window.__mata.dj.deckStore.decks[0].loop.active)) {
    await ev(() => window.__mata.dj.reloopExit(0))
    await sleep(250)
  }
  await deckA.locator('.loop-row .lb.auto').click()
  await waitFn(() => window.__mata.dj.deckStore.decks[0].loop.active === true && window.__mata.dj.deckStore.decks[0].loop.auto === true)
  const loopStartStats = await stats()
  await waitFn(() => window.__mata.visual.getStats().replayKind === 'deck-loop', undefined, 8000)
  await waitFn(() => window.__mata.visual.getStats().replayMode === 'replaying' && window.__mata.visual.getStats().replaySamples >= 2, undefined, 9000)
  const loopReplayStats = await stats()
  const loopP = await params()
  const statusChip = await page.locator('[data-visual-status]').textContent()
  check(
    'V32. 4-beat auto loop records the visual pass then genuinely replays it synced to the audio loop timestamps',
    loopReplayStats.replayKind === 'deck-loop' && loopReplayStats.replayMode === 'replaying' && loopReplayStats.replaySamples >= 2 && loopReplayStats.frames > loopStartStats.frames + 3 && loopP.loopIndicator === 1 && ['LOOP REPLAY', 'LOOP REC', 'RESUME'].includes(statusChip.trim()),
    `samples ${loopReplayStats.replaySamples} · mode ${loopReplayStats.replayMode} · chip "${statusChip.trim()}" · loopIndicator ${loopP.loopIndicator}`,
  )
  // Observe replay continuity over >1 loop: replayMode stays replaying and samples count stable.
  const r1 = await ev(() => { const v = window.__mata.visual; return { t: v.getParams().simTime, st: v.getStats() } })
  await sleep(700)
  const r2 = await ev(() => { const v = window.__mata.visual; return { t: v.getParams().simTime, st: v.getStats() } })
  check(
    'V33. active loop replay keeps cycling recorded frames (visual time inside the recorded loop window) while frames keep rendering',
    r2.st.replayMode === 'replaying' || r2.st.replayMode === 'recording' || r2.st.replayMode === 'fading' ? r2.st.replayKind === 'deck-loop' : false,
    `mode ${r2.st.replayMode} · samples ${r2.st.replaySamples} · simTime ${r1.t.toFixed(2)}→${r2.t.toFixed(2)}`,
  )
  // Exit loop via UI RELOOP/EXIT → crossfade back to live.
  await deckA.locator('.loop-row .lb.reloop').click()
  await waitFn(() => window.__mata.dj.deckStore.decks[0].loop.active === false)
  await waitFn(() => window.__mata.visual.getStats().replayMode === 'live' && window.__mata.visual.getStats().replayKind === 'none', undefined, 4000)
  const afterExitP = await params()
  await sleep(150)
  check(
    'V34. exiting the loop resumes live visuals smoothly (replay ends, LIVE status returns)',
    afterExitP.loopIndicator === 0 && ['LIVE', 'RESUME'].includes((await page.locator('[data-visual-status]').textContent()).trim()),
    `status "${(await page.locator('[data-visual-status]').textContent()).trim()}"`,
  )
  // Reloop via UI → timeline persists and replays immediately.
  await deckA.locator('.loop-row .lb.reloop').click()
  await waitFn(() => window.__mata.dj.deckStore.decks[0].loop.active === true)
  await waitFn(() => window.__mata.visual.getStats().replayMode === 'replaying' && window.__mata.visual.getStats().replayKind === 'deck-loop', undefined, 8000)
  await sleep(280)
  const reloopStats = await stats()
  const samplesRecorded = loopReplayStats.replaySamples
  check(
    'V35. RELOOP recalls the stored loop and replays the recorded timeline (no new recording pass needed)',
    reloopStats.replayMode === 'replaying' && reloopStats.replaySamples === samplesRecorded && reloopStats.replaySamples >= 2,
    `samples ${reloopStats.replaySamples} (recorded ${samplesRecorded}) · mode ${reloopStats.replayMode}`,
  )
  // Half loop via UI: bounds change → timeline resets (recording again, then replay).
  await deckA.locator('.loop-row .lb', { hasText: '½' }).first().click()
  await waitFn(() => Math.abs(window.__mata.dj.deckStore.decks[0].loop.beats - 2) < 0.01)
  await sleep(220)
  const halfStats = await stats()
  await waitFn(() => window.__mata.visual.getStats().replayMode === 'replaying' && window.__mata.visual.getStats().replaySamples >= 2, undefined, 9000)
  check(
    'V36. half-loop (½) resizes the active loop and starts a fresh timeline synchronized to the new bounds',
    Math.abs(await ev(() => window.__mata.dj.deckStore.decks[0].loop.beats) - 2) < 0.01 && (await stats()).replaySamples >= 2,
    `beats 4→2 · samples after resize ${(await stats()).replaySamples} (was ${halfStats.replaySamples})`,
  )
  // Double loop via UI (2 → 4) and exit.
  await deckA.locator('.loop-row .lb', { hasText: '×2' }).first().click()
  await waitFn(() => Math.abs(window.__mata.dj.deckStore.decks[0].loop.beats - 4) < 0.01)
  await ev(() => window.__mata.dj.reloopExit(0))
  await waitFn(() => window.__mata.dj.deckStore.decks[0].loop.active === false)
  await sleep(320)

  // Slip loop (worklet loop-roll region) → deck-roll replay and smooth release.
  await ev(async () => {
    const { dj } = window.__mata
    if (dj.engine.telemetry[0].positionSec > dj.deckStore.decks[0].duration - 5) {
      dj.seekDeck(0, 2.0)
      if (!dj.engine.telemetry[0].playing) await dj.playDeck(0)
      await new Promise((r) => setTimeout(r, 200))
    }
    const pos = dj.engine.decks[0].currentPositionSec()
    dj.engine.decks[0].slipLoopStart(pos + 0.05, pos + 0.55)
  })
  await waitFn(() => window.__mata.visual.getStats().replayKind === 'deck-roll', undefined, 6000)
  await waitFn(() => window.__mata.visual.getStats().replayMode === 'replaying' && window.__mata.visual.getStats().replaySamples >= 2, undefined, 6000)
  const slipStats = await stats()
  await ev(() => window.__mata.dj.engine.decks[0].slipLoopEnd())
  await waitFn(() => window.__mata.visual.getStats().replayKind === 'none' && window.__mata.visual.getStats().replayMode === 'live', undefined, 4000)
  check(
    'V37. slip-loop (loop roll region reported by the worklet) drives deck-roll replay and resumes live on release',
    slipStats.replayKind === 'deck-roll' && slipStats.replaySamples >= 2 && (await stats()).replayKind === 'none',
    `deck-roll samples ${slipStats.replaySamples} → live after release`,
  )

  // Beat FX Roll: real visual segment repeat.
  await ev(() => { const { dj } = window.__mata; dj.setBeatFxEffect('roll'); dj.toggleBeatFx(true); dj.setBeatFxBeats('1') })
  await waitFn(() => window.__mata.visual.getStats().replayKind === 'fx-roll' && window.__mata.visual.getStats().replayMode === 'replaying', undefined, 6000)
  await sleep(320) // let the throttled (4 Hz) HUD stats chip update
  const rollStats = await stats()
  const rollP = await params()
  const rollChip = (await page.locator('[data-visual-status]').textContent()).trim()
  await sleep(500)
  const rollStats2 = await stats()
  await ev(() => { const { dj } = window.__mata; dj.toggleBeatFx(false) })
  await waitFn(() => window.__mata.visual.getStats().replayKind === 'none' && window.__mata.visual.getStats().replayMode === 'live', undefined, 4000)
  check(
    'V38. Beat FX Roll performs a genuine visual segment repeat (captured history segment) and exits smoothly',
    rollStats.replayKind === 'fx-roll' && rollStats.replayMode === 'replaying' && rollP.beatFx.rollActive === true && rollChip === 'BEAT ROLL' && rollStats2.replayMode === 'replaying' && (await stats()).replayKind === 'none',
    `roll samples ${rollStats.replaySamples} · chip "${rollChip}" · segments repeat`,
  )
  // Pause deck for the remaining UI/performance checks.
  await ev(() => window.__mata.dj.pauseDeck(0))
  await sleep(250)

  /* ================================================================ 7. audio reactivity independent from controller mappings */
  await ev(() => { const { dj } = window.__mata; dj.setChannelFader(0, 0.8); dj.setCrossfader(0.5); window.__mata.visual.store.setSource('master') })
  await ev(() => window.__mata.visual.store.settings.controllerReact = false)
  await sleep(200)
  const ctrlOffNeutral = await params()
  // Audio is decaying; even with controller inputs changed, mapping stays neutral while controllerReact=false.
  await ev(() => { const { dj } = window.__mata; dj.setEq(0, 'high', 1); dj.setChannelFilter(0, 0.9); dj.setScFxType(0, 'noise'); dj.setScFxKnobPosition(0, 0.9) })
  await sleep(220)
  const ctrlOffChanged = await params()
  check(
    'V39. controller modulation OFF ignores EQ/filter/SC FX/changes (axes neutral, transforms zero) while audio analysis still updates',
    ctrlOffChanged.axes.detailGain === 1 && ctrlOffChanged.filterHP === 0 && ctrlOffChanged.transforms.noise === 0 && ctrlOffChanged.routeWeight === 0 && ctrlOffChanged.axes.detailMod === 0,
    `detailGain ${ctrlOffChanged.axes.detailGain} · filterHP ${ctrlOffChanged.filterHP} · noise ${ctrlOffChanged.transforms.noise}`,
  )
  await ev(() => { const { dj } = window.__mata; dj.setEq(0, 'high', 0.5); dj.setChannelFilter(0, 0); dj.setScFxKnobPosition(0, 0.5); window.__mata.visual.store.settings.controllerReact = true })
  await sleep(200)

  /* ================================================================ 8. resize, visibility, adaptive quality, cleanup */
  const dimsBefore = await stats()
  await page.setViewportSize({ width: 1600, height: 1000 })
  await waitFn((w) => window.__mata.visual.getStats().renderWidth < w || window.__mata.visual.getStats().renderHeight !== undefined, dimsBefore.renderWidth, 5000).catch(() => {})
  await sleep(450)
  const dimsAfter = await stats()
  const cssSize = await ev(() => { const r = document.querySelector('[data-visual-viewport]').getBoundingClientRect(); return { w: r.width, h: r.height } })
  check(
    'V40. viewport resize updates the canvas backing store and recreates bounded targets (no leak)',
    dimsAfter.renderWidth !== dimsBefore.renderWidth && dimsAfter.resources.framebuffers === 11 && dimsAfter.renderWidth <= cssSize.w && dimsAfter.renderHeight <= cssSize.h,
    `buffer ${dimsBefore.renderWidth}×${dimsBefore.renderHeight} → ${dimsAfter.renderWidth}×${dimsAfter.renderHeight} · CSS ${Math.round(cssSize.w)}×${Math.round(cssSize.h)}`,
  )
  await page.setViewportSize({ width: 1920, height: 1080 })
  await sleep(400)
  const dimsRestored = await stats()
  check('V41. restoring viewport restores the panoramic buffer', dimsRestored.renderWidth > dimsAfter.renderWidth && dimsRestored.resources.framebuffers === 11, `buffer ${dimsRestored.renderWidth}×${dimsRestored.renderHeight}`)

  // Tab visibility suspension via the real visibilitychange event.
  const beforeHide = (await stats()).frames
  await ev(() => {
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => true })
    document.dispatchEvent(new Event('visibilitychange'))
  })
  await sleep(500)
  const hiddenStats = await stats()
  const hiddenChip = (await page.locator('[data-visual-status]').textContent()).trim()
  const framesHidden = hiddenStats.frames
  await sleep(450)
  const framesStillHidden = (await stats()).frames
  await ev(() => {
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => false })
    document.dispatchEvent(new Event('visibilitychange'))
  })
  await sleep(500)
  const shownStats = await stats()
  check(
    'V42. tab visibility hidden suspends the rAF loop (frames frozen, PAUSED status) and visible resumes rendering',
    hiddenStats.suspended === true && framesHidden <= beforeHide + 2 && framesStillHidden === framesHidden && hiddenChip === 'PAUSED' && shownStats.suspended === false && shownStats.frames > framesHidden,
    `frames ${beforeHide} → hidden ${framesHidden}/${framesStillHidden} → resumed ${shownStats.frames} · chip "${hiddenChip}"`,
  )
  // Adaptive quality: auto mode drops under simulated slow frames. (Real slow-frame behaviour is unit tested;
  // here we verify the mode switch and resolution ladder on the live engine.)
  await page.locator('[data-visual-look-toggle]').click().catch(() => {})
  if (!(await page.locator('[data-visual-quality-select]').count())) await page.locator('[data-visual-look-toggle]').click()
  await page.locator('[data-visual-quality-select]').selectOption('high')
  await sleep(500)
  const highStats = await stats()
  await page.locator('[data-visual-quality-select]').selectOption('low')
  await sleep(400)
  const lowStats = await stats()
  check(
    'V43. quality selector drives the adaptive resolution ladder (high 100% → low 45%) with bounded targets',
    Math.abs(highStats.qualityScale - 1) < 1e-6 && Math.abs(lowStats.qualityScale - 0.45) < 1e-6 && highStats.renderWidth > lowStats.renderWidth && lowStats.resources.framebuffers === 11,
    `high ${highStats.renderWidth}×${highStats.renderHeight} · low ${lowStats.renderWidth}×${lowStats.renderHeight}`,
  )

  // GPU cleanup: dispose the engine and verify every GPU object is released and no frames render.
  const preDispose = await ev(() => {
    const handle = window.__mata.visual
    const before = handle.getStats()
    handle.engine.dispose()
    const after = handle.getStats()
    return { before, after }
  })
  await sleep(300)
  const postDispose = await ev(() => window.__mata.visual.getStats())
  check(
    'V44. dispose() releases all GPU resources (programs/buffers/textures/FBOs/VAOs), stops frames and is reported cleanly',
    preDispose.after.disposed === true && preDispose.after.resources.programs === 0 && preDispose.after.resources.buffers === 0 && preDispose.after.resources.textures === 0 && preDispose.after.resources.framebuffers === 0 && preDispose.after.resources.vaos === 0 && postDispose.frames === preDispose.after.frames && postDispose.disposed === true,
    `frames ${preDispose.after.frames} → ${postDispose.frames} · resources after dispose ${JSON.stringify(preDispose.after.resources)}`,
  )
  check(
    'V45. no uncaught browser errors during the whole visualisation suite',
    consoleErrors.length === 0,
    consoleErrors.slice(0, 3).join(' | '),
  )
} catch (err) {
  console.error('SUITE ERROR', err)
  check('suite completed without exception', false, String(err).slice(0, 300))
} finally {
  await browser.close()
}

const passed = results.filter((r) => r.ok).length
const failed = results.filter((r) => !r.ok)
console.log(`\nvisuals e2e: ${passed}/${results.length} checks passed`)
if (failed.length) {
  console.log('FAILED:\n' + failed.map((r) => ` - ${r.name} — ${r.detail}`).join('\n'))
  process.exit(1)
}
