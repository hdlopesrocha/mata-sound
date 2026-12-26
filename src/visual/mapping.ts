import type { BeatDivision, BeatFxId, FxRoute, MixerChannelState, ScFxType } from '@/types'
import { divisionToBeats } from '@/audio/synchronisation/beatgrid'
import { clamp, dbToGain, faderPositionToGain } from '@/utils/audio-math'
import { computeCrossfaderGains, crossfaderGainForAssign, outputLevelToGain } from '@/audio/mixer/mixer-math'
import { DECK_IDS } from '@/types'
import { profileByEffect } from './profiles'
import type { EffectProfile } from './types'
import type {
  RenderTransforms,
  VisualAnalysisInput,
  VisualAxesOutput,
  VisualFxResult,
  VisualGrooveInput,
  VisualInput,
  VisualPadFxResult,
  VisualParams,
  VisualScOutput,
} from './types'

export const BEAT_FX_IDS: readonly BeatFxId[] = [
  'delay', 'echo', 'lowCutEcho', 'spiral', 'helix', 'reverb', 'flanger', 'phaser', 'filter', 'trans',
  'pitch', 'roll', 'mobiusSaw', 'mobiusTri', 'pingPong', 'vinylBrake', 'bitCrusher', 'distortion', 'noise',
]

export const SC_FX_TYPES: readonly ScFxType[] = ['filter', 'dubEcho', 'noise', 'sweep', 'crush', 'pitch', 'space']

/** Beat FX effects whose output legitimately rings out after deactivation / Release FX. */
export const TAIL_BEAT_FX: ReadonlySet<BeatFxId> = new Set<BeatFxId>([
  'delay', 'echo', 'lowCutEcho', 'pingPong', 'reverb', 'flanger', 'phaser', 'helix', 'spiral',
])

const SC_DEFAULT = (): Record<ScFxType, number> => ({
  filter: 0, dubEcho: 0, noise: 0, sweep: 0, crush: 0, pitch: 0, space: 0,
})

const FX_DEFAULT = (): Record<BeatFxId, number> => ({
  delay: 0, echo: 0, lowCutEcho: 0, spiral: 0, helix: 0, reverb: 0, flanger: 0, phaser: 0, filter: 0,
  trans: 0, pitch: 0, roll: 0, mobiusSaw: 0, mobiusTri: 0, pingPong: 0, vinylBrake: 0, bitCrusher: 0,
  distortion: 0, noise: 0,
})

export function emptyAnalysis(): VisualAnalysisInput {
  return { bass: 0, mid: 0, high: 0, level: 0, rms: 0, peak: 0, transient: 0, beatEnvelope: 0 }
}

export function createEmptyVisualParams(): VisualParams {
  return {
    effect: 0,
    palette: 0,
    paletteAuto: false,
    autoPaletteCycle: 0,
    paletteShift: 0,
    simTime: 0,
    timeScale: 1,
    intensity: 1,
    audioBass: 0,
    audioMid: 0,
    audioHigh: 0,
    audioLevel: 0,
    audioBeat: 0,
    audioActive: 0,
    beatPulse: 0.14,
    beatPhase: 0,
    beatPosition: 0,
    signals: new Float32Array(4),
    signals2: new Float32Array(4),
    energies: new Float32Array(4),
    axes: { detailGain: 1, structureGain: 1, massGain: 1, detailMod: 0, structureMod: 0, massMod: 0 },
    filterLP: 0,
    filterHP: 0,
    resonance: 0,
    sc: { effects: SC_DEFAULT(), resonance: 0 },
    beatFx: {
      effect: 'echo', active: false, feeding: false, route: 'master', routeWeight: 0, level: 0.5, wet: 0.6,
      depth: 0.5, time: 0.5, feedback: 0.5, beats: 0.5, beatSec: 0.25, divisionPhase: 0,
      transforms: FX_DEFAULT(), tail: 0, rollActive: false, rollBeats: 3,
    },
    padFx: {
      effect: 'echo', active: false, feeding: false, route: 'master', routeWeight: 0, level: 0.65, wet: 0.7,
      depth: 0.5, time: 0.5, feedback: 0.5, beats: 0.5, beatSec: 0.25, divisionPhase: 0,
      transforms: FX_DEFAULT(), tail: 0, rollActive: false, rollBeats: 3, activeDeck: 0, presetId: '',
    },
    transforms: createRenderTransforms(),
    post: {
      bloom: 0.72, bloomThreshold: 1, exposure: 0, mirror: false, mirrorX: 2, mirrorY: 2,
      lut: false, lutLook: 0, fader: 0, faderWhite: false, depth: false,
    },
    keyShiftSemitones: 0,
    keyHueDeg: 0,
    keyTwist: 0,
    masterLevel: 0.8,
    masterDrive: 0,
    trimDrive: 0,
    crossfaderBalance: 0,
    crossfaderLeft: 0.7071,
    crossfaderRight: 0.7071,
    samplerEnergy: 0,
    grooveEnergy: 0,
    loopIndicator: 0,
    rollIndicator: 0,
    routeWeight: 0,
    source: 'master',
  }
}

export function createRenderTransforms(): RenderTransforms {
  return {
    echoMix: 0, echoTaps: 0, echoOffset: 0.012, echoLifetime: 0.2, echoPingPong: 0, echoLowCut: 0,
    reverbMix: 0, spaceMix: 0, spiral: 0, helix: 0, flanger: 0, phaser: 0, filterLP: 0, filterHP: 0,
    resonance: 0, transGate: 1, pitchZoom: 1, pitchOsc: 0, mobiusSaw: 0, mobiusTri: 0, brakeSpeed: 1,
    crush: 0, posterize: 0, distortion: 0, noise: 0, sweep: 0, fxBeatSec: 0.5, fxPhase: 0, fxDivisionParity: 0,
  }
}

function resetRenderTransforms(t: RenderTransforms): void {
  t.echoMix = 0
  t.echoTaps = 0
  t.echoOffset = 0.012
  t.echoLifetime = 0.2
  t.echoPingPong = 0
  t.echoLowCut = 0
  t.reverbMix = 0
  t.spaceMix = 0
  t.spiral = 0
  t.helix = 0
  t.flanger = 0
  t.phaser = 0
  t.filterLP = 0
  t.filterHP = 0
  t.resonance = 0
  t.transGate = 1
  t.pitchZoom = 1
  t.pitchOsc = 0
  t.mobiusSaw = 0
  t.mobiusTri = 0
  t.brakeSpeed = 1
  t.crush = 0
  t.posterize = 0
  t.distortion = 0
  t.noise = 0
  t.sweep = 0
  t.fxBeatSec = 0.5
  t.fxPhase = 0
  t.fxDivisionParity = 0
}

interface TailState {
  effect: BeatFxId | null
  energy: number
  tau: number
}

function newTail(): TailState {
  return { effect: null, energy: 0, tau: 0.3 }
}

function frac(x: number): number {
  return x - Math.floor(x)
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp((x - edge0) / (edge1 - edge0 || 1e-9), 0, 1)
  return t * t * (3 - 2 * t)
}

