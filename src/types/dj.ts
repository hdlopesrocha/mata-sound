import type { BeatGrid, DeckId, HotCue, SavedLoop, TrackAnalysis } from './audio'

/* ------------------------------------------------------------------ */
/* Decks                                                               */
/* ------------------------------------------------------------------ */

export type PadModeId =
  | 'hotCue'
  | 'stems'
  | 'beatJump'
  | 'sampler'
  | 'keyboard'
  | 'padFx'
  | 'beatLoop'
  | 'keyShift'

/** Hardware pad mode index -> id (from the official message list). */
export const HARDWARE_PAD_MODES: PadModeId[] = [
  'hotCue',
  'stems',
  'beatJump',
  'sampler',
  'keyboard',
  'padFx',
  'beatLoop',
  'keyShift',
]

export type LoopMode = 'none' | 'auto' | 'manual-in' | 'manual-out' | 'active'

export interface LoopState {
  active: boolean
  start: number
  end: number
  /** Loop length in beats (derived). */
  beats: number
  mode: LoopMode
  /** True when the current/stored loop was created by an automatic beat loop (not a manual IN/OUT loop). */
  auto: boolean
  /** Loop-In point waiting for Loop-Out. */
  pendingIn: number | null
  /** Slip loop (loop roll) state. */
  rollActive: boolean
  rollStart: number
  rollEnd: number
  slip: boolean
}

export type TempoRange = 6 | 10 | 16 | 25 | 50
export const TEMPO_RANGES: TempoRange[] = [6, 10, 16, 25, 50]

export interface DeckState {
  id: DeckId
  trackId: string | null
  title: string
  artist: string
  album: string
  duration: number
  sampleRate: number
  /** 0..1 */
  loadingProgress: number
  loading: boolean
  loaded: boolean

  playing: boolean
  paused: boolean
  ended: boolean
  cuePoint: number
  cuePressed: boolean

  /** Track BPM (from grid) */
  bpm: number
  grid: BeatGrid | null
  key: TrackAnalysis['key'] | null
  analysis: TrackAnalysis | null

  /** Pitch fader position in percent (-range..+range) */
  pitch: number
  tempoRange: TempoRange
  /** Extra semitone shift applied by Key Shift pads (-12..+12) */
  keyShift: number
  keyLock: boolean
  vinylMode: boolean
  slipMode: boolean
  quantize: boolean

  sync: boolean
  isSyncMaster: boolean
  /** Deck that this deck syncs to when sync=true (resolved at runtime). */
  syncLeader: DeckId | null

  /** Applied/master tempo range setting comes from settings. */
  hotCues: Array<HotCue | null>
  savedLoops: SavedLoop[]
  loop: LoopState

  padMode: PadModeId
  /** Beat jump size in beats for hardware Beat Jump pads / UI controls. */
  beatJumpBeats: number
  /** Loop size in beats used by auto loop / roll pads. */
  autoLoopBeats: number
  /** Index of focused/selected hot cue bank not needed; cues are 0..7. */

  /** Last error while loading. */
  error: string | null
  /** Last track load time in ms (for diagnostics). */
  loadTimeMs: number | null
}

/* ------------------------------------------------------------------ */
/* Mixer                                                               */
/* ------------------------------------------------------------------ */

export type CrossfaderCurve = 'smooth' | 'linear' | 'sharp'
export type ChannelAssign = 'A' | 'B' | 'THRU' // left / right / bypass crossfader

export interface MixerChannelState {
  /** Trim/gain in dB (-12..+12). */
  trimDb: number
  /** 0..1 knob positions; 0.5 = flat. */
  eqHigh: number
  eqMid: number
  eqLow: number
  /** Bipolar filter: -1 LPF .. 0 off .. +1 HPF. */
  filter: number
  /** Channel fader 0..1 (0.8 = 0 dB unity). */
  fader: number
  /** PFL / Cue monitoring. */
  cue: boolean
  /** Crossfader assignment. */
  assign: ChannelAssign
  /** Sound Color FX knob position 0..1 (0.5 = center/off). */
  colorFx: number
  /** Per-channel SC FX type. */
  colorFxType: ScFxType
  /** Sound Color FX enabled for this channel. */
  colorFxEnabled: boolean
}

export type ScFxType = 'filter' | 'dubEcho' | 'noise' | 'sweep' | 'crush' | 'pitch' | 'space'

