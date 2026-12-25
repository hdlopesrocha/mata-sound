import type { OverviewPeaks, WaveformPeaks } from '@/types'

export interface WaveformOptions {
  columnRate?: number
  lowCutoffHz?: number
  highCutoffHz?: number
  overviewColumns?: number
}

/**
 * Compute multi-band waveform peaks from real decoded audio.
 *
 * A cheap complementary one-pole split is used so the three bands sum back to
 * the original signal: low (below `lowCutoffHz`), high (above `highCutoffHz`)
 * and mid (the remainder). Each column stores the peak amplitude per band.
 */
export function computeWaveform(
  channels: Float32Array[],
  sampleRate: number,
  options: WaveformOptions = {},
): { waveform: WaveformPeaks; overview: OverviewPeaks } {
  const columnRate = options.columnRate ?? 60
  const lowCut = options.lowCutoffHz ?? 250
  const highCut = options.highCutoffHz ?? 2500
  const overviewColumns = options.overviewColumns ?? 900
  const length = channels[0]?.length ?? 0
  const columns = Math.max(1, Math.ceil((length / sampleRate) * columnRate))
  const samplesPerColumn = Math.max(1, Math.floor(sampleRate / columnRate))

  // One-pole filter coefficients
  const lowA = Math.exp((-2 * Math.PI * lowCut) / sampleRate)
  const highA = Math.exp((-2 * Math.PI * highCut) / sampleRate)

  const peakLow = new Float32Array(columns)
  const peakMid = new Float32Array(columns)
  const peakHigh = new Float32Array(columns)

  for (const ch of channels) {
    let lpLow = 0
    let lpHigh = 0
    let col = 0
    let countInCol = 0
    let pl = 0
    let pm = 0
    let ph = 0
    for (let i = 0; i < ch.length; i++) {
      const x = ch[i]
      lpLow = lowA * lpLow + (1 - lowA) * x
      lpHigh = highA * lpHigh + (1 - highA) * x
      const low = lpLow
      const high = x - lpHigh
      const mid = x - low - high
      const al = Math.abs(low)
      const am = Math.abs(mid)
      const ah = Math.abs(high)
      if (al > pl) pl = al
      if (am > pm) pm = am
      if (ah > ph) ph = ah
      countInCol++
      if (countInCol >= samplesPerColumn) {
        if (pl > peakLow[col]) peakLow[col] = pl
        if (pm > peakMid[col]) peakMid[col] = pm
        if (ph > peakHigh[col]) peakHigh[col] = ph
        pl = pm = ph = 0
        countInCol = 0
        col++
        if (col >= columns) break
      }
    }
    if (col < columns) {
      if (pl > peakLow[col]) peakLow[col] = pl
      if (pm > peakMid[col]) peakMid[col] = pm
      if (ph > peakHigh[col]) peakHigh[col] = ph
    }
  }

  // Shared normalisation so relative loudness between bands is preserved.
  let globalPeak = 0
  for (let i = 0; i < columns; i++) {
    if (peakLow[i] > globalPeak) globalPeak = peakLow[i]
    if (peakMid[i] > globalPeak) globalPeak = peakMid[i]
    if (peakHigh[i] > globalPeak) globalPeak = peakHigh[i]
  }
  const scale = globalPeak > 1e-6 ? 1 / globalPeak : 0

  const low = new Uint8Array(columns)
  const mid = new Uint8Array(columns)
  const high = new Uint8Array(columns)
  for (let i = 0; i < columns; i++) {
    // sqrt gamma keeps quiet detail visible
    low[i] = Math.round(Math.sqrt(Math.min(1, peakLow[i] * scale)) * 255)
    mid[i] = Math.round(Math.sqrt(Math.min(1, peakMid[i] * scale)) * 255)
    high[i] = Math.round(Math.sqrt(Math.min(1, peakHigh[i] * scale)) * 255)
  }

  // Overview: max-aggregate columns into ~overviewColumns buckets.
  const ovCols = Math.min(columns, overviewColumns)
  const oLow = new Uint8Array(ovCols)
  const oMid = new Uint8Array(ovCols)
  const oHigh = new Uint8Array(ovCols)
  for (let i = 0; i < ovCols; i++) {
    const from = Math.floor((i * columns) / ovCols)
    const to = Math.max(from + 1, Math.floor(((i + 1) * columns) / ovCols))
    let l = 0
    let m = 0
    let h = 0
    for (let j = from; j < to && j < columns; j++) {
      if (low[j] > l) l = low[j]
      if (mid[j] > m) m = mid[j]
      if (high[j] > h) h = high[j]
    }
    oLow[i] = l
    oMid[i] = m
    oHigh[i] = h
  }

  return {
    waveform: { columnRate, low, mid, high },
    overview: { low: oLow, mid: oMid, high: oHigh },
  }
}

/** Downsample decoded channels to a mono signal at roughly `targetRate` (box average). */
export function toMonoAtRate(channels: Float32Array[], sampleRate: number, targetRate: number): { data: Float32Array; rate: number } {
  const factor = Math.max(1, Math.floor(sampleRate / targetRate))
  const length = channels[0]?.length ?? 0
  const outLen = Math.floor(length / factor)
  const out = new Float32Array(outLen)
  const nch = channels.length
  for (let i = 0; i < outLen; i++) {
    let sum = 0
    const base = i * factor
    for (let c = 0; c < nch; c++) {
      const ch = channels[c]
      let s = 0
      for (let j = 0; j < factor; j++) s += ch[base + j]
      sum += s / factor
    }
    out[i] = sum / nch
  }
  return { data: out, rate: sampleRate / factor }
}