function fxStrengthFor(fx: BeatFxId, wet: number, depth: number, time: number, feedback: number, level: number): number {
  const w = clamp(wet, 0, 1)
  const d = clamp(depth, 0, 1)
  const tm = clamp(time, 0, 1)
  const fb = clamp(feedback, 0, 1)
  const lv = clamp(level, 0, 1)
  switch (fx) {
    case 'delay':
      return w * (0.4 + 0.6 * lv) * (0.55 + 0.45 * d) * (0.8 + 0.2 * fb)
    case 'echo':
      return w * (0.35 + 0.65 * lv) * (0.45 + 0.55 * d) * (0.6 + 0.4 * fb)
    case 'lowCutEcho':
      return w * (0.35 + 0.65 * lv) * (0.45 + 0.55 * d) * (0.6 + 0.4 * fb) * (0.85 + 0.15 * tm)
    case 'pingPong':
      return w * (0.35 + 0.65 * lv) * (0.5 + 0.5 * d) * (0.6 + 0.4 * fb)
    case 'spiral':
      return w * (0.35 + 0.65 * lv) * (0.5 + 0.5 * d) * (0.6 + 0.4 * tm) * (0.75 + 0.25 * fb)
    case 'helix':
      return w * (0.35 + 0.65 * lv) * (0.5 + 0.5 * d) * (0.75 + 0.25 * tm) * (0.6 + 0.4 * fb)
    case 'reverb':
      return w * (0.4 + 0.6 * lv) * (0.6 + 0.4 * d) * (0.8 + 0.2 * tm) * (0.5 + 0.5 * fb)
    case 'flanger':
      return w * (0.35 + 0.65 * lv) * (0.5 + 0.5 * d) * (0.6 + 0.4 * tm) * (0.8 + 0.2 * fb)
    case 'phaser':
      return w * (0.35 + 0.65 * lv) * (0.5 + 0.5 * d) * (0.75 + 0.25 * tm) * (0.6 + 0.4 * fb)
    case 'filter':
      // LP for level < 0.5, HP for level >= 0.5 (matches fx-processor renderFilter).
      return w * (0.35 + 0.65 * d) * (0.70 + 0.30 * tm) * (0.80 + 0.20 * fb) * (0.35 + 1.3 * Math.abs(lv - 0.5))
    case 'trans':
      return w * (0.4 + 0.6 * d) * (0.8 + 0.2 * tm) * (0.85 + 0.15 * fb) * (0.7 + 0.3 * lv)
    case 'pitch':
      return w * (0.4 + 0.6 * d) * (0.7 + 0.3 * fb) * (0.8 + 0.2 * tm)
    case 'roll':
      return w * (0.4 + 0.6 * lv) * (0.5 + 0.5 * d) * (0.8 + 0.2 * tm) * (0.85 + 0.15 * fb)
    case 'mobiusSaw':
      return w * (0.3 + 0.7 * lv) * (0.4 + 0.6 * d) * (0.7 + 0.3 * tm) * (0.8 + 0.2 * fb)
    case 'mobiusTri':
      return w * (0.3 + 0.7 * lv) * (0.4 + 0.6 * d) * (0.7 + 0.3 * tm) * (0.8 + 0.2 * fb)
    case 'vinylBrake':
      return w * (0.4 + 0.6 * lv) * (0.5 + 0.5 * d) * (0.8 + 0.2 * fb) * (0.85 + 0.15 * tm)
    case 'bitCrusher':
      return w * (0.3 + 0.7 * lv) * (0.5 + 0.5 * d) * (0.6 + 0.4 * tm) * (0.85 + 0.15 * fb)
    case 'distortion':
      return w * (0.3 + 0.7 * lv) * (0.5 + 0.5 * d) * (0.8 + 0.2 * tm) * (0.85 + 0.15 * fb)
    case 'noise':
      return w * (0.35 + 0.65 * lv) * (0.5 + 0.5 * d) * (0.7 + 0.3 * fb) * (0.85 + 0.15 * tm)
    default:
      return 0
  }
}

function fxTailTau(fx: BeatFxId, beatSec: number, feedback: number, time: number): number {
  const bs = clamp(beatSec, 0.02, 64)
  const fb = clamp(feedback, 0, 1)
  const tm = clamp(time, 0, 1)
  switch (fx) {
    case 'delay':
      return 0.08 + bs * (0.25 + 0.55 * fb)
    case 'echo':
    case 'lowCutEcho':
      return 0.15 + bs * (0.5 + 1.5 * fb) * (0.6 + 0.4 * tm)
    case 'pingPong':
      return 0.15 + bs * (0.45 + 1.3 * fb)
    case 'reverb':
      return 0.25 + bs * (0.4 + 1.0 * fb) * (0.6 + 0.4 * tm)
    case 'helix':
    case 'spiral':
      return 0.1 + bs * (0.3 + 0.8 * fb)
    case 'flanger':
    case 'phaser':
      return 0.1 + bs * (0.2 + 0.5 * fb)
    default:
      return 0.12
  }
}

export interface VisualMapperDebug {
  profile: EffectProfile
  deckWeights: number[]
  eqWeights: number[]
  scWeights: number[]
  channelLP: number
  channelHP: number
  channelResonance: number
  scLP: number
  scHP: number
  audioActive: boolean
  beatSec: number
}

/**
 * Reusable, allocation-free mapping engine: converts the real MATA Sound state
 * snapshot (decks, mixer, FX, Groove, sampler, audio analysis) into renderer
 * parameters. One instance is owned by the visual engine; tests can drive it
 * directly with synthetic snapshots.
 */
export class VisualMapper {
  private beatTail = newTail()
  private padTail = newTail()
  private brakeT = 0
  private brakeHeld = false
  private brakeDuration = 0.5
  private brakeSpeed = 1
  private transGate = 1
  private autoLastBucket = -1
  private autoCycle = 0

  // Preallocated scratch to keep update() allocation-free.
  private readonly weights = [0, 0, 0, 0]
  private readonly eqWeights = [0, 0, 0, 0]
  private readonly scWeights = [0, 0, 0, 0]
  private readonly scRaw: Record<ScFxType, number> = SC_DEFAULT()
  private readonly tmpTransforms = createRenderTransforms()

  readonly debug: VisualMapperDebug = {
    profile: profileByEffect(0),
    deckWeights: [0, 0, 0, 0],
    eqWeights: [0, 0, 0, 0],
    scWeights: [0, 0, 0, 0],
    channelLP: 0,
    channelHP: 0,
    channelResonance: 0,
    scLP: 0,
    scHP: 0,
    audioActive: false,
    beatSec: 0.5,
  }

  reset(): void {
    this.beatTail = newTail()
    this.padTail = newTail()
    this.brakeT = 0
    this.brakeHeld = false
    this.brakeSpeed = 1
    this.transGate = 1
    this.autoLastBucket = -1
    this.autoCycle = 0
  }

