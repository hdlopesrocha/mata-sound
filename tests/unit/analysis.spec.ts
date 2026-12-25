import { describe, expect, it } from 'vitest'
import { FFT, magnitudeSpectrum } from '@/audio/analysis/fft'
import { computeWaveform } from '@/audio/analysis/waveform'
import { detectBeatGrid } from '@/audio/analysis/bpm'
import { detectKey, computeChroma } from '@/audio/analysis/key'
import { estimateKeyFromChroma, makeMusicalKey } from '@/utils/music-key'

const SR = 44100

/** Generate a synthetic click track: short decaying noise bursts on every beat. */
function makeClickTrack(bpm: number, seconds: number, offset = 0, sampleRate = SR): Float32Array[] {
  const n = Math.round(seconds * sampleRate)
  const left = new Float32Array(n)
  const right = new Float32Array(n)
  const period = (60 / bpm) * sampleRate
  let seed = 12345
  const rand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0
    return (seed / 0xffffffff) * 2 - 1
  }
  // Kick + hat pattern: beat 1 & 3 kick (60 Hz sine thump), every 8th hat noise
  for (let t = offset * sampleRate; t < n; t += period) {
    const start = Math.round(t)
    for (let i = 0; i < 2200 && start + i < n; i++) {
      const env = Math.exp(-i / (sampleRate * 0.03))
      const kick = Math.sin((2 * Math.PI * 65 * i) / sampleRate) * env * 0.9
      const click = rand() * Math.exp(-i / 60) * 0.35
      left[start + i] += kick + click
      right[start + i] += kick + click
    }
    // off-beat hat
    const off = Math.round(t + period / 2)
    for (let i = 0; i < 900 && off + i < n; i++) {
      const env = Math.exp(-i / (sampleRate * 0.012))
      const noise = rand() * env * 0.25
      left[off + i] += noise
      right[off + i] += noise
    }
  }
  return [left, right]
}

function makeTone(freqs: number[], seconds: number, sampleRate = SR, amplitudes?: number[]): Float32Array {
  const n = Math.round(seconds * sampleRate)
  const out = new Float32Array(n)
  freqs.forEach((f, idx) => {
    const a = amplitudes?.[idx] ?? 1 / freqs.length
    for (let i = 0; i < n; i++) out[i] += Math.sin((2 * Math.PI * f * i) / sampleRate) * a
  })
  return out
}

describe('FFT', () => {
  it('finds the frequency peak of a pure sine', () => {
    const size = 1024
    const fft = new FFT(size)
    const frame = new Float32Array(size)
    const freq = (size / 8) * 44100 / size * 2 // bin 128
    for (let i = 0; i < size; i++) frame[i] = Math.sin((2 * Math.PI * 128 * i) / size) + 0 * freq
    const re = new Float32Array(size)
    const im = new Float32Array(size)
    const mag = new Float32Array(size / 2 + 1)
    magnitudeSpectrum(fft, frame, re, im, mag)
    let best = 0
    for (let b = 1; b < mag.length; b++) if (mag[b] > mag[best]) best = b
    expect(best).toBe(128)
    expect(mag[128]).toBeGreaterThan(10)
  })
})

describe('waveform peaks', () => {
  it('computes real multi-band peaks and overview from audio', () => {
    const bass = makeTone([80], 4)
    const treble = makeTone([6000], 4, SR, [0.5])
    const mixed = new Float32Array(bass.length)
    for (let i = 0; i < mixed.length; i++) mixed[i] = bass[i] * 0.6 + treble[i]
    const { waveform, overview } = computeWaveform([mixed, mixed], SR, { columnRate: 50 })
    expect(waveform.columnRate).toBe(50)
    expect(waveform.low.length).toBe(200)
    // Low band should carry the bass energy, high band the treble energy
    const avg = (a: Uint8Array) => a.reduce((s, v) => s + v, 0) / a.length
    expect(avg(waveform.low)).toBeGreaterThan(50)
    expect(avg(waveform.high)).toBeGreaterThan(20)
    expect(waveform.mid.length).toBe(200)
    expect(overview.low.length).toBeLessThanOrEqual(900)
    expect(overview.low.some((v) => v > 0)).toBe(true)
    expect(Math.max(...waveform.low)).toBeLessThanOrEqual(255)
  })
})

describe('BPM detection', () => {
  it.each([100, 120, 128, 140, 174])('detects a clean %i BPM click track', (bpm) => {
    const channels = makeClickTrack(bpm, 24, 0.05)
    const grid = detectBeatGrid(channels, SR, 24)
    expect(Math.abs(grid.bpm - bpm)).toBeLessThan(0.6)
    expect(grid.confidence).toBeGreaterThan(0.2)
    const beatDur = 60 / grid.bpm
    // firstBeat phase should sit close to the true grid (0.05 + k * period)
    const truePeriod = 60 / bpm
    const phaseErr = Math.abs((((grid.firstBeat - 0.05) % truePeriod) + truePeriod + truePeriod / 2) % truePeriod - truePeriod / 2)
    expect(phaseErr).toBeLessThan(0.035)
    expect(beatDur).toBeGreaterThan(0)
  })

  it('returns a safe default for silence', () => {
    const silent = [new Float32Array(SR * 3), new Float32Array(SR * 3)]
    const grid = detectBeatGrid(silent, SR, 3)
    expect(grid.bpm).toBe(120)
    expect(grid.confidence).toBeLessThan(0.2)
  })
})

describe('key detection', () => {
  it('detects C major from a C major triad (C-E-G)', () => {
    const chord = makeTone([261.63, 329.63, 392.0], 6, SR, [0.5, 0.35, 0.35])
    const mono = [chord, chord]
    const chroma = computeChroma(mono, SR)
    const key = detectKey(mono, SR)
    expect(key.mode).toBe('major')
    expect(key.tonic).toBe(0)
    expect(key.camelot).toBe('8B')
    expect(chroma[0]).toBeGreaterThan(0.5)
  })

  it('detects A minor from an A minor triad (A-C-E)', () => {
    const chord = makeTone([220.0, 261.63, 329.63], 6, SR, [0.5, 0.35, 0.35])
    const mono = [chord, chord]
    const key = detectKey(mono, SR)
    expect(key.mode).toBe('minor')
    expect(key.tonic).toBe(9)
    expect(key.camelot).toBe('8A')
  })

  it('handles silence gracefully', () => {
    const silent = [new Float32Array(SR * 2), new Float32Array(SR * 2)]
    const key = detectKey(silent, SR)
    expect(key.confidence).toBe(0)
    expect(makeMusicalKey(0, 'major').name).toBe('C maj')
    expect(estimateKeyFromChroma(new Array(12).fill(0)).confidence).toBe(0)
  })
})
