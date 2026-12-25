import type { BeatGrid } from '@/types'
import { FFT, magnitudeSpectrum } from './fft'

export interface BpmResult {
  bpm: number
  firstBeat: number
  confidence: number
  beatsPerBar: number
}

const ENV_TARGET_RATE = 11025
const FRAME_SIZE = 256
const HOP = 64
const MIN_BPM = 60
const MAX_BPM = 190

function downsample(mono: Float32Array, factor: number): Float32Array {
  const len = Math.floor(mono.length / factor)
  const ds = new Float32Array(len)
  if (factor === 1) {
    ds.set(mono.subarray(0, len))
    return ds
  }
  for (let i = 0; i < len; i++) {
    let s = 0
    const base = i * factor
    for (let j = 0; j < factor; j++) s += mono[base + j] ?? 0
    ds[i] = s / factor
  }
  return ds
}

/**
 * Onset-strength envelope via weighted spectral flux. Low frequencies (kick /
 * bass onsets) get full weight, higher frequencies (hats, snares) get 0.35 so
 * off-beat hats do not dominate the tempo estimate.
 */
export function computeOnsetEnvelope(mono: Float32Array, sampleRate: number): { envelope: Float32Array; envRate: number } {
  const factor = Math.max(1, Math.floor(sampleRate / ENV_TARGET_RATE))
  const dsr = sampleRate / factor
  const envRate = dsr / HOP
  const ds = downsample(mono, factor)
  const len = ds.length
  const frames = Math.max(0, Math.floor((len - FRAME_SIZE) / HOP) + 1)
  const fft = new FFT(FRAME_SIZE)
  const window = new Float32Array(FRAME_SIZE)
  for (let i = 0; i < FRAME_SIZE; i++) window[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (FRAME_SIZE - 1))
  const re = new Float32Array(FRAME_SIZE)
  const im = new Float32Array(FRAME_SIZE)
  const frame = new Float32Array(FRAME_SIZE)
  const bins = FRAME_SIZE / 2 + 1
  const mag = new Float32Array(bins)
  const prev = new Float32Array(bins)
  const env = new Float32Array(frames)
  const lowBins = Math.max(2, Math.round((220 / dsr) * FRAME_SIZE))
  const maxBin = Math.min(bins - 1, Math.floor((5000 / dsr) * FRAME_SIZE) + 1)

  for (let f = 0; f < frames; f++) {
    const start = f * HOP
    for (let i = 0; i < FRAME_SIZE; i++) frame[i] = ds[start + i] * window[i]
    magnitudeSpectrum(fft, frame, re, im, mag)
    let flux = 0
    for (let b = 1; b <= maxBin; b++) {
      const m = Math.log1p(mag[b] * 40)
      const d = m - prev[b]
      if (d > 0) flux += d * (b <= lowBins ? 1 : 0.1)
      prev[b] = m
    }
    env[f] = flux
  }

  // Adaptive mean removal & rectification, then normalise to unit RMS.
  const localWindow = Math.max(3, Math.round(envRate * 0.25))
  const prefix = new Float64Array(frames + 1)
  for (let i = 0; i < frames; i++) prefix[i + 1] = prefix[i] + env[i]
  const out = new Float32Array(frames)
  let acc = 0
  for (let i = 0; i < frames; i++) {
    const a = Math.max(0, i - localWindow)
    const b = Math.min(frames, i + localWindow + 1)
    const mean = (prefix[b] - prefix[a]) / (b - a)
    const v = env[i] - mean
    out[i] = v > 0 ? v : 0
    acc += out[i] * out[i]
  }
  const rms = Math.sqrt(acc / Math.max(1, frames)) || 1
  for (let i = 0; i < frames; i++) out[i] /= rms
  return { envelope: out, envRate }
}