  /**
   * Map the supplied snapshot into `out` (reused, no allocations).
   * @param input plain state snapshot (mutated by the caller between frames, never by the mapper)
   * @param dt elapsed wall time in seconds
   * @param out preallocated VisualParams
   */
  update(input: VisualInput, dt: number, out: VisualParams): VisualParams {
    const settings = input.settings
    const profile = profileByEffect(settings.effect)
    this.debug.profile = profile
    const step = clamp(dt, 0, 0.1)
    const ctrl = !!settings.controllerReact
    const audioOn = !!settings.audioReact

    out.effect = ((Math.trunc(settings.effect) % 17) + 17) % 17
    out.source = settings.source
    out.intensity = clamp(settings.intensity, 0, 2)
    out.beatPosition = input.fx.beatPosition
    const beatPhaseClock = frac(input.fx.beatPosition)
    out.beatPhase = beatPhaseClock

    /* ---------------- channel weights, crossfader, master ---------------- */
    const mixer = input.channels
    const xfPos = clamp(input.crossfaderPosition, 0, 1)
    const xfCurve = input.crossfaderCurve
    const xfReverse = !!input.crossfaderReverse
    const [xfLeftGain, xfRightGain] = computeCrossfaderGains(xfPos, xfCurve, xfReverse)
    out.crossfaderLeft = xfLeftGain
    out.crossfaderRight = xfRightGain
    out.crossfaderBalance = ctrl ? xfLeftGain - xfRightGain : 0

    const masterLevel = clamp(input.masterLevel, 0, 1)
    out.masterLevel = masterLevel
    out.masterDrive = ctrl ? masterLevel - 0.8 : 0

    let sumW = 0
    for (let i = 0; i < 4; i++) {
      const ch = mixer[i]
      const faderGain = faderPositionToGain(ch ? ch.fader : 0.8)
      const xfGain = ch ? crossfaderGainForAssign(xfPos, xfCurve, xfReverse, ch.assign) : 1
      const w = clamp(faderGain * xfGain, 0, 1.5)
      this.weights[i] = w
      sumW += w
    }

    // EQ / filter / pitch aggregation weights
    const source = settings.source
    for (let i = 0; i < 4; i++) {
      if (source === 'master') {
        this.eqWeights[i] = sumW > 0 ? this.weights[i] / sumW : 0
      } else {
        this.eqWeights[i] = source === i ? clamp(this.weights[i], 0, 1) : 0
      }
      // SC FX: selected channel full weight; other channels bleed at 25%; master uses normalised weights.
      if (source === 'master') {
        this.scWeights[i] = sumW > 0 ? this.weights[i] / sumW : 0
      } else {
        this.scWeights[i] = source === i ? clamp(this.weights[i], 0, 1) : clamp(this.weights[i], 0, 1) * 0.25
      }
    }
    for (let i = 0; i < 4; i++) {
      this.debug.deckWeights[i] = this.weights[i]
      this.debug.eqWeights[i] = this.eqWeights[i]
      this.debug.scWeights[i] = this.scWeights[i]
    }

    /* ---------------- EQ axes (HIGH detail, MID structure, LOW mass) ---------------- */
    let detailMod = 0
    let structureMod = 0
    let massMod = 0
    let trimDrive = 0
    if (ctrl) {
      for (let i = 0; i < 4; i++) {
        const ch = mixer[i]
        if (!ch) continue
        const w = this.eqWeights[i]
        detailMod += ((ch.eqHigh - 0.5) * 2) * w
        structureMod += ((ch.eqMid - 0.5) * 2) * w
        massMod += ((ch.eqLow - 0.5) * 2) * w
        // Trim dB (-12..+12) → signed drive.
        trimDrive += clamp(ch.trimDb / 12, -1, 1) * w
      }
    }
    detailMod = clamp(detailMod, -1, 1)
    structureMod = clamp(structureMod, -1, 1)
    massMod = clamp(massMod, -1, 1)
    trimDrive = clamp(trimDrive, -1, 1)
    out.trimDrive = trimDrive

    /* ---------------- channel filter ---------------- */
    let chanLP = 0
    let chanHP = 0
    let chanRes = 0
    if (ctrl) {
      for (let i = 0; i < 4; i++) {
        const ch = mixer[i]
        if (!ch) continue
        const w = source === 'master' ? this.eqWeights[i] : source === i ? clamp(this.weights[i], 0, 1) : 0
        if (w <= 0) continue
        const f = clamp(ch.filter, -1, 1)
        if (f < 0) chanLP += -f * w
        else if (f > 0) chanHP += f * w
        chanRes += Math.abs(f) * w
      }
    }
    chanLP = clamp(chanLP, 0, 1)
    chanHP = clamp(chanHP, 0, 1)
    chanRes = clamp(chanRes, 0, 1)
    this.debug.channelLP = chanLP
    this.debug.channelHP = chanHP
    this.debug.channelResonance = chanRes

    /* ---------------- Sound Color FX (7 types, centre = bypass) ---------------- */
    for (const t of SC_FX_TYPES) this.scRaw[t] = 0
    if (ctrl && input.fx.colorFxGlobalEnabled) {
      for (let i = 0; i < 4; i++) {
        const ch = mixer[i]
        if (!ch || !ch.colorFxEnabled) continue
        const v = clamp((ch.colorFx - 0.5) * 2, -1, 1)
        if (Math.abs(v) <= 0.004) continue
        const w = this.scWeights[i]
        if (w <= 0) continue
        this.scRaw[ch.colorFxType] += v * w
      }
    }
    let scFilterSigned = 0
    for (const t of SC_FX_TYPES) {
      scFilterSigned = t === 'filter' ? clamp(this.scRaw.filter, -1, 1) : scFilterSigned
      out.sc.effects[t] = clamp(this.scRaw[t], -1, 1)
    }
    const scLP = Math.max(-clamp(this.scRaw.filter, -1, 1), 0)
    const scHP = Math.max(clamp(this.scRaw.filter, -1, 1), 0)
    let scRes = 0
    if (ctrl) scRes = Math.abs(clamp(this.scRaw.filter, -1, 1)) * profile.filter.resonance
    out.sc.resonance = clamp(scRes, 0, 1)
    this.debug.scLP = scLP
    this.debug.scHP = scHP
    void scFilterSigned

    /* ---------------- Groove Circuit, sampler, loop transport ---------------- */
    let grooveAmount = 0
    if (ctrl) {
      grooveAmount = this.evaluateGroove(input, source, this.eqWeights)
      this.grooveAmount = grooveAmount
      this.grooveLevelMod = clamp(this.grooveLevelMod, -1, 1)
      this.grooveDrumMod = clamp(this.grooveDrumMod, -1, 1)
      this.grooveDetail = clamp(this.grooveDetail, -1, 1)
    } else {
      this.grooveAmount = 0
      this.grooveLevelMod = 0
      this.grooveDrumMod = 0
      this.grooveDetail = 0
    }
    out.grooveEnergy = grooveAmount
    let samplerEnergy = 0
    for (const slot of input.sampler.slots) {
      if (slot.loaded && slot.playing) samplerEnergy += clamp(slot.gain, 0, 1)
    }
    samplerEnergy = clamp(samplerEnergy / 8, 0, 1)
    out.samplerEnergy = samplerEnergy

    let activeLoopWeight = 0
    let activeRollWeight = 0
    let loopBeats = 0
    for (let i = 0; i < 4; i++) {
      const deck = input.decks[i]
      if (!deck) continue
      const w = source === 'master' ? clamp(this.weights[i], 0, 1) / 1 : source === i ? clamp(this.weights[i], 0, 1) : 0
      const loopOn = deck.loop.active || deck.loop.rollActive
      if (loopOn && w > activeLoopWeight) {
        activeLoopWeight = w
        loopBeats = deck.loop.rollActive ? deck.loop.rollEnd - deck.loop.rollStart : deck.loop.end - deck.loop.start
        if (source === 'master' && loopBeats <= 0) loopBeats = deck.loop.beats
      }
      if (deck.loop.active && w > activeLoopWeight) activeLoopWeight = w
      if (deck.loop.rollActive && w > activeRollWeight) activeRollWeight = w
      if (deck.loop.active && w > activeLoopWeight) activeLoopWeight = w
    }
    // For master source the loop weight is scaled to the strongest active deck so one loop is clearly visible.
    out.loopIndicator = activeLoopWeight > 0 ? 1 : 0
    out.rollIndicator = activeRollWeight > 0 ? 1 : 0
    void loopBeats

    /* ---------------- profiles, gains, filter weights ---------------- */
    const axes: VisualAxesOutput = out.axes
    axes.detailMod = detailMod
    axes.structureMod = structureMod
    axes.massMod = massMod

    let detailGain = 1 + profile.axes.detail.gain * detailMod
    let structureGain = 1 + profile.axes.structure.gain * structureMod
    let massGain = 1 + profile.axes.mass.gain * massMod
    if (ctrl) {
      detailGain += 0.05 * grooveAmount + 0.03 * out.loopIndicator
      structureGain += 0.10 * grooveAmount + 0.06 * out.loopIndicator
      massGain += -0.05 * grooveAmount + 0.05 * out.loopIndicator
      // Channel FILTER: LP erodes fine detail first; HP reduces large structures and lifts detail.
      detailGain *= 1 - 0.25 * chanLP * profile.filter.lpDetail + 0.15 * chanHP * profile.filter.hpDetail
      massGain *= 1 - 0.20 * chanHP * profile.filter.hpMass - 0.12 * chanLP * profile.filter.lpMass
      structureGain *= 1 - 0.10 * chanLP * profile.filter.lpMass
    }
    axes.detailGain = clamp(detailGain, 0.35, 2.2)
    axes.structureGain = clamp(structureGain, 0.35, 2.2)
    axes.massGain = clamp(massGain, 0.35, 2.2)

    /* ---------------- audio analysis / UBO signals ---------------- */
    const srcAudio = source === 'master' ? input.audio.master : input.audio.decks[source] ?? input.audio.master
    const audioSum = srcAudio.bass + srcAudio.mid + srcAudio.high + srcAudio.level
    const audioActive = audioOn && audioSum > 0.004
    this.debug.audioActive = audioActive
    const aBass = audioActive ? clamp(srcAudio.bass, 0, 1) : 0
    const aMid = audioActive ? clamp(srcAudio.mid, 0, 1) : 0
    const aHigh = audioActive ? clamp(srcAudio.high, 0, 1) : 0
    const aLevel = audioActive ? clamp(srcAudio.level, 0, 1) : 0
    const aBeatEnv = audioActive ? clamp(srcAudio.beatEnvelope, 0, 1) : 0
    out.audioBass = aBass
    out.audioMid = aMid
    out.audioHigh = aHigh
    out.audioLevel = aLevel
    out.audioBeat = aBeatEnv
    out.audioActive = audioActive ? 1 : 0

    const clockPulse = 0.22 + 0.78 * Math.exp(-beatPhaseClock * 4.2)
    if (audioActive) {
      out.beatPulse = clamp(0.14 + 0.86 * Math.max(aBeatEnv, aBass * 0.8), 0, 1)
    } else {
      out.beatPulse = clockPulse
    }

    const d01 = 0.5 + 0.5 * detailMod
    const s01 = 0.5 + 0.5 * structureMod
    const m01 = 0.5 + 0.5 * massMod
    const sig = out.signals
    const sig2 = out.signals2
    sig[0] = clamp(0.5 + 0.25 * (0.5 * structureMod + 0.3 * massMod + 0.2 * detailMod), 0, 1)
    sig[1] = clamp(0.5 + 0.5 * massMod, 0, 1)
    sig[2] = clamp(0.5 + 0.5 * structureMod, 0, 1)
    sig[3] = clamp(0.5 + 0.5 * detailMod, 0, 1)
    sig2[0] = clamp(d01, 0, 1)
    sig2[1] = clamp(m01, 0, 1)
    sig2[2] = clamp(s01, 0, 1)
    sig2[3] = clamp(0.5 + 0.25 * (detailMod + structureMod + massMod), 0, 1)

    /* ---------------- energies (Amazing VR heat / mass / flow / light) ---------------- */
    const energy = out.energies
    let heat = 0.16
    let massE = 0.16
    let flowE = 0.22
    let light = 0.16
    if (audioActive) {
      heat += 0.45 * aBass * (0.35 + 0.65 * aLevel) + 0.22 * aBeatEnv
      massE += 0.32 * aBass + 0.24 * aMid + 0.18 * aBeatEnv
      flowE += 0.28 * aMid + 0.2 * aHigh + 0.14 * aLevel
      light += 0.32 * aHigh + 0.18 * aLevel + 0.18 * aBeatEnv
    }
    if (ctrl) {
      heat += 0.18 * massMod + 0.2 * trimDrive + 0.25 * out.masterDrive + 0.1 * out.loopIndicator + 0.1 * grooveAmount
      massE += 0.22 * structureMod + 0.16 * massMod + 0.2 * this.grooveLevelMod + 0.14 * out.loopIndicator + 0.12 * this.grooveDrumMod
      flowE += 0.22 * structureMod + 0.2 * grooveAmount + 0.14 * out.loopIndicator + 0.1 * out.masterDrive + 0.1 * this.grooveDrumMod
      light += 0.22 * detailMod + 0.2 * samplerEnergy + 0.18 * out.masterDrive + 0.16 * chanRes * profile.filter.resonance + 0.1 * grooveAmount + 0.06 * out.loopIndicator
    }
    energy[0] = clamp(heat, 0, 1)
    energy[1] = clamp(massE, 0, 1)
    energy[2] = clamp(flowE, 0, 1)
    energy[3] = clamp(light, 0, 1)

    /* ---------------- palette (auto cycling every 8 beats) ---------------- */
    if (settings.autoPalette) {
      const bucket = Math.floor(input.fx.beatPosition / 8)
      if (bucket !== this.autoLastBucket) {
        this.autoCycle = this.autoLastBucket < 0 ? 0 : (this.autoCycle + 1) % 12
        this.autoLastBucket = bucket
      }
      out.palette = (((Math.trunc(settings.palette) + this.autoCycle) % 12) + 12) % 12
      out.autoPaletteCycle = this.autoCycle
    } else {
      this.autoCycle = 0
      this.autoLastBucket = Math.floor(input.fx.beatPosition / 8)
      out.palette = ((Math.trunc(settings.palette) % 12) + 12) % 12
      out.autoPaletteCycle = 0
    }
    out.paletteAuto = !!settings.autoPalette

    /* ---------------- pitch / key shift ---------------- */
    let pitchPercent = 0
    let keySemis = 0
    if (source === 'master') {
      let wsum = 0
      for (let i = 0; i < 4; i++) {
        const w = sumW > 0 ? this.weights[i] / sumW : 0.25
        const d = input.decks[i]
        if (!d) continue
        pitchPercent += d.pitch * w
        keySemis += d.keyShift * w
        wsum += w
      }
      if (wsum > 0 && sumW === 0) {
        // fall back to unweighted average
        pitchPercent = 0
        keySemis = 0
        for (let i = 0; i < 4; i++) {
          pitchPercent += input.decks[i].pitch / 4
          keySemis += input.decks[i].keyShift / 4
        }
      }
    } else {
      const d = input.decks[source]
      pitchPercent = d ? d.pitch : 0
      keySemis = d ? d.keyShift : 0
    }
    keySemis = Math.round(keySemis)
    out.keyShiftSemitones = ctrl ? keySemis : 0
    out.keyHueDeg = ctrl ? keySemis * profile.keyHueDegPerSemitone : 0
    out.keyTwist = ctrl ? keySemis * profile.keyTwist : 0
    out.paletteShift = out.keyHueDeg / 360

    /* ---------------- Beat FX / Pad FX ---------------- */
    const fxIn = input.fx
    const beat = fxIn.beat
    const bpm = fxIn.bpm > 0 ? fxIn.bpm : beat.bpm > 0 ? beat.bpm : 120
    const divisionBeats = clamp(divisionToBeats(beat.beats), 1 / 64, 64)
    const masterBeatSec = 60 / bpm
    const beatSec = masterBeatSec * divisionBeats
    const beatPos = fxIn.beatPosition
    const divisionPhase = frac(beatPos / divisionBeats)
    const divisionIndex = Math.floor(beatPos / divisionBeats)
    const divisionParity = ((divisionIndex % 2) + 2) % 2
    this.debug.beatSec = beatSec

    const routeWeight = ctrl ? this.routeWeight(beat.route, source, input, samplerEnergy) : 0
    out.routeWeight = routeWeight

    // Brake state (DSP: brakeTotal = max(0.25, min(2.2, beatSec*2)); speed = (1-t)^1.7).
    // Only the vinylBrake effect may spin down the visual clock.
    const brakeFeeding = ctrl && beat.active && !fxIn.releaseHold && beat.effect === 'vinylBrake'
    if (brakeFeeding) {
      // DSP: brakeTotal = max(0.25, min(2.2, beatSec*2)); time scales the ramp length within that range.
      const timeFactor = 0.6 + 0.4 * clamp(beat.time, 0, 1)
      const feedbackFactor = 0.85 + 0.15 * clamp(beat.feedback, 0, 1)
      this.brakeDuration = clamp(Math.max(0.25, Math.min(2.2, beatSec * 2)) * timeFactor * feedbackFactor, 0.25, 2.2)
      if (!this.brakeHeld) {
        this.brakeHeld = true
        this.brakeT = 0
      }
      this.brakeT = Math.min(1, this.brakeT + step / this.brakeDuration)
    } else {
      this.brakeHeld = false
    }
    let targetBrake = 1
    if (brakeFeeding) {
      const t = this.brakeT
      targetBrake = t >= 1 ? 0 : Math.pow(1 - t, 1.7)
    }
    this.brakeSpeed += (targetBrake - this.brakeSpeed) * (1 - Math.exp(-step * (brakeFeeding ? 30 : 9)))
    if (Math.abs(this.brakeSpeed - 1) < 0.002) this.brakeSpeed = 1

    this.mapFx(out.beatFx, beat.effect, ctrl && beat.active, !fxIn.releaseHold, beat.wet, beat.depth, beat.time, beat.feedback, beat.levelDepth,
      beat.route, routeWeight, divisionBeats, beatSec, divisionPhase, divisionParity, step, profile, this.beatTail)

    // Pad FX: active preset on the source deck (or any deck for master, strongest weight).
    let padDeck = -1
    if (ctrl) {
      if (source === 'master') {
        let bestW = 0
        for (let i = 0; i < 4; i++) {
          const idx = fxIn.activePadFx[i] ?? -1
          if (idx >= 0 && idx < fxIn.padFxPresets.length && this.weights[i] > bestW) {
            bestW = this.weights[i]
            padDeck = i
          }
        }
      } else {
        const idx = fxIn.activePadFx[source] ?? -1
        if (idx >= 0 && idx < fxIn.padFxPresets.length) padDeck = source
      }
    }
    if (padDeck >= 0) {
      const preset = fxIn.padFxPresets[fxIn.activePadFx[padDeck]]
      const pd = input.decks[padDeck]
      const deckBpm = pd && pd.bpm > 0 ? pd.bpm * (1 + pd.pitch / 100) : bpm
      const pDiv = clamp(divisionToBeats(preset.beats), 1 / 64, 64)
      const pBeatSec = (60 / Math.max(1, deckBpm)) * pDiv
      const pPhase = frac(beatPos / pDiv)
      const pParity = ((Math.floor(beatPos / pDiv) % 2) + 2) % 2
      const pRoute = clamp(this.weights[padDeck] ?? 1, 0, 1)
      const preset2 = fxIn.padFxPresets[fxIn.activePadFx[padDeck]] as typeof preset & { level?: number }
      const pLevel = preset2.level ?? 0.65
      this.mapFx(out.padFx, preset.effect, true, true, preset.wet, preset.depth, preset.time, preset.feedback, pLevel,
        'master', pRoute, pDiv, pBeatSec, pPhase, pParity, step, profile, this.padTail)
      out.padFx.activeDeck = padDeck
      out.padFx.presetId = preset.id
    } else {
      // No pad FX active → decay any tail only.
      this.mapFx(out.padFx, (out.padFx.effect || 'echo') as BeatFxId, false, false, out.padFx.wet, out.padFx.depth, out.padFx.time, out.padFx.feedback,
        out.padFx.level, 'master', 0, out.padFx.beats || 0.5, out.padFx.beatSec || 0.25, 0, 0, step, profile, this.padTail)
      out.padFx.activeDeck = -1
      out.padFx.presetId = ''
    }

    /* ---------------- time scale ---------------- */
    const baseSpeed = clamp(settings.speed, 0.01, 2.0)
    const pitchFactor = ctrl ? clamp(1 + (pitchPercent / 100) * profile.pitchTime, 0.25, 4) : 1
    out.timeScale = clamp(baseSpeed * pitchFactor * this.brakeSpeed, 0.01, 8)

    /* ---------------- combined render transforms ---------------- */
    resetRenderTransforms(out.transforms)
    const tr = out.transforms
    const t0 = this.tmpTransforms
    resetRenderTransforms(t0)
    // trans gate smoothing (division-phase gate)
    let gateTarget = 1
    if (out.beatFx.transforms.trans > 0) {
      const amt = clamp(out.beatFx.transforms.trans, 0, 1)
      const open = divisionPhase < 0.5 ? 1 : 0
      gateTarget = Math.min(gateTarget, 1 - amt * (1 - open))
    }
    if (out.padFx.transforms.trans > 0) {
      const amt = clamp(out.padFx.transforms.trans, 0, 1)
      const open = out.padFx.divisionPhase < 0.5 ? 1 : 0
      gateTarget = Math.min(gateTarget, 1 - amt * (1 - open))
    }
    this.transGate += (gateTarget - this.transGate) * (1 - Math.exp(-step * 28))
    if (Math.abs(this.transGate - 1) < 0.003) this.transGate = 1
    tr.transGate = ctrl ? this.transGate : 1

    // Apply Beat FX
    this.applyFxTransforms(out.beatFx, profile, tr, beat.levelDepth, beatSec, divisionBeats, divisionPhase, divisionParity, beat.depth, beat.time, beat.feedback)
    // Apply Pad FX (uses its own division phase)
    this.applyFxTransforms(out.padFx, profile, tr, out.padFx.level, out.padFx.beatSec, out.padFx.beats, out.padFx.divisionPhase,
      out.padFx.beats > 0 ? ((Math.floor(beatPos / out.padFx.beats) % 2) + 2) % 2 : 0, out.padFx.depth, out.padFx.time, out.padFx.feedback)

    // SC FX contributions
    if (ctrl) {
      const sc = out.sc.effects
      const push = (v: number) => clamp(v, 0, 1)
      // filter
      if (sc.filter !== 0) {
        if (sc.filter < 0) tr.filterLP = clamp(tr.filterLP + -sc.filter * profile.filter.lpDetail * (profile.transformGains.filter ?? 1), 0, 1)
        else tr.filterHP = clamp(tr.filterHP + sc.filter * profile.filter.hpMass * (profile.transformGains.filter ?? 1), 0, 1)
        setResonance(tr, Math.abs(sc.filter) * profile.filter.resonance * 0.8)
      }
      // dub echo (low-cut echo family, beat-synced via masterBeatSec)
      const dub = Math.abs(sc.dubEcho)
      if (dub > 0) {
        const gain = profile.transformGains.echo ?? 1
        tr.echoMix = Math.max(tr.echoMix, push(dub * (0.45 + 0.55 * dub) * gain))
        tr.echoTaps = Math.max(tr.echoTaps, 3)
        tr.echoLowCut = Math.max(tr.echoLowCut, 1)
        tr.echoPingPong = Math.max(tr.echoPingPong, 0) // dub echo is centred
        tr.echoOffset = Math.max(tr.echoOffset, (0.014 + 0.022 * dub) * (0.6 + 0.6 * masterBeatSec) * gain)
        tr.echoLifetime = Math.max(tr.echoLifetime, 0.25 + masterBeatSec * (0.5 + 1.2 * dub))
        if (tr.fxBeatSec === 0.5 && out.beatFx.transforms.delay + out.beatFx.transforms.echo + out.beatFx.transforms.lowCutEcho + out.beatFx.transforms.pingPong + out.beatFx.transforms.reverb + out.beatFx.transforms.spiral + out.beatFx.transforms.helix + out.beatFx.transforms.flanger + out.beatFx.transforms.phaser + out.beatFx.transforms.filter + out.beatFx.transforms.trans + out.beatFx.transforms.pitch + out.beatFx.transforms.mobiusSaw + out.beatFx.transforms.mobiusTri + out.beatFx.transforms.bitCrusher + out.beatFx.transforms.distortion + out.beatFx.transforms.noise + out.beatFx.transforms.vinylBrake === 0) {
          tr.fxBeatSec = masterBeatSec
          tr.fxPhase = beatPhaseClock
        }
      }
      // noise
      const noiseAmt = Math.abs(sc.noise)
      if (noiseAmt > 0) tr.noise = clamp(tr.noise + noiseAmt * (profile.transformGains.noise ?? 1), 0, 1.5)
      // sweep (signed phase wave)
      if (sc.sweep !== 0) tr.sweep = clamp(tr.sweep + sc.sweep * (profile.transformGains.sweep ?? 1), -1.5, 1.5)
      // crush
      const crushAmt = Math.abs(sc.crush)
      if (crushAmt > 0) {
        const gain = profile.transformGains.crush ?? 1
        tr.crush = Math.max(tr.crush, push(crushAmt * gain))
        tr.posterize = Math.max(tr.posterize, push(crushAmt * (0.55 + 0.45 * crushAmt) * gain))
      }
      // pitch (SC pitch is downward, adds movement/oscillation)
      const pitchAmt = Math.abs(sc.pitch)
      if (pitchAmt > 0) {
        const gain = profile.transformGains.pitchOsc ?? 1
        tr.pitchOsc = Math.max(tr.pitchOsc, push(pitchAmt * gain))
        tr.pitchZoom *= 1 - 0.12 * pitchAmt
      }
      // space (diffusion / trails)
      const spaceAmt = Math.abs(sc.space)
      if (spaceAmt > 0) {
        const gain = profile.transformGains.space ?? 1
        tr.spaceMix = Math.max(tr.spaceMix, push(spaceAmt * (0.35 + 0.65 * spaceAmt) * gain))
        tr.reverbMix = Math.max(tr.reverbMix, push(0.35 * spaceAmt * gain))
      }
      // channel filter + SC filter + resonance (profile-weighted)
      if (chanLP > 0) tr.filterLP = clamp(tr.filterLP + chanLP * profile.filter.lpDetail, 0, 1)
      if (chanHP > 0) tr.filterHP = clamp(tr.filterHP + chanHP * profile.filter.hpMass, 0, 1)
      if (chanRes > 0) setResonance(tr, Math.max(tr.resonance, chanRes * profile.filter.resonance))
    }
    tr.brakeSpeed = ctrl ? this.brakeSpeed : 1
    tr.fxDivisionParity = divisionParity
    out.filterLP = tr.filterLP
    out.filterHP = tr.filterHP
    out.resonance = tr.resonance

    // FX cadence: use the active Beat FX division when it is feeding, otherwise master beat.
    const bfActive = out.beatFx.feeding && out.beatFx.transforms[out.beatFx.effect] > 0
    if (bfActive) {
      tr.fxBeatSec = out.beatFx.beatSec
      tr.fxPhase = out.beatFx.divisionPhase
    } else if (out.padFx.feeding && out.padFx.transforms[out.padFx.effect] > 0) {
      tr.fxBeatSec = out.padFx.beatSec
      tr.fxPhase = out.padFx.divisionPhase
    } else {
      tr.fxBeatSec = masterBeatSec
      tr.fxPhase = beatPhaseClock
    }

    // Roll indicator includes Beat FX / Pad FX roll.
    if (out.beatFx.rollActive || out.padFx.rollActive) out.rollIndicator = 1
    else out.rollIndicator = activeRollWeight > 0 ? 1 : 0

    /* ---------------- post settings (live, never replayed) ---------------- */
    const p = settings.post
    out.post.bloom = clamp(p.bloom, 0, 2.5)
    out.post.bloomThreshold = clamp(p.bloomThreshold, 0.1, 2.0)
    out.post.exposure = clamp(p.exposure + (ctrl ? 0.8 * out.masterDrive : 0), -2, 2)
    out.post.mirror = !!p.mirror
    out.post.mirrorX = clamp(p.mirrorX, 1, 6)
    out.post.mirrorY = clamp(p.mirrorY, 1, 6)
    out.post.lut = !!p.lut
    out.post.lutLook = (Math.round(clamp(p.lutLook, 0, 2)) as 0 | 1 | 2)
    out.post.fader = clamp(p.fader, 0, 1)
    out.post.faderWhite = !!p.faderWhite
    out.post.depth = !!p.depth

    return out
  }

