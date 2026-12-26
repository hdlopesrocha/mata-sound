import { describe, expect, it, vi } from 'vitest'
import type { LoopState } from '@/types'
import {
  AUTO_LOOP_HOLD_DURATION_MS,
  LoopInGestureDetector,
  MidiLoopInRouter,
  type LoopInGestureInfo,
  type LoopInGestureSource,
} from '@/audio/decks/loop-gesture'
import {
  isAutoFourBeatLoop,
  loopBeatDuration,
  loopBeatsToSeconds,
  planAdjustLoopEnd,
  planAutoLoop,
  planExitLoop,
  planManualLoopIn,
  planManualLoopOut,
  planReloop,
  planResizeLoop,
  type LoopContext,
} from '@/audio/decks/loop-state'
import { defaultDeckState } from '@/stores/defaults'

/* ------------------------------------------------------------------ */
/* Deterministic timer harness (fake clock + fake timers)              */
/* ------------------------------------------------------------------ */

class FakeClock {
  now = 0
  private nextId = 1
  private tasks = new Map<number, { due: number; fn: () => void }>()

  nowFn = (): number => this.now

  setTimer = (fn: () => void, ms: number): number => {
    const id = this.nextId++
    this.tasks.set(id, { due: this.now + Math.max(0, ms), fn })
    return id
  }

  clearTimer = (handle: unknown): void => {
    this.tasks.delete(handle as number)
  }

  get pendingTimers(): number {
    return this.tasks.size
  }

  /** Move the clock without running any timer (simulates a late timer callback). */
  skip(ms: number): void {
    this.now += ms
  }

  /** Advance the clock and fire due timers in due-time order. */
  advance(ms: number): void {
    const target = this.now + ms
    for (;;) {
      let next: [number, { due: number; fn: () => void }] | null = null
      for (const entry of this.tasks.entries()) {
        if (entry[1].due > target) continue
        if (!next || entry[1].due < next[1].due || (entry[1].due === next[1].due && entry[0] < next[0])) {
          next = entry
        }
      }
      if (!next) break
      const [id, task] = next
      this.tasks.delete(id)
      this.now = task.due
      task.fn()
    }
    this.now = target
  }
}

interface Recorded {
  presses: LoopInGestureInfo[]
  shorts: LoopInGestureInfo[]
  longs: LoopInGestureInfo[]
  ends: Array<{ reason: string; info: LoopInGestureInfo }>
}

function makeDetector(clock = new FakeClock(), holdDurationMs = AUTO_LOOP_HOLD_DURATION_MS) {
  const events: Recorded = { presses: [], shorts: [], longs: [], ends: [] }
  const detector = new LoopInGestureDetector({
    holdDurationMs,
    now: clock.nowFn,
    setTimer: clock.setTimer,
    clearTimer: clock.clearTimer,
    onPressStart: (info) => events.presses.push(info),
    onShortPress: (info) => events.shorts.push(info),
    onLongPress: (info) => events.longs.push(info),
    onGestureEnd: (reason, info) => events.ends.push({ reason, info }),
  })
  return { detector, events, clock }
}

const INFO = (position: number, deckId: 0 | 1 | 2 | 3 = 0, source: LoopInGestureSource = 'pointer'): LoopInGestureInfo => ({
  deckId,
  source,
  position,
})

/* ------------------------------------------------------------------ */
/* IN button gesture detection                                         */
/* ------------------------------------------------------------------ */

