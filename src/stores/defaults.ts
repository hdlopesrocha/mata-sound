import type {
  AppSettings,
  BeatFxState,
  CrossfaderCurve,
  DeckId,
  DeckState,
  GrooveDeckState,
  GrooveLayerId,
  GrooveLayerState,
  MixerChannelState,
  MixerState,
  PadFxPreset,
  SamplerSlot,
  ScFxType,
} from '@/types'
import { GROOVE_LAYER_IDS, DECK_LABELS } from '@/types'

export const HOT_CUE_COLORS = ['#ff4d6d', '#ffb020', '#ffe14d', '#5dff8a', '#23d5ff', '#7b8cff', '#d47bff', '#ff7bd5']
export const HOT_CUE_LABELS = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H']

export function defaultDeckState(id: DeckId): DeckState {
  return {
    id,
    trackId: null,
    title: '',
    artist: '',
    album: '',
    duration: 0,
    sampleRate: 0,
    loadingProgress: 0,
    loading: false,
    loaded: false,
    playing: false,
    paused: false,
    ended: false,
    cuePoint: 0,
    cuePressed: false,
    bpm: 0,
    grid: null,
    key: null,
    analysis: null,
    pitch: 0,
    tempoRange: 10,
    keyShift: 0,
    keyLock: true,
    vinylMode: true,
    slipMode: false,
    quantize: true,
    sync: false,
    isSyncMaster: false,
    syncLeader: null,
    hotCues: new Array(8).fill(null),
    savedLoops: [],
    loop: {
      active: false,
      start: 0,
      end: 0,
      beats: 4,
      mode: 'none',
      auto: false,
      pendingIn: null,
      rollActive: false,
      rollStart: 0,
      rollEnd: 0,
      slip: false,
    },
    padMode: 'hotCue',
    beatJumpBeats: 4,
    autoLoopBeats: 4,
    error: null,
    loadTimeMs: null,
  }
}

export function defaultMixerChannel(index: number): MixerChannelState {
  return {
    trimDb: 0,
    eqHigh: 0.5,
    eqMid: 0.5,
    eqLow: 0.5,
    filter: 0,
    fader: 0.8,
    cue: false,
    assign: index % 2 === 0 ? 'A' : 'B',
    colorFx: 0.5,
    colorFxType: 'filter',
    colorFxEnabled: true,
  }
}

export function defaultMixerState(): MixerState {
  return {
    channels: [0, 1, 2, 3].map(defaultMixerChannel),
    crossfader: 0.5,
    crossfaderCurve: 'smooth' as CrossfaderCurve,
    crossfaderReverse: false,
    masterLevel: 0.8,
    boothLevel: 0.8,
    headphoneLevel: 0.6,
    headphoneMix: 0,
    masterCue: false,
    micLevel: 0.5,
    limiterEnabled: true,
    limiterThresholdDb: -1,
    limiterReductionDb: 0,
  }
}

export function defaultGrooveLayer(id: GrooveLayerId): GrooveLayerState {
  return {
    id,
    enabled: true,
    level: 1,
    effect: 'none',
    param: 0.5,
    wet: 0.5,
    syncBeats: '1/4',
    swapped: false,
  }
}

export function defaultGrooveDeckState(): GrooveDeckState {
  const layers = {} as Record<GrooveLayerId, GrooveLayerState>
  for (const id of GROOVE_LAYER_IDS) layers[id] = defaultGrooveLayer(id)
  return {
    separationMode: 'spectral-dsp',
    layers,
    drumGainKnob: 0.5,
    swapBank: 'A',
    swapMulti: false,
    swapBankA: [false, false, false, false],
    swapBankB: [false, false, false, false],
    drumSlotLoopIds: [null, null, null, null],
    activeDrumSlot: -1,
    captureTargetSlot: null,
    captureStatus: 'idle',
    captureError: null,
    drumRollBeats: 0,
    drumTransBeats: 0,
    drumRelease: 0,
    drumReleaseLock: false,
    drumReleaseMode: 1,
    captureBars: 2,
    captureActive: false,
    captureHasData: false,
    lastCaptureAt: null,
  }
}