  /* ------------------------------------------------------------------ */

  private grooveLevelMod = 0
  private grooveDrumMod = 0
  private grooveDetail = 0
  private grooveAmount = 0

  private evaluateGroove(input: VisualInput, source: VisualInput['settings']['source'], weights: number[]): number {
    let effectAmount = 0
    let levelMod = 0
    let drumMod = 0
    let detail = 0
    if (source === 'master') {
      for (let i = 0; i < 4; i++) {
        const w = weights[i]
        if (w <= 0) continue
        const g = input.grooves[i]
        if (!g) continue
        const r = grooveDeckMetrics(g)
        effectAmount += r.effectAmount * w
        levelMod += r.levelMod * w
        drumMod += r.drumMod * w
        detail += r.detail * w
      }
    } else {
      const g = input.grooves[source]
      if (g) {
        const r = grooveDeckMetrics(g)
        effectAmount = r.effectAmount
        levelMod = r.levelMod
        drumMod = r.drumMod
        detail = r.detail
      }
    }
    this.grooveLevelMod = clamp(levelMod, -1, 1)
    this.grooveDrumMod = clamp(drumMod, -1, 1)
    this.grooveDetail = clamp(detail, -1, 1)
    return clamp(effectAmount, 0, 1)
  }

  private routeWeight(route: FxRoute, source: VisualInput['settings']['source'], input: VisualInput, samplerEnergy: number): number {
    if (route === 'master') return 1
    if (route === 'sampler') return clamp(samplerEnergy, 0, 1)
    const idx = route === 'ch1' ? 0 : route === 'ch2' ? 1 : route === 'ch3' ? 2 : 3
    const w = clamp(this.weights[idx] ?? 0, 0, 1)
    if (source === 'master') return w
    return source === idx ? w : 0
  }

