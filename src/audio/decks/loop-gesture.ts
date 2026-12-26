import type { DeckId } from '@/types'

/** A press-and-hold on IN for this long activates the automatic 4-beat loop. */
export const AUTO_LOOP_HOLD_DURATION_MS = 3000

export type LoopInGestureSource = 'pointer' | 'mouse' | 'key' | 'midi'

export interface LoopInGestureInfo {
  deckId: DeckId
  source: LoopInGestureSource
  /** Playback position captured when the press started (never re-read on release). */
  position: number
}

export type LoopInGestureResult = 'short' | 'long' | 'ignored'

export interface LoopInGestureCallbacks {
  /** Fired once when a press starts (for pressed visual feedback). */
  onPressStart?: (info: LoopInGestureInfo) => void
  /** Press released before the hold threshold: commit the manual IN point at the captured position. */
  onShortPress?: (info: LoopInGestureInfo) => void
  /** Hold threshold reached: activate the automatic 4-beat loop from the captured position (once per press). */
  onLongPress?: (info: LoopInGestureInfo) => void
  /** The gesture ended for any reason ('short', 'long' or 'cancel'). */
  onGestureEnd?: (reason: 'short' | 'long' | 'cancel', info: LoopInGestureInfo) => void
}

export interface LoopInGestureOptions extends LoopInGestureCallbacks {
  holdDurationMs?: number
  now?: () => number
  setTimer?: (callback: () => void, ms: number) => unknown
  clearTimer?: (handle: unknown) => void
}

const defaultNow = (): number =>
  typeof performance !== 'undefined' ? performance.now() : Date.now()

/**
 * Pure short-press / long-press detector for the IN button.
 *
 * It owns no deck or audio state: it only measures the press duration, captures the
 * press position once and reports short vs long press exactly once. A long press keeps
 * the gesture "active" until release so the release (or a late pointerup/click) can
 * never be interpreted as a second short press; cancellation clears the timer without
 * emitting any action.
 */
export class LoopInGestureDetector {
  readonly holdDurationMs: number
  private readonly now: () => number
  private readonly setTimer: (callback: () => void, ms: number) => unknown
  private readonly clearTimer: (handle: unknown) => void
  private readonly callbacks: LoopInGestureCallbacks

  private current: LoopInGestureInfo | null = null
  private startedAt = 0
  private longTriggered = false
  private timer: unknown = null

  constructor(options: LoopInGestureOptions = {}) {
    this.holdDurationMs = Math.max(0, options.holdDurationMs ?? AUTO_LOOP_HOLD_DURATION_MS)
    this.now = options.now ?? defaultNow
    this.setTimer = options.setTimer ?? ((fn, ms) => setTimeout(fn, ms))
    this.clearTimer = options.clearTimer ?? ((handle) => clearTimeout(handle as ReturnType<typeof setTimeout>))
    this.callbacks = options
  }

  get active(): boolean {
    return this.current !== null
  }

  get triggered(): boolean {
    return this.longTriggered
  }

  get info(): LoopInGestureInfo | null {
    return this.current
  }

  /** Start measuring a press. Returns false when a gesture is already in progress. */
  press(info: LoopInGestureInfo): boolean {
    if (this.current !== null) return false
    if (!Number.isFinite(info.position)) return false
    this.current = { ...info }
    this.startedAt = this.now()
    this.longTriggered = false
    this.callbacks.onPressStart?.(this.current)
    this.timer = this.setTimer(() => {
      this.timer = null
      this.triggerLong()
    }, this.holdDurationMs)
    return true
  }

  /**
   * Release a press.
   *  - while pressed before the threshold: short press at the captured press position;
   *  - at/after the threshold (even if the timer callback has not run yet): long press once;
   *  - after the long press already fired: no-op ('long', never a second activation);
   *  - no active gesture / different deck: ignored.
   */
  release(deckId?: DeckId): LoopInGestureResult {
    const info = this.current
    if (!info) return 'ignored'
    if (deckId !== undefined && info.deckId !== deckId) return 'ignored'
    this.current = null
    this.clearPendingTimer()
    if (this.longTriggered) {
      this.longTriggered = false
      this.callbacks.onGestureEnd?.('long', info)
      return 'long'
    }
    const elapsed = this.now() - this.startedAt
    if (elapsed >= this.holdDurationMs) {
      // Released right at (or just after) the boundary before the timer callback ran:
      // classify consistently as a long press, exactly once.
      this.longTriggered = true
      this.callbacks.onLongPress?.(info)
      this.longTriggered = false
      this.callbacks.onGestureEnd?.('long', info)
      return 'long'
    }
    this.callbacks.onShortPress?.(info)
    this.callbacks.onGestureEnd?.('short', info)
    return 'short'
  }

  /** Cancel the gesture (pointercancel, lost capture, blur, deck switch, unmount): no action is emitted. */
  cancel(deckId?: DeckId): boolean {
    const info = this.current
    if (!info) return false
    if (deckId !== undefined && info.deckId !== deckId) return false
    this.current = null
    this.longTriggered = false
    this.clearPendingTimer()
    this.callbacks.onGestureEnd?.('cancel', info)
    return true
  }

  dispose(): void {
    this.cancel()
  }

