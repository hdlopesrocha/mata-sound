import type { DjController } from '@/app/dj'
import type { VisualSource, VisualSettings, VisualInput } from './types'

/** Create a preallocated snapshot object (nested objects/arrays reused every frame). */
export function createVisualInput(): VisualInput {
  return {
    nowSec: 0,
    settings: {
      effect: 0, palette: 0, autoPalette: false, audioReact: true, controllerReact: true,
      speed: 1, intensity: 1, source: 'master',
      post: { bloom: 0.72, bloomThreshold: 1, exposure: 0, mirror: false, mirrorX: 2, mirrorY: 2, lut: false, lutLook: 0, fader: 0, faderWhite: false, depth: false },
      quality: 'auto',
    },
    decks: [0, 1, 2, 3].map(() => ({
      loaded: false, playing: false, pitch: 0, keyShift: 0, bpm: 0, positionSec: 0, rate: 1,
      loop: { active: false, start: 0, end: 0, beats: 4, auto: false, slip: false, rollActive: false, rollStart: 0, rollEnd: 0 },
    })),
    channels: [0, 1, 2, 3].map((i) => ({
      trimDb: 0, eqHigh: 0.5, eqMid: 0.5, eqLow: 0.5, filter: 0, fader: 0.8,
      colorFx: 0.5, colorFxType: 'filter' as const, colorFxEnabled: true, assign: i % 2 === 0 ? ('A' as const) : ('B' as const),
    })),
    grooves: [0, 1, 2, 3].map(() => ({
      layers: {
        drums: { enabled: true, level: 1, effect: 'none' as const, param: 0.5, wet: 0.5, swapped: false },
        bass: { enabled: true, level: 1, effect: 'none' as const, param: 0.5, wet: 0.5, swapped: false },
        melody: { enabled: true, level: 1, effect: 'none' as const, param: 0.5, wet: 0.5, swapped: false },
        vocals: { enabled: true, level: 1, effect: 'none' as const, param: 0.5, wet: 0.5, swapped: false },
      },
      drumGainKnob: 0.5, drumRollBeats: 0, drumTransBeats: 0, drumRelease: 0, captureActive: false, captureHasData: false,
    })),
    fx: {
      beat: {
        effect: 'echo', beats: '1/2', active: false, levelDepth: 0.5, wet: 0.6, depth: 0.5, time: 0.5, feedback: 0.5,
        route: 'master', bpm: 120, beatPhase: 0,
      },
      releaseHold: false,
      activePadFx: [-1, -1, -1, -1],
      padFxPresets: [],
      beatPosition: 0,
      bpm: 120,
      colorFxGlobalEnabled: true,
    },
    sampler: {
      slots: Array.from({ length: 8 }, () => ({ loaded: false, playing: false, gain: 0.9 })),
    },
    audio: {
      master: { bass: 0, mid: 0, high: 0, level: 0, rms: 0, peak: 0, transient: 0, beatEnvelope: 0 },
      decks: [0, 1, 2, 3].map(() => ({ bass: 0, mid: 0, high: 0, level: 0, rms: 0, peak: 0, transient: 0, beatEnvelope: 0 })),
    },
    pointer: { x: 0.5, y: 0.5, down: false, dx: 0, dy: 0 },
    crossfaderPosition: 0.5,
    crossfaderCurve: 'smooth',
    crossfaderReverse: false,
    masterLevel: 0.8,
  }
}

function copySettings(src: VisualSettings, dst: VisualSettings): void {
  dst.effect = src.effect
  dst.palette = src.palette
  dst.autoPalette = !!src.autoPalette
  dst.audioReact = !!src.audioReact
  dst.controllerReact = !!src.controllerReact
  dst.speed = src.speed
  dst.intensity = src.intensity
  dst.source = src.source as VisualSource
  dst.quality = src.quality
  dst.post.bloom = src.post.bloom
  dst.post.bloomThreshold = src.post.bloomThreshold
  dst.post.exposure = src.post.exposure
  dst.post.mirror = !!src.post.mirror
  dst.post.mirrorX = src.post.mirrorX
  dst.post.mirrorY = src.post.mirrorY
  dst.post.lut = !!src.post.lut
  dst.post.lutLook = src.post.lutLook
  dst.post.fader = src.post.fader
  dst.post.faderWhite = !!src.post.faderWhite
  dst.post.depth = !!src.post.depth
}

