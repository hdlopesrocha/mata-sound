import { describe, expect, it } from 'vitest'
import {
  clearHolds,
  createTransportFlags,
  isPreviewHold,
  planBackToStart,
  planCueDown,
  planCueUp,
  planEnded,
  planHotCueDown,
  planHotCueUp,
  planPause,
  planPlay,
  planSeek,
  planSetCue,
  resetTransportFlags,
  type CueDownContext,
  type EngineCommand,
  type HotCueDownContext,
  type TransportFlags,
  type TransportPlan,
} from '@/audio/decks/playback-state'

const types = (plan: TransportPlan) => plan.commands.map((c) => c.type)
const seeks = (plan: TransportPlan) =>
  plan.commands.filter((c): c is Extract<EngineCommand, { type: 'seek' }> => c.type === 'seek')
const playing = (over: Partial<TransportFlags> = {}): TransportFlags => ({ ...createTransportFlags(), mode: 'playing', ...over })
const paused = (over: Partial<TransportFlags> = {}): TransportFlags => ({ ...createTransportFlags(), mode: 'paused', ...over })
const stopped = (over: Partial<TransportFlags> = {}): TransportFlags => ({ ...createTransportFlags(), mode: 'stopped', ...over })

const PLAY_CTX = (position: number, cuePoint: number, duration = 180) => ({ position, duration, cuePoint })
const cueCtx = (
  position: number,
  cuePoint: number,
  snap: (p: number) => number = (p) => p,
  atHotCue = false,
): CueDownContext => ({
  position,
  cuePoint,
  snap,
  atHotCue,
})
const hotCtx = (over: Partial<HotCueDownContext> & { pad: number }): HotCueDownContext => ({
  cuePosition: 7.25,
  createPosition: 0,
  targetPosition: 7.25,
  slipMode: false,
  ...over,
})

