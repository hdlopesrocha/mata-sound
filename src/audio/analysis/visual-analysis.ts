/**
 * Real-time per-bus audio analysis for the visual engine.
 *
 * Runs on the main thread from `AnalyserNode` snapshots (read-only; never in the
 * audio thread). Band semantics follow Amazing VR's `AudioAnalyzer`:
 *   - bands: bass 28–180 Hz, mid 180–1800 Hz, high 1800–9000 Hz
 *   - bandNorm(sq, count, gain) = clamp01(pow(min(1, rms(mag) * gain), 0.65))
 *   - level  = clamp01(pow(min(1, rms(timeDomain) * 3.6), 0.8))
 *   - fast-attack / slower-release smoothing, bass-flux beat envelope
 *     (flux > 0.045, bass > max(0.12, avgBass*1.12), 170 ms refractory).
 */

export interface VisualAnalysisFrame {
  /** 0..1 band energies. */
  bass: number
  mid: number
  high: number
  /** 0..1 curved RMS level. */
  level: number
  /** Raw time-domain RMS and peak (linear amplitude). */
  rms: number
  peak: number
  /** 0..1 onset / transient strength. */
  transient: number
  /** 0..1 decaying visual beat envelope. */
  beatEnvelope: number
}

export interface VisualAnalysisConfig {
  /** dB → linear magnitude calibration for AnalyserNode FFT output. */
  magScale?: number
  bassGain?: number
  midGain?: number
  highGain?: number
  /** Beat trigger thresholds (Amazing VR defaults). */
  beatFluxThreshold?: number
  beatMinBass?: number
  beatAvgRatio?: number
  beatRefractorySec?: number
}

/** AnalyserNode FFT magnitudes are ~0.21× amplitude for a full-scale sine (Blackman window). */
export const DEFAULT_ANALYSER_MAG_SCALE = 4.7

/**
 * AnalyserNode calibration gains. The source formula averages magnitude across all
 * bins of each band; because the high band spans ~300 bins while bass spans ~7, the
 * raw RMS magnitude falls steeply with frequency for typical music. These gains
 * (derived from the 28–180 / 180–1800 / 1800–9000 Hz bands of the e2e fixtures)
 * restore a usable 0..1 dynamic range while keeping the source bandNorm curve.
 */
const DEFAULT_CONFIG: Required<VisualAnalysisConfig> = {
  magScale: DEFAULT_ANALYSER_MAG_SCALE,
  bassGain: 5.0,
  midGain: 16.0,
  highGain: 110.0,
  beatFluxThreshold: 0.045,
  beatMinBass: 0.12,
  beatAvgRatio: 1.12,
  beatRefractorySec: 0.17,
}

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v
}

function smoothTo(current: number, target: number, attackRate: number, releaseRate: number, dt: number): number {
  const rate = target > current ? attackRate : releaseRate
  const k = 1 - Math.exp(-rate * dt)
  return current + (target - current) * k
}

export class VisualAnalysisMeter {
  readonly fftSize: number
  readonly sampleRate: number
  readonly binCount: number
  private readonly cfg: Required<VisualAnalysisConfig>
  private readonly binHz: number
  private readonly bassLo: number
  private readonly bassHi: number
  private readonly midLo: number
  private readonly midHi: number
  private readonly highLo: number
  private readonly highHi: number

  private smLevel = 0
  private smBass = 0
  private smMid = 0
  private smHigh = 0
  private prevBassTarget = 0
  private avgBass = 0
  private beatEnv = 0
  private transient = 0
  private lastBeatAt = -1e9
  private prevLevelTarget = 0

  constructor(sampleRate: number, fftSize = 2048, config: VisualAnalysisConfig = {}) {
    this.sampleRate = sampleRate > 0 ? sampleRate : 48000
    this.fftSize = fftSize
    this.binCount = fftSize >> 1
    this.cfg = { ...DEFAULT_CONFIG, ...config }
    this.binHz = this.sampleRate / fftSize
    this.bassLo = Math.max(1, Math.ceil(28 / this.binHz))
    this.bassHi = Math.min(this.binCount - 1, Math.floor(180 / this.binHz))
    this.midLo = Math.max(this.bassLo, Math.ceil(180 / this.binHz))
    this.midHi = Math.min(this.binCount - 1, Math.floor(1800 / this.binHz))
    this.highLo = Math.max(this.midLo, Math.ceil(1800 / this.binHz))
    this.highHi = Math.min(this.binCount - 1, Math.floor(9000 / this.binHz))
  }

  reset(): void {
    this.smLevel = 0
    this.smBass = 0
    this.smMid = 0
    this.smHigh = 0
    this.prevBassTarget = 0
    this.avgBass = 0
    this.beatEnv = 0
    this.transient = 0
    this.lastBeatAt = -1e9
    this.prevLevelTarget = 0
  }

