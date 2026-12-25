import type { ChannelAssign, CrossfaderCurve } from '@/types'
import { clamp } from '@/utils/audio-math'

/**
 * Crossfader gain pair for channels assigned to side A (left) and side B (right).
 * Position 0 = full left, 1 = full right.
 *  - smooth: constant-power (cos/sin), about -3 dB at centre
 *  - linear: both at 0.5 at centre
 *  - sharp: cut curve; both channels are silent at centre and open quickly
 */
export function computeCrossfaderGains(position: number, curve: CrossfaderCurve, reverse: boolean): [number, number] {
  let p = clamp(position, 0, 1)
  if (reverse) p = 1 - p
  switch (curve) {
    case 'linear':
      return [1 - p, p]
    case 'sharp': {
      const a = clamp(1 - 2 * p, 0, 1)
      const b = clamp(2 * p - 1, 0, 1)
      return [Math.pow(a, 0.7), Math.pow(b, 0.7)]
    }
    case 'smooth':
    default: {
      const a = Math.cos((p * Math.PI) / 2)
      const b = Math.sin((p * Math.PI) / 2)
      return [a, b]
    }
  }
}

/** Channel gain from the crossfader for a given assignment. */
export function crossfaderGainForAssign(
  position: number,
  curve: CrossfaderCurve,
  reverse: boolean,
  assign: ChannelAssign,
): number {
  if (assign === 'THRU') return 1
  const [a, b] = computeCrossfaderGains(position, curve, reverse)
  return assign === 'A' ? a : b
}

/** Master / booth / headphone level mapping (knob 0..1 → linear gain 0..1, subtle taper). */
export function outputLevelToGain(position: number): number {
  return Math.pow(clamp(position, 0, 1), 1.2)
}

/** Headphone cue/master blend: returns [cueGain, masterGain]. mix 0 = full cue, 1 = full master. */
export function headphoneBlendGains(mix: number, masterCueOn: boolean): [number, number] {
  const m = clamp(mix, 0, 1)
  const cue = 1 - m
  // masterCue adds master at unity (limited by headphone level) alongside the blend
  const master = masterCueOn ? 1 : m
  return [cue, master]
}

/** Map a normalized knob position / fader to a timer-bus gain for smooth ramps. */
export function meterLevelFromTimeDomain(buf: Float32Array): { peak: number; rms: number } {
  let peak = 0
  let sum = 0
  for (let i = 0; i < buf.length; i++) {
    const v = buf[i]
    const a = v < 0 ? -v : v
    if (a > peak) peak = a
    sum += v * v
  }
  return { peak, rms: Math.sqrt(sum / Math.max(1, buf.length)) }
}

/** Convert a peak level to a hardware channel-meter MIDI value bucket (per official list). */
export function meterToHardwareValue(peak: number): number {
  // LED thresholds from the official message list (linear amplitude approximations).
  if (peak <= 0.0001) return 0
  if (peak >= 0.9) return 0x7f
  if (peak >= 0.45) return 0x70
  if (peak >= 0.18) return 0x60
  if (peak >= 0.06) return 0x4c
  if (peak >= 0.02) return 0x35
  return 0
}

/** Hardware beat indicator value for a Beat FX division (per official list). */
export const HARDWARE_BEAT_VALUES: Record<string, number> = {
  '1/4': 0x03,
  '1/2': 0x04,
  '3/4': 0x21,
  '1': 0x05,
  '2': 0x06,
  '4': 0x07,
  '8': 0x08,
  '16': 0x09,
  '32': 0x0a,
}
