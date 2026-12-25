/// <reference lib="webworker" />
import { computeWaveform } from '@/audio/analysis/waveform'
import type { OverviewPeaks, WaveformPeaks } from '@/types'

export interface WaveformWorkerRequest {
  id: number
  channels: Float32Array[]
  sampleRate: number
  columnRate?: number
}

export interface WaveformWorkerResponse {
  id: number
  waveform: WaveformPeaks
  overview: OverviewPeaks
  channels: Float32Array[]
  error?: string
}

self.onmessage = (event: MessageEvent<WaveformWorkerRequest>) => {
  const { id, channels, sampleRate, columnRate } = event.data
  const transfer = channels.map((c) => c.buffer as ArrayBuffer)
  try {
    const { waveform, overview } = computeWaveform(channels, sampleRate, { columnRate })
    const response: WaveformWorkerResponse = {
      id,
      waveform: {
        columnRate: waveform.columnRate,
        low: waveform.low.slice(),
        mid: waveform.mid.slice(),
        high: waveform.high.slice(),
      },
      overview,
      channels,
    }
    ;(self as unknown as Worker).postMessage(
      response,
      transfer.concat([response.waveform.low.buffer, response.waveform.mid.buffer, response.waveform.high.buffer, overview.low.buffer, overview.mid.buffer, overview.high.buffer]),
    )
  } catch (err) {
    const response: WaveformWorkerResponse = {
      id,
      waveform: { columnRate: columnRate ?? 60, low: new Uint8Array(1), mid: new Uint8Array(1), high: new Uint8Array(1) },
      overview: { low: new Uint8Array(1), mid: new Uint8Array(1), high: new Uint8Array(1) },
      channels,
      error: err instanceof Error ? err.message : String(err),
    }
    ;(self as unknown as Worker).postMessage(response, transfer)
  }
}