/**
 * Capture the real MATA Sound state into the preallocated snapshot.
 * Read-only: never writes to Pinia, the audio engine or the audio thread.
 * Allocation-free: every nested object/array in `out` is reused.
 */
export function captureVisualInput(dj: DjController, settings: VisualSettings, nowSec: number, out: VisualInput): VisualInput {
  copySettings(settings, out.settings)
  out.nowSec = nowSec

  const engine = dj.engine
  const ctx = engine.ctx
  const audioClock = ctx && ctx.state === 'running' ? ctx.currentTime : nowSec
  const fxStore = dj.fxStore
  const beat = fxStore.beat
  const masterBpm = beat.bpm > 0 ? beat.bpm : 120
  const beatPosition = audioClock / (60 / masterBpm)

  // --- decks + telemetry loop truth
  for (let i = 0; i < 4; i++) {
    const d = dj.deckStore.decks[i]
    const dst = out.decks[i]
    const tel = engine.telemetry[i]
    const telValid = !!(tel && tel.loaded)
    dst.loaded = !!d.loaded
    dst.playing = !!(d.playing || (telValid && tel.playing))
    dst.pitch = d.pitch
    dst.keyShift = d.keyShift
    dst.bpm = d.bpm > 0 ? d.bpm : (d.grid?.bpm ?? 0)
    const deckEngine = engine.decks[i]
    dst.positionSec = deckEngine && typeof deckEngine.currentPositionSec === 'function'
      ? deckEngine.currentPositionSec()
      : telValid ? tel.positionSec : 0
    dst.rate = telValid && tel.tempoRate > 0 ? tel.tempoRate : (d.playing ? 1 + d.pitch / 100 : 1)

    const l = d.loop
    const lp = dst.loop
    lp.active = !!l.active
    lp.start = l.start
    lp.end = l.end
    lp.beats = l.beats
    lp.auto = !!l.auto
    lp.slip = !!l.slip
    lp.rollActive = !!l.rollActive
    lp.rollStart = l.rollStart
    lp.rollEnd = l.rollEnd

    // Worklet-reported slip-loop / loop-roll region (authoritative when present).
    if (telValid && tel.rollActive && tel.rollEndSec > tel.rollStartSec + 1e-4) {
      lp.rollActive = true
      lp.rollStart = tel.rollStartSec
      lp.rollEnd = tel.rollEndSec
      lp.slip = true
    }
    // Worklet-reported loop bounds (authoritative while the loop is active).
    if (lp.active && telValid && tel.loopActive && tel.loopEndSec > tel.loopStartSec + 1e-4) {
      lp.start = tel.loopStartSec
      lp.end = tel.loopEndSec
    }
    if (lp.active && lp.beats <= 0) {
      const bpm = dst.bpm > 0 ? dst.bpm : 120
      lp.beats = (lp.end - lp.start) / (60 / bpm)
    }
    // Worklet-only loop (store says inactive but worklet has an active loop): mirror it.
    if (!lp.active && !lp.rollActive && telValid && tel.loopActive && tel.loopEndSec > tel.loopStartSec + 1e-4) {
      lp.active = true
      lp.start = tel.loopStartSec
      lp.end = tel.loopEndSec
      lp.beats = d.bpm > 0 ? (lp.end - lp.start) / (60 / d.bpm) : 4
    }
  }

  // --- channel strips
  const chs = dj.mixerStore.mixer.channels
  for (let i = 0; i < 4; i++) {
    const c = chs[i]
    const dst = out.channels[i]
    if (!c) continue
    dst.trimDb = c.trimDb
    dst.eqHigh = c.eqHigh
    dst.eqMid = c.eqMid
    dst.eqLow = c.eqLow
    dst.filter = c.filter
    dst.fader = c.fader
    dst.colorFx = c.colorFx
    dst.colorFxType = c.colorFxType
    dst.colorFxEnabled = c.colorFxEnabled
    dst.assign = c.assign
  }
  const m = dj.mixerStore.mixer
  out.crossfaderPosition = m.crossfader
  out.crossfaderCurve = m.crossfaderCurve
  out.crossfaderReverse = m.crossfaderReverse
  out.masterLevel = m.masterLevel

  // --- Groove Circuit
  const grooveDecks = dj.grooveStore.decks
  for (let i = 0; i < 4; i++) {
    const g = grooveDecks[i]
    const dst = out.grooves[i]
    if (!g) continue
    dst.drumGainKnob = g.drumGainKnob
    dst.drumRollBeats = g.drumRollBeats
    dst.drumTransBeats = g.drumTransBeats
    dst.drumRelease = g.drumRelease
    dst.captureActive = g.captureActive
    dst.captureHasData = g.captureHasData
    for (const id of ['drums', 'bass', 'melody', 'vocals'] as const) {
      const src = g.layers[id]
      const dl = dst.layers[id]
      if (!src) continue
      dl.enabled = src.enabled
      dl.level = src.level
      dl.effect = src.effect
      dl.param = src.param
      dl.wet = src.wet
      dl.swapped = src.swapped
    }
  }

  // --- FX state
  const fx = out.fx
  fx.beat.effect = beat.effect
  fx.beat.beats = beat.beats
  fx.beat.active = !!beat.active
  fx.beat.levelDepth = beat.levelDepth
  fx.beat.wet = beat.wet
  fx.beat.depth = beat.depth
  fx.beat.time = beat.time
  fx.beat.feedback = beat.feedback
  fx.beat.route = beat.route
  fx.beat.bpm = masterBpm
  fx.beat.beatPhase = beat.beatPhase
  fx.releaseHold = !!fxStore.releaseHold
  for (let i = 0; i < 4; i++) fx.activePadFx[i] = fxStore.activePadFx[i] ?? -1
  const presets = fxStore.padFxPresets
  if (fx.padFxPresets.length !== presets.length) {
    fx.padFxPresets = presets.map((p) => ({ id: p.id, effect: p.effect, beats: p.beats, wet: p.wet, depth: p.depth, time: p.time, feedback: p.feedback }))
  } else {
    for (let i = 0; i < presets.length; i++) {
      const s = presets[i]
      const d = fx.padFxPresets[i]
      d.id = s.id
      d.effect = s.effect
      d.beats = s.beats
      d.wet = s.wet
      d.depth = s.depth
      d.time = s.time
      d.feedback = s.feedback
    }
  }
  fx.beatPosition = beatPosition
  fx.bpm = masterBpm
  fx.colorFxGlobalEnabled = !!dj.systemStore.settings.colorFxGlobalEnabled

  // --- sampler
  const slots = dj.libraryStore.samplerSlots
  for (let i = 0; i < out.sampler.slots.length; i++) {
    const s = slots[i]
    const dst = out.sampler.slots[i]
    if (!s) {
      dst.loaded = false
      dst.playing = false
      dst.gain = 0.9
      continue
    }
    dst.loaded = !!s.loaded
    dst.playing = !!s.playing
    dst.gain = s.gain
  }

  // --- real audio analysis (per deck + master)
  copyFrame(engine.visualAnalysis.master, out.audio.master)
  for (let i = 0; i < 4; i++) copyFrame(engine.visualAnalysis.channels[i], out.audio.decks[i])

  return out
}

function copyFrame(src: { bass: number; mid: number; high: number; level: number; rms: number; peak: number; transient: number; beatEnvelope: number } | undefined, dst: VisualInput['audio']['master']): void {
  if (!src) {
    dst.bass = 0
    dst.mid = 0
    dst.high = 0
    dst.level = 0
    dst.rms = 0
    dst.peak = 0
    dst.transient = 0
    dst.beatEnvelope = 0
    return
  }
  dst.bass = src.bass
  dst.mid = src.mid
  dst.high = src.high
  dst.level = src.level
  dst.rms = src.rms
  dst.peak = src.peak
  dst.transient = src.transient
  dst.beatEnvelope = src.beatEnvelope
}