describe('IN gesture — short press vs 3-second hold', () => {
  it('uses the configurable 3000 ms hold threshold', () => {
    expect(AUTO_LOOP_HOLD_DURATION_MS).toBe(3000)
  })

  it('press does not commit anything until release; release before 3000 ms is a single short press at the press position', () => {
    const { detector, events, clock } = makeDetector()
    expect(detector.press(INFO(12.345))).toBe(true)
    expect(detector.active).toBe(true)
    expect(events.presses).toHaveLength(1)
    expect(events.shorts).toHaveLength(0)
    expect(events.longs).toHaveLength(0)
    expect(clock.pendingTimers).toBe(1)

    clock.advance(2999)
    expect(events.shorts).toHaveLength(0)
    expect(events.longs).toHaveLength(0)

    expect(detector.release(0)).toBe('short')
    expect(events.shorts).toEqual([INFO(12.345)])
    expect(events.longs).toHaveLength(0)
    expect(events.ends).toEqual([{ reason: 'short', info: INFO(12.345) }])
    expect(detector.active).toBe(false)
    expect(clock.pendingTimers).toBe(0)

    // The cancelled hold timer must never fire after the short press.
    clock.advance(10_000)
    expect(events.shorts).toHaveLength(1)
    expect(events.longs).toHaveLength(0)
  })

  it('holding for 3000 ms triggers the automatic loop exactly once from the initial press position', () => {
    const { detector, events, clock } = makeDetector()
    expect(detector.press(INFO(4.2, 0, 'pointer'))).toBe(true)
    expect(events.longs).toHaveLength(0)

    clock.advance(3000)
    expect(events.longs).toEqual([INFO(4.2, 0, 'pointer')])
    expect(detector.triggered).toBe(true)
    expect(detector.active).toBe(true) // still held, waiting for release so release cannot become a short press

    // Holding longer never retriggers or creates multiple loops.
    clock.advance(9000)
    expect(events.longs).toHaveLength(1)
    expect(events.shorts).toHaveLength(0)
    expect(clock.pendingTimers).toBe(0)

    // Releasing after the automatic loop started does not cancel it or emit a short press.
    expect(detector.release(0)).toBe('long')
    expect(events.shorts).toHaveLength(0)
    expect(events.longs).toHaveLength(1)
    expect(events.ends).toEqual([{ reason: 'long', info: INFO(4.2, 0, 'pointer') }])
    expect(detector.active).toBe(false)
  })

  it('uses measured elapsed time at the boundary: release at 3000 ms is long, at 2999 ms is short', () => {
    // At exactly the threshold, even if the timer callback has not run yet, it is classified as a long press once.
    const exact = makeDetector()
    exact.detector.press(INFO(5.5))
    exact.clock.skip(3000)
    expect(exact.clock.pendingTimers).toBe(1)
    expect(exact.detector.release(0)).toBe('long')
    expect(exact.events.longs).toEqual([INFO(5.5)])
    expect(exact.events.shorts).toHaveLength(0)
    expect(exact.clock.pendingTimers).toBe(0)
    exact.clock.advance(5000)
    expect(exact.events.longs).toHaveLength(1)

    const justBefore = makeDetector()
    justBefore.detector.press(INFO(5.5))
    justBefore.clock.skip(2999)
    expect(justBefore.detector.release(0)).toBe('short')
    expect(justBefore.events.shorts).toEqual([INFO(5.5)])
    expect(justBefore.events.longs).toHaveLength(0)
    justBefore.clock.advance(5000)
    expect(justBefore.events.longs).toHaveLength(0)
  })

  it('a cancelled gesture never commits a manual IN, never activates an auto loop and never leaves a timer', () => {
    const { detector, events, clock } = makeDetector()
    detector.press(INFO(7.1))
    clock.advance(1500)
    expect(detector.cancel(0)).toBe(true)
    expect(detector.active).toBe(false)
    expect(events.ends).toEqual([{ reason: 'cancel', info: INFO(7.1) }])
    expect(clock.pendingTimers).toBe(0)

    clock.advance(10_000)
    expect(events.shorts).toHaveLength(0)
    expect(events.longs).toHaveLength(0)
    expect(detector.release(0)).toBe('ignored')
    expect(events.ends).toHaveLength(1)
  })

  it('cancelling after the automatic loop fired ends the gesture without touching the activated loop', () => {
    const { detector, events, clock } = makeDetector()
    detector.press(INFO(8.0))
    clock.advance(3000)
    expect(events.longs).toHaveLength(1)
    expect(detector.cancel(0)).toBe(true)
    expect(detector.active).toBe(false)
    expect(events.ends.map((e) => e.reason)).toEqual(['cancel'])
    expect(events.shorts).toHaveLength(0)
    expect(events.longs).toHaveLength(1)
    clock.advance(5000)
    expect(events.longs).toHaveLength(1)
  })

  it('ignores release/cancel for another deck while a gesture is active on this deck', () => {
    const { detector, events, clock } = makeDetector()
    detector.press(INFO(2.0, 0))
    expect(detector.release(1)).toBe('ignored')
    expect(detector.cancel(1)).toBe(false)
    expect(detector.active).toBe(true)
    clock.advance(500)
    expect(detector.release(0)).toBe('short')
    expect(events.shorts).toEqual([INFO(2.0, 0)])
  })

  it('ignores a second press while the first is active and supports rapid repeated presses afterwards', () => {
    const { detector, events, clock } = makeDetector()
    expect(detector.press(INFO(1.0))).toBe(true)
    expect(detector.press(INFO(2.0))).toBe(false)
    clock.advance(100)
    expect(detector.release(0)).toBe('short')
    expect(events.shorts).toEqual([INFO(1.0)])

    // Rapid repeated short presses: each captures its own press position and creates no auto loop.
    for (let i = 0; i < 6; i++) {
      const pos = 3 + i * 0.25
      expect(detector.press(INFO(pos, 0, 'pointer'))).toBe(true)
      clock.advance(80)
      expect(detector.release(0)).toBe('short')
    }
    expect(events.shorts.map((e) => e.position)).toEqual([1.0, 3, 3.25, 3.5, 3.75, 4, 4.25])
    expect(events.longs).toHaveLength(0)
    expect(clock.pendingTimers).toBe(0)

    // A long press after rapid short presses still works exactly once.
    expect(detector.press(INFO(9.0))).toBe(true)
    clock.advance(3000)
    expect(events.longs).toEqual([INFO(9.0)])
    expect(detector.release(0)).toBe('long')
    expect(events.shorts).toHaveLength(7)
  })

  it('supports mouse, pointer and keyboard sources and dispose() cleans up a pending press', () => {
    const { detector, events, clock } = makeDetector()
    for (const source of ['pointer', 'mouse', 'key'] as LoopInGestureSource[]) {
      detector.press(INFO(6.0, 0, source))
      clock.advance(200)
      detector.release(0)
      expect(events.shorts[events.shorts.length - 1].source).toBe(source)
    }
    detector.press(INFO(6.5, 0, 'key'))
    expect(clock.pendingTimers).toBe(1)
    detector.dispose()
    expect(detector.active).toBe(false)
    expect(clock.pendingTimers).toBe(0)
    clock.advance(5000)
    expect(events.longs).toHaveLength(0)
    expect(events.presses).toHaveLength(4)
  })

  it('rejects non-finite press positions and does not start a gesture', () => {
    const { detector, events, clock } = makeDetector()
    expect(detector.press(INFO(Number.NaN))).toBe(false)
    expect(detector.active).toBe(false)
    expect(clock.pendingTimers).toBe(0)
    expect(events.presses).toHaveLength(0)
  })
})

