/** Shared audio / analysis types. */

export type DeckId = 0 | 1 | 2 | 3
export const DECK_IDS: DeckId[] = [0, 1, 2, 3]
export const DECK_LABELS = ['A', 'B', 'C', 'D'] as const
export const DECK_COLORS = ['#23d5ff', '#ff8a3d', '#7dff6b', '#c07bff'] as const

/** Multi-band waveform peaks. One byte per column per band. */
export interface WaveformPeaks {
  /** Columns per second of audio (e.g. 60). */
  columnRate: number
  /** Peak amplitude 0..255 per column. */
  low: Uint8Array
  mid: Uint8Array
  high: Uint8Array
}

export interface BeatGrid {
  /** Detected / user BPM of the track (at 0% pitch). */
  bpm: number
  /** Time of the first beat in seconds (may be negative before t=0). */
  firstBeat: number
  beatsPerBar: number
  /** 0..1 confidence of the detector. */
  confidence: number
  /** True when the user edited the grid manually. */
  manual?: boolean
}

export type KeyMode = 'major' | 'minor'

export interface MusicalKey {
  /** Pitch class 0..11 (0 = C). */
  tonic: number
  mode: KeyMode
  /** e.g. "A minor" */
  name: string
  /** Camelot notation, e.g. "8A". */
  camelot: string
  /** Detection confidence 0..1. */
  confidence: number
}

export interface OverviewPeaks {
  low: Uint8Array
  mid: Uint8Array
  high: Uint8Array
}

export interface TrackAnalysis {
  duration: number
  sampleRate: number
  channels: number
  /** Integrated RMS level in dBFS. */
  loudnessDb: number
  peak: number
  grid: BeatGrid
  key: MusicalKey
  waveform: WaveformPeaks
  overview: OverviewPeaks
  analyzedAt: number
  analyzerVersion: number
}

export type AnalysisStatus = 'pending' | 'analyzing' | 'done' | 'error'

export interface HotCue {
  /** Position in seconds. */
  position: number
  /** Display colour. */
  color: string
  /** Optional user label. */
  label?: string
}

export interface SavedLoop {
  id: string
  start: number
  end: number
  beats: number
  name?: string
}

/** Non-reactive engine telemetry polled by the render loop (never stored in Pinia). */
export interface DeckTelemetry {
  loaded: boolean
  positionSec: number
  durationSec: number
  playing: boolean
  /** Current effective tempo rate (1 = original speed), excluding sync trim. */
  tempoRate: number
  /** Extra tempo trim applied by the sync PLL (percent). */
  syncTrimPercent: number
  /** Current read direction: 1 forward, -1 reverse. */
  direction: 1 | -1
  loopActive: boolean
  loopStartSec: number
  loopEndSec: number
  /** Slip-loop / loop-roll region reported by the deck worklet. */
  rollActive: boolean
  rollStartSec: number
  rollEndSec: number
  slipActive: boolean
  scratchActive: boolean
  searching: boolean
  load: number
  /** Seconds since last worklet status update (for extrapolation). */
  statusAtMs: number
  /** Output peak level 0..1 (pre-mixer) for deck activity display. */
  peak: number
}
