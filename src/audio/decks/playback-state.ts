/**
 * Deck transport / CUE / HOT CUE state machine (pure, audio-thread independent).
 *
 * Behaviour implemented (Rekordbox / Serato / djay style):
 *
 *  CUE (main cue — completely independent from the 8 hot cues)
 *   - The main cue is the DJ-selected playback starting point, stored on its own variable.
 *   - during playback                 : pauses playback and returns immediately to the main cue;
 *                                      releasing the button afterwards does nothing.
 *   - paused/stopped somewhere else   : sets & saves the current position as the new main cue
 *                                      (quantized per Quantize setting) and previews playback from
 *                                      it while CUE is held; release pauses at the main cue.
 *   - paused/stopped at the main cue  : hold-preview from the main cue (cue unchanged).
 *   - paused/stopped after a HOT CUE  : a triggered hot cue sets `fromHotCue`; the next CUE press
 *                                      ALWAYS returns to (previews from) the original main cue and
 *                                      never overwrites it with the hot-cue position.
 *   - ended                           : previews from the saved main cue (never overwritten by the end).
 *   - release of a CUE hold preview   : pauses playback at the main cue.
 *   - PLAY while holding CUE          : latches normal playback from the current position;
 *                                      the later CUE release is a no-op.
 *   - SET CUE / Shift+C / back-to-start are explicit main-cue selections and never touch hot cues.
 *
 *  HOT CUES (8 independent pads A–H — separate positions, independent logic)
 *   - empty pad                       : saves the current position (quantized per Quantize setting).
 *   - assigned pad, playing           : jumps instantly to the hot cue and keeps playing
 *                                      (momentary slip jump while SLIP mode is active).
 *   - assigned pad, paused/stopped    : jumps to the hot cue and starts playback; release does nothing.
 *   - creating / triggering / deleting a hot cue never reads, writes or resets the main cue.
 *   - using or modifying the main CUE never touches any hot cue.
 *
 *  PLAY / PAUSE
 *   - paused → PLAY resumes from the paused position (never jumps to the cue).
 *   - stopped at cue → PLAY starts from the parked cue; ended → PLAY restarts from the cue.
 *   - PAUSE stops at the current position and clears any hold preview.
 *
 * Cue points and loops are independent: nothing in this module touches loop state or emits
 * loop commands.
 */

export type TransportMode = 'stopped' | 'playing' | 'paused'

export interface TransportFlags {
  mode: TransportMode
  /** CUE button is held and playback is a temporary preview from the selected cue. */
  cueHeld: boolean
  /** Playback is currently running only because CUE is held. */
  cuePreview: boolean
  /** Hot-cue pad currently held as a momentary slip jump (-1 = none). */
  hotCueSlipPad: number
  /** Playback reached the end of the track. */
  ended: boolean
  /**
   * A hot cue was triggered since the main cue was last explicitly set or CUE returned to it.
   * While true, a paused/stopped CUE press returns to the original main cue instead of overwriting it.
   * Cleared by the CUE press itself, explicit SET CUE / back-to-start and track load.
   */
  fromHotCue: boolean
}

export type EngineCommand =
  | { type: 'play' }
  | { type: 'pause' }
  | { type: 'seek'; position: number }
  | { type: 'slipJump'; position: number }
  | { type: 'slipRelease' }

export interface UiPatch {
  playing?: boolean
  paused?: boolean
  ended?: boolean
  cuePressed?: boolean
  cuePoint?: number
}

export interface TransportPlan {
  /** False when the input was a no-op (flags are returned unchanged). */
  changed: boolean
  flags: TransportFlags
  commands: EngineCommand[]
  ui: UiPatch
  /** True when the deck starts normal (latched) playback and should be logged to history. */
  startedPlayback?: boolean
  /** True when a running CUE hold preview was turned into normal playback by pressing PLAY. */
  latched?: boolean
  /** Hot cue that must be created (empty pad pressed). */
  createHotCue?: { pad: number; position: number }
  /** True when the main cue point was (re)placed by this command and must be persisted. */
  cueSaved?: boolean
}

export interface PlayContext {
  /** Exact current playhead position in seconds. */
  position: number
  duration: number
  cuePoint: number
}

/** Default tolerance (seconds) for "the playhead is already at the cue". */
export const CUE_AT_TOLERANCE = 0.04