/* ------------------------------------------------------------------ */
/* Loop state planning (manual IN/OUT, auto 4-beat, RELOOP/EXIT)       */
/* ------------------------------------------------------------------ */

// 120 BPM beat grid with beat 1 at 0.25 s: grid beats at 0.25, 0.75, 1.25, … (0.5 s per beat)
const GRID = { bpm: 120, firstBeat: 0.25 }
const fresh = (): LoopState => defaultDeckState(0).loop
const ctx = (over: Partial<LoopContext> = {}): LoopContext => ({
  grid: GRID,
  bpm: 120,
  duration: 100,
  quantize: true,
  ...over,
})

describe('Manual loop — IN marks only, OUT activates', () => {
  it('short IN records a pending IN (quantized when ON) and never activates an automatic loop', () => {
    const loop = planManualLoopIn(fresh(), 4.1, ctx())
    // 4.1 s is 7.7 beats from firstBeat 0.25 → nearest beat 8 → 4.25 s
    expect(loop.pendingIn).toBeCloseTo(4.25, 10)
    expect(loop.active).toBe(false)
    expect(loop.mode).toBe('manual-in')
    expect(loop.auto).toBe(false)
    expect(isAutoFourBeatLoop(loop)).toBe(false)
    // No invented loop bounds (no 2-beat / 4-beat auto loop was created).
    expect(loop.start).toBe(0)
    expect(loop.end).toBe(0)
  })

  it('short IN with Quantize OFF stores the exact press position', () => {
    const loop = planManualLoopIn(fresh(), 4.137946, ctx({ quantize: false }))
    expect(loop.pendingIn).toBe(4.137946)
    expect(loop.active).toBe(false)
    expect(loop.mode).toBe('manual-in')
  })

  it('OUT closes the manual loop between the pending IN and the current OUT position', () => {
    const pending = planManualLoopIn(fresh(), 4.1, ctx()) // snapped IN = 4.25
    // OUT at 4.95 s is 9.4 beats → snaps to beat 9 → 4.75 s
    const out = planManualLoopOut(pending, 4.95, ctx())
    expect(out.ok).toBe(true)
    if (!out.ok) return
    expect(out.loop.active).toBe(true)
    expect(out.loop.pendingIn).toBeNull()
    expect(out.loop.mode).toBe('manual-out')
    expect(out.loop.auto).toBe(false)
    expect(isAutoFourBeatLoop(out.loop)).toBe(false)
    expect(out.loop.start).toBeCloseTo(4.25, 10)
    expect(out.loop.end).toBeCloseTo(4.75, 10)
    expect(out.loop.beats).toBeCloseTo(1, 10)
  })

  it('OUT with Quantize OFF uses exact IN and OUT positions, with beats derived from the beat grid', () => {
    const pending = planManualLoopIn(fresh(), 4.137946, ctx({ quantize: false }))
    const out = planManualLoopOut(pending, 6.262054, ctx({ quantize: false }))
    expect(out.ok).toBe(true)
    if (!out.ok) return
    expect(out.loop.start).toBe(4.137946)
    expect(out.loop.end).toBe(6.262054)
    expect(out.loop.end - out.loop.start).toBeCloseTo(2.124108, 9)
    expect(out.loop.beats).toBeCloseTo((out.loop.end - out.loop.start) / 0.5, 9)
  })

  it('OUT without a pending IN is rejected; a degenerate OUT is rejected and leaves the pending state usable', () => {
    expect(planManualLoopOut(fresh(), 5, ctx())).toEqual({ ok: false, reason: 'no-in' })
    const pending = planManualLoopIn(fresh(), 4.1, ctx()) // pending 4.25
    // 4.26 snaps to 4.25 and is also only 0.01 s from the pending IN → too short
    expect(planManualLoopOut(pending, 4.26, ctx())).toEqual({ ok: false, reason: 'too-short' })
    expect(pending.pendingIn).toBeCloseTo(4.25, 10)
  })

  it('when Quantize would collapse IN and OUT onto the same beat, OUT falls back to the exact position so a short manual loop is still created', () => {
    const pending = planManualLoopIn(fresh(), 4.1, ctx()) // pending 4.25
    // 4.3 snaps to 4.25 with Quantize ON (too short), but the exact OUT position gives a valid 0.05 s loop.
    // (4.3 is 8.1 beats → nearest grid line is beat 8 = 4.25 s.)
    const out = planManualLoopOut(pending, 4.3, ctx())
    expect(out.ok).toBe(true)
    if (!out.ok) return
    expect(out.loop.active).toBe(true)
    expect(out.loop.start).toBeCloseTo(4.25, 10)
    expect(out.loop.end).toBeCloseTo(4.3, 10)
    expect(out.loop.beats).toBeCloseTo(0.1, 10)
    expect(out.loop.auto).toBe(false)
    expect(out.loop.mode).toBe('manual-out')
  })

  it('OUT pressed behind the pending IN still creates a valid manual loop (swapped bounds)', () => {
    const pending = planManualLoopIn(fresh(), 4.1, ctx({ quantize: false })) // 4.1
    const out = planManualLoopOut(pending, 2.6, ctx({ quantize: false }))
    expect(out.ok).toBe(true)
    if (!out.ok) return
    expect(out.loop.start).toBeCloseTo(2.6, 10)
    expect(out.loop.end).toBeCloseTo(4.1, 10)
    expect(out.loop.active).toBe(true)
  })
})