describe('Main CUE — DJ-selected reference point, independent of HOT CUES', () => {
  it('paused CUE sets & saves the current position as the main cue and previews while held; release pauses at the new cue', () => {
    // Paused at 42.375 s, old main cue at 8.25 s.
    const down = planCueDown(paused(), cueCtx(42.375, 8.25))
    expect(down.changed).toBe(true)
    expect(down.cueSaved).toBe(true)
    expect(down.ui).toMatchObject({ cuePoint: 42.375, cuePressed: true, playing: true, paused: false, ended: false })
    expect(down.commands).toEqual([
      { type: 'seek', position: 42.375 },
      { type: 'play' },
    ])
    expect(down.flags).toMatchObject({ mode: 'playing', cueHeld: true, cuePreview: true, ended: false, fromHotCue: false })

    // Release: pauses playback at the newly saved main cue.
    const up = planCueUp(down.flags, { cuePoint: 42.375 })
    expect(up.changed).toBe(true)
    expect(up.commands).toEqual([
      { type: 'pause' },
      { type: 'seek', position: 42.375 },
    ])
    expect(up.flags).toMatchObject({ mode: 'paused', cueHeld: false, cuePreview: false })
    expect(up.ui).toMatchObject({ playing: false, paused: true, cuePressed: false })

    // PLAY afterwards starts normally from the saved main cue.
    const play = planPlay(up.flags, PLAY_CTX(42.375, 42.375))
    expect(types(play)).toEqual(['play'])
    expect(play.flags.mode).toBe('playing')
    expect(isPreviewHold(play.flags)).toBe(false)
  })

  it('paused CUE respects Quantize: snapped target with a snap callback, exact when Quantize is OFF', () => {
    const snap = (p: number) => Math.round(p * 4) / 4
    const downOn = planCueDown(paused(), cueCtx(10.13, 0, snap))
    expect(downOn.ui.cuePoint).toBe(10.25)
    expect(downOn.cueSaved).toBe(true)
    expect(seeks(downOn)[0].position).toBe(10.25)

    const downOff = planCueDown(paused(), cueCtx(10.137946, 0, (p) => p))
    expect(downOff.ui.cuePoint).toBe(10.137946)
    expect(seeks(downOff)[0].position).toBe(10.137946)
  })

  it('paused CUE at the saved cue previews from it without rewriting the cue', () => {
    const down = planCueDown(paused(), cueCtx(8.26, 8.25))
    expect(down.cueSaved).toBeUndefined()
    expect(down.ui.cuePoint).toBeUndefined()
    expect(seeks(down)[0].position).toBe(8.25)
    expect(down.flags).toMatchObject({ mode: 'playing', cueHeld: true, cuePreview: true })
    const up = planCueUp(down.flags, { cuePoint: 8.25 })
    expect(types(up)).toEqual(['pause', 'seek'])
    expect(seeks(up)[0].position).toBe(8.25)
  })

  it('during playback CUE pauses playback and returns to the main cue; release does nothing', () => {
    const cue = planCueDown(playing(), cueCtx(61.2, 12.75))
    expect(cue.changed).toBe(true)
    expect(cue.cueSaved).toBeUndefined()
    expect(cue.ui.cuePoint).toBeUndefined()
    expect(cue.commands).toEqual([
      { type: 'pause' },
      { type: 'seek', position: 12.75 },
    ])
    expect(cue.flags).toMatchObject({ mode: 'paused', cueHeld: false, cuePreview: false, ended: false, fromHotCue: false })
    expect(cue.ui).toMatchObject({ playing: false, paused: true, cuePressed: true, ended: false })

    const up = planCueUp(cue.flags, { cuePoint: 12.75 })
    expect(up.changed).toBe(false)
    expect(up.commands).toEqual([])
    expect(up.ui).toEqual({ cuePressed: false })
    expect(up.flags).toBe(cue.flags)
    expect(up.flags.mode).toBe('paused')

    const play = planPlay(up.flags, PLAY_CTX(12.75, 12.75))
    expect(types(play)).toEqual(['play'])
    expect(seeks(play)).toEqual([])
    expect(play.flags.mode).toBe('playing')
  })

  it('CUE during playback after a hot cue jump returns to the main cue (never the hot cue) and pauses', () => {
    const hot = planHotCueDown(playing(), hotCtx({ pad: 4, targetPosition: 11.5 }))
    expect(types(hot)).toEqual(['seek'])
    expect(hot.flags.fromHotCue).toBe(true)
    const cue = planCueDown(hot.flags, cueCtx(11.5, 3.25))
    expect(cue.commands).toEqual([
      { type: 'pause' },
      { type: 'seek', position: 3.25 },
    ])
    expect(cue.flags.mode).toBe('paused')
    expect(cue.ui).toMatchObject({ playing: false, paused: true })
    expect(cue.ui.cuePoint).toBeUndefined()
    expect(cue.cueSaved).toBeUndefined()
  })

  it('PLAY while holding CUE continues normal playback from the current position; release is a no-op', () => {
    const down = planCueDown(stopped(), cueCtx(5.5, 5.5))
    expect(down.flags.cuePreview).toBe(true)
    const latch = planPlay(down.flags, PLAY_CTX(5.72, 5.5))
    expect(latch.changed).toBe(true)
    expect(latch.latched).toBe(true)
    expect(latch.commands).toEqual([]) // no pause, no seek, no restart
    expect(latch.startedPlayback).toBe(true)
    expect(latch.flags).toMatchObject({ mode: 'playing', cueHeld: false, cuePreview: false, fromHotCue: false })
    expect(latch.ui).toMatchObject({ playing: true, paused: false, cuePressed: false })
    expect(isPreviewHold(latch.flags)).toBe(false)

    const release = planCueUp(latch.flags, { cuePoint: 5.5 })
    expect(release.changed).toBe(false)
    expect(release.commands).toEqual([])
    expect(release.flags).toBe(latch.flags)
    expect(release.flags.mode).toBe('playing')
    expect(planPlay(latch.flags, PLAY_CTX(6.4, 5.5)).changed).toBe(false)
  })

  it('Pause during a CUE hold preview cancels the hold; releasing CUE later does nothing', () => {
    const preview = planCueDown(stopped(), cueCtx(5.5, 5.5))
    const pause = planPause(preview.flags)
    expect(types(pause)).toEqual(['pause'])
    expect(pause.flags).toMatchObject({ mode: 'paused', cueHeld: false, cuePreview: false, hotCueSlipPad: -1 })
    expect(pause.ui).toMatchObject({ playing: false, paused: true, cuePressed: false })
    const release = planCueUp(pause.flags, { cuePoint: 5.5 })
    expect(release.changed).toBe(false)
    expect(release.commands).toEqual([])
    const resume = planPlay(release.flags, PLAY_CTX(5.75, 5.5))
    expect(types(resume)).toEqual(['play'])
    expect(seeks(resume)).toEqual([])
  })

  it('CUE on an ended deck previews from the saved main cue and clears ended; the end position never overwrites it', () => {
    const ended = planEnded(playing({ cueHeld: true, cuePreview: true }))
    expect(ended.flags).toMatchObject({ mode: 'stopped', ended: true, cueHeld: false, cuePreview: false })
    const preview = planCueDown(ended.flags, cueCtx(179.99, 12.5))
    expect(types(preview)).toEqual(['seek', 'play'])
    expect(seeks(preview)[0].position).toBe(12.5)
    expect(preview.ui.cuePoint).toBeUndefined()
    expect(preview.cueSaved).toBeUndefined()
    expect(preview.flags).toMatchObject({ mode: 'playing', cuePreview: true, ended: false })
    const up = planCueUp(preview.flags, { cuePoint: 12.5 })
    expect(seeks(up)[0].position).toBe(12.5)
    expect(up.flags).toMatchObject({ mode: 'paused', ended: false })
  })

  it('AFTER A HOT CUE, paused CUE always returns to the ORIGINAL main cue without overwriting it', () => {
    const mainCue = 3.25
    const hotPos = 11.5
    // Trigger a hot cue from paused (starts playback at the hot cue) and then pause at the hot cue.
    const fromPaused = planHotCueDown(paused(), hotCtx({ pad: 2, targetPosition: hotPos }))
    expect(fromPaused.flags).toMatchObject({ mode: 'playing', fromHotCue: true })
    expect(fromPaused.ui.cuePoint).toBeUndefined()
    const pausedAtHot = planPause(fromPaused.flags)
    expect(pausedAtHot.flags).toMatchObject({ mode: 'paused', fromHotCue: true })

    // Paused CUE at the hot-cue position: returns to the original main cue, does NOT save the hot-cue position.
    const cue = planCueDown(pausedAtHot.flags, cueCtx(hotPos, mainCue, (p) => p, true))
    expect(cue.changed).toBe(true)
    expect(cue.cueSaved).toBeUndefined()
    expect(cue.ui.cuePoint).toBeUndefined()
    expect(cue.commands).toEqual([
      { type: 'seek', position: mainCue },
      { type: 'play' },
    ])
    expect(cue.flags).toMatchObject({ mode: 'playing', cueHeld: true, cuePreview: true, fromHotCue: false })
    // Release pauses at the original main cue.
    const up = planCueUp(cue.flags, { cuePoint: mainCue })
    expect(up.commands).toEqual([
      { type: 'pause' },
      { type: 'seek', position: mainCue },
    ])
    expect(up.flags.mode).toBe('paused')

    // After the reference was honoured (fromHotCue cleared), a manual pause elsewhere can select a new cue.
    const laterPaused = paused()
    const newCue = planCueDown(laterPaused, cueCtx(20.13, mainCue, (p) => Math.round(p * 4) / 4))
    expect(newCue.cueSaved).toBe(true)
    expect(newCue.ui.cuePoint).toBe(20.25)
    expect(seeks(newCue)[0].position).toBe(20.25)
  })

  it('after a hot cue, a paused CUE press away from the hot cue still sets & saves a new main cue (classic placement)', () => {
    const mainCue = 3.25
    const fromPaused = planHotCueDown(paused(), hotCtx({ pad: 2, targetPosition: 11.5 }))
    expect(fromPaused.flags.fromHotCue).toBe(true)
    const pausedElsewhere = planPause(fromPaused.flags).flags
    // atHotCue = false: the playhead is not sitting on the hot cue; paused CUE places a new main cue there.
    const cue = planCueDown(pausedElsewhere, cueCtx(20.13, mainCue, (p) => Math.round(p * 4) / 4, false))
    expect(cue.cueSaved).toBe(true)
    expect(cue.ui.cuePoint).toBe(20.25)
    expect(seeks(cue)[0].position).toBe(20.25)
    expect(cue.flags.fromHotCue).toBe(false)
  })

  it('a hot-cue jump while playing sets fromHotCue; paused CUE afterwards still returns to the original main cue', () => {
    const mainCue = 2.5
    const jump = planHotCueDown(playing(), hotCtx({ pad: 0, targetPosition: 9.0 }))
    expect(jump.flags.fromHotCue).toBe(true)
    // User pauses playback at/near the hot cue and presses CUE while paused.
    const pausedAtHot = planPause(jump.flags).flags
    const cue = planCueDown(pausedAtHot, cueCtx(9.2, mainCue, (p) => p, true))
    expect(cue.cueSaved).toBeUndefined()
    expect('cuePoint' in cue.ui).toBe(false)
    expect(cue.commands).toEqual([
      { type: 'seek', position: mainCue },
      { type: 'play' },
    ])
    expect(cue.flags.fromHotCue).toBe(false)
  })

  it('creating an empty hot cue does NOT mark fromHotCue: paused CUE still sets the main cue normally', () => {
    const create = planHotCueDown(paused(), hotCtx({ pad: 4, cuePosition: null, createPosition: 8.125 }))
    expect(create.createHotCue).toEqual({ pad: 4, position: 8.125 })
    expect(create.flags.fromHotCue).toBe(false)
    // Next paused CUE press at another position sets the main cue.
    const cue = planCueDown(create.flags, cueCtx(12.04, 3.0, (p) => Math.round(p * 4) / 4))
    expect(cue.cueSaved).toBe(true)
    expect(cue.ui.cuePoint).toBe(12.0)
  })

  it('explicit SET CUE and back-to-start clear fromHotCue; SET CUE never touches transport', () => {
    const hotUsed = planHotCueDown(playing(), hotCtx({ pad: 1, targetPosition: 9.0 })).flags
    expect(hotUsed.fromHotCue).toBe(true)
    const set = planSetCue(hotUsed, 22.375)
    expect(set.flags.fromHotCue).toBe(false)
    expect(set.flags.mode).toBe('playing')
    expect(set.commands).toEqual([])
    expect(set.ui.cuePoint).toBe(22.375)
    expect(set.cueSaved).toBe(true)
    // Next CUE press returns to the new main cue.
    const cue = planCueDown(set.flags, cueCtx(30, 22.375))
    expect(seeks(cue)[0].position).toBe(22.375)
    expect(cue.ui.cuePoint).toBeUndefined()

    const back = planBackToStart(hotUsed)
    expect(back.flags).toMatchObject({ mode: 'paused', fromHotCue: false })
    expect(back.ui.cuePoint).toBe(0)
    expect(back.cueSaved).toBe(true)
    // Explicit back-to-start sets the main cue to 0; hot cue positions are not part of the plan.
    expect('hotCues' in back).toBe(false)
  })
})