/** High-resolution energy onset envelope used for precise beat phase. */
function computeEnergyOnset(mono: Float32Array, sampleRate: number): { onset: Float32Array; hop: number; rate: number; win: number; sampleRate: number } {
  const factor = Math.max(1, Math.floor(sampleRate / ENV_TARGET_RATE))
  const dsr = sampleRate / factor
  const ds = downsample(mono, factor)
  const hop = 16
  const win = 64
  const n = Math.max(0, Math.floor((ds.length - win) / hop))
  const energy = new Float32Array(n)
  let prevE = 0
  for (let i = 0; i < n; i++) {
    const s = i * hop
    let e = 0
    for (let j = 0; j < win; j += 2) {
      const v = ds[s + j]
      e += v * v
    }
    energy[i] = e
  }
  const onset = new Float32Array(n)
  for (let i = 1; i < n; i++) {
    const d = energy[i] - prevE
    onset[i] = d > 0 ? d : 0
    prevE = energy[i]
  }
  return { onset, hop, rate: dsr / hop, win, sampleRate: dsr }
}

interface Acf {
  values: Float64Array
  maxLag: number
}

function autocorrelation(env: Float32Array, maxLag: number): Acf {
  const n = env.length
  const values = new Float64Array(maxLag + 1)
  let energy = 0
  for (let i = 0; i < n; i++) energy += env[i] * env[i]
  if (energy <= 1e-12) return { values, maxLag }
  for (let lag = 1; lag <= maxLag; lag++) {
    let s = 0
    const limit = n - lag
    for (let i = 0; i < limit; i++) s += env[i] * env[i + lag]
    values[lag] = s / energy
  }
  return { values, maxLag }
}

function interpAcf(acf: Acf, lag: number): number {
  if (lag < 1) return 0
  if (lag >= acf.maxLag) return 0
  const i = Math.floor(lag)
  const f = lag - i
  return acf.values[i] * (1 - f) + acf.values[i + 1] * f
}

const priorWeight = (bpm: number): number => Math.exp(-0.5 * Math.pow(Math.log2(bpm / 120) / 0.9, 2))

/** Mix all channels to a full-rate mono signal. */
function mixToMono(channels: Float32Array[]): Float32Array {
  const length = channels[0]?.length ?? 0
  const mono = new Float32Array(length)
  if (channels.length === 1) {
    mono.set(channels[0])
    return mono
  }
  const inv = 1 / channels.length
  for (let i = 0; i < length; i++) {
    let s = 0
    for (let c = 0; c < channels.length; c++) s += channels[c][i] ?? 0
    mono[i] = s * inv
  }
  return mono
}