describe('Automatic 4-beat loop', () => {
  it('is exactly four beats at the deck beat-grid BPM (never two beats, never a fixed 2 s)', () => {
    expect(loopBeatDuration(ctx())).toBe(0.5)
    expect(loopBeatsToSeconds(4, ctx())).toBe(2)

    // 128 BPM grid: 4 beats = 1.875 s, even though the deck's BPM fallback/nominal context might differ.
    const c128 = ctx({ grid: { bpm: 128, firstBeat: 0 }, bpm: 128 })
    const a = planAutoLoop(fresh(), 10, 4, c128)
    expect(a.active).toBe(true)
    expect(a.mode).toBe('auto')
    expect(a.auto).toBe(true)
    expect(a.beats).toBe(4)
    expect(isAutoFourBeatLoop(a)).toBe(true)
    expect(a.end - a.start).toBeCloseTo(4 * (60 / 128), 10) // 1.875 s
    expect(a.end - a.start).not.toBeCloseTo(2 * (60 / 128), 3) // not a 2-beat loop
    expect(a.end - a.start).not.toBeCloseTo(2, 1) // not an arbitrary fixed 2 s

    // 140 BPM grid: 4 beats = 1.714285… s
    const c140 = ctx({ grid: { bpm: 140, firstBeat: 0 }, bpm: 140 })
    const b = planAutoLoop(fresh(), 5, 4, c140)
    expect(b.end - b.start).toBeCloseTo(4 * (60 / 140), 10)
    expect(b.beats).toBe(4)
  })

  it('uses the beat-grid BPM even when the deck BPM fallback differs (pitch/tempo changes never change track-time length)', () => {
    const grid = { bpm: 124, firstBeat: 0 }
    const loop = planAutoLoop(fresh(), 8, 4, ctx({ grid, bpm: 136.4, quantize: false }))
    expect(loop.end - loop.start).toBeCloseTo(4 * (60 / 124), 10)
    // Beat-grid positions are track-time; tempo changes only change playback rate inside the worklet.
  })

  it('falls back to the deck BPM when no beat grid is available', () => {
    const loop = planAutoLoop(fresh(), 2, 4, ctx({ grid: null, bpm: 100, quantize: false }))
    expect(loop.end - loop.start).toBeCloseTo(4 * 0.6, 10)
    expect(loop.start).toBe(2)
  })

  it('starts from the captured press position: Quantize ON aligns to the grid, OFF respects the exact position', () => {
    // Quantize ON: 4.1 s → nearest grid line 4.25 s, exactly 2 s long at 120 BPM
    const on = planAutoLoop(fresh(), 4.1, 4, ctx())
    expect(on.start).toBeCloseTo(4.25, 10)
    expect(on.end).toBeCloseTo(6.25, 10)
    expect(on.end - on.start).toBeCloseTo(2, 10)

    // Quantize OFF: exact press position 4.137946 s, still exactly 4 beats long
    const off = planAutoLoop(fresh(), 4.137946, 4, ctx({ quantize: false }))
    expect(off.start).toBe(4.137946)
    expect(off.end - off.start).toBeCloseTo(2, 10)
    expect(off.end).toBeCloseTo(6.137946, 10)
  })

  it('starts from the position captured at initial press (not a later release position)', () => {
    const capturedAtPress = 3.37
    const releasePositionIgnored = 6.5
    const loop = planAutoLoop(fresh(), capturedAtPress, 4, ctx({ quantize: false }))
    expect(loop.start).toBe(capturedAtPress)
    expect(loop.end).toBeCloseTo(capturedAtPress + 2, 10)
    expect(loop.start).not.toBe(releasePositionIgnored)
  })

  it('clears any pending manual IN / conflicting manual state and replaces an active loop in place', () => {
    const pending = planManualLoopIn(fresh(), 4.1, ctx({ quantize: false }))
    expect(pending.pendingIn).toBe(4.1)
    const auto = planAutoLoop(pending, 4.1, 4, ctx())
    expect(auto.pendingIn).toBeNull()
    expect(auto.active).toBe(true)
    expect(auto.mode).toBe('auto')
    expect(auto.auto).toBe(true)

    const manualActive = planManualLoopIn(fresh(), 1, ctx({ quantize: false }))
    const manual = planManualLoopOut(manualActive, 3, ctx({ quantize: false }))
    expect(manual.ok).toBe(true)
    if (!manual.ok) return
    const replaced = planAutoLoop(manual.loop, 5, 4, ctx({ quantize: false }))
    expect(replaced.active).toBe(true)
    expect(replaced.mode).toBe('auto')
    expect(replaced.auto).toBe(true)
    expect(replaced.start).toBe(5)
    expect(replaced.end).toBeCloseTo(7, 10)
  })

  it('keeps the 4-beat length at the end of the track by shifting the window inside the duration', () => {
    const loop = planAutoLoop(fresh(), 9.2, 4, ctx({ quantize: false, duration: 10 }))
    expect(loop.start).toBeCloseTo(8, 10)
    expect(loop.end).toBeCloseTo(10, 10)
    expect(loop.end - loop.start).toBeCloseTo(2, 10)
  })
})