describe('PLAY / PAUSE transport', () => {
  it('stopped → PLAY starts immediately from the parked position', () => {
    const play = planPlay(stopped(), PLAY_CTX(8.25, 8.25))
    expect(types(play)).toEqual(['play'])
    expect(seeks(play)).toEqual([])
    expect(play.flags).toMatchObject({ mode: 'playing', ended: false, cueHeld: false, cuePreview: false })
    expect(play.ui).toMatchObject({ playing: true, paused: false, ended: false })
    expect(play.startedPlayback).toBe(true)
    expect(play.latched).toBeUndefined()
  })

  it('Play → Pause → Play resumes from the paused position (never jumps back to the cue)', () => {
    const pause = planPause(playing())
    expect(types(pause)).toEqual(['pause'])
    expect(pause.flags).toMatchObject({ mode: 'paused', ended: false, cueHeld: false, cuePreview: false })
    expect(pause.ui).toMatchObject({ playing: false, paused: true })
    expect(seeks(pause)).toEqual([])

    const resume = planPlay(pause.flags, PLAY_CTX(42.5, 8.25))
    expect(types(resume)).toEqual(['play'])
    expect(seeks(resume)).toEqual([])
    expect(resume.flags).toMatchObject({ mode: 'playing', cueHeld: false, cuePreview: false })
    expect(resume.ui).toMatchObject({ playing: true, paused: false })
    expect(resume.startedPlayback).toBe(true)
  })

  it('Play during normal playback is a no-op; stray CUE / hot-cue releases never stop or rewind', () => {
    const play = planPlay(stopped(), PLAY_CTX(4.2, 4.2))
    const flags = play.flags
    const secondPlay = planPlay(flags, PLAY_CTX(9.9, 4.2))
    expect(secondPlay.changed).toBe(false)
    expect(types(secondPlay)).toEqual([])
    const strayRelease = planCueUp(flags, { cuePoint: 4.2 })
    expect(strayRelease.changed).toBe(false)
    expect(types(strayRelease)).toEqual([])
    expect(planHotCueUp(flags, { pad: 0 }).changed).toBe(false)
  })

  it('end-of-track: playback stops with ended; Play restarts from the main cue', () => {
    const ended = planEnded(playing())
    expect(ended.flags).toMatchObject({ mode: 'stopped', ended: true })
    expect(ended.ui).toMatchObject({ playing: false, paused: false, ended: true })

    const replay = planPlay(ended.flags, PLAY_CTX(179.99, 12.5))
    expect(types(replay)).toEqual(['seek', 'play'])
    expect(seeks(replay)[0].position).toBe(12.5)
    expect(replay.flags.ended).toBe(false)
    expect(replay.startedPlayback).toBe(true)

    const nearEnd = planPlay(paused(), PLAY_CTX(179.99, 12.5))
    expect(types(nearEnd)).toEqual(['seek', 'play'])
  })

  it('repeated play/pause cycles never rewind to the main cue', () => {
    let flags = stopped()
    flags = planSetCue(flags, 16).flags
    flags = planPlay(flags, PLAY_CTX(16, 16)).flags
    for (let i = 0; i < 4; i++) {
      const pause = planPause(flags)
      expect(types(pause)).toEqual(['pause'])
      const resume = planPlay(pause.flags, PLAY_CTX(30 + i, 16))
      expect(types(resume)).toEqual(['play'])
      expect(seeks(resume)).toEqual([])
      flags = resume.flags
    }
    expect(flags.mode).toBe('playing')
  })

  it('beat sync does not change the transport plan (sync alignment is applied by the controller)', () => {
    const resume = planPlay(paused(), PLAY_CTX(20, 4))
    expect(types(resume)).toEqual(['play'])
    expect(seeks(resume)).toEqual([])
    const cue = planCueDown(playing(), cueCtx(20, 4))
    expect(cue.commands).toEqual([{ type: 'pause' }, { type: 'seek', position: 4 }])
    const preview = planCueDown(paused(), cueCtx(20, 4))
    expect(preview.flags.cuePreview).toBe(true)
    expect(preview.cueSaved).toBe(true) // paused away from the cue sets the main cue (classic CUE)
  })
})

