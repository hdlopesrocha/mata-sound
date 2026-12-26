import { describe, expect, it } from 'vitest'
import { VisualAnalysisMeter, type VisualAnalysisFrame } from '@/audio/analysis/visual-analysis'

const SR = 48000
const FFT = 2048
const BINS = FFT / 2
const BIN_HZ = SR / FFT

function blankSpectrum(db = -200): Float32Array {
  return new Float32Array(BINS).fill(db)
}

function setBand(freqDb: Float32Array, loHz: number, hiHz: number, db: number): void {
  for (let k = 1; k < BINS; k++) {
    const f = k * BIN_HZ
    if (f >= loHz && f < hiHz) freqDb[k] = db
  }
}

function sine(amp: number, freq: number, phase = 0): Float32Array {
  const t = new Float32Array(FFT)
  for (let i = 0; i < FFT; i++) t[i] = amp * Math.sin(2 * Math.PI * freq * (i / SR) + phase)
  return t
}

function emptyFrame(): VisualAnalysisFrame {
  return { bass: 0, mid: 0, high: 0, level: 0, rms: 0, peak: 0, transient: 0, beatEnvelope: 0 }
}

function run(meter: VisualAnalysisMeter, freqDb: Float32Array, time: Float32Array, steps: number, dt = 0.033, startT = 10, out = emptyFrame()) {
  let t = startT
  for (let i = 0; i < steps; i++) {
    meter.process(freqDb, time, dt, t, out)
    t += dt
  }
  return out
}