  private mapFx(
    out: VisualFxResult,
    effect: BeatFxId,
    active: boolean,
    feedAllowed: boolean,
    wet: number,
    depth: number,
    time: number,
    feedback: number,
    level: number,
    route: FxRoute,
    routeWeight: number,
    divisionBeats: number,
    beatSec: number,
    divisionPhase: number,
    divisionParity: number,
    dt: number,
    profile: EffectProfile,
    tail: TailState,
  ): void {
    const feeding = active && feedAllowed
    out.effect = effect
    out.active = active
    out.feeding = feeding
    out.route = route
    out.routeWeight = routeWeight
    out.wet = clamp(wet, 0, 1)
    out.depth = clamp(depth, 0, 1)
    out.time = clamp(time, 0, 1)
    out.feedback = clamp(feedback, 0, 1)
    out.level = clamp(level, 0, 1)
    out.beats = divisionBeats
    out.beatSec = beatSec
    out.divisionPhase = divisionPhase
    for (const id of BEAT_FX_IDS) out.transforms[id] = 0

    const isTail = TAIL_BEAT_FX.has(effect)
    let strength = 0
    if (feeding) {
      strength = clamp(fxStrengthFor(effect, wet, depth, time, feedback, level), 0, 1)
      if (isTail) {
        if (tail.effect !== effect) {
          tail.effect = effect
          tail.energy = 0
        }
        tail.tau = fxTailTau(effect, beatSec, feedback, time)
        tail.energy = Math.min(1, tail.energy + dt * (2.5 / Math.max(0.05, tail.tau)))
      }
    }
    // Decay any tail that is no longer being fed by the same effect.
    if (!(feeding && isTail && tail.effect === effect)) {
      if (tail.effect) {
        tail.energy *= Math.exp(-dt / Math.max(0.04, tail.tau))
        if (tail.energy < 0.004) {
          tail.energy = 0
          tail.effect = null
        }
      }
    }
    if (feeding) {
      // Multiply by route weight (routing isolation).
      out.transforms[effect] = clamp(strength * clamp(routeWeight, 0, 1), 0, 1)
      out.tail = tail.effect ? tail.energy : 0
    } else {
      // No new transform; only legitimate tail effects continue, scaled by route weight.
      out.tail = tail.effect ? tail.energy : 0
      if (tail.effect && tail.energy > 0) {
        const ts = clamp(tail.energy * (0.35 + 0.65 * out.feedback) * clamp(routeWeight, 0, 1), 0, 1)
        out.transforms[tail.effect] = ts
      }
    }
    void profile
    out.rollActive = feeding && effect === 'roll' && routeWeight > 0 && out.transforms.roll > 0
    out.rollBeats = divisionBeats
  }