describe('HOT CUES A–H — eight independent cue points', () => {
  it('empty pad saves the current position (quantized createPosition) without changing transport', () => {
    const playingFlags = playing()
    const createWhilePlaying = planHotCueDown(playingFlags, hotCtx({ pad: 4, cuePosition: null, createPosition: 8.125 }))
    expect(createWhilePlaying.createHotCue).toEqual({ pad: 4, position: 8.125 })
    expect(createWhilePlaying.commands).toEqual([])
    expect(createWhilePlaying.flags).toBe(playingFlags)
    expect(createWhilePlaying.ui).toEqual({})
    expect('cuePoint' in createWhilePlaying.ui).toBe(false)

    const pausedFlags = paused()
    const createWhilePaused = planHotCueDown(pausedFlags, hotCtx({ pad: 0, cuePosition: null, createPosition: 2.5 }))
    expect(createWhilePaused.createHotCue).toEqual({ pad: 0, position: 2.5 })
    expect(createWhilePaused.commands).toEqual([])
    expect(createWhilePaused.flags).toBe(pausedFlags)
    expect(createWhilePaused.cueSaved).toBeUndefined()
  })

  it('assigned pad while playing jumps instantly to the hot cue and keeps playing; release does nothing', () => {
    const jump = planHotCueDown(playing(), hotCtx({ pad: 2, targetPosition: 11.5 }))
    expect(types(jump)).toEqual(['seek'])
    expect(seeks(jump)[0].position).toBe(11.5)
    expect(jump.flags).toMatchObject({ mode: 'playing', hotCueSlipPad: -1, fromHotCue: true })
    expect(jump.ui).toEqual({ cuePressed: false })
    expect('cuePoint' in jump.ui).toBe(false)
    expect(jump.cueSaved).toBeUndefined()
    expect(jump.startedPlayback).toBeUndefined()
    expect(planHotCueUp(jump.flags, { pad: 2 }).changed).toBe(false)

    let flags = jump.flags
    for (const pos of [3.0, 11.5, 6.25, 11.5]) {
      const again = planHotCueDown(flags, hotCtx({ pad: 2, targetPosition: pos }))
      expect(types(again)).toEqual(['seek'])
      expect(seeks(again)[0].position).toBe(pos)
      expect(again.flags.mode).toBe('playing')
      expect(again.flags.fromHotCue).toBe(true)
      expect('cuePoint' in again.ui).toBe(false)
      flags = again.flags
    }
  })

  it('assigned pad while paused or stopped jumps to the hot cue and starts playback; release does nothing', () => {
    const fromPaused = planHotCueDown(paused(), hotCtx({ pad: 1, targetPosition: 6.0 }))
    expect(types(fromPaused)).toEqual(['seek', 'play'])
    expect(seeks(fromPaused)[0].position).toBe(6.0)
    expect(fromPaused.flags).toMatchObject({ mode: 'playing', cueHeld: false, cuePreview: false, ended: false, fromHotCue: true })
    expect(fromPaused.ui).toMatchObject({ playing: true, paused: false, ended: false })
    expect('cuePoint' in fromPaused.ui).toBe(false)
    expect(fromPaused.cueSaved).toBeUndefined()
    expect(fromPaused.startedPlayback).toBe(true)
    expect(planHotCueUp(fromPaused.flags, { pad: 1 }).changed).toBe(false)
    expect(planPlay(fromPaused.flags, PLAY_CTX(6.2, 1.0)).changed).toBe(false)
    const pause = planPause(fromPaused.flags)
    expect(pause.flags.fromHotCue).toBe(true) // paused at hot cue → next CUE returns to main cue
    const resume = planPlay(pause.flags, PLAY_CTX(7.1, 1.0))
    expect(types(resume)).toEqual(['play'])
    expect(seeks(resume)).toEqual([])

    const fromStopped = planHotCueDown(stopped(), hotCtx({ pad: 7, targetPosition: 3.25 }))
    expect(types(fromStopped)).toEqual(['seek', 'play'])
    expect(seeks(fromStopped)[0].position).toBe(3.25)
    expect('cuePoint' in fromStopped.ui).toBe(false)
    expect(fromStopped.flags.fromHotCue).toBe(true)
  })

  it('assigned pad on an ended deck jumps to the hot cue and restarts playback', () => {
    const ended = planEnded(playing()).flags
    const jump = planHotCueDown(ended, hotCtx({ pad: 3, targetPosition: 9.5 }))
    expect(types(jump)).toEqual(['seek', 'play'])
    expect(jump.flags).toMatchObject({ mode: 'playing', ended: false, fromHotCue: true })
    expect(jump.ui).toMatchObject({ playing: true, ended: false })
    expect('cuePoint' in jump.ui).toBe(false)
  })

  it('hot cue during a CUE hold preview jumps there and latches normal playback', () => {
    const previewAtCue = planCueDown(stopped(), cueCtx(4, 4))
    expect(previewAtCue.flags.cuePreview).toBe(true)
    const jump = planHotCueDown(previewAtCue.flags, hotCtx({ pad: 0, targetPosition: 9.25 }))
    expect(types(jump)).toEqual(['seek']) // already playing; jump and stay playing
    expect(seeks(jump)[0].position).toBe(9.25)
    expect(jump.flags).toMatchObject({ mode: 'playing', cueHeld: false, cuePreview: false, hotCueSlipPad: -1, fromHotCue: true })
    expect(jump.ui).toMatchObject({ playing: true, cuePressed: false })
    const release = planCueUp(jump.flags, { cuePoint: 4 })
    expect(release.changed).toBe(false)
    expect(types(release)).toEqual([])
    expect(release.flags.mode).toBe('playing')
  })

  it('SLIP mode hot cue is a momentary slip jump; CUE during a slip jump returns to the main cue paused', () => {
    const slip = planHotCueDown(playing(), hotCtx({ pad: 1, targetPosition: 4.5, slipMode: true }))
    expect(types(slip)).toEqual(['slipJump'])
    expect(slip.flags).toMatchObject({ mode: 'playing', hotCueSlipPad: 1, fromHotCue: true })
    expect(isPreviewHold(slip.flags)).toBe(false)
    expect('cuePoint' in slip.ui).toBe(false)
    expect(planPlay(slip.flags, PLAY_CTX(5, 4.5)).changed).toBe(false)
    expect(planHotCueDown(slip.flags, hotCtx({ pad: 1, targetPosition: 4.5, slipMode: true })).changed).toBe(false)
    const release = planHotCueUp(slip.flags, { pad: 1 })
    expect(types(release)).toEqual(['slipRelease'])
    expect(release.flags.hotCueSlipPad).toBe(-1)
    expect(release.flags.mode).toBe('playing')

    const cue = planCueDown(slip.flags, cueCtx(4.6, 2.0))
    expect(cue.commands).toEqual([{ type: 'pause' }, { type: 'seek', position: 2.0 }])
    expect(cue.flags).toMatchObject({ mode: 'paused', hotCueSlipPad: -1, fromHotCue: false })
    expect(cue.ui).toMatchObject({ playing: false, paused: true })
  })

  it('an assigned pad uses the exact targetPosition supplied by the controller (quantized trigger)', () => {
    const quantizedJump = planHotCueDown(paused(), hotCtx({ pad: 5, targetPosition: 14.0625 }))
    expect(seeks(quantizedJump)[0].position).toBe(14.0625)
    const exactJump = planHotCueDown(paused(), hotCtx({ pad: 5, targetPosition: 14.137946 }))
    expect(seeks(exactJump)[0].position).toBe(14.137946)
  })

  it('CUE and HOT CUE are independent: no hot cue plan emits a main-cue change, and CUE always returns to the main cue', () => {
    const mainCue = 4.25
    const hotTargets = [2.0, 5.5, 8.75, 11.0, 13.25, 15.5, 17.75, 20.0]
    let flags = playing()

    for (let pad = 0; pad < 8; pad++) {
      const jump = planHotCueDown(flags, hotCtx({ pad, targetPosition: hotTargets[pad] }))
      expect(seeks(jump)[0].position).toBe(hotTargets[pad])
      expect('cuePoint' in jump.ui).toBe(false)
      expect(jump.cueSaved).toBeUndefined()
      expect(jump.createHotCue).toBeUndefined()
      flags = jump.flags

      // Pressing CUE after the hot cue: playing → pause + return to main cue; never changes main cue.
      const cue = planCueDown(flags, cueCtx(hotTargets[pad] + 0.2, mainCue))
      expect(cue.commands).toEqual([{ type: 'pause' }, { type: 'seek', position: mainCue }])
      expect(cue.flags.mode).toBe('paused')
      expect(cue.ui).toMatchObject({ playing: false, paused: true })
      expect('cuePoint' in cue.ui).toBe(false)
      expect(cue.cueSaved).toBeUndefined()
      flags = cue.flags

      if (pad < 7) {
        // Trigger the next hot cue from the paused state; it starts playback at that hot cue.
        const next = planHotCueDown(flags, hotCtx({ pad: pad + 1, targetPosition: hotTargets[pad + 1] }))
        expect(types(next)).toEqual(['seek', 'play'])
        expect(seeks(next)[0].position).toBe(hotTargets[pad + 1])
        expect('cuePoint' in next.ui).toBe(false)
        expect(next.cueSaved).toBeUndefined()
        expect(next.flags.fromHotCue).toBe(true)
        // Main CUE returns to the main cue and pauses again (fromHotCue cleared).
        const back = planCueDown(next.flags, cueCtx(hotTargets[pad + 1] + 0.1, mainCue))
        expect(seeks(back)[0].position).toBe(mainCue)
        expect(back.flags.mode).toBe('paused')
        flags = planPlay(back.flags, PLAY_CTX(mainCue, mainCue)).flags
      }
    }

    // Empty-pad creation also never emits a cue change.
    const create = planHotCueDown(paused(), hotCtx({ pad: 0, cuePosition: null, createPosition: 9.5 }))
    expect(create.createHotCue).toEqual({ pad: 0, position: 9.5 })
    expect('cuePoint' in create.ui).toBe(false)
    expect(create.cueSaved).toBeUndefined()
  })
})

