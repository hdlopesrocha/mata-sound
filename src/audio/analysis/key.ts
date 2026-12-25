import type { MusicalKey } from '@/types'
import { estimateKeyFromChroma } from '@/utils/music-key'
import { FFT, magnitudeSpectrum } from './fft'
import { toMonoAtRate } from './waveform'

const KEY_FRAME = 4096
const KEY_HOP = 2048

/**
 * Compute a 12-bin chroma vector from decoded audio (energy in each pitch class).
 * Uses the middle octaves (about 55 Hz - 2000 Hz) which carry most tonal content.
 */
export function computeChroma(channels: Float32Array[], sampleRate: number): number[] {
  const chroma = new Array<number>(12).fill(0)
  const { data: mono, rate } = toMonoAtRate(channels, sampleRate, 11025)
  if (mono.length < KEY_FRAME) return chroma

  const fft = new FFT(KEY_FRAME)
  const window = new Float32Array(KEY_FRAME)
  for (let i = 0; i < KEY_FRAME; i++) window[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (KEY_FRAME - 1))
  const re = new Float32Array(KEY_FRAME)
  const im = new Float32Array(KEY_FRAME)
  const frame = new Float32Array(KEY_FRAME)
  const bins = KEY_FRAME / 2 + 1
  const mag = new Float32Array(bins)

  // Precompute bin -> pitch class map
  const binPc = new Int8Array(bins).fill(-1)
  const binWeight = new Float32Array(bins)
  const minBin = Math.max(1, Math.floor((55 / rate) * KEY_FRAME))
  const maxBin = Math.min(bins - 1, Math.ceil((2000 / rate) * KEY_FRAME))
  for (let b = minBin; b <= maxBin; b++) {
    const freq = (b * rate) / KEY_FRAME
    const midi = 69 + 12 * Math.log2(freq / 440)
    const nearest = Math.round(midi)
    const cents = Math.abs(midi - nearest) * 100
    if (cents > 35) continue
    binPc[b] = ((nearest % 12) + 12) % 12
    binWeight[b] = 1 - cents / 35
  }

  const frames = Math.floor((mono.length - KEY_FRAME) / KEY_HOP) + 1
  // Limit the number of frames analysed for very long tracks (sample evenly).
  const maxFrames = 2400
  const stride = Math.max(1, Math.ceil(frames / maxFrames))
  let analysed = 0
  for (let f = 0; f < frames; f += stride) {
    const start = f * KEY_HOP
    let energy = 0
    for (let i = 0; i < KEY_FRAME; i++) {
      const v = mono[start + i] * window[i]
      frame[i] = v
      energy += v * v
    }
    if (energy < 1e-5) continue
    magnitudeSpectrum(fft, frame, re, im, mag)
    let frameMax = 0
    for (let b = minBin; b <= maxBin; b++) if (mag[b] > frameMax) frameMax = mag[b]
    if (frameMax <= 1e-6) continue
    // Power weighting keeps spectral leakage of strong partials from smearing into
    // neighbouring pitch classes; bins far below the frame peak are ignored.
    const floor = frameMax * 0.04
    for (let b = minBin; b <= maxBin; b++) {
      const pc = binPc[b]
      if (pc < 0) continue
      const m = mag[b]
      if (m < floor) continue
      const w = binWeight[b]
      chroma[pc] += (m * w) * (m * w)
    }
    analysed++
  }
  if (analysed === 0) return chroma
  // Normalise
  const max = Math.max(...chroma)
  return max > 0 ? chroma.map((v) => v / max) : chroma
}

export function detectKey(channels: Float32Array[], sampleRate: number): MusicalKey {
  return estimateKeyFromChroma(computeChroma(channels, sampleRate))
}

/** Overall loudness statistics. */
export function computeLoudness(channels: Float32Array[]): { loudnessDb: number; peak: number } {
  let sumSq = 0
  let peak = 0
  let count = 0
  for (const ch of channels) {
    for (let i = 0; i < ch.length; i += 2) {
      const v = ch[i]
      sumSq += v * v
      const a = Math.abs(v)
      if (a > peak) peak = a
      count++
    }
  }
  const rms = count > 0 ? Math.sqrt(sumSq / count) : 0
  return { loudnessDb: rms > 1e-9 ? 20 * Math.log10(rms) : -120, peak }
}