  private applyFxTransforms(
    fx: VisualFxResult,
    profile: EffectProfile,
    tr: RenderTransforms,
    level: number,
    beatSec: number,
    divisionBeats: number,
    divisionPhase: number,
    divisionParity: number,
    depth: number,
    time: number,
    feedback: number,
  ): void {
    if (!fx.active && fx.tail <= 0) return
    const g = (id: keyof typeof profile.transformGains): number => profile.transformGains[id] ?? 1
    const tf = fx.transforms
    const lv = clamp(level, 0, 1)
    const d = clamp(depth, 0, 1)
    const tm = clamp(time, 0, 1)
    const fb = clamp(feedback, 0, 1)
    const bs = clamp(beatSec, 0.02, 64)
    const divNorm = clamp(divisionBeats, 0.0625, 8)

    // --- echo family (direct + tails) ---
    const echoVal = Math.max(tf.delay, tf.echo, tf.lowCutEcho, tf.pingPong)
    if (echoVal > 0) {
      let amount = 0
      let taps = 2
      let lowCut = 0
      let ping = 0
      const isTailOnly = !fx.feeding || (fx.effect !== 'delay' && fx.effect !== 'echo' && fx.effect !== 'lowCutEcho' && fx.effect !== 'pingPong')
      if (isTailOnly) {
        // A tail from a previous/current echo effect
        if (tf.delay > 0) { amount = tf.delay; taps = 2 + Math.round(tm * 2) }
        if (tf.echo > 0) { amount = Math.max(amount, tf.echo); taps = Math.max(taps, 3 + Math.round(fb * 3)); }
        if (tf.lowCutEcho > 0) { amount = Math.max(amount, tf.lowCutEcho); taps = Math.max(taps, 3 + Math.round(fb * 2)); lowCut = 1 }
        if (tf.pingPong > 0) { amount = Math.max(amount, tf.pingPong); taps = Math.max(taps, 3 + Math.round(fb * 2)); ping = 1 }
      } else {
        switch (fx.effect) {
          case 'delay':
            amount = tf.delay; taps = 2 + Math.round(tm * 2); break
          case 'echo':
            amount = tf.echo; taps = 3 + Math.round(fb * 3); break
          case 'lowCutEcho':
            amount = tf.lowCutEcho; taps = 3 + Math.round(fb * 2); lowCut = 1; break
          case 'pingPong':
            amount = tf.pingPong; taps = 3 + Math.round(fb * 2); ping = 1; break
          default:
            amount = echoVal
        }
      }
      // Tail of another effect may coexist (take max across each field).
      if (fx.effect !== 'pingPong' && tf.pingPong > 0) { ping = Math.max(ping, 1); taps = Math.max(taps, 3); amount = Math.max(amount, tf.pingPong) }
      if (fx.effect !== 'lowCutEcho' && tf.lowCutEcho > 0) { lowCut = Math.max(lowCut, 1); amount = Math.max(amount, tf.lowCutEcho) }
      if (fx.feeding && fx.effect === 'echo' && tf.echo > 0) amount = Math.max(amount, tf.echo)
      amount *= g('echo')
      tr.echoMix = Math.max(tr.echoMix, clamp(amount, 0, 1))
      tr.echoTaps = Math.max(tr.echoTaps, clamp(Math.round(taps), 2, 6))
      tr.echoLowCut = Math.max(tr.echoLowCut, lowCut)
      tr.echoPingPong = Math.max(tr.echoPingPong, ping)
      const offsetBase = fx.effect === 'delay' ? 0.012 + 0.024 * d : 0.016 + 0.03 * d
      tr.echoOffset = Math.max(tr.echoOffset, offsetBase * (0.6 + 0.6 * tm) * (0.55 + 0.45 * Math.min(divNorm, 4)) * g('echo'))
      let tau = 0.25
      if (fx.effect === 'delay') tau = fxTailTau('delay', bs, fb, tm)
      else if (fx.effect === 'echo') tau = fxTailTau('echo', bs, fb, tm)
      else if (fx.effect === 'lowCutEcho') tau = fxTailTau('lowCutEcho', bs, fb, tm)
      else if (fx.effect === 'pingPong') tau = fxTailTau('pingPong', bs, fb, tm)
      else tau = fxTailTau('echo', bs, fb, tm)
      tr.echoLifetime = Math.max(tr.echoLifetime, tau)
      tr.fxBeatSec = bs
      tr.fxPhase = divisionPhase
      tr.fxDivisionParity = divisionParity
    }

    // --- reverb / space ---
    if (tf.reverb > 0) {
      tr.reverbMix = Math.max(tr.reverbMix, clamp(tf.reverb * g('space'), 0, 1))
      tr.spaceMix = Math.max(tr.spaceMix, clamp(0.4 * tf.reverb * g('space'), 0, 1))
    }
    if (tf.spiral > 0) {
      tr.spiral = Math.max(tr.spiral, clamp(tf.spiral * g('spiral'), 0, 1))
      tr.fxBeatSec = bs
      tr.fxPhase = divisionPhase
    }
    if (tf.helix > 0) {
      tr.helix = Math.max(tr.helix, clamp(tf.helix * g('helix'), 0, 1))
      tr.fxBeatSec = bs
      tr.fxPhase = divisionPhase
    }
    if (tf.flanger > 0) {
      tr.flanger = Math.max(tr.flanger, clamp(tf.flanger * g('flanger'), 0, 1))
      tr.fxBeatSec = bs
      tr.fxPhase = divisionPhase
    }
    if (tf.phaser > 0) {
      tr.phaser = Math.max(tr.phaser, clamp(tf.phaser * g('phaser'), 0, 1))
      tr.fxBeatSec = bs
      tr.fxPhase = divisionPhase
    }

    // --- filter (Beat / Pad FX): LP for level<0.5, HP for level>=0.5 ---
    if (fx.feeding && fx.effect === 'filter' && tf.filter > 0) {
      const amt = tf.filter * g('filter') * (0.72 + 0.28 * tm)
      if (lv < 0.5) tr.filterLP = clamp(tr.filterLP + amt, 0, 1)
      else tr.filterHP = clamp(tr.filterHP + amt, 0, 1)
      setResonance(tr, Math.max(tr.resonance, clamp(amt * (0.55 + 0.35 * fb), 0, 1)))
      tr.fxBeatSec = bs
      tr.fxPhase = divisionPhase
    }

    // --- trans gate handled in update() (smoothing); nothing else here ---

    // --- pitch (Beat / Pad FX): zoom + oscillation ---
    if (fx.feeding && fx.effect === 'pitch' && tf.pitch > 0) {
      const ratio = Math.pow(2, (lv - 0.5) * 2)
      const amt = tf.pitch * g('pitch')
      tr.pitchZoom *= 1 + (ratio - 1) * clamp(amt, 0, 1) * 0.85
      tr.pitchOsc = Math.max(tr.pitchOsc, clamp(amt * (0.45 + 0.55 * d), 0, 1))
      tr.fxBeatSec = bs
      tr.fxPhase = divisionPhase
    }

    // --- roll (repeat handled by the replay engine; mild strobe accent here) ---
    if (fx.feeding && fx.effect === 'roll' && tf.roll > 0) {
      tr.fxBeatSec = bs
      tr.fxPhase = divisionPhase
    }

    // --- mobius saw / triangle ---
    if (fx.feeding && fx.effect === 'mobiusSaw' && tf.mobiusSaw > 0) {
      tr.mobiusSaw = Math.max(tr.mobiusSaw, clamp(tf.mobiusSaw * g('mobiusSaw'), 0, 1))
      tr.fxBeatSec = bs
      tr.fxPhase = divisionPhase
    }
    if (fx.feeding && fx.effect === 'mobiusTri' && tf.mobiusTri > 0) {
      tr.mobiusTri = Math.max(tr.mobiusTri, clamp(tf.mobiusTri * g('mobiusTri'), 0, 1))
      tr.fxBeatSec = bs
      tr.fxPhase = divisionPhase
    }

    // --- bit crusher: spatial pixelation + posterize ---
    if (fx.feeding && fx.effect === 'bitCrusher' && tf.bitCrusher > 0) {
      const amt = tf.bitCrusher * g('crush')
      tr.crush = Math.max(tr.crush, clamp(amt, 0, 1))
      tr.posterize = Math.max(tr.posterize, clamp(amt * (0.55 + 0.45 * lv) * (0.6 + 0.4 * d), 0, 1))
      tr.fxBeatSec = bs
      tr.fxPhase = divisionPhase
    }
    if (fx.feeding && fx.effect === 'distortion' && tf.distortion > 0) {
      tr.distortion = Math.max(tr.distortion, clamp(tf.distortion * g('distortion'), 0, 1))
      tr.fxBeatSec = bs
      tr.fxPhase = divisionPhase
    }
    if (fx.feeding && fx.effect === 'noise' && tf.noise > 0) {
      tr.noise = clamp(tr.noise + tf.noise * g('noise'), 0, 1.5)
      tr.fxBeatSec = bs
      tr.fxPhase = divisionPhase
    }
    if (fx.effect === 'vinylBrake' && fx.tail <= 0) {
      tr.fxBeatSec = bs
      tr.fxPhase = divisionPhase
    }
  }
}

