import type { BeatGrid } from '@/types'
import { quantizeTime } from '@/audio/synchronisation/beatgrid'
import { clamp } from '@/utils/audio-math'

/**
 * Resolve where a cue point should be placed.
 * Quantize ON (and a beat grid available) → nearest beat-grid line (1-beat division).
 * Quantize OFF or no grid → the exact playback position.
 */
export function cuePlacementPosition(
  position: number,
  grid: Pick<BeatGrid, 'bpm' | 'firstBeat'> | null | undefined,
  quantize: boolean,
  duration: number,
  divisionBeats = 1,
): number {
  const max = duration > 0 ? duration : Number.MAX_SAFE_INTEGER
  const p = clamp(position, 0, max)
  if (!quantize || !grid || !(grid.bpm > 0)) return p
  return clamp(quantizeTime(p, grid, divisionBeats), 0, max)
}

/**
 * Resolve the jump target for triggering a stored cue / hot cue.
 * Quantize ON → the stored position is snapped to the beat grid (a no-op for cues that were
 * already placed with Quantize ON); Quantize OFF → the exact stored position.
 */
export function cueTriggerPosition(
  storedPosition: number,
  grid: Pick<BeatGrid, 'bpm' | 'firstBeat'> | null | undefined,
  quantize: boolean,
  duration: number,
  divisionBeats = 1,
): number {
  return cuePlacementPosition(storedPosition, grid, quantize, duration, divisionBeats)
}