export function createTransportFlags(): TransportFlags {
  return {
    mode: 'stopped',
    cueHeld: false,
    cuePreview: false,
    hotCueSlipPad: -1,
    ended: false,
    fromHotCue: false,
  }
}

/** A momentary CUE hold preview is active. */
export function isPreviewHold(f: TransportFlags): boolean {
  return f.cueHeld && f.cuePreview
}

export function clearHolds(f: TransportFlags): TransportFlags {
  return {
    ...f,
    cueHeld: false,
    cuePreview: false,
    hotCueSlipPad: -1,
  }
}

function noop(flags: TransportFlags, ui: UiPatch = {}): TransportPlan {
  return { changed: false, flags, commands: [], ui }
}

/* ------------------------------------------------------------------ */
/* Play / Pause                                                        */
/* ------------------------------------------------------------------ */

/**
 * User pressed PLAY.
 *  - normal playing          : no-op
 *  - CUE hold preview active : latch into normal playback (no seek, keep playing); the later
 *                              CUE release becomes a no-op
 *  - paused                  : resume immediately from the current position (never jumps to cue)
 *  - stopped                 : start from the parked position (which CUE/load park at the cue)
 *  - ended / within 50 ms of the end : restart from the saved cue point
 */
export function planPlay(flags: TransportFlags, ctx: PlayContext): TransportPlan {
  if (flags.mode === 'playing') {
    if (isPreviewHold(flags)) {
      const next: TransportFlags = { ...clearHolds(flags), mode: 'playing', ended: false, fromHotCue: false }
      return {
        changed: true,
        flags: next,
        commands: [],
        ui: { playing: true, paused: false, ended: false, cuePressed: false },
        startedPlayback: true,
        latched: true,
      }
    }
    return noop(flags)
  }

  const nearEnd = ctx.duration > 0 && ctx.position >= ctx.duration - 0.05
  const restartFromCue = flags.ended || nearEnd
  const commands: EngineCommand[] = []
  if (restartFromCue) commands.push({ type: 'seek', position: Math.max(0, ctx.cuePoint) })
  commands.push({ type: 'play' })
  const next: TransportFlags = { ...clearHolds(flags), mode: 'playing', ended: false }
  return {
    changed: true,
    flags: next,
    commands,
    ui: { playing: true, paused: false, ended: false, cuePressed: false },
    startedPlayback: true,
  }
}

/**
 * User pressed PAUSE. Playback stops at the exact current position and any active CUE hold
 * preview is cancelled so a later CUE release cannot rewind or resume playback.
 */
export function planPause(flags: TransportFlags): TransportPlan {
  if (flags.mode !== 'playing') {
    const hadHolds = flags.cueHeld || flags.cuePreview || flags.hotCueSlipPad >= 0
    return { changed: hadHolds, flags: hadHolds ? clearHolds(flags) : flags, commands: [], ui: { cuePressed: false } }
  }
  const next: TransportFlags = { ...clearHolds(flags), mode: 'paused', ended: false }
  return {
    changed: true,
    flags: next,
    commands: [{ type: 'pause' }],
    ui: { playing: false, paused: true, ended: false, cuePressed: false },
  }
}

/* ------------------------------------------------------------------ */
/* CUE button                                                          */
/* ------------------------------------------------------------------ */

export interface CueDownContext {
  /** Exact current playhead position in seconds. */
  position: number
  /** Currently stored main cue point (separate from every hot cue position). */
  cuePoint: number
  /** Snaps a candidate cue placement (Quantize ON → nearest beat, OFF → identity). */
  snap: (position: number) => number
  /** "Already at the cue" tolerance in seconds. */
  atCueTolerance?: number
  /**
   * True when the paused playhead sits on (or very near) the hot cue that was just triggered.
   * In that case CUE honours the original main cue instead of overwriting it; everywhere else a
   * paused CUE press sets and saves the current position as the new main cue.
   */
  atHotCue?: boolean
}