export interface MixerState {
  channels: MixerChannelState[]
  crossfader: number
  crossfaderCurve: CrossfaderCurve
  crossfaderReverse: boolean
  masterLevel: number
  boothLevel: number
  headphoneLevel: number
  /** 0 = full cue, 1 = full master. */
  headphoneMix: number
  /** Master cue (Cue Master) — sends master to headphones in addition. */
  masterCue: boolean
  /** Mic level knob value (0..1) — mapped, routing is documented as not implemented. */
  micLevel: number
  limiterEnabled: boolean
  limiterThresholdDb: number
  /** Limiter gain reduction in dB (telemetry). */
  limiterReductionDb: number
}

export interface MeterLevels {
  /** Peak 0..1 */
  peak: number
  /** RMS 0..1 */
  rms: number
  /** Peak hold 0..1 with decay */
  hold: number
 /** Clipping detected recently */
  clip: boolean
}

/* ------------------------------------------------------------------ */
/* Effects                                                             */
/* ------------------------------------------------------------------ */

export type BeatFxId =
  | 'delay'
  | 'echo'
  | 'lowCutEcho'
  | 'spiral'
  | 'helix'
  | 'reverb'
  | 'flanger'
  | 'phaser'
  | 'filter'
  | 'trans'
  | 'pitch'
  | 'roll'
  | 'mobiusSaw'
  | 'mobiusTri'
  | 'pingPong'
  | 'vinylBrake'
  | 'bitCrusher'
  | 'distortion'
  | 'noise'

export type FxRoute = 'master' | 'ch1' | 'ch2' | 'ch3' | 'ch4' | 'sampler'

export type BeatDivision =
  | '1/16'
  | '1/8'
  | '1/4'
  | '1/2'
  | '3/4'
  | '1'
  | '2'
  | '4'
  | '8'
  | '16'
  | '32'

export interface BeatFxState {
  effect: BeatFxId
  /** Number of beats for the effect time. */
  beats: BeatDivision
  active: boolean
  /** Momentary pad/momentary trigger source (not persisted). */
  levelDepth: number
  wet: number
  depth: number
  time: number
  feedback: number
  route: FxRoute
  /** Target BPM of the master beat clock. */
  bpm: number
  /** Beat indicator code currently shown on hardware. */
  beatIndicator: number
  /** Current beat phase 0..1 for the UI. */
  beatPhase: number
}

export interface PadFxPreset {
  id: string
  name: string
  effect: BeatFxId
  beats: BeatDivision
  wet: number
  depth: number
  time: number
  feedback: number
}

/* ------------------------------------------------------------------ */
/* Groove Circuit                                                      */
/* ------------------------------------------------------------------ */

export type GrooveLayerId = 'drums' | 'bass' | 'melody' | 'vocals'
export const GROOVE_LAYER_IDS: GrooveLayerId[] = ['drums', 'bass', 'melody', 'vocals']

export type GrooveLayerEffect = 'none' | 'filter' | 'gate' | 'trans' | 'stutter' | 'echo' | 'roll'

export type GrooveSeparationMode = 'spectral-dsp'

export interface GrooveLayerState {
  id: GrooveLayerId
  enabled: boolean
  /** 0..1.5, 1 = original level. */
  level: number
  effect: GrooveLayerEffect
  /** Effect amount 0..1. */
  param: number
  /** Wet/dry 0..1. */
  wet: number
  /** Beat-synced rate for gate/trans/echo/roll. */
  syncBeats: BeatDivision
  /** Hardware/UI drum swap state for this layer. */
  swapped: boolean
}

export type SwapBank = 'A' | 'B'

export type GrooveCaptureStatus = 'idle' | 'capturing' | 'success' | 'error'

/** Metadata for a captured, reusable drum loop (audio PCM lives in the groove loop bank). */
export interface GrooveLoopMeta {
  id: string
  name: string
  sourceTitle: string
  sourceDeck: number
  bars: number
  beats: number
  durationSec: number
  bpmAtCapture: number
  sampleRate: number
  createdAt: number
}