function setResonance(tr: RenderTransforms, value: number): void {
  tr.resonance = Math.max(tr.resonance, clamp(value, 0, 1))
}

const GROOVE_IDS = ['drums', 'bass', 'melody', 'vocals'] as const

function grooveDeckMetrics(g: VisualGrooveInput): { effectAmount: number; levelMod: number; drumMod: number; detail: number } {
  let effectAmount = 0
  let levelMod = 0
  let detail = 0
  const layers = g.layers
  for (const id of GROOVE_IDS) {
    const l = layers[id]
    if (!l) continue
    const audible = l.enabled && !l.swapped
    const level = clamp(l.level, 0, 1.5)
    levelMod += ((audible ? Math.min(level, 1) : 0) - 1) / 4
    if (audible && l.effect !== 'none') {
      const contribution = clamp(l.param, 0, 1) * clamp(l.wet, 0, 1) * Math.min(1, level)
      effectAmount += contribution / 4
      if (l.effect === 'filter' || l.effect === 'gate' || l.effect === 'trans' || l.effect === 'stutter') detail += contribution / 4
    }
  }
  let drumMod = (clamp(g.drumGainKnob, 0, 1) - 0.5) * 2 * 0.4
  if (g.drumRollBeats > 0) drumMod += 0.35
  if (g.drumTransBeats > 0) drumMod += 0.25
  if (g.drumRelease > 0) drumMod -= 0.2
  if (g.captureActive) drumMod += 0.2
  return { effectAmount: clamp(effectAmount, 0, 1), levelMod: clamp(levelMod, -1, 1), drumMod: clamp(drumMod, -1, 1), detail: clamp(detail, 0, 1) }
}

/* ------------------------------------------------------------------ */
/* Helpers for building / resetting inputs                             */
/* ------------------------------------------------------------------ */

export function createEmptyChannel(assign: 'A' | 'B' | 'THRU' = 'A'): MixerChannelState {
  return {
    trimDb: 0, eqHigh: 0.5, eqMid: 0.5, eqLow: 0.5, filter: 0, fader: 0.8, cue: false, assign,
    colorFx: 0.5, colorFxType: 'filter', colorFxEnabled: true,
  }
}

export { DECK_IDS, outputLevelToGain, dbToGain, smoothstep }