/** Estimate BPM and the first beat position. */
export function detectBpm(channels: Float32Array[], sampleRate: number, duration?: number): BpmResult {
  const mono = mixToMono(channels)
  const dur = duration ?? (channels[0]?.length ?? 0) / sampleRate
  const { envelope, envRate } = computeOnsetEnvelope(mono, sampleRate)
  const n = envelope.length
  if (n < envRate * 2) {
    return { bpm: 120, firstBeat: 0, confidence: 0, beatsPerBar: 4 }
  }

  // Silence / flat envelope guard: no usable onsets.
  let envEnergy = 0
  for (let i = 0; i < n; i++) envEnergy += envelope[i] * envelope[i]
  if (envEnergy <= 1e-6) {
    return { bpm: 120, firstBeat: 0, confidence: 0, beatsPerBar: 4 }
  }
  const maxLag = Math.min(n - 2, Math.ceil((60 / MIN_BPM) * envRate * 4.2))
  const acf = autocorrelation(envelope, maxLag)

  const scoreAt = (bpm: number): number => {
    const lag = (60 / bpm) * envRate
    let s = interpAcf(acf, lag)
    s += 0.55 * interpAcf(acf, lag * 2)
    s += 0.3 * interpAcf(acf, lag * 4)
    s -= 0.25 * interpAcf(acf, lag / 2)
    s -= 0.15 * interpAcf(acf, lag * 3)
    return s
  }

  // Score all candidates, then prefer the fastest strong candidate to avoid 3:2
  // and half-time aliases (e.g. 174 BPM being read as 116 BPM = 2/3 of 174).
  const candidates: Array<{ bpm: number; weighted: number }> = []
  let bestWeighted = -Infinity
  for (let bpm = MIN_BPM; bpm <= MAX_BPM; bpm += 0.05) {
    const weighted = scoreAt(bpm) * priorWeight(bpm)
    candidates.push({ bpm, weighted })
    if (weighted > bestWeighted) bestWeighted = weighted
  }
  let chosenBpm = 0
  let topCandidateBpm = 120
  for (const c of candidates) {
    if (c.weighted >= bestWeighted * 0.72) chosenBpm = Math.max(chosenBpm, c.bpm)
    if (c.weighted === bestWeighted) topCandidateBpm = c.bpm
  }
  if (chosenBpm === 0) chosenBpm = topCandidateBpm
  // Fine search around the chosen candidate
  let fineBpm = chosenBpm
  let fineScore = -Infinity
  for (let bpm = Math.max(MIN_BPM, chosenBpm - 0.3); bpm <= Math.min(MAX_BPM, chosenBpm + 0.3); bpm += 0.005) {
    const weighted = scoreAt(bpm) * priorWeight(bpm)
    if (weighted > fineScore) {
      fineScore = weighted
      fineBpm = bpm
    }
  }
  let bpm = Math.round(fineBpm * 100) / 100
  let beatDur = 60 / bpm

  // Refine the beat phase and BPM using a high-resolution energy onset envelope.
  const eo = computeEnergyOnset(mono, sampleRate)
  const envAt = (idx: number): number => {
    if (idx < 0 || idx >= eo.onset.length - 1) return 0
    const i = Math.floor(idx)
    const f = idx - i
    return eo.onset[i] * (1 - f) + eo.onset[i + 1] * f
  }
  /** Find the beat phase (in onset frames, [0, lag)) inside a time window. */
  const findPhase = (beatDurSec: number, startSec: number, endSec: number): number => {
    const lagFrames = beatDurSec * eo.rate
    const from = Math.max(0, startSec * eo.rate)
    const to = Math.min(eo.onset.length, endSec * eo.rate)
    const steps = Math.max(32, Math.ceil(lagFrames * 4))
    let bestOffset = 0
    let bestSum = -Infinity
    for (let s = 0; s < steps; s++) {
      const offset = (s / steps) * lagFrames
      let sum = 0
      // First grid point >= from
      let t = offset + Math.ceil((from - offset) / lagFrames) * lagFrames
      for (; t < to; t += lagFrames) sum += envAt(t)
      if (sum > bestSum) {
        bestSum = sum
        bestOffset = offset
      }
    }
    return bestOffset
  }
  const offsetToTime = (offset: number): number => (offset * eo.hop + eo.win - eo.hop) / eo.sampleRate

  let firstBeat = 0
  const t1 = offsetToTime(findPhase(beatDur, 0, Math.min(dur, 15)))
  if (dur > 8) {
    // Second window near the end: the drift between the two gives a much more precise BPM.
    const start2 = Math.max(0, dur - Math.min(dur, 15))
    const t2 = offsetToTime(findPhase(beatDur, start2, dur))
    const nBeats = Math.round((t2 - t1) / beatDur)
    if (nBeats >= 8) {
      const refined = (60 * nBeats) / (t2 - t1)
      if (Math.abs(refined - bpm) / bpm < 0.015) {
        bpm = Math.round(refined * 1000) / 1000
        beatDur = 60 / bpm
        firstBeat = (((t1 % beatDur) + beatDur) % beatDur)
      } else {
        firstBeat = (((t1 % beatDur) + beatDur) % beatDur)
      }
    } else {
      firstBeat = (((t1 % beatDur) + beatDur) % beatDur)
    }
  } else {
    firstBeat = (((t1 % beatDur) + beatDur) % beatDur)
  }
  bpm = Math.round(bpm * 100) / 100
  beatDur = 60 / bpm
  firstBeat = firstBeat % beatDur

  // Confidence from autocorrelation strength + prior + track length.
  const lag = beatDur * envRate
  const peak = Math.max(0, Math.min(1, interpAcf(acf, lag)))
  const confidence = Math.max(0, Math.min(1, peak * 0.75 + priorWeight(bpm) * 0.15 + Math.min(1, dur / 30) * 0.1))

  return { bpm, firstBeat, confidence: Math.round(confidence * 1000) / 1000, beatsPerBar: 4 }
}

export function detectBeatGrid(channels: Float32Array[], sampleRate: number, duration?: number): BeatGrid {
  return detectBpm(channels, sampleRate, duration)
}
