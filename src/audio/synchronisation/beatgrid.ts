import type { BeatGrid, BeatDivision, DeckState, TempoRange } from '@/types'
import { clamp } from '@/utils/audio-math'

/* ------------------------------------------------------------------ */
/* Beat grid math (pure functions; unit tested)                        */
/* ------------------------------------------------------------------ */

export function beatDuration(bpm: number): number {
  return 60 / Math.max(1e-6, bpm)
}

/** Position (in beats, 0 = first beat) of a time in seconds. */
export function secondsToBeat(seconds: number, grid: Pick<BeatGrid, 'bpm' | 'firstBeat'>): number {
  return (seconds - grid.firstBeat) / beatDuration(grid.bpm)
}

/** Time in seconds of an absolute beat index. */
export function beatToSeconds(beat: number, grid: Pick<BeatGrid, 'bpm' | 'firstBeat'>): number {
  return grid.firstBeat + beat * beatDuration(grid.bpm)
}

/** Fractional part in [0, 1). */
export function frac(x: number): number {
  return x - Math.floor(x)
}

/** Beat phase (0..1) at a given time. 0 = on a beat. */
export function beatPhaseAt(seconds: number, grid: Pick<BeatGrid, 'bpm' | 'firstBeat'>): number {
  return frac(secondsToBeat(seconds, grid))
}

/** Nearest beat boundary time to a given time. */
export function nearestBeatTime(seconds: number, grid: Pick<BeatGrid, 'bpm' | 'firstBeat'>): number {
  return beatToSeconds(Math.round(secondsToBeat(seconds, grid)), grid)
}

/** Quantize a time to the nearest multiple of `division` beats. */
export function quantizeTime(
  seconds: number,
  grid: Pick<BeatGrid, 'bpm' | 'firstBeat'>,
  divisionBeats: number,
): number {
  const beats = secondsToBeat(seconds, grid)
  const snapped = Math.round(beats / divisionBeats) * divisionBeats
  return beatToSeconds(snapped, grid)
}

/** Beat/bar display, e.g. bar 17 beat 2 (1-based). */
export function barBeatAt(seconds: number, grid: Pick<BeatGrid, 'bpm' | 'firstBeat' | 'beatsPerBar'>): { bar: number; beat: number } {
  const b = secondsToBeat(seconds, grid)
  const barLen = grid.beatsPerBar || 4
  const bar = Math.floor(b / barLen) + 1
  const beat = Math.floor(((b % barLen) + barLen) % barLen) + 1
  return { bar, beat }
}

/** Wrapped beat phase difference a - b in [-0.5, 0.5). */
export function phaseErrorBeats(beatA: number, beatB: number): number {
  let d = frac(beatA) - frac(beatB)
  if (d > 0.5) d -= 1
  if (d < -0.5) d += 1
  return d
}

/**
 * Pitch percentage needed for deck with `deckBpm` to play at `targetBpm` (0% pitch = deckBpm).
 * Example: deck 128 BPM -> target 124 BPM = -3.125 %.
 */
export function computeSyncPitch(deckBpm: number, targetBpm: number): number {
  if (deckBpm <= 0 || targetBpm <= 0) return 0
  return (targetBpm / deckBpm - 1) * 100
}

/** Clamp a pitch percentage into the given tempo range. */
export function clampPitch(pitchPercent: number, range: TempoRange): number {
  return clamp(pitchPercent, -range, range)
}

/** Effective BPM of a deck including pitch and sync trim. */
export function effectiveBpm(
  trackBpm: number,
  pitchPercent: number,
  syncTrimPercent = 0,
): number {
  return trackBpm * (1 + (pitchPercent + syncTrimPercent) / 100)
}

/**
 * Seconds to shift a follower deck forward so its beat phase matches the leader.
 * Positive result = move follower forward. Result is in [0, 1) follower beats.
 */
export function phaseAlignOffsetSeconds(
  follower: { position: number; bpm: number; effectiveBpm: number; grid: Pick<BeatGrid, 'bpm' | 'firstBeat'> },
  leader: { position: number; bpm: number; effectiveBpm: number; grid: Pick<BeatGrid, 'bpm' | 'firstBeat'> },
): number {
  // Leader beat position mapped onto follower's grid phase is not directly comparable
  // when BPMs differ; compare phase angles:
  const leaderBeat = secondsToBeat(leader.position, {
    bpm: leader.bpm,
    firstBeat: leader.grid.firstBeat,
  })
  const followerBeat = secondsToBeat(follower.position, {
    bpm: follower.bpm,
    firstBeat: follower.grid.firstBeat,
  })
  const err = phaseErrorBeats(leaderBeat, followerBeat) // leader - follower
  const errFollower = err >= 0 ? err : err + 1 // 0..1 beat
  return errFollower * beatDuration(follower.effectiveBpm)
}

/* ------------------------------------------------------------------ */
/* Beat divisions & loops                                              */
/* ------------------------------------------------------------------ */

export const BEAT_DIVISIONS: BeatDivision[] = ['1/16', '1/8', '1/4', '1/2', '3/4', '1', '2', '4', '8', '16', '32']