describe('RELOOP / EXIT and loop editing', () => {
  it('EXIT deactivates playback loop state without discarding the stored bounds and stops auto identity while inactive', () => {
    const auto = planAutoLoop(fresh(), 5, 4, ctx({ quantize: false }))
    const exited = planExitLoop(auto)
    expect(exited.active).toBe(false)
    expect(exited.mode).toBe('none')
    expect(exited.pendingIn).toBeNull()
    expect(exited.start).toBe(auto.start)
    expect(exited.end).toBe(auto.end)
    expect(exited.auto).toBe(true) // remembered for RELOOP visual identity
    expect(isAutoFourBeatLoop(exited)).toBe(false) // no blinking when not active
  })

  it('RELOOP reactivates the previously defined loop and preserves auto vs manual identity', () => {
    const auto = planAutoLoop(fresh(), 5, 4, ctx({ quantize: false }))
    const autoRe = planReloop(planExitLoop(auto))
    expect(autoRe).not.toBeNull()
    expect(autoRe!.active).toBe(true)
    expect(autoRe!.mode).toBe('auto')
    expect(autoRe!.auto).toBe(true)
    expect(autoRe!.start).toBe(auto.start)
    expect(autoRe!.end).toBe(auto.end)
    expect(isAutoFourBeatLoop(autoRe!)).toBe(true)

    const pending = planManualLoopIn(fresh(), 2, ctx({ quantize: false }))
    const out = planManualLoopOut(pending, 4.5, ctx({ quantize: false }))
    expect(out.ok).toBe(true)
    if (!out.ok) return
    const manualRe = planReloop(planExitLoop(out.loop))
    expect(manualRe).not.toBeNull()
    expect(manualRe!.active).toBe(true)
    expect(manualRe!.mode).toBe('manual-out')
    expect(manualRe!.auto).toBe(false)
    expect(manualRe!.start).toBe(out.loop.start)
    expect(manualRe!.end).toBe(out.loop.end)
    expect(isAutoFourBeatLoop(manualRe!)).toBe(false)
  })

  it('RELOOP with no previously defined loop is a no-op; with pending IN it clears the pending manual state', () => {
    expect(planReloop(fresh())).toBeNull()
    const pending = planManualLoopIn(fresh(), 4.1, ctx())
    expect(planReloop(pending)).toBeNull()
    const storedPending: LoopState = { ...fresh(), start: 5, end: 6, beats: 2, pendingIn: 2, mode: 'manual-in' }
    const restored = planReloop(storedPending)
    expect(restored).not.toBeNull()
    expect(restored!.active).toBe(true)
    expect(restored!.pendingIn).toBeNull()
    expect(restored!.start).toBe(5)
    expect(restored!.end).toBe(6)
  })

  it('resizing / editing a loop uses grid beats and clears automatic-loop identity (no false auto blink)', () => {
    const auto = planAutoLoop(fresh(), 5, 4, ctx({ quantize: false }))
    const doubled = planResizeLoop(auto, 8, ctx())
    expect(doubled).not.toBeNull()
    expect(doubled!.beats).toBe(8)
    expect(doubled!.end - doubled!.start).toBeCloseTo(4, 10)
    expect(doubled!.auto).toBe(false)
    expect(doubled!.mode).toBe('manual-out')
    expect(isAutoFourBeatLoop(doubled!)).toBe(false)

    const adjusted = planAdjustLoopEnd(auto, 0.5, ctx())
    expect(adjusted).not.toBeNull()
    expect(adjusted!.end - adjusted!.start).toBeCloseTo(2.5, 10)
    expect(adjusted!.beats).toBeCloseTo(5, 10)
    expect(adjusted!.auto).toBe(false)
    expect(isAutoFourBeatLoop(adjusted!)).toBe(false)
  })

  it('planners never mutate the input loop state (decks stay independent)', () => {
    const deckA = fresh()
    const deckB = fresh()
    Object.freeze(deckA)
    Object.freeze(deckB)
    const autoA = planAutoLoop(deckA, 5, 4, ctx({ quantize: false }))
    const pendingB = planManualLoopIn(deckB, 9.1, ctx())
    expect(deckA.active).toBe(false)
    expect(deckA.pendingIn).toBeNull()
    expect(deckB.active).toBe(false)
    expect(deckB.pendingIn).toBeNull()
    expect(autoA.active).toBe(true)
    expect(pendingB.active).toBe(false)
    expect(pendingB.pendingIn).not.toBeNull()
  })

  it('spy sanity: hold duration constant is exported and configurable', () => {
    const clock = new FakeClock()
    const long = vi.fn()
    const detector = new LoopInGestureDetector({
      holdDurationMs: 500,
      now: clock.nowFn,
      setTimer: clock.setTimer,
      clearTimer: clock.clearTimer,
      onLongPress: long,
    })
    detector.press(INFO(1))
    clock.advance(500)
    expect(long).toHaveBeenCalledTimes(1)
  })
})

