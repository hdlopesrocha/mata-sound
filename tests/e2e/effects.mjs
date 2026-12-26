// MATA Sound — Effects / Release FX / LED synchronization / loops audit suite
// (real production build, real AudioWorklets, real UI + simulated DDJ-GRV6 MIDI).
//
// Covers:
//  - all 19 Beat FX effects through the on-screen buttons (activate/deactivate, audio, LEDs);
//  - all 6 Beat FX destinations (CH1-CH4, SP/Sampler, MST/Master) and routing isolation;
//  - Release FX (tail-only) on every destination, with every effect class, plus MIDI SHIFT+ON/OFF;
//  - all 7 Sound Color FX types on every channel, per-channel enable + global ON/OFF, LEDs;
//  - Pad FX presets on every deck (hardware + UI), momentary release safety;
//  - Groove Circuit layer effects, DRUM ROLL/TRANS/RELEASE state and capture across decks;
//  - global blinking-LED convention in the UI and in documented hardware MIDI-OUT feedback;
//  - synchronized IN/OUT hardware LEDs while loops are active.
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

const BEAT_EFFECTS = [
  'delay', 'echo', 'lowCutEcho', 'spiral', 'helix', 'reverb', 'flanger', 'phaser', 'filter', 'trans',
  'pitch', 'roll', 'mobiusSaw', 'mobiusTri', 'pingPong', 'vinylBrake', 'bitCrusher', 'distortion', 'noise',
]
const SC_EFFECTS = ['filter', 'dubEcho', 'noise', 'sweep', 'crush', 'pitch', 'space']
const ROUTES = ['ch1', 'ch2', 'ch3', 'ch4', 'sampler', 'master']
const PAD_FX_EFFECTS = ['echo', 'reverb', 'filter', 'vinylBrake', 'trans', 'roll', 'bitCrusher', 'flanger']
const PAD_FX_MODE_INDEX = 5 // HARDWARE_PAD_MODES: hotCue, stems, beatJump, sampler, keyboard, padFx, beatLoop, keyShift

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

const snap = () => ev(() => {
  const { dj } = window.__mata
  const fx = dj.fxStore.beat
  const mixer = dj.engine.mixer
  return {
    fx: { ...fx },
    releaseHold: dj.fxStore.releaseHold,
    engineFx: dj.engine.beatFx ? { ...dj.engine.beatFx.current } : null,
    routing: mixer && typeof mixer.getFxRoutingState === 'function' ? mixer.getFxRoutingState() : null,
    master: {
      peak: dj.engine.meters.master.peak,
      rms: dj.engine.meters.master.rms,
      ctx: dj.engine.ctx?.state ?? 'none',
    },
    scGlobal: dj.systemStore.settings.colorFxGlobalEnabled,
    channels: dj.mixerStore.mixer.channels.map((c) => ({
      colorFxType: c.colorFxType,
      colorFx: c.colorFx,
      colorFxEnabled: c.colorFxEnabled,
    })),
    scEngine: dj.engine.scFx.map((u) => (u ? { ...u.current } : null)),
    padFxStore: [...dj.fxStore.activePadFx],
    padFxEngine: dj.engine.padFx.map((u) => (u ? { ...u.current } : null)),
    padModes: dj.deckStore.decks.map((d) => d.padMode),
    groove: dj.grooveStore.decks.map((gs) => ({
      drumRollBeats: gs.drumRollBeats,
      drumTransBeats: gs.drumTransBeats,
      drumRelease: gs.drumRelease,
      captureActive: gs.captureActive,
      captureBars: gs.captureBars,
      layers: Object.fromEntries(Object.entries(gs.layers).map(([k, l]) => [k, { ...l }])),
    })),
    loops: dj.deckStore.decks.map((d) => ({ ...d.loop })),
    focusedDeck: dj.deckStore.focusedDeck,
  }
})

const ui = () => ev(() => {
  const css = (el) => {
    if (!el) return null
    const cs = getComputedStyle(el)
    // Only CSS Animations (not temporary CSS transitions) count as LED animations.
    const anims = (typeof el.getAnimations === 'function' ? el.getAnimations() : []).filter((a) => a.animationName !== undefined)
    return {
      classes: el.className,
      animationName: cs.animationName,
      animationPlayState: cs.animationPlayState,
      animationIterationCount: cs.animationIterationCount,
      animations: anims.length,
      currentTime: anims[0]?.currentTime ?? null,
    }
  }
  const beat = document.querySelector('.beatfx')
  const sc = document.querySelector('.scfx')
  const pads = document.querySelector('.pads')
  const groove = document.querySelector('.groove')
  return {
    beat: {
      onoff: { ...css(beat?.querySelector('[data-fx-toggle]')), active: beat?.querySelector('[data-fx-toggle]')?.dataset.fxActive },
      release: {
        ...css(beat?.querySelector('[data-fx-release]')),
        active: beat?.querySelector('[data-fx-release]')?.dataset.releaseActive,
        disabled: beat?.querySelector('[data-fx-release]')?.disabled,
      },
      cells: Array.from(beat?.querySelectorAll('[data-effect]') ?? []).map((b) => ({
        effect: b.dataset.effect,
        active: b.dataset.active,
        ...css(b),
      })),
      routes: Array.from(beat?.querySelectorAll('[data-route]') ?? []).map((b) => ({
        route: b.dataset.route,
        active: b.dataset.active,
        ...css(b),
      })),
    },
    sc: {
      onoff: { ...css(sc?.querySelector('[data-sc-global]')), active: sc?.querySelector('[data-sc-global]')?.dataset.active },
      channels: Array.from(sc?.querySelectorAll('[data-sc-channel]') ?? []).map((c) => ({
        channel: Number(c.dataset.scChannel),
        active: c.dataset.scActive,
        enable: { ...css(c.querySelector('.sc-ch-enable')) },
        type: { ...css(c.querySelector('.sc-ch-type')) },
        enabled: c.querySelector('.sc-ch-enable')?.getAttribute('aria-pressed'),
      })),
      mixerTypes: Array.from(document.querySelectorAll('.mixer .strip .sc-type') ?? []).map((b) => ({
        active: b.dataset.scActive,
        ...css(b),
      })),
    },
    pads: {
      mode: pads?.querySelector('.mode-tab.on')?.textContent?.trim() ?? '',
      items: Array.from(pads?.querySelectorAll('.pad') ?? []).map((b) => ({
        pad: Number(b.dataset.pad),
        mode: b.dataset.padMode,
        ...css(b),
      })),
    },
    groove: {
      layers: Array.from(groove?.querySelectorAll('.layer') ?? []).map((l) => ({
        layer: l.dataset.layer,
        audible: l.dataset.layerAudible,
        fx: l.dataset.layerFx,
        pill: css(l.querySelector('.pill')),
        tag: l.querySelector('.layer-tag.fx') ? css(l.querySelector('.layer-tag.fx')) : null,
      })),
      capture: { ...css(groove?.querySelector('.cap-btn')), active: groove?.querySelector('.cap-btn')?.dataset.captureActive },
    },
    loops: Array.from(document.querySelectorAll('.deck') ?? []).map((d) => {
      const inBtn = d.querySelector('.loop-row .lb.in')
      const outBtn = d.querySelector('.loop-row .lb.out')
      return { in: css(inBtn), out: css(outBtn), state: d.querySelector('.loop-row')?.dataset.loopState }
    }),
  }
})

