import type { BeatGrid, LoopState } from '@/types'
import { quantizeTime } from '@/audio/synchronisation/beatgrid'
import { clamp } from '@/utils/audio-math'

/**
 * Pure loop planning helpers (no DOM, no engine, no timers).
 *
 * Loop boundaries are stored in **track time** (seconds of the decoded audio).
 * Playback rate (pitch / sync trim / key lock) changes how fast the playhead moves
 * through the track, but it does not move the beat grid inside the file. Therefore
 * a loop of N beats is always N × (60 / grid BPM) track seconds: the audio engine
 * plays the same musical span faster or slower when the tempo changes.
 */

export interface LoopContext {
  grid: Pick<BeatGrid, 'bpm' | 'firstBeat'> | null
  /** Deck BPM (normally the grid BPM, kept as fallback when no grid is attached). */
  bpm: number
  duration: number
  quantize: boolean
}

export type ManualLoopOutResult =
  | { ok: true; loop: LoopState }
  | { ok: false; reason: 'no-in' | 'too-short' }

/** Minimum manual loop duration in track seconds (matches the engine's degenerate-loop guard with margin). */
export const MIN_MANUAL_LOOP_SEC = 0.03
/** Threshold used to decide whether a previously defined loop can be recalled with RELOOP. */
export const MIN_STORED_LOOP_SEC = 0.02

/** BPM used for loop lengths: the track beat grid (pitch / sync changes never alter track-time lengths). */
export function loopGridBpm(ctx: LoopContext): number {
  if (ctx.grid && Number.isFinite(ctx.grid.bpm) && ctx.grid.bpm > 0) return ctx.grid.bpm
  if (Number.isFinite(ctx.bpm) && ctx.bpm > 0) return ctx.bpm
  return 120
}

/** Track-time duration of one beat according to the deck beat grid. */
export function loopBeatDuration(ctx: LoopContext): number {
  return 60 / loopGridBpm(ctx)
}

/** Track-time length of `beats` beats according to the deck beat grid. */
export function loopBeatsToSeconds(beats: number, ctx: LoopContext): number {
  return beats * loopBeatDuration(ctx)
}

/**
 * Resolve a loop boundary position (IN / OUT / auto-loop start).
 * Quantize ON + valid grid → nearest beat-grid line; Quantize OFF or no grid → exact position.
 * The position is always clamped to the track.
 */
export function loopPlacementPosition(
  position: number,
  ctx: LoopContext,
  divisionBeats = 1,
): number {
  const max = ctx.duration > 0 ? ctx.duration : Number.MAX_SAFE_INTEGER
  const raw = clamp(Number.isFinite(position) ? position : 0, 0, max)
  if (!ctx.quantize || !ctx.grid || !(ctx.grid.bpm > 0)) return raw
  return clamp(quantizeTime(raw, ctx.grid, divisionBeats), 0, max)
}

/**
 * Short IN press: mark only the loop-IN point. Playback is untouched and no loop is active yet.
 * The previous stored loop bounds are kept so RELOOP can still recall them while the new IN is pending.
 */
export function planManualLoopIn(
  loop: LoopState,
  rawPosition: number,
  ctx: LoopContext,
): LoopState {
  return {
    ...loop,
    active: false,
    mode: 'manual-in',
    pendingIn: loopPlacementPosition(rawPosition, ctx, 1),
  }
}

/**
 * OUT press: close the pending manual loop using the pending IN and the current OUT position,
 * activating loop playback between them. The loop is explicitly manual (`auto = false`).
 */
export function planManualLoopOut(
  loop: LoopState,
  rawPosition: number,
  ctx: LoopContext,
): ManualLoopOutResult {
  const pending = loop.pendingIn
  if (pending === null) return { ok: false, reason: 'no-in' }
  const max = ctx.duration > 0 ? ctx.duration : Number.MAX_SAFE_INTEGER
  const raw = clamp(Number.isFinite(rawPosition) ? rawPosition : 0, 0, max)
  let start = pending
  let end = loopPlacementPosition(raw, ctx, 1)
  if (end - start < MIN_MANUAL_LOOP_SEC) {
    if (start - end >= MIN_MANUAL_LOOP_SEC) {
      // OUT pressed behind the pending IN (after seeking backwards): use the shorter→longer span.
      const swap = start
      start = end
      end = swap
    } else if (raw - pending >= MIN_MANUAL_LOOP_SEC) {
      // Quantize snapped IN and OUT onto the same beat (or too close): fall back to the exact
      // OUT position so the user's manual loop is still created with the length they played.
      start = pending
      end = raw
    } else if (pending - raw >= MIN_MANUAL_LOOP_SEC) {
      start = raw
      end = pending
    } else {
      return { ok: false, reason: 'too-short' }
    }
  }
  const beats = (end - start) / loopBeatDuration(ctx)
  return {
    ok: true,
    loop: {
      ...loop,
      active: true,
      start,
      end,
      beats,
      mode: 'manual-out',
      auto: false,
      pendingIn: null,
    },
  }
}