/** Per-deck Groove Circuit state (layers + hardware button state). */
export interface GrooveDeckState {
  separationMode: GrooveSeparationMode
  layers: Record<GrooveLayerId, GrooveLayerState>
  /** Hardware GAIN knob (drums layer / drum-loop level 0..1, 0.5 = centre = unity). */
  drumGainKnob: number
  /** Hardware DRUM SWAP behaviour. */
  swapBank: SwapBank
  swapMulti: boolean
  /** Swap states for the physical DRUM SWAP buttons (bank A 0..3 = kick, hats, all drums, everything but drums;
   *  bank B 0..3 = bass, instruments/melody, vocals, everything but vocals). Kept for the legacy
   *  layer-mute fallback when a DRUM SWAP slot has no captured drum loop assigned. */
  swapBankA: [boolean, boolean, boolean, boolean]
  swapBankB: [boolean, boolean, boolean, boolean]
  /** Reusable captured-loop id assigned to each of the four DRUM SWAP buttons (null = empty). */
  drumSlotLoopIds: [string | null, string | null, string | null, string | null]
  /** Currently engaged drum-loop replacement slot (-1 = original percussion). */
  activeDrumSlot: number
  /** Capture target slot (null = first empty slot / auto). */
  captureTargetSlot: number | null
  /** Capture feedback state. */
  captureStatus: GrooveCaptureStatus
  captureError: string | null
  /** Momentary hardware states. */
  drumRollBeats: number
  drumTransBeats: number
  drumRelease: number
  /** DRUM RELEASE lock latch and mode (1 = echo, 2 = reverb). */
  drumReleaseLock: boolean
  drumReleaseMode: 1 | 2
  /** Capture (looper grab). */
  captureBars: number
  captureActive: boolean
  captureHasData: boolean
  lastCaptureAt: number | null
}

/* ------------------------------------------------------------------ */
/* Sampler                                                             */
/* ------------------------------------------------------------------ */

export interface SamplerSlot {
  index: number
  name: string
  trackId: string | null
  loaded: boolean
  color: string
  /** 0..1 */
  gain: number
  playing: boolean
}

/* ------------------------------------------------------------------ */
/* Recording                                                           */
/* ------------------------------------------------------------------ */

export type RecordingStatus = 'idle' | 'recording' | 'paused' | 'stopped'

export interface RecordingState {
  status: RecordingStatus
  durationSec: number
  sampleRate: number
  channels: number
  hasRecording: boolean
  lastFileName: string | null
  lastSizeBytes: number
  error: string | null
}

/* ------------------------------------------------------------------ */
/* Audio output / devices                                              */
/* ------------------------------------------------------------------ */

export type HeadphoneMode = 'separate' | 'split' | 'off'

export interface AudioDeviceInfo {
  deviceId: string
  label: string
  kind: 'audiooutput' | 'audioinput'
  groupId?: string
}

export interface AudioRoutingSettings {
  masterSinkId: string
  headphoneMode: HeadphoneMode
  headphoneSinkId: string
  boothSinkId: string
  latencyHint: 'interactive' | 'balanced' | 'playback'
  sampleRatePreference: number | null
}

export interface AudioDiagnostics {
  contextState: string
  sampleRate: number
  baseLatencyMs: number
  outputLatencyMs: number
  renderLoadAvg: number | null
  renderLoadPeak: number | null
  underrunRatio: number | null
  limiterReductionDb: number
  setSinkIdSupported: boolean
  mediaElementSinkSupported: boolean
  crossOriginIsolated: boolean
  sharedArrayBuffer: boolean
  lastLoadTimeMs: number | null
  lastMidiLatencyMs: number | null
  avgMidiLatencyMs: number | null
  maxMidiLatencyMs: number | null
}

/* ------------------------------------------------------------------ */
/* Layout / settings                                                   */
/* ------------------------------------------------------------------ */

export type WorkspaceLayout = 'studio' | 'wide'

export interface AppSettings {
  layout: WorkspaceLayout
  waveformZoom: number
  showBeatGrid: boolean
  showTooltips: boolean
  colorFxGlobalEnabled: boolean
  colorFxGlobalType: ScFxType
  /** Crossfader curve setting lives in MixerState; duplicated here for persistence at boot. */
  jogTicksPerTurn: number
  jogScratchSecondsPerTurn: number
  jogBendRangePercent: number
  jogSearchScale: number
  browseAcceleration: boolean
  encoderSensitivity: number
  padFxVelocity: boolean
  autoAnalyze: boolean
  audio: AudioRoutingSettings
  externalMidiInputId: string
  externalMidiOutputId: string
  midiFeedbackEnabled: boolean
  extendPadLightShift?: boolean
}