/**
 * CUE pressed.
 *  - during normal playback (or a slip jump): pause playback and seek to the main cue;
 *    releasing the button afterwards clears the pressed visual only. Clears `fromHotCue`.
 *  - paused/stopped, not at the main cue and NOT after a hot cue: set & save the current
 *    position (snapped per Quantize) as the new main cue and hold-preview from it.
 *  - paused/stopped at the main cue, or after a hot cue was triggered (`fromHotCue`):
 *    return to the original main cue and hold-preview from it WITHOUT modifying it.
 *  - ended: preview from the saved main cue (the end position never overwrites it).
 * Releasing the button pauses playback at the main cue. Hot cue positions are never read or
 * modified here; `fromHotCue` is cleared by this press (the reference has been honoured).
 */
export function planCueDown(flags: TransportFlags, ctx: CueDownContext): TransportPlan {
  const savedCue = Math.max(0, ctx.cuePoint)
  if (flags.cueHeld) return noop(flags, { cuePressed: true })

  // While playing (normal playback or a slip jump): pause playback and return to the main cue.
  if (flags.mode === 'playing' && !isPreviewHold(flags)) {
    const next: TransportFlags = { ...clearHolds(flags), mode: 'paused', ended: false, fromHotCue: false }
    return {
      changed: true,
      flags: next,
      commands: [{ type: 'pause' }, { type: 'seek', position: savedCue }],
      ui: { playing: false, paused: true, ended: false, cuePressed: true },
    }
  }

  // Paused / stopped / ended.
  const tolerance = ctx.atCueTolerance ?? CUE_AT_TOLERANCE
  const atCue = Math.abs(ctx.position - savedCue) <= tolerance
  // Paused/stopped CUE normally sets & saves the current position as the main cue. It keeps the
  // existing reference instead when already at it, at the end of the track, or when the playhead is
  // sitting on the hot cue that was just triggered (after any hot cue, CUE returns to the main cue).
  const keepReference = (flags.fromHotCue && !!ctx.atHotCue) || atCue || flags.ended
  const target = keepReference ? savedCue : Math.max(0, ctx.snap(ctx.position))
  const next: TransportFlags = {
    ...clearHolds(flags),
    mode: 'playing',
    ended: false,
    cueHeld: true,
    cuePreview: true,
    fromHotCue: false,
  }
  const ui: UiPatch = { playing: true, paused: false, ended: false, cuePressed: true }
  const plan: TransportPlan = {
    changed: true,
    flags: next,
    commands: [{ type: 'seek', position: target }, { type: 'play' }],
    ui,
  }
  if (!keepReference) {
    ui.cuePoint = target
    plan.cueSaved = true
  }
  return plan
}

/**
 * CUE released. Only pauses playback at the main cue while the CUE hold preview is still active.
 * If PLAY latched playback in the meantime (cueHeld cleared), this only clears the pressed visual.
 */
export function planCueUp(flags: TransportFlags, ctx: { cuePoint: number }): TransportPlan {
  if (!flags.cueHeld) return noop(flags, { cuePressed: false })
  const next: TransportFlags = { ...clearHolds(flags), mode: 'paused', ended: false }
  return {
    changed: true,
    flags: next,
    commands: [{ type: 'pause' }, { type: 'seek', position: Math.max(0, ctx.cuePoint) }],
    ui: { playing: false, paused: true, ended: false, cuePressed: false },
  }
}

/** Explicitly store the main cue position (already quantized by the caller when applicable).
 *  Never changes transport/loop state and never touches any hot cue. */
export function planSetCue(flags: TransportFlags, position: number): TransportPlan {
  const cuePoint = Math.max(0, position)
  return {
    changed: true,
    flags: { ...flags, fromHotCue: false },
    commands: [],
    ui: { cuePoint },
    cueSaved: true,
  }
}

/* ------------------------------------------------------------------ */
/* Hot cues                                                            */
/* ------------------------------------------------------------------ */

export interface HotCueDownContext {
  pad: number
  /** Existing hot cue position, or null if the pad is empty. */
  cuePosition: number | null
  /** Position to store when creating a new hot cue (quantized per Quantize setting). */
  createPosition: number
  /** Target to jump to when the pad is already assigned (quantized trigger when Quantize is on). */
  targetPosition: number
  slipMode: boolean
}

