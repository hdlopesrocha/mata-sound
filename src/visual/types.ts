import type {
  BeatDivision,
  BeatFxId,
  ChannelAssign,
  FxRoute,
  GrooveLayerEffect,
  GrooveLayerId,
  ScFxType,
} from '@/types'

/* ------------------------------------------------------------------ */
/* Settings (UI-owned, mirrored into the engine as a plain snapshot)   */
/* ------------------------------------------------------------------ */

export type VisualSource = 'master' | 0 | 1 | 2 | 3

export type VisualQualityMode = 'auto' | 'high' | 'medium' | 'low'

export interface VisualPostSettings {
  /** Bloom intensity, Amazing VR P_BLOOM range 0..2 (default 0.72). */
  bloom: number
  /** Bloom threshold, P_BLOOM_THRESHOLD range 0.2..1.6 (default 1.0). */
  bloomThreshold: number
  /** Exposure in EV, P_EXPOSURE range -1.5..1.5 (default 0.0). */
  exposure: number
  /** Mirror post-process toggle (P_MIRROR_ON), counts 1..6 (P_MIRROR_X / P_MIRROR_Y). */
  mirror: boolean
  mirrorX: number
  mirrorY: number
  /** Procedural LUT toggle (P_LUT_ON); look 0 Jewel, 1 Ember, 2 Glacier (P_LUT_SELECT). */
  lut: boolean
  lutLook: 0 | 1 | 2
  /** Full-frame fader overlay 0..1, black or white (P_FADER / P_FADER_WHITE). */
  fader: number
  faderWhite: boolean
  /** Depth grade toggle (P_DEPTH_ON). Adapted to a 2D palette-strata grade. */
  depth: boolean
}

export interface VisualSettings {
  /** Amazing VR effect index 0..16 (registry order). */
  effect: number
  /** Color Story index 0..11. */
  palette: number
  /** Auto palette cycling every 8 beats (P_AUTO_PALETTE). */
  autoPalette: boolean
  /** Audio analysis drives the visuals. */
  audioReact: boolean
  /** MATA controller / mixer / FX state drives the visuals. */
  controllerReact: boolean
  /** Time dilation, P_TIME_DILATION range 0.01..2.0 (default 1.0). */
  speed: number
  /** Motion / drive intensity, P_MOTION_GAIN range 0..2 (default 1.0). */
  intensity: number
  source: VisualSource
  post: VisualPostSettings
  quality: VisualQualityMode
}

export interface VisualDeckLoopInput {
  active: boolean
  start: number
  end: number
  beats: number
  auto: boolean
  slip: boolean
  rollActive: boolean
  rollStart: number
  rollEnd: number
}

export interface VisualDeckInput {
  loaded: boolean
  playing: boolean
  /** Pitch fader percent (-range..+range). */
  pitch: number
  /** Key shift in semitones (-12..+12). */
  keyShift: number
  /** Grid BPM (pitch independent). */
  bpm: number
  /** Track position in seconds (audio clock, loop-wrapped). */
  positionSec: number
  /** Interpolated playback rate (tempoRate, includes sync trim). */
  rate: number
  loop: VisualDeckLoopInput
}

export interface VisualChannelInput {
  trimDb: number
  eqHigh: number
  eqMid: number
  eqLow: number
  filter: number
  fader: number
  colorFx: number
  colorFxType: ScFxType
  colorFxEnabled: boolean
  assign: ChannelAssign
}

export interface VisualGrooveLayerInput {
  enabled: boolean
  level: number
  effect: GrooveLayerEffect
  param: number
  wet: number
  swapped: boolean
}

export interface VisualGrooveInput {
  layers: Record<GrooveLayerId, VisualGrooveLayerInput>
  drumGainKnob: number
  drumRollBeats: number
  drumTransBeats: number
  drumRelease: number
  captureActive: boolean
  captureHasData: boolean
}

export interface VisualAnalysisInput {
  /** 0..1 band energies (Amazing VR bandNorm). */
  bass: number
  mid: number
  high: number
  /** 0..1 curved level (RMS * 3.6 ^ 0.8). */
  level: number
  rms: number
  peak: number
  /** 0..1 onset / transient strength. */
  transient: number
  /** 0..1 decaying visual beat envelope (Amazing VR beatEnv). */
  beatEnvelope: number
}

