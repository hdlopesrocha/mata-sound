/** Audio math helpers shared by the engine, UI and tests. */

export const clamp = (v: number, min: number, max: number): number => Math.min(max, Math.max(min, v))

export const lerp = (a: number, b: number, t: number): number => a + (b - a) * t

export const dbToGain = (db: number): number => Math.pow(10, db / 20)

export const gainToDb = (gain: number): number => (gain <= 1e-9 ? -180 : 20 * Math.log10(gain))

export const percentToRate = (percent: number): number => 1 + percent / 100

export const rateToPercent = (rate: number): number => (rate - 1) * 100

/** Equal-tempered pitch ratio for a semitone offset. */
export const semitonesToRatio = (semitones: number): number => Math.pow(2, semitones / 12)

/** Convert a normalized 0..1 fader position to a channel fader gain with 0 dB at 0.8. */
export function faderPositionToGain(position: number): number {
  const p = clamp(position, 0, 1)
  if (p <= 0) return 0
  // Unity at 0.8 (0 dB), +6 dB at the top, a smooth audio taper down to silence.
  const unity = 0.8
  if (p >= unity) {
    const t = (p - unity) / (1 - unity)
    return Math.pow(10, (6 * t) / 20)
  }
  const t = p / unity
  return Math.pow(t, 2.2)
}

/** Convert a normalized 0..1 knob position (center 0.5) to a bipolar -1..+1 value. */
export function knobToBipolar(position: number): number {
  const p = clamp(position, 0, 1)
  return p >= 0.5 ? ((p - 0.5) / 0.5) : -((0.5 - p) / 0.5)
}

/** Map 0..1 EQ knob position to dB (-26..+9 with 0 dB at center and a small dead zone). */
export function eqPositionToDb(position: number): number {
  const b = knobToBipolar(position)
  const dead = 0.04
  if (Math.abs(b) < dead) return 0
  const t = (Math.abs(b) - dead) / (1 - dead)
  return Math.sign(b) * (b > 0 ? 9 * Math.pow(t, 1.4) : 26 * Math.pow(t, 1.4))
}

/** Linear gain for an EQ knob position. */
export function eqPositionToGain(position: number): number {
  return dbToGain(eqPositionToDb(position))
}

/** Map 0..1 trim knob position to dB (-12..+12, center 0). */
export function trimPositionToDb(position: number): number {
  return knobToBipolar(position) * 12
}

/** Soft-knee limiter curve used by the master limiter and DSP helpers. */
export function softClip(x: number, knee = 0.85): number {
  const a = Math.abs(x)
  if (a <= knee) return x
  const over = a - knee
  const room = 1 - knee
  const shaped = knee + room * Math.tanh(over / room)
  return Math.sign(x) * shaped
}

/** Format seconds as m:ss (or h:mm:ss for long recordings). */
export function formatTime(seconds: number, withHours = false): string {
  if (!Number.isFinite(seconds) || seconds < 0) seconds = 0
  const total = Math.floor(seconds)
  const h = Math.floor(total / 3600)
  const m = Math.floor((total % 3600) / 60)
  const s = total % 60
  if (h > 0 || withHours) return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`
  return `${m}:${String(s).padStart(2, '0')}`
}

/** Format seconds with tenths: m:ss.t */
export function formatTimePrecise(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) seconds = 0
  const m = Math.floor(seconds / 60)
  const s = Math.floor(seconds % 60)
  const t = Math.floor((seconds * 10) % 10)
  return `${m}:${String(s).padStart(2, '0')}.${t}`
}

export function formatDb(db: number): string {
  const sign = db > 0 ? '+' : ''
  return `${sign}${db.toFixed(1)} dB`
}

export function formatPercent(v: number, digits = 2): string {
  const sign = v > 0 ? '+' : ''
  return `${sign}${v.toFixed(digits)}%`
}

/** Smooth parameter helper for AudioParam ramps. */
export function smoothParam(param: AudioParam, value: number, ctx: BaseAudioContext, timeConstant = 0.015): void {
  const now = ctx.currentTime
  param.cancelScheduledValues(now)
  param.setTargetAtTime(value, now, timeConstant)
}

/** Map a normalized knob to a logarithmic frequency (e.g. 20 Hz..20 kHz). */
export function knobToFrequency(position: number, min = 20, max = 20000): number {
  const p = clamp(position, 0, 1)
  return min * Math.pow(max / min, p)
}