describe('loop independence, seeks, back-to-start and flags', () => {
  it('no transport plan ever emits or touches loop state', () => {
    const plans: TransportPlan[] = [
      planSetCue(stopped(), 5),
      planPlay(stopped(), PLAY_CTX(0, 5)),
      planCueDown(playing(), cueCtx(20, 5)),
      planCueDown(paused(), cueCtx(20, 5)),
      planCueUp(playing({ cueHeld: true, cuePreview: true }), { cuePoint: 5 }),
      planPause(playing()),
      planHotCueDown(stopped(), hotCtx({ pad: 0, targetPosition: 3 })),
      planHotCueDown(playing(), hotCtx({ pad: 0, targetPosition: 3 })),
      planHotCueDown(playing(), hotCtx({ pad: 0, targetPosition: 3, slipMode: true })),
      planHotCueUp(playing({ hotCueSlipPad: 0 }), { pad: 0 }),
      planSeek(stopped(), 7),
      planEnded(playing()),
      planBackToStart(playing()),
    ]
    const allowed = new Set(['play', 'pause', 'seek', 'slipJump', 'slipRelease'])
    for (const plan of plans) {
      for (const cmd of plan.commands) expect(allowed.has(cmd.type), `unexpected command ${cmd.type}`).toBe(true)
    }
    expect(Object.keys(createTransportFlags()).sort()).toEqual(
      ['cueHeld', 'cuePreview', 'ended', 'fromHotCue', 'hotCueSlipPad', 'mode'].sort(),
    )
  })

  it('back to start pauses at 0 and sets the main cue to 0 (fromHotCue cleared)', () => {
    const plan = planBackToStart(playing({ fromHotCue: true }))
    expect(types(plan)).toEqual(['pause', 'seek'])
    expect(seeks(plan)[0].position).toBe(0)
    expect(plan.flags).toMatchObject({ mode: 'paused', ended: false, cueHeld: false, cuePreview: false, fromHotCue: false })
    expect(plan.ui).toMatchObject({ playing: false, paused: true, cuePressed: false, cuePoint: 0 })
    expect(plan.cueSaved).toBe(true)
    expect('hotCues' in plan).toBe(false)
  })

  it('explicit seek clears preview holds, the ended flag and fromHotCue, but preserves paused/playing/stopped mode', () => {
    const seekPlaying = planSeek(playing({ cuePreview: true, cueHeld: true, fromHotCue: true }), 15)
    expect(types(seekPlaying)).toEqual(['seek'])
    expect(seeks(seekPlaying)[0].position).toBe(15)
    expect(seekPlaying.flags).toMatchObject({ mode: 'playing', cueHeld: false, cuePreview: false, ended: false, fromHotCue: false })
    const seekEnded = planSeek({ ...createTransportFlags(), ended: true }, 3)
    expect(seekEnded.flags).toMatchObject({ mode: 'stopped', ended: false })
    const seekPaused = planSeek(paused(), 9)
    expect(seekPaused.flags.mode).toBe('paused')
  })

  it('clearHolds removes every hold flag without changing transport mode or fromHotCue; reset is stopped', () => {
    const f: TransportFlags = { mode: 'playing', cueHeld: true, cuePreview: true, hotCueSlipPad: 2, ended: false, fromHotCue: true }
    expect(clearHolds(f)).toEqual({ mode: 'playing', cueHeld: false, cuePreview: false, hotCueSlipPad: -1, ended: false, fromHotCue: true })
    expect(resetTransportFlags()).toEqual(createTransportFlags())
    expect(resetTransportFlags().mode).toBe('stopped')
  })
})