export interface VisualFxInput {
  beat: {
    effect: BeatFxId
    beats: BeatDivision
    active: boolean
    levelDepth: number
    wet: number
    depth: number
    time: number
    feedback: number
    route: FxRoute
    bpm: number
    beatPhase: number
  }
  releaseHold: boolean
  activePadFx: number[]
  padFxPresets: Array<{
    id: string
    effect: BeatFxId
    beats: BeatDivision
    wet: number
    depth: number
    time: number
    feedback: number
  }>
  /** Continuous master beat position in beats (ctx.currentTime / beatSec). */
  beatPosition: number
  bpm: number
  colorFxGlobalEnabled: boolean
}

export interface VisualSamplerInput {
  slots: Array<{ loaded: boolean; playing: boolean; gain: number }>
}

export interface VisualInput {
  /** Audio-context time in seconds (monotonic). */
  nowSec: number
  settings: VisualSettings
  decks: VisualDeckInput[]
  channels: VisualChannelInput[]
  grooves: VisualGrooveInput[]
  fx: VisualFxInput
  sampler: VisualSamplerInput
  audio: { master: VisualAnalysisInput; decks: VisualAnalysisInput[] }
  pointer: { x: number; y: number; down: boolean; dx: number; dy: number }
  /** Mixer master/crossfader state (real MATA Sound state). */
  crossfaderPosition: number
  crossfaderCurve: 'smooth' | 'linear' | 'sharp'
  crossfaderReverse: boolean
  masterLevel: number
}

/* ------------------------------------------------------------------ */
/* Effect profiles                                                     */
/* ------------------------------------------------------------------ */

export type VisualProgramId =
  | 'lotus'
  | 'helix'
  | 'ribbons'
  | 'swarm'
  | 'particles'
  | 'zome'
  | 'alchemy'
  | 'breath'
  | 'turing'
  | 'cymatic'
  | 'lumen'
  | 'mycelial'
  | 'splat'
  | 'einstein'
  | 'parallax'
  | 'dreamweave'
  | 'aurora'

export type VisualTransformId =
  | 'echo'
  | 'space'
  | 'spiral'
  | 'helix'
  | 'flanger'
  | 'phaser'
  | 'filter'
  | 'trans'
  | 'pitch'
  | 'mobiusSaw'
  | 'mobiusTri'
  | 'brake'
  | 'crush'
  | 'distortion'
  | 'noise'
  | 'sweep'
  | 'pitchOsc'

export interface EffectSourceParam {
  name: string
  value: number | string | readonly unknown[]
  range?: string
  unit?: string
  source: string
}

export interface EffectAxisMapping {
  /** Source-derived visual quantity this axis drives. */
  target: string
  /** Where the quantity appears in Amazing VR. */
  source: string
  /** Unit / source range. */
  unit: string
  /** Response: multiplier delta per unit signed EQ modulation (+1 = full boost). */
  gain: number
}

export interface EffectProfile {
  readonly id: number
  readonly slug: string
  readonly program: VisualProgramId
  readonly sourceParams: readonly EffectSourceParam[]
  readonly axes: {
    readonly detail: EffectAxisMapping
    readonly structure: EffectAxisMapping
    readonly mass: EffectAxisMapping
  }
  /** FILTER response weights (dimensionless 0..1.2 scale factors). */
  readonly filter: {
    readonly lpDetail: number
    readonly lpMass: number
    readonly hpMass: number
    readonly hpDetail: number
    readonly resonance: number
  }
  /** Which Amazing VR signals carry bass/mid/high/level/beat for this effect. */
  readonly audioPath: {
    readonly bass: string
    readonly mid: string
    readonly high: string
    readonly level: string
    readonly beat: string
  }
  /** Controller mapping path: MATA axes feed these UBO signals. */
  readonly controllerPath: {
    readonly signals: readonly [string, string, string, string]
    readonly energies: readonly [string, string, string, string]
  }
  /** Per-transform sensitivity (0..1.4) for this effect's visual identity. */
  readonly transformGains: Readonly<Partial<Record<VisualTransformId, number>>>
  /** Pitch fader → visual clock coupling (1 = direct source tempo rate). */
  readonly pitchTime: number
  /** Key shift → palette hue rotation in degrees per semitone. */
  readonly keyHueDegPerSemitone: number
  /** Key shift → structure oscillation/twist amount per semitone. */
  readonly keyTwist: number
  /** How the wide 2D viewport adapts the source layout. */
  readonly panorama: string
}

