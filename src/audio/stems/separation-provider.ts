/**
 * Separation provider extension point for the Groove Circuit.
 *
 * The application currently ships ONE provider: the real-time heuristic
 * "Spectral DSP" split implemented inside `groove-processor.js`. It is NOT AI
 * stem separation. A future provider (for example ONNX Runtime Web with WebGPU
 * or WASM threads) would run offline in a worker, cache stems in OPFS /
 * IndexedDB and let the deck worklet play four stem buffers in lockstep.
 *
 * Any provider MUST declare its mode honestly so the UI can label it.
 */

export type StemId = 'drums' | 'bass' | 'melody' | 'vocals'

export interface StemSet {
  sampleRate: number
  /** Stereo PCM per stem (channels × Float32Array). */
  stems: Record<StemId, [Float32Array, Float32Array]>
  durationSec: number
}

export interface SeparationProgress {
  stage: 'queued' | 'loading-model' | 'inference' | 'post' | 'done' | 'error'
  /** 0..1 when known. */
  ratio?: number
  message?: string
}

export interface StemSeparationProvider {
  id: string
  /** Shown in the Groove Circuit mode badge. */
  label: string
  /** True only for genuine source-separation models. */
  isAi: boolean
  /** Whether inference runs offline before playback (recommended) or in real time. */
  mode: 'offline-preprocess' | 'real-time'
  /** Approximate model bytes to download / load, 0 for DSP providers. */
  modelBytes: number
  /** Whether the provider is available in this build/environment. */
  isAvailable(): Promise<boolean>
  separate(
    channels: Float32Array[],
    sampleRate: number,
    onProgress?: (p: SeparationProgress) => void,
  ): Promise<StemSet>
}

/** The only provider implemented today. It is a marker: the actual DSP lives in groove-processor.js. */
export const SPECTRAL_DSP_PROVIDER_INFO = {
  id: 'spectral-dsp',
  label: 'Spectral DSP (heuristic)',
  isAi: false,
  mode: 'real-time' as const,
  modelBytes: 0,
  description:
    'Real-time complementary heuristic split: bass = mono low band minus transient attacks, drums = high band + transient low-band kick gate, vocals = centre mids, melody = residual. Layers sum back to the original. Not AI source separation.',
}