describe('VisualAnalysisMeter (real audio analysis for visuals)', () => {
  it('reports zero for silence and resets cleanly', () => {
    const meter = new VisualAnalysisMeter(SR, FFT)
    const out = run(meter, blankSpectrum(), new Float32Array(FFT), 10)
    expect(out.bass).toBe(0)
    expect(out.mid).toBe(0)
    expect(out.high).toBe(0)
    expect(out.level).toBe(0)
    expect(out.rms).toBe(0)
    expect(out.peak).toBe(0)
    expect(out.beatEnvelope).toBe(0)
    expect(out.transient).toBe(0)
    meter.reset()
    expect(emptyFrame()).toEqual(emptyFrame())
  })

  it('separates bass (28–180 Hz), mid (180–1800 Hz) and high (1800–9000 Hz) bands', () => {
    const meter = new VisualAnalysisMeter(SR, FFT)
    const out = emptyFrame()
    const f = blankSpectrum()
    setBand(f, 28, 180, -12)
    let o = run(meter, f, new Float32Array(FFT), 20, 0.033, 1, out)
    expect(o.bass).toBeGreaterThan(0.8)
    expect(o.mid).toBeLessThan(1e-6)
    expect(o.high).toBeLessThan(1e-6)

    meter.reset()
    const f2 = blankSpectrum()
    setBand(f2, 180, 1800, -12)
    o = run(meter, f2, new Float32Array(FFT), 20, 0.033, 1, out)
    expect(o.mid).toBeGreaterThan(0.8)
    expect(o.bass).toBeLessThan(1e-6)
    expect(o.high).toBeLessThan(1e-6)

    meter.reset()
    const f3 = blankSpectrum()
    setBand(f3, 1800, 9000, -12)
    o = run(meter, f3, new Float32Array(FFT), 20, 0.033, 1, out)
    expect(o.high).toBeGreaterThan(0.75)
    expect(o.bass).toBeLessThan(1e-6)
    expect(o.mid).toBeLessThan(1e-6)
  })

  it('computes RMS, peak and curved level from the time-domain waveform', () => {
    const meter = new VisualAnalysisMeter(SR, FFT)
    const amp = 0.1
    const time = sine(amp, 220)
    const out = run(meter, blankSpectrum(), time, 40, 0.02, 5)
    expect(out.rms).toBeGreaterThan(0.065)
    expect(out.rms).toBeLessThan(0.075)
    expect(out.peak).toBeGreaterThan(0.099)
    expect(out.peak).toBeLessThanOrEqual(amp + 1e-6)
    // level = clamp01(pow(min(1, rms*3.6), 0.8))
    const expected = Math.pow(Math.min(1, out.rms * 3.6), 0.8)
    expect(out.level).toBeCloseTo(expected, 5)
    const loud = sine(0.8, 220)
    const outLoud = emptyFrame()
    run(meter, blankSpectrum(), loud, 40, 0.02, 10, outLoud)
    expect(outLoud.level).toBeGreaterThan(out.level)
    expect(outLoud.peak).toBeGreaterThan(0.79)
  })

  it('uses fast attack and slower release smoothing', () => {
    const meter = new VisualAnalysisMeter(SR, FFT)
    const out = emptyFrame()
    const f = blankSpectrum()
    setBand(f, 30, 180, -12)
    meter.process(f, new Float32Array(FFT), 0.033, 1, out)
    const afterOne = out.bass
    expect(afterOne).toBeGreaterThan(0.05)
    expect(afterOne).toBeLessThan(0.98) // not instant
    run(meter, f, new Float32Array(FFT), 50, 0.033, 1.033, out)
    const settled = out.bass
    expect(settled).toBeGreaterThan(0.95)
    // Release: after removing the band, the first step decays more slowly than the attack.
    meter.process(blankSpectrum(), new Float32Array(FFT), 0.033, 3, out)
    const released = out.bass
    expect(released).toBeLessThan(settled)
    expect(released).toBeGreaterThan(settled * 0.75)
  })

  it('derives a beat envelope from bass flux with refractory and transient detection', () => {
    const meter = new VisualAnalysisMeter(SR, FFT)
    const out = emptyFrame()
    const low = blankSpectrum()
    setBand(low, 30, 180, -34)
    // Settle at a quiet bass level.
    run(meter, low, new Float32Array(FFT), 40, 0.033, 1, out)
    expect(out.beatEnvelope).toBeLessThan(0.05)

    const loud = blankSpectrum()
    setBand(loud, 30, 180, -10)
    // First loud frame after quiet: bass flux triggers the beat envelope.
    let now = 2.4
    meter.process(loud, new Float32Array(FFT), 0.033, now, out)
    expect(out.beatEnvelope).toBe(1)
    expect(out.transient).toBeGreaterThan(0.5)
    // Steady loud bass is not a new onset → decays.
    now += 0.05
    meter.process(loud, new Float32Array(FFT), 0.05, now, out)
    expect(out.beatEnvelope).toBeLessThan(1)
    expect(out.beatEnvelope).toBeGreaterThan(0.5)
    expect(out.transient).toBeGreaterThan(0)

    // Refractory (<170 ms): a dip and a second spike inside 170 ms must not retrigger.
    now += 0.02
    meter.process(low, new Float32Array(FFT), 0.02, now, out) // prev raw target ← quiet
    const envBeforeSecondSpike = out.beatEnvelope
    now += 0.04 // only 0.11 s after the first trigger
    meter.process(loud, new Float32Array(FFT), 0.02, now, out)
    expect(out.beatEnvelope).toBeLessThan(envBeforeSecondSpike)
    // After waiting out the refractory period, a fresh spike retriggers.
    run(meter, low, new Float32Array(FFT), 20, 0.02, now + 0.02, out)
    now += 0.42
    meter.process(loud, new Float32Array(FFT), 0.02, now, out)
    expect(out.beatEnvelope).toBe(1)
  })

  it('does not trigger beats from high-frequency-only onsets', () => {
    const meter = new VisualAnalysisMeter(SR, FFT)
    const out = emptyFrame()
    const quiet = blankSpectrum()
    run(meter, quiet, new Float32Array(FFT), 30, 0.033, 1, out)
    const hats = blankSpectrum()
    setBand(hats, 2000, 9000, -6)
    run(meter, hats, new Float32Array(FFT), 10, 0.033, 2, out)
    expect(out.high).toBeGreaterThan(0.8)
    expect(out.beatEnvelope).toBe(0)
    expect(out.bass).toBeLessThan(1e-6)
  })

  it('runs with a different sample rate / FFT size and rejects invalid config gracefully', () => {
    const meter = new VisualAnalysisMeter(44100, 1024)
    const f = new Float32Array(512).fill(-200)
    for (let k = 1; k < 512; k++) {
      const hz = (k * 44100) / 1024
      if (hz >= 40 && hz < 150) f[k] = -12
    }
    const out = emptyFrame()
    run(meter, f, new Float32Array(1024), 20, 0.033, 1, out)
    expect(out.bass).toBeGreaterThan(0.8)
    expect(Number.isFinite(out.level)).toBe(true)
    const zeroRate = new VisualAnalysisMeter(0, 2048)
    const out2 = emptyFrame()
    run(zeroRate, blankSpectrum(), new Float32Array(FFT), 2, 0.033, 1, out2)
    expect(Number.isFinite(out2.bass)).toBe(true)
  })
})