/* ------------------------------------------------------------------ */
/* Mapping output                                                      */
/* ------------------------------------------------------------------ */

export interface VisualAxesOutput {
  detailGain: number
  structureGain: number
  massGain: number
  /** Aggregated signed EQ modulation (weighted; 0 = neutral). */
  detailMod: number
  structureMod: number
  massMod: number
}

export interface VisualScOutput {
  /** Aggregated signed bipolar knob contributions, -1..1 (0 = centre/bypass). */
  effects: Record<ScFxType, number>
  resonance: number
}

export interface VisualFxResult {
  effect: BeatFxId
  active: boolean
  /** True while the unit accepts input (active and not Release-held). */
  feeding: boolean
  route: FxRoute
  routeWeight: number
  level: number
  wet: number
  depth: number
  time: number
  feedback: number
  beats: number
  beatSec: number
  divisionPhase: number
  /** Per-effect normalised strength: only the selected active effect (or an allowed tail) is non-zero. */
  transforms: Record<BeatFxId, number>
  /** Decaying tail energy 0..1 that legitimately continues after deactivation / Release. */
  tail: number
  /** True when this unit's Roll effect is actively repeating a visual segment. */
  rollActive: boolean
  rollBeats: number
}

export interface VisualPadFxResult extends VisualFxResult {
  activeDeck: number
  presetId: string
}

export interface RenderTransforms {
  echoMix: number
  echoTaps: number
  echoOffset: number
  echoLifetime: number
  echoPingPong: number
  echoLowCut: number
  reverbMix: number
  spaceMix: number
  spiral: number
  helix: number
  flanger: number
  phaser: number
  filterLP: number
  filterHP: number
  resonance: number
  transGate: number
  pitchZoom: number
  pitchOsc: number
  mobiusSaw: number
  mobiusTri: number
  brakeSpeed: number
  crush: number
  posterize: number
  distortion: number
  noise: number
  sweep: number
  /** Beat-synced cadence of the dominant FX (seconds) and its division phase. */
  fxBeatSec: number
  fxPhase: number
  /** Direction / parity of the current division (ping-pong alternation). */
  fxDivisionParity: number
}

export interface VisualParams {
  /** Effect + palette (0..16 / 0..11). */
  effect: number
  palette: number
  paletteAuto: boolean
  autoPaletteCycle: number
  paletteShift: number
  /** Visual simulation clock in seconds (recorded/replayed with loop timelines). */
  simTime: number
  timeScale: number
  intensity: number
  /** Audio analysis block fed to the shaders. */
  audioBass: number
  audioMid: number
  audioHigh: number
  audioLevel: number
  audioBeat: number
  audioActive: number
  beatPulse: number
  beatPhase: number
  beatPosition: number
  /** Amazing VR UBO `signals`, `signals2`, `energies`. */
  signals: Float32Array
  signals2: Float32Array
  energies: Float32Array
  axes: VisualAxesOutput
  filterLP: number
  filterHP: number
  resonance: number
  sc: VisualScOutput
  beatFx: VisualFxResult
  padFx: VisualPadFxResult
  transforms: RenderTransforms
  post: VisualPostSettings
  /** Key shift mapping. */
  keyShiftSemitones: number
  keyHueDeg: number
  keyTwist: number
  /** Master / mixer / transport modulations (also exposed for tests & UI). */
  masterLevel: number
  masterDrive: number
  trimDrive: number
  crossfaderBalance: number
  crossfaderLeft: number
  crossfaderRight: number
  samplerEnergy: number
  grooveEnergy: number
  loopIndicator: number
  rollIndicator: number
  routeWeight: number
  source: VisualSource
}