export function defaultBeatFxState(): BeatFxState {
  return {
    effect: 'echo',
    beats: '1/2',
    active: false,
    levelDepth: 0.5,
    wet: 0.6,
    depth: 0.5,
    time: 0.5,
    feedback: 0.5,
    route: 'master',
    bpm: 120,
    beatIndicator: 0x04,
    beatPhase: 0,
  }
}

export const PAD_FX_PRESETS: PadFxPreset[] = [
  { id: 'echo', name: 'Echo 1/2', effect: 'echo', beats: '1/2', wet: 0.75, depth: 0.5, time: 0.5, feedback: 0.55 },
  { id: 'reverb', name: 'Reverb', effect: 'reverb', beats: '1', wet: 0.7, depth: 0.6, time: 0.5, feedback: 0.65 },
  { id: 'filter', name: 'Filter LPF', effect: 'filter', beats: '1', wet: 1, depth: 0.5, time: 0.5, feedback: 0.5 },
  { id: 'brake', name: 'Vinyl Brake', effect: 'vinylBrake', beats: '2', wet: 1, depth: 0.5, time: 0.5, feedback: 0.5 },
  { id: 'trans', name: 'Trans 1/8', effect: 'trans', beats: '1/8', wet: 1, depth: 0.7, time: 0.5, feedback: 0.5 },
  { id: 'roll', name: 'Roll 1/4', effect: 'roll', beats: '1/4', wet: 1, depth: 0.5, time: 0.5, feedback: 0.5 },
  { id: 'crush', name: 'Bit Crusher', effect: 'bitCrusher', beats: '1', wet: 0.85, depth: 0.5, time: 0.5, feedback: 0.5 },
  { id: 'flanger', name: 'Flanger', effect: 'flanger', beats: '1', wet: 0.8, depth: 0.5, time: 0.4, feedback: 0.6 },
]

export const SC_FX_TYPES: ScFxType[] = ['filter', 'dubEcho', 'noise', 'sweep', 'crush', 'pitch', 'space']

export const SC_FX_LABELS: Record<ScFxType, string> = {
  filter: 'Filter',
  dubEcho: 'Dub Echo',
  noise: 'Noise',
  sweep: 'Sweep',
  crush: 'Crush',
  pitch: 'Pitch',
  space: 'Space',
}

export const SAMPLER_COLORS = ['#ff4d6d', '#ff8a3d', '#ffe14d', '#5dff8a', '#23d5ff', '#7b8cff', '#d47bff', '#ff7bd5']

export function defaultSamplerSlots(): SamplerSlot[] {
  return Array.from({ length: 8 }, (_, i) => ({
    index: i,
    name: `Slot ${i + 1}`,
    trackId: null,
    loaded: false,
    color: SAMPLER_COLORS[i % SAMPLER_COLORS.length],
    gain: 0.9,
    playing: false,
  }))
}

export function defaultAppSettings(): AppSettings {
  return {
    layout: 'studio',
    waveformZoom: 1,
    showBeatGrid: true,
    showTooltips: true,
    colorFxGlobalEnabled: true,
    colorFxGlobalType: 'filter',
    jogTicksPerTurn: 720,
    jogScratchSecondsPerTurn: 1.8,
    jogBendRangePercent: 8,
    jogSearchScale: 45,
    browseAcceleration: true,
    encoderSensitivity: 1,
    padFxVelocity: true,
    autoAnalyze: true,
    audio: {
      masterSinkId: 'default',
      headphoneMode: 'off',
      headphoneSinkId: '',
      boothSinkId: '',
      latencyHint: 'interactive',
      sampleRatePreference: null,
    },
    externalMidiInputId: '',
    externalMidiOutputId: '',
    midiFeedbackEnabled: true,
  }
}

export const DECK_NAMES = DECK_LABELS