  private clearPendingTimer(): void {
    if (this.timer !== null) {
      this.clearTimer(this.timer)
      this.timer = null
    }
  }

  private triggerLong(): void {
    const info = this.current
    if (!info || this.longTriggered) return
    // Trigger only once per press; keep `current` until release so later release/click are no-ops.
    this.longTriggered = true
    this.callbacks.onLongPress?.(info)
  }
}

export interface MidiLoopInRouterOptions {
  /** Read the current logical playhead at the moment of the press; null when the deck cannot be used. */
  capturePosition: (deckId: DeckId) => number | null
  onShortPress: (deckId: DeckId, position: number) => void
  onLongPress: (deckId: DeckId, position: number) => void
  onGestureEnd?: (reason: 'short' | 'long' | 'cancel', deckId: DeckId, position: number) => void
  holdDurationMs?: number
  now?: () => number
  setTimer?: (callback: () => void, ms: number) => unknown
  clearTimer?: (handle: unknown) => void
}

const isDeckId = (value: number): value is DeckId =>
  value === 0 || value === 1 || value === 2 || value === 3

/**
 * Routes the hardware IN/4 BEAT button (MIDI note 16 press/release) through the same
 * short-press / 3-second-hold detector as the on-screen IN button.
 *
 * Some controller firmware reports a hardware long press as a separate note (note 20).
 * When that alias arrives while note 16 is held it keeps the gesture alive until both
 * notes are released, so the firmware's early note-16 release cannot be mistaken for a
 * short press. The alias on its own never commits a manual IN point or triggers a loop.
 * Every deck owns an independent detector; repeated note-on messages while a press is
 * active are ignored, and each press produces at most one short or long action.
 */
export class MidiLoopInRouter {
  private readonly detectors: Array<LoopInGestureDetector | null> = [null, null, null, null]
  private readonly primaryDown = [false, false, false, false]
  private readonly holdAliasDown = [false, false, false, false]
  private readonly options: MidiLoopInRouterOptions

  constructor(options: MidiLoopInRouterOptions) {
    this.options = options
  }

  private detector(deckId: DeckId): LoopInGestureDetector {
    let det = this.detectors[deckId]
    if (!det) {
      const opts = this.options
      det = new LoopInGestureDetector({
        holdDurationMs: opts.holdDurationMs,
        now: opts.now,
        setTimer: opts.setTimer,
        clearTimer: opts.clearTimer,
        onShortPress: (info) => opts.onShortPress(info.deckId, info.position),
        onLongPress: (info) => opts.onLongPress(info.deckId, info.position),
        onGestureEnd: (reason, info) => opts.onGestureEnd?.(reason, info.deckId, info.position),
      })
      this.detectors[deckId] = det
    }
    return det
  }

  isActive(deckId: DeckId): boolean {
    return !!this.detectors[deckId]?.active
  }

  /** Primary IN/4 BEAT press (MIDI note 16 on). Captures the playhead once; duplicate presses are ignored. */
  press(deckId: number): boolean {
    if (!isDeckId(deckId)) return false
    if (this.primaryDown[deckId]) return false
    const position = this.options.capturePosition(deckId)
    if (position === null || !Number.isFinite(position)) return false
    const started = this.detector(deckId).press({ deckId, source: 'midi', position })
    if (started) this.primaryDown[deckId] = true
    return started
  }

  /** Primary IN/4 BEAT release (MIDI note 16 off). Completes the short or long gesture unless a hold alias is still down. */
  release(deckId: number): void {
    if (!isDeckId(deckId)) return
    if (!this.primaryDown[deckId]) return
    this.primaryDown[deckId] = false
    if (this.holdAliasDown[deckId]) return
    this.releaseDetector(deckId)
  }

  /** Firmware long-press alias down (MIDI note 20 on): only meaningful while the primary gesture is active. */
  holdAliasPress(deckId: number): void {
    if (!isDeckId(deckId)) return
    if (!this.isActive(deckId)) return
    this.holdAliasDown[deckId] = true
  }

  /** Firmware long-press alias up (MIDI note 20 off): completes the gesture if the primary note was already released. */
  holdAliasRelease(deckId: number): void {
    if (!isDeckId(deckId)) return
    if (!this.holdAliasDown[deckId]) return
    this.holdAliasDown[deckId] = false
    if (!this.primaryDown[deckId] && this.isActive(deckId)) this.releaseDetector(deckId)
  }

  /** Cancel an in-flight press for a deck (e.g. SHIFT + IN, unload, deck switch): no action is emitted. */
  cancel(deckId: number): void {
    if (!isDeckId(deckId)) return
    this.primaryDown[deckId] = false
    this.holdAliasDown[deckId] = false
    this.detectors[deckId]?.cancel(deckId)
  }

  cancelAll(): void {
    for (const deck of [0, 1, 2, 3] as DeckId[]) this.cancel(deck)
  }

  dispose(): void {
    for (const deck of [0, 1, 2, 3] as DeckId[]) this.cancel(deck)
    for (const det of this.detectors) det?.dispose()
  }

  private releaseDetector(deckId: DeckId): void {
    const det = this.detectors[deckId]
    if (det) det.release(deckId)
  }
}