/**
 * Automatic beat loop (e.g. the 4-beat loop created by holding IN for 3 s).
 * Starts from `rawPosition` (the position captured at the initial press):
 *  - Quantize ON  → start snapped to the nearest beat-grid line;
 *  - Quantize OFF → exact captured position.
 * The length is exactly `beats` beats at the deck beat-grid BPM. Any pending manual IN is cleared.
 */
export function planAutoLoop(
  loop: LoopState,
  rawPosition: number,
  beats: number,
  ctx: LoopContext,
): LoopState {
  const lengthBeats = Math.max(1 / 64, Number.isFinite(beats) ? beats : 4)
  const len = loopBeatsToSeconds(lengthBeats, ctx)
  const duration = Math.max(0, ctx.duration)
  let start = loopPlacementPosition(rawPosition, ctx, 1)
  if (duration > 0) {
    if (len >= duration) {
      start = 0
    } else if (start + len > duration) {
      // Keep the exact musical length even when pressed close to the end of the track.
      start = Math.max(0, duration - len)
    }
  }
  let end = start + len
  if (duration > 0) end = Math.min(duration, end)
  return {
    ...loop,
    active: true,
    start,
    end,
    beats: lengthBeats,
    mode: 'auto',
    auto: true,
    pendingIn: null,
  }
}

/**
 * Exit the active loop playback. Bounds and the automatic/manual identity are retained so
 * RELOOP can restore the previously defined loop. Playback position is never moved here.
 */
export function planExitLoop(loop: LoopState): LoopState {
  return {
    ...loop,
    active: false,
    mode: 'none',
    pendingIn: null,
  }
}

/**
 * RELOOP: reactivate the previously defined loop. Preserves whether it was an automatic loop
 * or a manual loop so visual feedback remains accurate. Returns null when no valid loop is stored.
 */
export function planReloop(loop: LoopState): LoopState | null {
  if (!(loop.end > loop.start + MIN_STORED_LOOP_SEC)) return null
  return {
    ...loop,
    active: true,
    mode: loop.auto ? 'auto' : 'manual-out',
    pendingIn: null,
  }
}

/** Halve/double/edit: resize the stored loop to `newBeats` grid beats and clear the automatic-loop identity. */
export function planResizeLoop(loop: LoopState, newBeats: number, ctx: LoopContext): LoopState | null {
  if (!(loop.end > loop.start)) return null
  const beats = clamp(newBeats, 1 / 32, 64)
  const len = loopBeatsToSeconds(beats, ctx)
  const duration = Math.max(0, ctx.duration)
  let start = loop.start
  let end = start + len
  if (duration > 0 && end > duration) {
    end = duration
    start = Math.max(0, end - len)
  }
  return {
    ...loop,
    start,
    end,
    beats,
    auto: false,
    mode: loop.active && loop.mode === 'auto' ? 'manual-out' : loop.mode,
  }
}

/** Jog loop-out adjust: move OUT by delta seconds, keeping the IN point fixed. */
export function planAdjustLoopEnd(loop: LoopState, deltaSec: number, ctx: LoopContext): LoopState | null {
  if (!(loop.end > loop.start)) return null
  const duration = ctx.duration > 0 ? ctx.duration : Number.MAX_SAFE_INTEGER
  const end = clamp(loop.end + deltaSec, loop.start + MIN_MANUAL_LOOP_SEC, duration)
  if (Math.abs(end - loop.end) < 1e-4) return null
  return {
    ...loop,
    end,
    beats: Math.max(0.03125, (end - loop.start) / loopBeatDuration(ctx)),
    auto: false,
    mode: loop.active && loop.mode === 'auto' ? 'manual-out' : loop.mode,
  }
}

/** True only for an active automatic 4-beat loop (drives the synchronized IN/OUT blinking). */
export function isAutoFourBeatLoop(loop: LoopState): boolean {
  return loop.active && loop.auto && Math.abs(loop.beats - 4) < 1e-6
}
