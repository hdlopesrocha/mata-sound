import type { OverviewPeaks, WaveformPeaks } from '@/types'
import type { AnalysisWorkerRequest, AnalysisWorkerResponse } from '@/workers/analysis/analysis.worker'
import type { WaveformWorkerRequest, WaveformWorkerResponse } from '@/workers/waveform/waveform.worker'
import type { BeatGrid, MusicalKey } from '@/types'

export interface PcmAnalysisResult {
  grid: BeatGrid
  key: MusicalKey
  loudnessDb: number
  peak: number
  waveform: WaveformPeaks
  overview: OverviewPeaks
}

type Pending = {
  resolve: (value: unknown) => void
  reject: (reason: unknown) => void
}

/**
 * Main-thread facade over the analysis and waveform Web Workers.
 * Channel data is transferred (zero-copy) to the waveform worker and back,
 * then to the analysis worker, keeping the main thread free during analysis.
 */
export class TrackAnalyzer {
  private waveformWorker: Worker | null = null
  private analysisWorker: Worker | null = null
  private nextId = 1
  private pending = new Map<number, Pending>()

  private ensureWorkers(): void {
    if (this.waveformWorker && this.analysisWorker) return
    this.waveformWorker = new Worker(new URL('../../workers/waveform/waveform.worker.ts', import.meta.url), { type: 'module' })
    this.analysisWorker = new Worker(new URL('../../workers/analysis/analysis.worker.ts', import.meta.url), { type: 'module' })
    this.waveformWorker.onmessage = (e: MessageEvent<WaveformWorkerResponse>) => this.handleWaveform(e.data)
    this.analysisWorker.onmessage = (e: MessageEvent<AnalysisWorkerResponse>) => this.handleAnalysis(e.data)
    this.waveformWorker.onerror = (e) => this.failAll(new Error(e.message || 'Waveform worker error'))
    this.analysisWorker.onerror = (e) => this.failAll(new Error(e.message || 'Analysis worker error'))
  }

  private failAll(err: Error): void {
    for (const p of this.pending.values()) p.reject(err)
    this.pending.clear()
  }

  private handleWaveform(res: WaveformWorkerResponse): void {
    const pending = this.pending.get(res.id)
    if (!pending) return
    if (res.error) {
      this.pending.delete(res.id)
      pending.reject(new Error(res.error))
      return
    }
    // Forward the returned channel data to the analysis worker.
    const req: AnalysisWorkerRequest = { id: res.id, channels: res.channels, sampleRate: this.sampleRates.get(res.id) ?? 44100, duration: this.durations.get(res.id) ?? 0 }
    this.analysisWorker!.postMessage(req, res.channels.map((c) => c.buffer as ArrayBuffer))
    this.waveformResults.set(res.id, { waveform: res.waveform, overview: res.overview })
  }

  private handleAnalysis(res: AnalysisWorkerResponse): void {
    const pending = this.pending.get(res.id)
    const wf = this.waveformResults.get(res.id)
    this.pending.delete(res.id)
    this.waveformResults.delete(res.id)
    const sr = this.sampleRates.get(res.id)
    const dur = this.durations.get(res.id)
    this.sampleRates.delete(res.id)
    this.durations.delete(res.id)
    if (!pending) return
    if (res.error || !wf) {
      pending.reject(new Error(res.error || 'Analysis failed'))
      return
    }
    const result: PcmAnalysisResult = {
      grid: res.grid,
      key: res.key,
      loudnessDb: res.loudnessDb,
      peak: res.peak,
      waveform: wf.waveform,
      overview: wf.overview,
    }
    void sr
    void dur
    pending.resolve(result)
  }

  private sampleRates = new Map<number, number>()
  private durations = new Map<number, number>()
  private waveformResults = new Map<number, { waveform: WaveformPeaks; overview: OverviewPeaks }>()

  /**
   * Analyse decoded PCM. The caller hands over ownership of the channel arrays
   * (their ArrayBuffers are transferred to the workers and returned detached
   * or returned back — callers should not reuse them).
   */
  analyze(channels: Float32Array[], sampleRate: number, duration: number, columnRate = 60): Promise<PcmAnalysisResult> {
    this.ensureWorkers()
    const id = this.nextId++
    this.sampleRates.set(id, sampleRate)
    this.durations.set(id, duration)
    return new Promise<PcmAnalysisResult>((resolve, reject) => {
      this.pending.set(id, { resolve: resolve as (v: unknown) => void, reject })
      const req: WaveformWorkerRequest = { id, channels, sampleRate, columnRate }
      this.waveformWorker!.postMessage(req, channels.map((c) => c.buffer as ArrayBuffer))
    })
  }

  dispose(): void {
    this.waveformWorker?.terminate()
    this.analysisWorker?.terminate()
    this.waveformWorker = null
    this.analysisWorker = null
    this.failAll(new Error('Analyzer disposed'))
  }
}

let singleton: TrackAnalyzer | null = null

export function getTrackAnalyzer(): TrackAnalyzer {
  if (!singleton) singleton = new TrackAnalyzer()
  return singleton
}

/** Decode an encoded audio file into PCM for analysis using an OfflineAudioContext. */
export async function decodeForAnalysis(data: ArrayBuffer, sampleRate = 44100): Promise<{ channels: Float32Array[]; sampleRate: number; duration: number }> {
  const OfflineCtx: typeof OfflineAudioContext =
    (globalThis as unknown as { OfflineAudioContext: typeof OfflineAudioContext }).OfflineAudioContext ||
    (globalThis as unknown as { webkitOfflineAudioContext: typeof OfflineAudioContext }).webkitOfflineAudioContext
  const ctx = new OfflineCtx(2, 1, sampleRate)
  const buffer = await ctx.decodeAudioData(data.slice(0))
  const channels: Float32Array[] = []
  for (let c = 0; c < Math.min(2, buffer.numberOfChannels); c++) {
    channels.push(new Float32Array(buffer.getChannelData(c)))
  }
  if (channels.length === 1) channels.push(new Float32Array(channels[0]))
  return { channels, sampleRate: buffer.sampleRate, duration: buffer.duration }
}