/* ------------------------------------------------------------------ */
/* Hardware MIDI IN/4 BEAT routing (note 16 + long-press alias 20)     */
/* ------------------------------------------------------------------ */

describe('MIDI IN/4 BEAT button router — shared short/long press gesture', () => {
  function makeRouter() {
    const clock = new FakeClock()
    const short = vi.fn()
    const long = vi.fn()
    const end = vi.fn()
    const positions: Record<number, number | null> = { 0: 3.5, 1: 12.25, 2: 0, 3: 30 }
    const router = new MidiLoopInRouter({
      holdDurationMs: AUTO_LOOP_HOLD_DURATION_MS,
      now: clock.nowFn,
      setTimer: clock.setTimer,
      clearTimer: clock.clearTimer,
      capturePosition: (deck) => positions[deck] ?? null,
      onShortPress: (deck, position) => short(deck, position),
      onLongPress: (deck, position) => long(deck, position),
      onGestureEnd: (reason, deck, position) => end(reason, deck, position),
    })
    return { clock, short, long, end, router, positions }
  }

  it('short MIDI press/release commits only the captured manual IN position once; duplicate press events are ignored', () => {
    const { clock, short, long, end, router } = makeRouter()
    expect(router.press(0)).toBe(true)
    expect(router.press(0)).toBe(false) // repeated note-on while held
    expect(router.isActive(0)).toBe(true)
    // Moving the playhead before release must not change the captured press position.
    clock.advance(120)
    router.release(0)
    router.release(0) // duplicate note-off
    expect(short).toHaveBeenCalledTimes(1)
    expect(short).toHaveBeenCalledWith(0, 3.5)
    expect(long).not.toHaveBeenCalled()
    expect(end).toHaveBeenCalledWith('short', 0, 3.5)
    expect(clock.pendingTimers).toBe(0)
    clock.advance(5000)
    expect(short).toHaveBeenCalledTimes(1)
    expect(long).not.toHaveBeenCalled()
  })

  it('holding the MIDI IN button for 3 s fires the automatic 4-beat loop once; release afterwards does not create a short press', () => {
    const { clock, short, long, router } = makeRouter()
    expect(router.press(0)).toBe(true)
    clock.advance(2999)
    expect(long).not.toHaveBeenCalled()
    clock.advance(1)
    expect(long).toHaveBeenCalledTimes(1)
    expect(long).toHaveBeenCalledWith(0, 3.5)
    expect(router.isActive(0)).toBe(true)
    clock.advance(8000) // held well past 3 s: never retriggers
    expect(long).toHaveBeenCalledTimes(1)
    expect(clock.pendingTimers).toBe(0)
    router.release(0)
    expect(short).not.toHaveBeenCalled()
    clock.advance(5000)
    expect(short).not.toHaveBeenCalled()
    expect(long).toHaveBeenCalledTimes(1)
  })

  it('a firmware note-20 hold alias keeps the note-16 gesture alive across an early note-16 release and fires long once at 3 s', () => {
    const { clock, short, long, router } = makeRouter()
    expect(router.press(0)).toBe(true)
    clock.advance(1800)
    router.holdAliasPress(0)
    clock.advance(400) // t = 2200 ms: note 16 released, note 20 still held
    router.release(0)
    expect(router.isActive(0)).toBe(true)
    expect(short).not.toHaveBeenCalled()
    expect(long).not.toHaveBeenCalled()
    clock.advance(800) // t = 3000 ms from the original note-16 press
    expect(long).toHaveBeenCalledTimes(1)
    expect(long).toHaveBeenCalledWith(0, 3.5)
    router.holdAliasRelease(0)
    expect(short).not.toHaveBeenCalled()
    clock.advance(5000)
    expect(long).toHaveBeenCalledTimes(1)
    // The alias alone never starts a gesture or commits a manual IN.
    router.holdAliasPress(1)
    expect(router.isActive(1)).toBe(false)
    router.holdAliasRelease(1)
    clock.advance(4000)
    expect(short).not.toHaveBeenCalled()
    expect(long).toHaveBeenCalledTimes(1)
  })

  it('releasing both the primary and alias before 3 s yields one short press; cancel/dispose leave no timers; decks stay independent', () => {
    const { clock, short, long, router } = makeRouter()
    expect(router.press(0)).toBe(true)
    expect(router.press(1)).toBe(true)
    clock.advance(600)
    router.holdAliasPress(0)
    router.release(0)
    clock.advance(300) // t = 900 ms
    router.holdAliasRelease(0)
    expect(short).toHaveBeenCalledTimes(1)
    expect(short).toHaveBeenCalledWith(0, 3.5)
    expect(long).not.toHaveBeenCalled()
    expect(router.isActive(1)).toBe(true) // deck 1 still held
    router.cancel(1)
    expect(router.isActive(1)).toBe(false)
    clock.advance(5000)
    expect(short).toHaveBeenCalledTimes(1)
    expect(long).not.toHaveBeenCalled()
    expect(clock.pendingTimers).toBe(0)
    // Missing position (deck not loaded) is rejected; dispose clears a pending gesture.
    const saved = makeRouter()
    saved.positions[2] = null
    expect(saved.router.press(2)).toBe(false)
    expect(saved.router.isActive(2)).toBe(false)
    expect(saved.router.press(0)).toBe(true)
    expect(saved.clock.pendingTimers).toBe(1)
    saved.router.dispose()
    expect(saved.router.isActive(0)).toBe(false)
    expect(saved.clock.pendingTimers).toBe(0)
    saved.clock.advance(5000)
    expect(saved.short).not.toHaveBeenCalled()
    expect(saved.long).not.toHaveBeenCalled()
  })
})