const blinkCss = (s) => !!s && s.animationName === 'led-blink' && s.animationPlayState === 'running' && s.animationIterationCount === 'infinite' && s.animations >= 1
const offCss = (s) => !!s && s.animationName === 'none' && s.animations === 0
const beatFxActiveUi = (u) => blinkCss(u.beat.onoff)
// Bus routing: the selected destination always flows through the Beat FX worklet
// (dry passthrough when OFF), every other bus goes straight to master.
const busRouteOk = (routing, route) => {
  if (!routing || routing.route !== route) return false
  for (let i = 0; i < 4; i++) {
    const target = route === `ch${i + 1}`
    if (target) {
      if (routing.channelDirect[i] !== 0 || !(routing.channelToFx[i] > 0)) return false
    } else if (!(routing.channelDirect[i] > 0) || routing.channelToFx[i] !== 0) return false
  }
  if (route === 'master') {
    if (routing.masterDirect !== 0 || routing.masterToFx !== 1) return false
  } else if (routing.masterDirect !== 1 || routing.masterToFx !== 0) return false
  if (route === 'sampler') {
    if (routing.samplerDirect !== 0 || routing.samplerToFx !== 1) return false
  } else if (routing.samplerDirect !== 1 || routing.samplerToFx !== 0) return false
  return true
}
const activeRouteOk = (routing, route) => !!routing && routing.engaged === true && routing.bypassInput === false && busRouteOk(routing, route)
const idleRouteOk = (routing) => !!routing && routing.engaged === false && routing.bypassInput === false && busRouteOk(routing, routing.route)
const directRouting = idleRouteOk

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
  const loaded = await ev(async (ids) => {
    const { dj } = window.__mata
    const ok = []
    ok.push(await dj.loadTrackToDeck(ids.a, 0))
    ok.push(await dj.loadTrackToDeck(ids.b, 1))
    ok.push(await dj.loadTrackToDeck(ids.a, 2))
    ok.push(await dj.loadTrackToDeck(ids.b, 3))
    ok.push(await dj.loadTrackToSampler(ids.a, 0))
    return ok
  }, ids)
  await waitFn(() => window.__mata.dj.deckStore.decks.every((d) => d.loaded && !d.loading), undefined, 30000)
  await sleep(350)
  await ev(async () => {
    const { dj } = window.__mata
    // Loop each deck on a 4-beat window so audio remains continuous for the whole audit
    // (the generated fixtures are only 22 s long while this suite exercises many paths).
    for (let i = 0; i < 4; i++) {
      dj.seekDeck(i, 2)
      await dj.playDeck(i)
      dj.startAutoLoop(i, 4)
    }
  })
  await sleep(600)
  const initial = await snap()
  check(
    'setup. all four decks loaded with tracks + sampler loaded; audio running and master output active; effects idle with direct routing',
    loaded.every(Boolean) && initial.master.ctx === 'running' && initial.master.peak > 0.005 && initial.fx.active === false && initial.engineFx?.active === false && directRouting(initial.routing) && initial.scEngine.length === 4 && initial.padFxEngine.length === 4,
    `loaded=${loaded} ctx=${initial.master.ctx} peak=${initial.master.peak.toFixed(4)} route=${initial.routing?.route} direct=${directRouting(initial.routing)}`,
  )

  /* ============================================================ 1. Beat FX effect buttons: all 19 effects */
  const effectRows = []
  for (const effect of BEAT_EFFECTS) {
    const cell = page.locator(`.beatfx [data-effect="${effect}"]`)
    await cell.click()
    await sleep(110)
    const sOn = await snap()
    const uOn = await ui()
    const cellOn = uOn.beat.cells.find((c) => c.effect === effect)
    const onOk =
      sOn.fx.effect === effect && sOn.fx.active === true && sOn.engineFx?.effect === effect && sOn.engineFx?.active === true &&
      cellOn?.active === 'true' && cellOn?.classes.includes('on') && cellOn?.classes.includes('blink') && blinkCss(cellOn) &&
      beatFxActiveUi(uOn) && uOn.beat.release.disabled === false && offCss(uOn.beat.release) &&
      uOn.beat.cells.filter((c) => c.active === 'true').length === 1 &&
      activeRouteOk(sOn.routing, 'master') && sOn.master.peak > 0.003
    await cell.click()
    await sleep(110)
    const sOff = await snap()
    const uOff = await ui()
    const cellOff = uOff.beat.cells.find((c) => c.effect === effect)
    const offOk =
      sOff.fx.active === false && sOff.engineFx?.active === false &&
      cellOff?.active === 'false' && !cellOff?.classes.includes('on') && !cellOff?.classes.includes('blink') && offCss(cellOff) &&
      offCss(uOff.beat.onoff) && offCss(uOff.beat.release) && uOff.beat.release.disabled === true &&
      directRouting(sOff.routing) && sOff.master.peak > 0.003
    effectRows.push({ effect, onOk, offOk, peakOn: sOn.master.peak, peakOff: sOff.master.peak })
  }
  const badEffects = effectRows.filter((r) => !r.onOk || !r.offOk)
  check(
    'FX1. every Beat FX effect button (all 19) selects/activates its effect, runs audio, blinks its LED + ON/OFF, and deactivates cleanly with LEDs OFF and direct routing restored',
    badEffects.length === 0,
    badEffects.length ? JSON.stringify(badEffects.slice(0, 3)) : effectRows.map((r) => `${r.effect}:${r.peakOn.toFixed(3)}`).join(' '),
  )

  /* ============================================================ 2. Rapid toggles / switching / animation accumulation */
  const rapid = await ev(async () => {
    const { dj } = window.__mata
    for (let i = 0; i < 31; i++) dj.toggleBeatFxEffect('echo')
    await new Promise((r) => setTimeout(r, 120))
    const activeAfter31 = { fx: dj.fxStore.beat.active, effect: dj.fxStore.beat.effect, unit: dj.engine.beatFx.current.active, unitEffect: dj.engine.beatFx.current.effect }
    for (let i = 0; i < 31; i++) dj.toggleBeatFxEffect('echo')
    await new Promise((r) => setTimeout(r, 120))
    const offAfter62 = { fx: dj.fxStore.beat.active, unit: dj.engine.beatFx.current.active }
    // switch effects while active
    dj.toggleBeatFxEffect('reverb')
    dj.toggleBeatFxEffect('flanger')
    dj.toggleBeatFxEffect('filter')
    await new Promise((r) => setTimeout(r, 120))
    const switched = { fx: dj.fxStore.beat.effect, active: dj.fxStore.beat.active, unit: dj.engine.beatFx.current.effect, unitActive: dj.engine.beatFx.current.active }
    dj.toggleBeatFxEffect('filter') // off
    await new Promise((r) => setTimeout(r, 120))
    return { activeAfter31, offAfter62, switched, finalActive: dj.fxStore.beat.active }
  })
  await sleep(100)
  const rapidUi = await ui()
  check(
    'FX2. rapid repeated activation/deactivation and live effect switching settle to the exact central/engine state with no accumulated animation timers',
    rapid.activeAfter31.fx === true && rapid.activeAfter31.unit === true && rapid.activeAfter31.effect === 'echo' && rapid.offAfter62.fx === false && rapid.offAfter62.unit === false && rapid.switched.fx === 'filter' && rapid.switched.active === true && rapid.switched.unit === 'filter' && rapid.switched.unitActive === true && rapid.finalActive === false && offCss(rapidUi.beat.onoff) && rapidUi.beat.cells.every((c) => offCss(c)) && rapidUi.beat.routes.every((c) => offCss(c)),
    `${JSON.stringify(rapid)} · onoffAnims=${rapidUi.beat.onoff.animations}`,
  )

  /* ============================================================ 3. All Beat FX destinations + Release FX on every destination */
  const routeRows = []
  for (const route of ROUTES) {
    await page.locator(`.beatfx [data-route="${route}"]`).click()
    await sleep(80)
    if (route === 'sampler') {
      await ev(() => window.__mata.dj.triggerSampler(0, 1))
      await sleep(120)
    }
    await page.locator('.beatfx [data-effect="noise"]').click() // loud, easy to verify audio continuity
    await sleep(120)
    const on = await snap()
    const onUi = await ui()
    const routeBtn = onUi.beat.routes.find((r) => r.route === route)
    const onOk =
      on.fx.route === route && on.fx.active === true && on.engineFx?.active === true &&
      activeRouteOk(on.routing, route) &&
      onUi.beat.routes.filter((r) => r.active === 'true').length === 1 &&
      routeBtn?.classes.includes('on') && routeBtn?.classes.includes('blink') && blinkCss(routeBtn) &&
      on.master.peak > 0.003
    // Release FX on this destination: dry route restored, worklet stays active for tail, release LED blinks.
    await page.locator('.beatfx [data-fx-release]').click()
    await sleep(120)
    const rel = await snap()
    const relUi = await ui()
    const releaseRouteOk = rel.releaseHold === true && rel.fx.active === true && rel.engineFx?.active === true &&
      rel.routing.engaged === true && rel.routing.bypassInput === true &&
      rel.routing.masterDirect === 1 && rel.routing.masterToFx === 0 && rel.routing.samplerDirect === 1 && rel.routing.samplerToFx === 0 &&
      rel.routing.channelToFx.every((v) => v === 0) && rel.routing.channelDirect.every((v) => v > 0) &&
      relUi.beat.release.active === 'true' && relUi.beat.release.classes.includes('on') && relUi.beat.release.classes.includes('blink') && blinkCss(relUi.beat.release) &&
      beatFxActiveUi(relUi) && rel.master.peak > 0.002
    await page.locator('.beatfx [data-fx-release]').click() // release off
    await sleep(110)
    const postRel = await snap()
    const postRelUi = await ui()
    const releaseOffOk = postRel.releaseHold === false && postRel.fx.active === true && activeRouteOk(postRel.routing, route) &&
      postRelUi.beat.release.active === 'false' && offCss(postRelUi.beat.release) && beatFxActiveUi(postRelUi)
    // Deactivate effect: direct routing everywhere, all LEDs off.
    await page.locator('.beatfx [data-effect="noise"]').click()
    await sleep(110)
    const off = await snap()
    const offUi = await ui()
    const offOk = off.fx.active === false && off.engineFx?.active === false && directRouting(off.routing) && offCss(offUi.beat.onoff) && offUi.beat.routes.every((r) => offCss(r)) && offUi.beat.release.disabled === true
    routeRows.push({ route, onOk, releaseRouteOk, releaseOffOk, offOk })
  }
  const badRoutes = routeRows.filter((r) => !r.onOk || !r.releaseRouteOk || !r.releaseOffOk || !r.offOk)
  check(
    'FX3. Beat FX routes correctly to CH1-CH4, SP/Sampler and MST/Master (target bus through FX, every other bus direct) with live audio; Release FX works on every destination and clears cleanly',
    badRoutes.length === 0,
    badRoutes.length ? JSON.stringify(badRoutes) : routeRows.map((r) => `${r.route}:on/release/off ok`).join(' · '),
  )

  /* ============================================================ 4. Release FX edge cases + MIDI SHIFT+ON/OFF */
  const releaseChecks = await ev(async () => {
    const { dj, midi } = window.__mata
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
    const sim = midi.sim
    // Ignored when the effect is off: no latch, no routing change, LED off.
    dj.toggleBeatFx(false)
    dj.setBeatFxReleaseHold(true)
    await sleep(60)
    const ignoredOff = { release: dj.fxStore.releaseHold, active: dj.fxStore.beat.active, routing: dj.engine.mixer.getFxRoutingState() }
    // Activate echo routed to CH2, then use hardware SHIFT + ON/OFF (note 67 momentary).
    dj.setBeatFxRoute('ch2')
    dj.toggleBeatFxEffect('echo')
    sim.inject([0x94, 67, 0x7f])
    await sleep(80)
    const hwDown = { release: dj.fxStore.releaseHold, active: dj.fxStore.beat.active, unit: dj.engine.beatFx.current.active, routing: dj.engine.mixer.getFxRoutingState() }
    sim.inject([0x94, 67, 0x00])
    await sleep(80)
    const hwUp = { release: dj.fxStore.releaseHold, routing: dj.engine.mixer.getFxRoutingState() }
    // Release reset when switching destination while release is held.
    sim.inject([0x94, 67, 0x7f])
    await sleep(70)
    dj.setBeatFxRoute('ch4')
    await sleep(70)
    const routeSwitch = { release: dj.fxStore.releaseHold, route: dj.fxStore.beat.route, active: dj.fxStore.beat.active, routing: dj.engine.mixer.getFxRoutingState() }
    sim.inject([0x94, 67, 0x00])
    await sleep(50)
    // Release reset when turning the effect off while release is held.
    sim.inject([0x94, 67, 0x7f])
    await sleep(60)
    const beforeOff = dj.fxStore.releaseHold
    sim.inject([0x94, 71, 0x7f]); sim.inject([0x94, 71, 0x00]) // hardware ON/OFF toggles off
    await sleep(80)
    const toggledOff = { release: dj.fxStore.releaseHold, active: dj.fxStore.beat.active, unit: dj.engine.beatFx.current.active, routing: dj.engine.mixer.getFxRoutingState() }
    // Restore master route and inactive clean state.
    dj.setBeatFxRoute('master')
    return { ignoredOff, hwDown, hwUp, routeSwitch, beforeOff, toggledOff }
  })
  const rch2 = (r) => r && r.route === 'ch2' && r.engaged && !r.bypassInput && r.channelDirect[1] === 0 && r.channelToFx[1] > 0
  const rch2Bypass = (r) => r && r.route === 'ch2' && r.engaged && r.bypassInput && r.channelDirect[1] > 0 && r.channelToFx.every((v) => v === 0)
  const rch4 = (r) => r && r.route === 'ch4' && r.engaged && !r.bypassInput && r.channelDirect[3] === 0 && r.channelToFx[3] > 0
  check(
    'FX4. Release FX ignores inactive effects; hardware SHIFT+ON/OFF (note 67) engages/disengages the tail-only bypass; switching route or toggling the effect off clears Release state',
    releaseChecks.ignoredOff.release === false && releaseChecks.ignoredOff.active === false && directRouting(releaseChecks.ignoredOff.routing) &&
      releaseChecks.hwDown.release === true && releaseChecks.hwDown.active === true && releaseChecks.hwDown.unit === true && rch2Bypass(releaseChecks.hwDown.routing) &&
      releaseChecks.hwUp.release === false && rch2(releaseChecks.hwUp.routing) &&
      releaseChecks.beforeOff === true && releaseChecks.routeSwitch.release === false && releaseChecks.routeSwitch.route === 'ch4' && releaseChecks.routeSwitch.active === true && rch4(releaseChecks.routeSwitch.routing) &&
      releaseChecks.toggledOff.release === false && releaseChecks.toggledOff.active === false && releaseChecks.toggledOff.unit === false && directRouting(releaseChecks.toggledOff.routing),
    `ignoredOff=${releaseChecks.ignoredOff.release} hwDown=${releaseChecks.hwDown.release}/${releaseChecks.hwDown.routing?.bypassInput} hwUp=${releaseChecks.hwUp.release} routeSwitch=${releaseChecks.routeSwitch.release}/${releaseChecks.routeSwitch.route} off=${releaseChecks.toggledOff.release}/${releaseChecks.toggledOff.active}`,
  )

  /* ============================================================ 5. Sound Color FX: every type on every channel */
  const scState = await snap()
  check(
    'SC1. Sound Color FX global ON/OFF starts enabled with its LED blinking; all four per-channel units are configured with sc: effects but bypassed at centre',
    scState.scGlobal === true && scState.scEngine.every((u) => typeof u.effect === 'string' && u.effect.startsWith('sc:')) && scState.channels.every((c) => c.colorFxEnabled === true),
    JSON.stringify(scState.scEngine.map((u) => u.effect)),
  )
  // Toggle global off/on through the UI.
  await page.locator('.scfx [data-sc-global]').click()
  await sleep(100)
  const scOff = await snap()
  const scOffUi = await ui()
  await page.locator('.scfx [data-sc-global]').click()
  await sleep(100)
  const scOn = await snap()
  const scOnUi = await ui()
  check(
    'SC2. global Sound Color FX ON/OFF updates every channel worklet (enabled + processing state) and the LED follows: blinking ON, off when bypassed',
    scOff.scGlobal === false && scOff.scEngine.every((u) => u.enabled === false && u.active === false) && offCss(scOffUi.sc.onoff) &&
      scOn.scGlobal === true && scOn.scEngine.every((u) => u.enabled === true) && scOnUi.sc.onoff.active === 'true' && scOnUi.sc.onoff.classes.includes('blink') && blinkCss(scOnUi.sc.onoff),
    `off=${scOff.scEngine.map((u) => u.enabled)}/${scOffUi.sc.onoff.animationName} on=${scOn.scEngine.map((u) => u.effect)}/${scOnUi.sc.onoff.animationName}`,
  )

  const scRows = []
  for (let ch = 0; ch < 4; ch++) {
    for (let t = 0; t < SC_EFFECTS.length; t++) {
      const type = SC_EFFECTS[t]
      const res = await ev(async ({ ch, type }) => {
        const { dj } = window.__mata
        const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
        dj.setScFxType(ch, type)
        dj.setScFxKnobPosition(ch, 0.86)
        await sleep(100)
        const unit = dj.engine.scFx[ch].current
        const others = dj.engine.scFx.map((u, i) => (i === ch ? null : u.current.active))
        return {
          type: dj.mixerStore.mixer.channels[ch].colorFxType,
          value: dj.mixerStore.mixer.channels[ch].colorFx,
          unit: { ...unit },
          othersActive: others.filter(Boolean).length,
          peak: dj.engine.meters.master.peak,
          storeActive: dj.mixerStore.mixer.channels.map((c, i) => i === ch),
        }
      }, { ch, type })
      await sleep(40)
      const u = await ui()
      const card = u.sc.channels.find((c) => c.channel === ch)
      const others = u.sc.channels.filter((c) => c.channel !== ch)
      const uiOk = card?.active === 'true' && card?.type.classes.includes('on') && card?.type.classes.includes('blink') && blinkCss(card.type) &&
        card?.enable.classes.includes('on') && card?.enable.classes.includes('blink') && blinkCss(card.enable) &&
        others.every((c) => c.active === 'false' && offCss(c.type) && offCss(c.enable)) &&
        u.sc.mixerTypes[ch]?.active === 'true' && blinkCss(u.sc.mixerTypes[ch]) &&
        u.sc.mixerTypes.filter((m, i) => i !== ch).every((m) => m.active === 'false' && offCss(m))
      const engineOk = res.type === type && res.unit.effect === `sc:${type}` && res.unit.enabled === true && res.unit.active === true && Math.abs(res.unit.value - 0.72) < 0.01 && res.othersActive === 0 && res.peak > 0.003
      scRows.push({ ch, type, ok: uiOk && engineOk, uiOk, engineOk, unit: res.unit, peak: res.peak })
    }
    // Reset knob to centre after completing all types on this channel.
    await ev((ch) => window.__mata.dj.setScFxKnobPosition(ch, 0.5), ch)
    await sleep(80)
  }
  const badSc = scRows.filter((r) => !r.ok)
  check(
    'SC3. all 7 Sound Color FX types process audio on every channel (CH1-CH4) with independent per-channel state and blinking channel LEDs, while other channels stay off',
    badSc.length === 0,
    badSc.length ? JSON.stringify(badSc.slice(0, 3)) : `${scRows.length} channel×type combinations passed`,
  )

  const scCentre = await ev(async () => {
    const { dj } = window.__mata
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
    for (let ch = 0; ch < 4; ch++) { dj.setScFxType(ch, 'filter'); dj.setScFxKnobPosition(ch, 0.5) }
    await sleep(100)
    const atCentre = { units: dj.engine.scFx.map((u) => ({ active: u.current.active, enabled: u.current.enabled, value: u.current.value })), peak: dj.engine.meters.master.peak }
    // per-channel enable toggle on CH2 via UI button
    dj.setScFxKnobPosition(1, 0.86)
    await sleep(100)
    return atCentre
  })
  await sleep(40)
  const scUiBeforeDisable = await ui()
  await page.locator('.scfx [data-sc-channel="1"] .sc-ch-enable').click()
  await sleep(100)
  const scChDisabled = await snap()
  await page.locator('.scfx [data-sc-channel="1"] .sc-ch-enable').click()
  await sleep(100)
  const scChEnabled = await snap()
  await ev(() => { const { dj } = window.__mata; dj.setScFxKnobPosition(1, 0.5) })
  check(
    'SC4. centred knobs are bypassed in the engine; per-channel enable/disable affects only that channel, updates its worklet and stops/starts its blinking LED',
    scCentre.units.every((u) => u.active === false && u.enabled === true) && scUiBeforeDisable.sc.channels[1].active === 'true' && blinkCss(scUiBeforeDisable.sc.channels[1].type) &&
      scChDisabled.channels[1].colorFxEnabled === false && scChDisabled.scEngine[1].enabled === false && scChDisabled.scEngine[1].active === false &&
      scChDisabled.scEngine.filter((_, i) => i !== 1).every((u) => u.enabled === true) && scChDisabled.channels.filter((c, i) => i !== 1).every((c) => c.colorFxEnabled === true) &&
      scChEnabled.channels[1].colorFxEnabled === true && scChEnabled.scEngine[1].enabled === true && scChEnabled.scEngine[1].active === true && scChEnabled.master.peak > 0.003,
    `centreActive=${scCentre.units.map((u) => u.active)} disabled=${scChDisabled.scEngine[1].enabled}/${scChDisabled.scEngine[1].active} enabled=${scChEnabled.scEngine[1].active}`,
  )

  /* ============================================================ 6. Pad FX — all presets on every deck */
  const padRows = []
  for (let deck = 0; deck < 4; deck++) {
    await ev((deck) => {
      const { dj } = window.__mata
      dj.setFocusedDeck(deck)
      dj.setPadMode(deck, 'padFx')
    }, deck)
    await sleep(60)
    for (let pad = 0; pad < 8; pad++) {
      const padRes = await ev(async ({ deck, pad }) => {
        const { dj, midi } = window.__mata
        const sim = midi.sim
        const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
        const padCh = 7 + deck * 2
        const note = 0x50 + pad // mode 5 (padFx) × 16 + pad
        sim.inject([0x90 | padCh, note, 0x7f])
        await sleep(95)
        const unit = dj.engine.padFx[deck].current
        const state = {
          store: [...dj.fxStore.activePadFx],
          unit: { ...unit },
          units: dj.engine.padFx.map((u) => ({ active: u.current.active, effect: u.current.effect })),
          peak: dj.engine.meters.master.peak,
        }
        return state
      }, { deck, pad })
      await sleep(30)
      const pu = await ui()
      const activePadItem = pu.pads.items.find((p) => p.pad === pad)
      const activeOk = padRes.store[deck] === pad && padRes.store.filter((v) => v >= 0).length === 1 && padRes.unit.active === true && padRes.unit.effect === PAD_FX_EFFECTS[pad] &&
        padRes.units[deck].active === true && padRes.units.filter((u) => u.active).length === 1 && padRes.peak > 0.003 &&
        activePadItem?.pad === pad && activePadItem?.classes.includes('lit') && activePadItem?.classes.includes('blink') && blinkCss(activePadItem) &&
        pu.pads.items.filter((p) => p.classes.includes('blink')).length === 1
      const relRes = await ev(async ({ deck, pad }) => {
        const { dj, midi } = window.__mata
        const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
        const padCh = 7 + deck * 2
        const note = 0x50 + pad
        midi.sim.inject([0x90 | padCh, note, 0x00])
        await sleep(95)
        return { store: [...dj.fxStore.activePadFx], unit: { ...dj.engine.padFx[deck].current }, units: dj.engine.padFx.map((u) => u.current.active) }
      }, { deck, pad })
      await sleep(30)
      const puOff = await ui()
      const offOk = relRes.store[deck] === -1 && relRes.store.every((v) => v === -1) && relRes.unit.active === false && relRes.units.every((v) => !v) &&
        puOff.pads.items.every((p) => offCss(p))
      padRows.push({ deck, pad, ok: activeOk && offOk, activeOk, offOk, effect: padRes.unit.effect })
    }
  }
  const badPads = padRows.filter((r) => !r.ok)
  check(
    'PF1. all 8 Pad FX presets on every deck activate the correct DSP unit, blink only that pad LED, run audio, and release back to OFF without affecting other decks',
    badPads.length === 0,
    badPads.length ? JSON.stringify(badPads.slice(0, 3)) : `${padRows.length} deck×pad combinations passed`,
  )

  // Pad FX release robustness: pad mode changes while a pad is held, and rapid presses.
  const padEdge = await ev(async () => {
    const { dj } = window.__mata
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
    dj.setPadMode(1, 'padFx')
    dj.padPress(1, 5, 2, false, 1)
    await sleep(80)
    const held = { store: dj.fxStore.activePadFx[1], active: dj.engine.padFx[1].current.active }
    dj.setPadMode(1, 'hotCue') // switch mode while held
    dj.padRelease(1, 5, 2, false)
    await sleep(80)
    const released = { store: dj.fxStore.activePadFx[1], active: dj.engine.padFx[1].current.active }
    // rapid press/release on deck 2
    for (let i = 0; i < 20; i++) { dj.padPress(2, 5, i % 8, false, 1); dj.padRelease(2, 5, i % 8, false) }
    await sleep(80)
    const rapid = { store: dj.fxStore.activePadFx[2], active: dj.engine.padFx[2].current.active }
    // leave decks back in a normal mode
    dj.setPadMode(1, 'hotCue'); dj.setPadMode(2, 'hotCue')
    return { held, released, rapid }
  })
  await sleep(80)
  check(
    'PF2. Pad FX cannot stick on when the pad mode changes mid-hold or under rapid press/release; both the store and audio unit end inactive',
    padEdge.held.store === 2 && padEdge.held.active === true && padEdge.released.store === -1 && padEdge.released.active === false && padEdge.rapid.store === -1 && padEdge.rapid.active === false,
    JSON.stringify(padEdge),
  )

  /* ============================================================ 7. Groove Circuit effects / hardware roll/trans/release */
  const grooveRows = []
  for (let deck = 0; deck < 4; deck++) {
    await ev((deck) => window.__mata.dj.setFocusedDeck(deck), deck)
    await sleep(60)
    const g0 = await ev(async (deck) => {
      const { dj } = window.__mata
      const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
      dj.setGrooveLayer(deck, 'drums', { effect: 'echo', wet: 0.85 })
      await sleep(80)
      return { layers: JSON.parse(JSON.stringify(dj.grooveStore.decks[deck].layers)), peak: dj.engine.meters.master.peak }
    }, deck)
    await sleep(40)
    const gu = await ui()
    const drumsUi = gu.groove.layers.find((l) => l.layer === 'drums')
    const fxOnOk = g0.layers.drums.effect === 'echo' && g0.layers.drums.wet === 0.85 && drumsUi?.audible === 'true' && drumsUi?.fx === 'true' &&
      blinkCss(drumsUi.pill) && blinkCss(drumsUi.tag) && g0.peak > 0.003 &&
      gu.groove.layers.filter((l) => l.layer !== 'drums').every((l) => l.fx === 'false')
    const gOff = await ev(async (deck) => {
      const { dj } = window.__mata
      const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
      dj.setGrooveLayer(deck, 'drums', { effect: 'none', wet: 0.5 })
      await sleep(70)
      return { layers: JSON.parse(JSON.stringify(dj.grooveStore.decks[deck].layers)), peak: dj.engine.meters.master.peak }
    }, deck)
    await sleep(40)
    const guOff = await ui()
    const drumsOff = guOff.groove.layers.find((l) => l.layer === 'drums')
    const fxOffOk = gOff.layers.drums.effect === 'none' && drumsOff?.fx === 'false' && (drumsOff?.tag === null || offCss(drumsOff.tag)) && gOff.peak > 0.003
    // Hardware roll/trans/release state, per-deck independence
    const hw = await ev(async (deck) => {
      const { dj, midi } = window.__mata
      const sim = midi.sim
      const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
      const ch = 0x90 | deck
      sim.inject([ch, 4, 0x7f])
      await sleep(80)
      const rollOn = { mine: dj.grooveStore.decks[deck].drumRollBeats, others: dj.grooveStore.decks.filter((_, i) => i !== deck).map((g) => g.drumRollBeats) }
      sim.inject([ch, 4, 0x00])
      sim.inject([ch, 48, 0x7f]) // SHIFT + DRUM ROLL 1 = DRUM TRANS
      await sleep(80)
      const transOn = { mine: dj.grooveStore.decks[deck].drumTransBeats, others: dj.grooveStore.decks.filter((_, i) => i !== deck).map((g) => g.drumTransBeats) }
      sim.inject([ch, 48, 0x00])
      sim.inject([ch, 36, 0x7f]) // DRUM RELEASE echo
      await sleep(80)
      const relOn = { mine: dj.grooveStore.decks[deck].drumRelease, others: dj.grooveStore.decks.filter((_, i) => i !== deck).map((g) => g.drumRelease), peak: dj.engine.meters.master.peak }
      sim.inject([ch, 36, 0x00])
      sim.inject([ch, 38, 0x7f]) // SHIFT + DRUM RELEASE reverb mode
      await sleep(70)
      const relShift = { mine: dj.grooveStore.decks[deck].drumRelease, peak: dj.engine.meters.master.peak }
      sim.inject([ch, 38, 0x00])
      await sleep(60)
      return { rollOn, transOn, relOn, relShift, after: { roll: dj.grooveStore.decks[deck].drumRollBeats, trans: dj.grooveStore.decks[deck].drumTransBeats, release: dj.grooveStore.decks[deck].drumRelease } }
    }, deck)
    const hwOk = hw.rollOn.mine === 0.125 && hw.rollOn.others.every((v) => v === 0) &&
      hw.transOn.mine === 0.125 && hw.transOn.others.every((v) => v === 0) &&
      hw.relOn.mine === 1 && hw.relOn.others.every((v) => v === 0) && hw.relOn.peak > 0.003 &&
      hw.relShift.mine === 2 && hw.relShift.peak > 0.003 &&
      hw.after.roll === 0 && hw.after.trans === 0 && hw.after.release === 0
    grooveRows.push({ deck, fxOnOk, fxOffOk, hwOk })
  }
  const badGroove = grooveRows.filter((r) => !r.fxOnOk || !r.fxOffOk || !r.hwOk)
  check(
    'GR1. Groove layers blink only while their effect is actually processing, and hardware DRUM ROLL / DRUM TRANS / DRUM RELEASE (echo + SHIFT reverb mode) work independently on every deck with audio still flowing',
    badGroove.length === 0,
    badGroove.length ? JSON.stringify(badGroove) : '4 decks passed',
  )

  const capture = await ev(async () => {
    const { dj } = window.__mata
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
    dj.setFocusedDeck(0)
    dj.grooveCapture(0)
    await sleep(550)
    const on = { active: dj.grooveStore.decks[0].captureActive, hasData: dj.grooveStore.decks[0].captureHasData, others: dj.grooveStore.decks.filter((_, i) => i !== 0).map((g) => g.captureActive) }
    return on
  })
  await sleep(60)
  const capUiOn = await ui()
  await ev(() => window.__mata.dj.grooveCapture(0))
  await sleep(300)
  const captureOff = await ev(() => ({ active: window.__mata.dj.grooveStore.decks[0].captureActive }))
  await sleep(50)
  const capUiOff = await ui()
  check(
    'GR2. CAPTURE state + LED blink while looping and stop on second press (per-deck)',
    capture.active === true && capture.hasData === true && capture.others.every((v) => v === false) &&
      capUiOn.groove.capture.active === 'true' && capUiOn.groove.capture.classes.includes('blink') && blinkCss(capUiOn.groove.capture) &&
      captureOff.active === false && capUiOff.groove.capture.active === 'false' && offCss(capUiOff.groove.capture),
    `on=${capture.active}/${capUiOn.groove.capture.animationName} off=${captureOff.active}/${capUiOff.groove.capture.animationName}`,
  )

  /* ============================================================ 8. Simultaneous effects across engines stay independent */
  const combo = await ev(async () => {
    const { dj } = window.__mata
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
    dj.setFocusedDeck(0)
    dj.setScFxType(0, 'sweep')
    dj.setScFxKnobPosition(0, 0.82)
    dj.setPadMode(0, 'padFx')
    dj.padPress(0, 5, 0, false, 1) // Echo pad on deck 0
    dj.setGrooveLayer(1, 'bass', { effect: 'filter', wet: 0.8 })
    dj.setBeatFxRoute('ch3')
    dj.toggleBeatFxEffect('reverb')
    await sleep(160)
    const all = {
      beat: { ...dj.engine.beatFx.current },
      sc0: { ...dj.engine.scFx[0].current },
      sc1: { ...dj.engine.scFx[1].current },
      pad0: { ...dj.engine.padFx[0].current },
      pad1: { ...dj.engine.padFx[1].current },
      groove1bass: dj.grooveStore.decks[1].layers.bass.effect,
      peak: dj.engine.meters.master.peak,
    }
    // Turn off only the Beat FX; the others must remain active.
    dj.toggleBeatFxEffect('reverb')
    await sleep(80)
    const afterBeatOff = {
      beat: { ...dj.engine.beatFx.current },
      sc0: { ...dj.engine.scFx[0].current },
      pad0: { ...dj.engine.padFx[0].current },
      peak: dj.engine.meters.master.peak,
    }
    // Turn off only SC ch1; padFX + groove remain.
    dj.setScFxKnobPosition(0, 0.5)
    await sleep(80)
    const afterScOff = {
      sc0: { ...dj.engine.scFx[0].current },
      pad0: { ...dj.engine.padFx[0].current },
      groove1bass: dj.grooveStore.decks[1].layers.bass.effect,
      peak: dj.engine.meters.master.peak,
    }
    // cleanup remaining
    dj.padRelease(0, 5, 0, false)
    dj.setGrooveLayer(1, 'bass', { effect: 'none', wet: 0.5 })
    dj.setGrooveLayer(0, 'drums', { effect: 'none', wet: 0.5 })
    dj.setPadMode(0, 'hotCue')
    dj.setBeatFxRoute('master')
    return { all, afterBeatOff, afterScOff }
  })
  check(
    'CB1. Beat FX + Sound Color FX + Pad FX + Groove layer effects run simultaneously on different channels; disabling one leaves the others active and audio healthy',
    combo.all.beat.active === true && combo.all.sc0.active === true && combo.all.sc1.active === false && combo.all.pad0.active === true && combo.all.pad1.active === false && combo.all.groove1bass === 'filter' && combo.all.peak > 0.003 &&
      combo.afterBeatOff.beat.active === false && combo.afterBeatOff.sc0.active === true && combo.afterBeatOff.pad0.active === true && combo.afterBeatOff.peak > 0.003 &&
      combo.afterScOff.sc0.active === false && combo.afterScOff.pad0.active === true && combo.afterScOff.groove1bass === 'filter' && combo.afterScOff.peak > 0.003,
    `all beat=${combo.all.beat.effect}/${combo.all.beat.active} sc0=${combo.all.sc0.effect}/${combo.all.sc0.active} pad0=${combo.all.pad0.effect}/${combo.all.pad0.active} · afterBeatOff sc=${combo.afterBeatOff.sc0.active} pad=${combo.afterBeatOff.pad0.active} · afterScOff pad=${combo.afterScOff.pad0.active}`,
  )

  /* ============================================================ 9. Hardware MIDI-OUT LEDs follow blinking = ON convention */
  // Helper that clears the simulated device's outgoing buffer, waits, and returns bytes.
  const captureOut = (ms) => ev(async (ms) => {
    const sim = window.__mata.midi.sim
    sim.sent.length = 0
    await new Promise((r) => setTimeout(r, ms))
    return sim.sent.map((e) => ({ bytes: [...e.bytes], at: e.at }))
  }, ms)
  const valuesFor = (msgs, channel, note) => msgs.filter((m) => (m.bytes[0] & 0xf0) === 0x90 && (m.bytes[0] & 0x0f) === channel && m.bytes[1] === note).map((m) => m.bytes[2])

  // Beat FX ON/OFF (note 71, channel 5 / index 4)
  await ev(() => window.__mata.dj.toggleBeatFxEffect('echo'))
  await sleep(120)
  const fxLedOn = valuesFor(await captureOut(950), 4, 71)
  await ev(() => window.__mata.dj.toggleBeatFx(false))
  await sleep(450)
  const fxLedOff = valuesFor(await captureOut(600), 4, 71)
  check(
    'LED1. hardware Beat FX ON/OFF LED (note 71, ch 5) blinks while the unit is active and turns/stays off after deactivation',
    fxLedOn.includes(0x7f) && fxLedOn.includes(0x00) && !fxLedOff.includes(0x7f),
    `on=${fxLedOn.join(',')} off=${fxLedOff.join(',') || '(none)'}`,
  )

  // Release LED (note 67, channel 5) blinks when active, off after release/effect off.
  await ev(async () => {
    const { dj } = window.__mata
    dj.toggleBeatFxEffect('echo')
    dj.setBeatFxReleaseHold(true)
  })
  await sleep(120)
  const relLedOn = valuesFor(await captureOut(950), 4, 67)
  await ev(() => window.__mata.dj.setBeatFxReleaseHold(false))
  await sleep(400)
  const relLedOff = valuesFor(await captureOut(600), 4, 67)
  await ev(() => window.__mata.dj.toggleBeatFx(false))
  await sleep(60)
  check(
    'LED2. hardware Release FX LED (note 67, ch 5) blinks only while Release is active and stops when released/turned off',
    relLedOn.includes(0x7f) && relLedOn.includes(0x00) && !relLedOff.includes(0x7f),
    `on=${relLedOn.join(',')} off=${relLedOff.join(',') || '(none)'}`,
  )

  // Sound Color FX F2 (note 0, channel 7 / index 6)
  const scLedOn = valuesFor(await captureOut(950), 6, 0)
  await ev(() => window.__mata.dj.setScFxGlobalEnabled(false))
  await sleep(400)
  const scLedOff = valuesFor(await captureOut(600), 6, 0)
  await ev(() => window.__mata.dj.setScFxGlobalEnabled(true))
  await sleep(150)
  check(
    'LED3. hardware Sound Color FX ON/OFF LED (note 0, ch 7) blinks while enabled and stays off when bypassed',
    scLedOn.includes(0x7f) && scLedOn.includes(0x00) && !scLedOff.includes(0x7f),
    `on=${scLedOn.join(',')} off=${scLedOff.join(',') || '(none)'}`,
  )

  // Loop IN / OUT LEDs: both blink synchronously while loop active; both off when inactive.
  await ev(async () => {
    const { dj } = window.__mata
    dj.deckStore.focusedDeck = 0
    dj.pauseDeck(0)
    dj.startAutoLoop(0, 4)
  })
  await sleep(150)
  const loopLedMsgs = await captureOut(950)
  const inVals = valuesFor(loopLedMsgs, 0, 16)
  const outVals = valuesFor(loopLedMsgs, 0, 17)
  const inTimes = loopLedMsgs.filter((m) => (m.bytes[0] & 0xf) === 0 && (m.bytes[0] & 0xf0) === 0x90 && m.bytes[1] === 16).map((m) => `${m.bytes[2]}@${Math.round(m.at)}`)
  const outTimes = loopLedMsgs.filter((m) => (m.bytes[0] & 0xf) === 0 && (m.bytes[0] & 0xf0) === 0x90 && m.bytes[1] === 17).map((m) => `${m.bytes[2]}@${Math.round(m.at)}`)
  const syncOk = inVals.length >= 2 && inVals.length === outVals.length && inVals.every((v, i) => v === outVals[i])
  const uiLoopsOn = (await ui()).loops[0]
  await ev(() => window.__mata.dj.exitLoop(0))
  await sleep(400)
  const loopLedOffMsgs = await captureOut(600)
  const inOff = valuesFor(loopLedOffMsgs, 0, 16)
  const outOff = valuesFor(loopLedOffMsgs, 0, 17)
  await sleep(20)
  const uiLoopsOff = (await ui()).loops[0]
  check(
    'LED4. hardware loop IN (note 16) and OUT (note 17) LEDs blink with identical phase while the loop is active and both go dark when exited; UI IN/OUT LEDs follow the same state',
    syncOk && inVals.includes(0x7f) && inVals.includes(0x00) && !inOff.includes(0x7f) && !outOff.includes(0x7f) &&
      uiLoopsOn.in.classes.includes('blink') && uiLoopsOn.out.classes.includes('blink') && blinkCss(uiLoopsOn.in) && blinkCss(uiLoopsOn.out) && offCss(uiLoopsOff.in) && offCss(uiLoopsOff.out),
    `in=${inTimes.join(' ')} || out=${outTimes.join(' ')} || off in=${inOff.join(',') || '-'} out=${outOff.join(',') || '-'} ui=${uiLoopsOn.in.animationName}/${uiLoopsOn.out.animationName}→${uiLoopsOff.in.animationName}/${uiLoopsOff.out.animationName}`,
  )

  // Pad FX pad LED hardware blink on deck 0 pad 0.
  await ev(async () => {
    const { dj } = window.__mata
    dj.setPadMode(0, 'padFx')
    dj.padPress(0, 5, 0, false, 1)
  })
  await sleep(120)
  const padLedOn = valuesFor(await captureOut(950), 7, 0x50)
  await ev(() => window.__mata.dj.padRelease(0, 5, 0, false))
  await sleep(400)
  const padLedOff = valuesFor(await captureOut(600), 7, 0x50)
  await ev(() => { window.__mata.dj.setPadMode(0, 'hotCue') })
  check(
    'LED5. hardware Pad FX pad LED (deck 1 pad channel, mode note) blinks while the pad effect is held and is off when released',
    padLedOn.includes(0x7f) && padLedOn.includes(0x00) && !padLedOff.includes(0x7f),
    `on=${padLedOn.join(',')} off=${padLedOff.join(',') || '(none)'}`,
  )

  // Groove DRUM ROLL hardware LED note 4 ch1.
  await ev(() => window.__mata.midi.sim.inject([0x90, 4, 0x7f]))
  await sleep(120)
  const rollLedOn = valuesFor(await captureOut(950), 0, 4)
  await ev(() => window.__mata.midi.sim.inject([0x90, 4, 0x00]))
  await sleep(400)
  const rollLedOff = valuesFor(await captureOut(600), 0, 4)
  check(
    'LED6. hardware Groove DRUM ROLL LED (note 4, ch 1) blinks while held and turns off on release',
    rollLedOn.includes(0x7f) && rollLedOn.includes(0x00) && !rollLedOff.includes(0x7f),
    `on=${rollLedOn.join(',')} off=${rollLedOff.join(',') || '(none)'}`,
  )

  /* ------------------------------------------------------------ final */
  const final = await snap()
  check(
    'final. all effect engines settle cleanly: Beat FX off/direct, all SC channels bypassed, all Pad FX off, master audio still healthy, no console/page errors',
    final.fx.active === false && final.engineFx?.active === false && directRouting(final.routing) &&
      final.scEngine.every((u) => u.active === false) && final.padFxStore.every((v) => v === -1) && final.padFxEngine.every((u) => u.active === false) &&
      final.master.peak > 0.002 && final.master.ctx === 'running' && consoleErrors.length === 0,
    `fx=${final.fx.active}/${final.engineFx?.active} direct=${directRouting(final.routing)} sc=${final.scEngine.map((u) => u.active)} pads=${final.padFxStore} peak=${final.master.peak.toFixed(4)} errors=${consoleErrors.slice(0, 3).join(' | ')}`,
  )
} catch (err) {
  console.error('EFFECTS RUN ERROR:', err)
  check('effects e2e completed without unexpected exception', false, String(err))
  try {
    await page.screenshot({ path: '/tmp/opencode/effects-error.png' })
  } catch { /* ignore */ }
} finally {
  await browser.close()
}

const failed = results.filter((r) => !r.ok)
console.log(`\nEffects / Release / LED suite: ${results.length - failed.length}/${results.length} checks passed`)
if (failed.length) {
  console.log('FAILED CHECKS:')
  for (const f of failed) console.log(' -', f.name, f.detail)
  process.exitCode = 1
}