/**
 * HOT CUE pad pressed — completely independent from the main cue.
 *  - empty pad            : save the current position as this hot cue (no transport change)
 *  - assigned, playing    : jump instantly to the hot cue and keep playing (slip jump in SLIP mode)
 *  - assigned, paused/stopped/ended/preview : jump to the hot cue and start/latch playback;
 *                           releasing does nothing. ui.cuePoint is never emitted and the main cue is
 *                           never read or modified.
 */
export function planHotCueDown(flags: TransportFlags, ctx: HotCueDownContext): TransportPlan {
  const pad = ctx.pad
  if (ctx.cuePosition === null) {
    return {
      changed: true,
      flags,
      commands: [],
      ui: {},
      createHotCue: { pad, position: Math.max(0, ctx.createPosition) },
    }
  }
  if (flags.hotCueSlipPad === pad) return noop(flags)

  const target = Math.max(0, ctx.targetPosition)

  // Normal playback (or a slip jump): jump and keep playing.
  if (flags.mode === 'playing' && !isPreviewHold(flags)) {
    if (ctx.slipMode) {
      return {
        changed: true,
        flags: { ...flags, hotCueSlipPad: pad, fromHotCue: true },
        commands: [{ type: 'slipJump', position: target }],
        ui: {},
      }
    }
    return {
      changed: true,
      flags: { ...flags, ended: false, fromHotCue: true },
      commands: [{ type: 'seek', position: target }],
      ui: { cuePressed: false },
    }
  }

  // Paused / stopped / ended, or a CUE hold preview is running: jump and start/latch playback.
  // Triggering a hot cue sets fromHotCue so the next CUE press always returns to the original main cue.
  const wasPreviewPlaying = flags.mode === 'playing'
  const next: TransportFlags = { ...clearHolds(flags), mode: 'playing', ended: false, fromHotCue: true }
  const commands: EngineCommand[] = wasPreviewPlaying
    ? [{ type: 'seek', position: target }]
    : [{ type: 'seek', position: target }, { type: 'play' }]
  return {
    changed: true,
    flags: next,
    commands,
    ui: { playing: true, paused: false, ended: false, cuePressed: false },
    startedPlayback: true,
  }
}

/**
 * HOT CUE pad released.
 * Only a slip-mode momentary jump reacts to release (returns to the virtual playhead).
 * Normal hot cue jumps/start latch playback, so releasing the pad does nothing.
 */
export function planHotCueUp(flags: TransportFlags, ctx: { pad: number }): TransportPlan {
  if (flags.hotCueSlipPad === ctx.pad) {
    return {
      changed: true,
      flags: { ...flags, hotCueSlipPad: -1 },
      commands: [{ type: 'slipRelease' }],
      ui: {},
    }
  }
  return noop(flags)
}

/* ------------------------------------------------------------------ */
/* Seeks, back-to-start, end-of-track, load                            */
/* ------------------------------------------------------------------ */

/** Explicit seek (waveform click, beat jump, loop recall…). Breaks preview holds and any
 *  post-hot-cue reference hold: after manually navigating, a paused CUE places a new main cue. */
export function planSeek(flags: TransportFlags, position: number): TransportPlan {
  const next: TransportFlags = { ...clearHolds(flags), ended: false, fromHotCue: false }
  return {
    changed: true,
    flags: next,
    commands: [{ type: 'seek', position: Math.max(0, position) }],
    ui: { ended: false, cuePressed: false },
  }
}

/** SHIFT + CUE: pause at the start and set the main cue to 0 (hot cues are untouched). */
export function planBackToStart(flags: TransportFlags): TransportPlan {
  const next: TransportFlags = { ...clearHolds(flags), mode: 'paused', ended: false, fromHotCue: false }
  return {
    changed: true,
    flags: next,
    commands: [{ type: 'pause' }, { type: 'seek', position: 0 }],
    ui: { playing: false, paused: true, ended: false, cuePressed: false, cuePoint: 0 },
    cueSaved: true,
  }
}

/** Worklet reported end of track. */
export function planEnded(flags: TransportFlags): TransportPlan {
  const next: TransportFlags = { ...clearHolds(flags), mode: 'stopped', ended: true }
  return {
    changed: true,
    flags: next,
    commands: [],
    ui: { playing: false, paused: false, ended: true, cuePressed: false },
  }
}

/** A fresh track (or unload) resets the transport to stopped with no holds. */
export function resetTransportFlags(): TransportFlags {
  return createTransportFlags()
}