  private bandNorm(sq: number, count: number, gain: number): number {
    if (count <= 0) return 0
    const avg = Math.sqrt(sq / count)
    return clamp01(Math.pow(Math.min(1, avg * gain), 0.65))
  }

  /**
   * Update from one AnalyserNode snapshot.
   * @param freqDb dB magnitudes (`getFloatFrequencyData`, length >= binCount)
   * @param timeData time-domain samples (`getFloatTimeDomainData`, length >= fftSize)
   * @param dt seconds since previous update
   * @param nowSec monotonic clock in seconds (for beat refractory)
   */
  process(freqDb: Float32Array, timeData: Float32Array, dt: number, nowSec: number, out: VisualAnalysisFrame): void {
    const step = Math.max(0.001, Math.min(0.25, dt))
    // --- time domain RMS / peak
    const n = Math.min(timeData.length, this.fftSize)
    let sum = 0
    let peak = 0
    for (let i = 0; i < n; i++) {
      const v = timeData[i]
      const a = v < 0 ? -v : v
      if (a > peak) peak = a
      sum += v * v
    }
    const rms = Math.sqrt(sum / Math.max(1, n))
    const levelTarget = clamp01(Math.pow(Math.min(1, rms * 3.6), 0.8))

    // --- FFT bands
    const scale = this.cfg.magScale
    const scale2 = scale * scale
    let bSq = 0
    let bN = 0
    let mSq = 0
    let mN = 0
    let hSq = 0
    let hN = 0
    const bins = Math.min(this.binCount, freqDb.length)
    const bHi = Math.min(this.bassHi, bins - 1)
    const mHi = Math.min(this.midHi, bins - 1)
    const hHi = Math.min(this.highHi, bins - 1)
    for (let k = this.bassLo; k <= bHi; k++) {
      const db = freqDb[k]
      if (db > -160) {
        const mag = Math.pow(10, db / 20) * scale
        bSq += mag * mag
      }
      bN++
    }
    for (let k = this.midLo; k <= mHi; k++) {
      const db = freqDb[k]
      if (db > -160) {
        const mag = Math.pow(10, db / 20) * scale
        mSq += mag * mag
      }
      mN++
    }
    for (let k = this.highLo; k <= hHi; k++) {
      const db = freqDb[k]
      if (db > -160) {
        const mag = Math.pow(10, db / 20) * scale
        hSq += mag * mag
      }
      hN++
    }
    const bassTarget = this.bandNorm(bSq, bN, this.cfg.bassGain)
    const midTarget = this.bandNorm(mSq, mN, this.cfg.midGain)
    const highTarget = this.bandNorm(hSq, hN, this.cfg.highGain)
    void scale2

    // --- smoothing (fast attack / slower release, rates tuned to the 20 Hz source loop)
    this.smLevel = smoothTo(this.smLevel, levelTarget, 16.0, 2.1, step)
    this.smBass = smoothTo(this.smBass, bassTarget, 18.0, 2.2, step)
    this.smMid = smoothTo(this.smMid, midTarget, 18.0, 2.2, step)
    this.smHigh = smoothTo(this.smHigh, highTarget, 18.0, 2.2, step)

    // --- beat envelope (bass flux + refractory) and transient detector
    const avgK = 1 - Math.exp(-1.24 * step)
    this.avgBass = this.avgBass * (1 - avgK) + bassTarget * avgK
    const bassFlux = bassTarget - this.prevBassTarget
    const midFlux = midTarget > 0 ? 0 : 0
    void midFlux
    const levelFlux = Math.max(0, levelTarget - this.prevLevelTarget)
    let beatTriggered = false
    if (
      bassFlux > this.cfg.beatFluxThreshold &&
      bassTarget > Math.max(this.cfg.beatMinBass, this.avgBass * this.cfg.beatAvgRatio) &&
      nowSec - this.lastBeatAt > this.cfg.beatRefractorySec
    ) {
      this.beatEnv = 1
      this.lastBeatAt = nowSec
      beatTriggered = true
    } else {
      this.beatEnv *= Math.exp(-4.96 * step) // 0.78 per 50 ms
    }
    this.prevBassTarget = bassTarget
    this.prevLevelTarget = levelTarget
    const fluxTransient = clamp01(Math.max(0, bassFlux) * 8 + Math.max(0, levelFlux) * 5)
    this.transient *= Math.exp(-7.0 * step)
    if (beatTriggered) this.transient = Math.max(this.transient, 1)
    this.transient = Math.max(this.transient, fluxTransient * 0.85)
    if (this.transient < 0.001) this.transient = 0

    out.bass = clamp01(this.smBass)
    out.mid = clamp01(this.smMid)
    out.high = clamp01(this.smHigh)
    out.level = clamp01(this.smLevel)
    out.rms = rms
    out.peak = clamp01(peak)
    out.transient = clamp01(this.transient)
    out.beatEnvelope = clamp01(this.beatEnv)
  }
}