/** Parse a division label to beats. */
export function divisionToBeats(div: BeatDivision | string): number {
  if (div.includes('/')) {
    const [a, b] = div.split('/').map(Number)
    return b > 0 ? a / b : 1
  }
  return Number(div) || 1
}

/** All supported loop sizes (in beats), 1/32 through 64 beats, as labels. */
export const LOOP_DIVISIONS: string[] = [
  '1/32',
  '1/16',
  '1/8',
  '1/4',
  '1/2',
  '1',
  '2',
  '4',
  '8',
  '16',
  '32',
  '64',
]

export const ROLL_DIVISIONS: Array<{ label: string; beats: number }> = [
  { label: '1/32', beats: 1 / 32 },
  { label: '1/16', beats: 1 / 16 },
  { label: '1/8', beats: 1 / 8 },
  { label: '1/4', beats: 1 / 4 },
  { label: '1/2', beats: 1 / 2 },
  { label: '1', beats: 1 },
  { label: '2', beats: 2 },
  { label: '4', beats: 4 },
  { label: '8', beats: 8 },
]

/** Beats -> seconds at a BPM. */
export function beatsToSeconds(beats: number, bpm: number): number {
  return beats * beatDuration(bpm)
}

export function halveLoopBeats(beats: number): number {
  return Math.max(1 / 32, beats / 2)
}

export function doubleLoopBeats(beats: number): number {
  return Math.min(64, beats * 2)
}

/** The 8 loop sizes on the Beat Loop pads (1/8 .. 16 beats). */
export const PAD_LOOP_SIZES: number[] = [1 / 8, 1 / 4, 1 / 2, 1, 2, 4, 8, 16]

/** The 8 beat-jump sizes on the physical Beat Jump pads: [back, forward] pairs. */
export const PAD_BEAT_JUMP_SIZES: Array<{ pad: number; label: string; beats: number }> = [
  { pad: 0, label: '−16', beats: -16 },
  { pad: 1, label: '−8', beats: -8 },
  { pad: 2, label: '−4', beats: -4 },
  { pad: 3, label: '−1', beats: -1 },
  { pad: 4, label: '+1', beats: 1 },
  { pad: 5, label: '+4', beats: 4 },
  { pad: 6, label: '+8', beats: 8 },
  { pad: 7, label: '+16', beats: 16 },
]

/** Loop roll size per DRUM ROLL 1..4 button (beats). */
export const DRUM_ROLL_BEATS = [1 / 8, 1 / 4, 1 / 2, 1] as const

/**
 * Compute the next loop bounds for an auto loop started at `position`.
 * The loop length in seconds is computed from the *current effective BPM* so it
 * stays beat-accurate under pitch.
 */
export function autoLoopBounds(
  position: number,
  beats: number,
  currentBpm: number,
  duration: number,
  quantize?: { grid: Pick<BeatGrid, 'bpm' | 'firstBeat'>; quantizeToBeats?: number },
): { start: number; end: number } {
  let start = position
  if (quantize) {
    // Quantize loop-in to the nearest grid line (in track time) when available.
    start = quantizeTime(position, quantize.grid, quantize.quantizeToBeats ?? 1)
  }
  const len = beatsToSeconds(beats, currentBpm)
  let end = start + len
  if (start < 0) {
    start = 0
    end = Math.min(duration, len)
  }
  if (end > duration) {
    end = duration
    start = Math.max(0, duration - len)
  }
  return { start, end }
}

/** Compute a slip loop-roll region (always starts at the current (possibly quantized) position). */
export function rollBounds(position: number, beats: number, currentBpm: number, duration: number): { start: number; end: number } {
  const len = beatsToSeconds(beats, currentBpm)
  let start = clamp(position, 0, Math.max(0, duration - 0.001))
  if (start + len > duration) start = Math.max(0, duration - len)
  return { start, end: Math.min(duration, start + len) }
}

/**
 * Position after a beat jump; when a loop is active, jump within the loop
 * region keeping the loop phase (standard CDJ behaviour).
 */
export function beatJumpTarget(
  position: number,
  beats: number,
  currentBpm: number,
  duration: number,
  loop?: { active: boolean; start: number; end: number },
): number {
  const deltaSec = beatsToSeconds(beats, currentBpm)
  let target: number
  if (loop && loop.active && loop.end > loop.start) {
    const len = loop.end - loop.start
    const rel = position - loop.start + deltaSec
    target = loop.start + ((rel % len) + len) % len
  } else {
    target = clamp(position + deltaSec, 0, Math.max(0, duration - 0.01))
  }
  return target
}

/** Effective BPM used for sync: includes pitch and sync trim. */
export function deckEffectiveBpm(deck: Pick<DeckState, 'bpm' | 'pitch'> & { syncTrimPercent?: number }): number {
  return effectiveBpm(deck.bpm, deck.pitch, deck.syncTrimPercent ?? 0)
}

/** Master beat clock phase (0..1) at a given time for a BPM / anchor. */
export function clockPhaseAt(nowSec: number, bpm: number, anchorSec: number): number {
  return frac((nowSec - anchorSec) / beatDuration(bpm))
}
