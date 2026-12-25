/// <reference lib="webworker" />
import { detectBeatGrid } from '@/audio/analysis/bpm'
import { computeLoudness, detectKey } from '@/audio/analysis/key'

export interface AnalysisWorkerRequest {
  id: number
  channels: Float32Array[]
  sampleRate: number
  duration: number
}

export interface AnalysisWorkerResponse {
  id: number
  grid: ReturnType<typeof detectBeatGrid>
  key: ReturnType<typeof detectKey>
  loudnessDb: number
  peak: number
  channels: Float32Array[]
  error?: string
}

self.onmessage = (event: MessageEvent<AnalysisWorkerRequest>) => {
  const { id, channels, sampleRate, duration } = event.data
  try {
    const grid = detectBeatGrid(channels, sampleRate, duration)
    const key = detectKey(channels, sampleRate)
    const { loudnessDb, peak } = computeLoudness(channels)
    const response: AnalysisWorkerResponse = {
      id,
      grid,
      key,
      loudnessDb,
      peak,
      channels,
    }
    ;(self as unknown as Worker).postMessage(
      response,
      channels.map((c) => c.buffer as ArrayBuffer),
    )
  } catch (err) {
    const response: AnalysisWorkerResponse = {
      id,
      grid: { bpm: 120, firstBeat: 0, beatsPerBar: 4, confidence: 0 },
      key: { tonic: 0, mode: 'major', name: 'C maj', camelot: '8B', confidence: 0 },
      loudnessDb: -120,
      peak: 0,
      channels,
      error: err instanceof Error ? err.message : String(err),
    }
    ;(self as unknown as Worker).postMessage(response, channels.map((c) => c.buffer as ArrayBuffer))
  }
}
