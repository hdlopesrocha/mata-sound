import { describe, expect, it } from 'vitest'
import { createVisualInput } from '@/visual/snapshot'
import { copyVisualSettings, defaultVisualSettings } from '@/visual/defaults'
import { createEmptyVisualParams, VisualMapper } from '@/visual/mapping'
import {
  PACK_STRIDE,
  TIMELINE_CAP,
  VisualReplay,
  clampLoopBeats,
  emptyReplayTarget,
  loopPhase,
  packParams,
  replaySignature,
  unpackParams,
  type ReplayTarget,
} from '@/visual/replay'
import { ReplayResolver } from '@/visual/target'
import type { VisualInput } from '@/visual/types'
import { LOOP_DIVISIONS } from '@/audio/synchronisation/beatgrid'

function liveHarness() {
  const input = createVisualInput()
  copyVisualSettings(defaultVisualSettings(), input.settings)
  input.settings.source = 0
  input.channels[0].fader = 1
  input.channels[0].assign = 'THRU'
  input.decks[0].loaded = true
  input.decks[0].playing = true
  input.decks[0].bpm = 120
  input.fx.bpm = 120
  input.fx.beat.bpm = 120
  const mapper = new VisualMapper()
  const live = createEmptyVisualParams()
  const out = createEmptyVisualParams()
  const replay = new VisualReplay()
  const resolver = new ReplayResolver()
  const target = emptyReplayTarget()
  let now = 0
  let sim = 0

  const step = (dt: number) => {
    now += dt
    sim += dt
    input.nowSec = now
    live.simTime = sim
    // Vary audio analysis continuously so every frame has a unique visual signature.
    input.audio.master.bass = 0.25 + 0.2 * Math.sin(now * 1.7)
    input.audio.master.mid = 0.3 + 0.15 * Math.sin(now * 2.3 + 1)
    input.audio.master.high = 0.2 + 0.1 * Math.cos(now * 3.1)
    input.audio.master.level = 0.35 + 0.1 * Math.sin(now)
    input.audio.master.beatEnvelope = Math.max(0, Math.sin(now * 5)) ** 2
    input.audio.decks[0].bass = input.audio.master.bass
    input.audio.decks[0].level = input.audio.master.level
    mapper.update(input, dt, live)
    const sig = replaySignature(input.settings)
    resolver.resolve(input, live, mapper.debug.deckWeights, sig, target)
    const result = replay.update(target, live, now, dt, out)
    return { result, live, out, target, now, sim }
  }
  return { input, mapper, live, out, replay, resolver, target, step, get now() { return now }, get sim() { return sim } }
}

describe('deterministic visual loop replay (deck loop timeline)', () => {
  it('records the first loop pass and replays it from the exact start, playing forward in sync', () => {
    const h = liveHarness()
    const start = 10
    const end = 12
    const len = end - start
    const beats = 4
    Object.assign(h.input.decks[0].loop, { active: true, start, end, beats, auto: true, slip: false, rollActive: false })
    const N = 60
    const dt = len / N // 1/30 s per sample: one pass = 2 s at 120 BPM
    h.input.decks[0].loop.beats = beats

    // Pass 1: live recording, keyed by audio loop phase.
    const recorded: Array<{ sim: number; bass: number; level: number }> = []
    for (let k = 0; k < N; k++) {
      h.input.decks[0].positionSec = start + (k / N) * len
      const { result, out, live } = h.step(dt)
      expect(result).toBe(false) // live while recording the first pass
      expect(out.simTime).toBeCloseTo(live.simTime, 8)
      recorded.push({ sim: out.simTime, bass: out.audioBass, level: out.audioLevel })
    }
    expect(h.replay.stats.mode).toBe('recording')
    expect(h.replay.stats.sampleCount).toBe(N)

    // Pass 2: wrap to exact loop start → replay starts at the exact recorded first frame.
    for (let k = 0; k < N; k++) {
      h.input.decks[0].positionSec = start + (k / N) * len
      const { result, out, live } = h.step(dt)
      expect(result).toBe(true)
      // Audio loop clock jumps back → replayed visual clock/signals are from pass 1.
      if (k === 0) {
        expect(out.simTime).toBeCloseTo(recorded[0].sim, 6) // exact start
      } else {
        expect(out.simTime).toBeCloseTo(recorded[k].sim, 4)
      }
      expect(out.audioBass).toBeCloseTo(recorded[k].bass, 4)
      expect(out.audioLevel).toBeCloseTo(recorded[k].level, 4)
      expect(out.simTime).toBeLessThan(live.simTime - 1.5) // genuinely replayed, not live
      if (k > 0) expect(out.simTime).toBeGreaterThan(recorded[k - 1].sim - 1e-3) // forward
    }
    expect(h.replay.stats.mode).toBe('replaying')

    // Pass 3: identical replay again (loop returns to exact start and repeats deterministically).
    const pass2: number[] = []
    for (let k = 0; k < N; k++) pass2.push(recorded[k].sim)
    for (let k = 0; k < N; k++) {
      h.input.decks[0].positionSec = start + (k / N) * len
      const { out } = h.step(dt)
      expect(out.simTime).toBeCloseTo(pass2[k], 4)
    }
  })

  it('supports every loop length from 1/32 to 64 beats (auto/manual/slip flags do not break replay)', () => {
    const bpm = 120
    for (const label of LOOP_DIVISIONS) {
      const h = liveHarness()
      const beats = label.includes('/') ? Number(label.split('/')[0]) / Number(label.split('/')[1]) : Number(label)
      expect(clampLoopBeats(beats)).toBeCloseTo(beats, 10)
      const len = beats * (60 / bpm)
      const start = 5
      const end = start + len
      Object.assign(h.input.decks[0].loop, {
        active: true, start, end, beats, auto: label !== '4', slip: label === '4', rollActive: false,
      })
      const N = 24
      const dt = len / N
      // Pass 1 (new bounds → recording, live output).
      const rec: number[] = []
      for (let k = 0; k < N; k++) {
        h.input.decks[0].positionSec = start + (k / N) * len
        const { result, out } = h.step(dt)
        expect(result).toBe(false)
        rec.push(out.simTime)
      }
      // Pass 2 (wrap → replay exact recorded samples).
      for (let k = 0; k < N; k++) {
        h.input.decks[0].positionSec = start + (k / N) * len
        const { result, out } = h.step(dt)
        expect(result).toBe(true)
        if (k === 0) expect(out.simTime).toBeCloseTo(rec[0], 5)
        else expect(out.simTime).toBeCloseTo(rec[k], 4)
      }
      // Next wrap: exact first recorded frame again (loop returns to exact start).
      h.input.decks[0].positionSec = start
      const { out: o0 } = h.step(dt)
      expect(o0.simTime).toBeCloseTo(rec[0], 5)
    }
    // Clamping honours the supported 1/32 .. 64 beat range.
    expect(clampLoopBeats(1 / 64)).toBe(1 / 32)
    expect(clampLoopBeats(128)).toBe(64)
    expect(clampLoopBeats(Number.NaN)).toBe(4)
  })

  it('handles slip-loop (roll region) replay and auto/manual flags', () => {
    const h = liveHarness()
    const start = 20
    const end = 20.5
    Object.assign(h.input.decks[0].loop, { active: false, rollActive: true, rollStart: start, rollEnd: end, slip: true })
    const N = 20
    const dt = (end - start) / N
    const rec: number[] = []
    for (let k = 0; k < N; k++) {
      h.input.decks[0].positionSec = start + (k / N) * (end - start)
      const { result, out, target } = h.step(dt)
      expect(result).toBe(false)
      expect(target.kind).toBe('deck-roll')
      rec.push(out.simTime)
    }
    for (let k = 0; k < N; k++) {
      h.input.decks[0].positionSec = start + (k / N) * (end - start)
      const { result, out, target } = h.step(dt)
      expect(result).toBe(true)
      expect(target.slip).toBe(true)
      expect(out.simTime).toBeCloseTo(rec[k], 4)
    }
    expect(h.replay.stats.kind).toBe('deck-roll')

    // Releasing the slip loop cross-fades back to live within EXIT_FADE_SEC.
    h.input.decks[0].loop.rollActive = false
    let sawFade = false
    for (let k = 0; k < 12; k++) {
      const { result, out, live, target } = h.step(0.02)
      expect(target.kind).toBe('none')
      if (k === 0) {
        expect(result).toBe(true) // fade begins
        sawFade = true
        expect(out.simTime).toBeLessThan(live.simTime) // between replay and live
      } else if (k >= 8) {
        expect(result).toBe(false)
        expect(out.simTime).toBeCloseTo(live.simTime, 6) // live resumed
      }
    }
    expect(sawFade).toBe(true)
  })

  it('exit resumes smoothly; reloop replays immediately; resize (half/double) re-records', () => {
    const h = liveHarness()
    const start = 30
    let end = 32
    Object.assign(h.input.decks[0].loop, { active: true, start, end, beats: 4, auto: true, slip: false, rollActive: false })
    const N = 30
    const dt = (end - start) / N
    const firstPass: number[] = []
    for (let k = 0; k < N; k++) {
      h.input.decks[0].positionSec = start + (k / N) * (end - start)
      firstPass.push(h.step(dt).out.simTime)
    }
    // Wrap and run half of pass 2.
    for (let k = 0; k < N / 2; k++) {
      h.input.decks[0].positionSec = start + (k / N) * (end - start)
      const { result, out } = h.step(dt)
      expect(result).toBe(true)
    }
    const lastReplaySim = h.out.simTime

    // Exit loop: crossfade from last replayed frame to live.
    h.input.decks[0].loop.active = false
    const liveBefore = h.sim
    const fadeSamples: number[] = []
    for (let k = 0; k < 12; k++) {
      const { result, out, live } = h.step(1 / 60)
      fadeSamples.push(out.simTime)
      if (k === 0) {
        expect(result).toBe(true)
        expect(out.simTime).toBeGreaterThan(lastReplaySim - 0.01)
        expect(out.simTime).toBeLessThan(live.simTime)
      }
    }
    // First fade sample starts near the last replayed sim clock, then moves smoothly toward live.
    expect(fadeSamples[0]).toBeGreaterThanOrEqual(lastReplaySim)
    expect(fadeSamples[0]).toBeLessThan(lastReplaySim + 0.2)
    expect(fadeSamples[fadeSamples.length - 1]).toBeGreaterThan(fadeSamples[0])
    const afterFade = h.step(1 / 60)
    expect(afterFade.result).toBe(false)
    expect(afterFade.out.simTime).toBeCloseTo(afterFade.live.simTime, 6)
    expect(h.sim).toBeGreaterThan(liveBefore)

    // Reloop: re-enter the same loop bounds at phase 0 → instant replay from the recorded timeline.
    h.input.decks[0].loop.active = true
    h.input.decks[0].positionSec = start
    const reloop = h.step(1 / 60)
    expect(reloop.result).toBe(true)
    expect(reloop.out.simTime).toBeLessThan(reloop.live.simTime - 2)
    expect(reloop.out.simTime).toBeCloseTo(firstPass[0], 4) // exact recorded loop start

    // Half loop: bounds change → timeline resets and re-records live; after one pass it replays the new shorter loop.
    const newEnd = start + 1
    h.input.decks[0].loop.end = newEnd
    h.input.decks[0].loop.beats = 2
    const rec: number[] = []
    const M = 20
    const dt2 = (newEnd - start) / M
    for (let k = 0; k < M; k++) {
      h.input.decks[0].positionSec = start + (k / M) * (newEnd - start)
      const { result, live } = h.step(dt2)
      if (k > 3) expect(result).toBe(false) // crossfade from old replay finishes, then live recording
      rec.push(live.simTime) // the timeline records the live visual state
    }
    // Rewind to the resized loop start: the new timeline is complete → replay from its exact start.
    h.input.decks[0].positionSec = start
    const atStart = h.step(dt2)
    expect(atStart.result).toBe(true)
    expect(atStart.out.simTime).toBeCloseTo(rec[0], 4)
    // Pass 2 of the resized loop replays recorded values.
    h.input.decks[0].positionSec = start + (5 / M) * (newEnd - start)
    const mid = h.step(dt2)
    expect(mid.result).toBe(true)
    expect(mid.out.simTime).toBeCloseTo(rec[5], 4)
  })

  it('invalidates timelines when the effect/palette/toggles change (live re-record with the new look)', () => {
    const h = liveHarness()
    const start = 40
    const end = 41
    Object.assign(h.input.decks[0].loop, { active: true, start, end, beats: 2, auto: false, slip: false, rollActive: false })
    const N = 20
    const dt = 0.05
    for (let k = 0; k < N; k++) {
      h.input.decks[0].positionSec = start + (k / N) * (end - start)
      h.step(dt)
    }
    for (let k = 0; k < 5; k++) {
      h.input.decks[0].positionSec = start + (k / N) * (end - start)
      expect(h.step(dt).result).toBe(true)
    }
    // User selects another effect: signature changes → timeline cleared, current frame is live.
    h.input.settings.effect = 5
    h.input.decks[0].positionSec = start + (6 / N) * (end - start)
    const afterSwitch = h.step(dt)
    expect(afterSwitch.result).toBe(false)
    expect(afterSwitch.out.effect).toBe(5)
    expect(afterSwitch.out.simTime).toBeCloseTo(afterSwitch.live.simTime, 6)
    // New timeline must now record the new loop before replaying it (pass at phase grid):
    h.input.decks[0].positionSec = start + (7 / N) * (end - start)
    h.step(dt)
    // Continue live recording to the end, then wrap → replay with effect 5.
    for (let k = 8; k < N; k++) {
      h.input.decks[0].positionSec = start + (k / N) * (end - start)
      expect(h.step(dt).result).toBe(false)
    }
    h.input.decks[0].positionSec = start
    const replayNew = h.step(dt)
    expect(replayNew.result).toBe(true)
    expect(replayNew.out.effect).toBe(5)
    // Post settings are never replayed: changing bloom applies immediately even during replay.
    h.input.settings.post.bloom = 1.75
    const changedPost = h.step(dt)
    expect(changedPost.result).toBe(true)
    expect(changedPost.out.post.bloom).toBe(1.75)
  })

  it('handles a loop that starts mid-phase with a continuous wrap blend into the recorded region', () => {
    const h = liveHarness()
    const start = 50
    const end = 51
    Object.assign(h.input.decks[0].loop, { active: true, start, end, beats: 2, auto: false, slip: false, rollActive: false })
    const N = 20
    const dt = 0.05
    const recorded: number[] = []
    // Loop playback begins at phase 0.5 (e.g. loop activated while inside the region).
    for (let k = 10; k < N; k++) {
      h.input.decks[0].positionSec = start + (k / N) * (end - start)
      const r = h.step(dt)
      expect(r.result).toBe(false)
      recorded[k] = r.out.simTime
    }
    // Wrap to phase 0: the recorded timeline is complete from phase 0.5..0.95; the missing early segment is bridged
    // by a seamless wrap interpolation from the last sample toward the first recorded sample.
    let prev = -Infinity
    for (let k = 0; k < 10; k++) {
      h.input.decks[0].positionSec = start + (k / N) * (end - start)
      const r = h.step(dt)
      expect(r.result).toBe(true)
      expect(Number.isFinite(r.out.simTime)).toBe(true)
      if (k === 0) {
        // Starts near the last recorded sample (continuity across the loop boundary).
        expect(Math.abs(r.out.simTime - recorded[N - 1])).toBeLessThan(0.2)
      }
      prev = r.out.simTime
    }
    void prev
    // Inside the recorded region (phase ≥ 0.5) the replay is exact.
    h.input.decks[0].positionSec = start + (12 / N) * (end - start)
    const replayHalf = h.step(dt)
    expect(replayHalf.result).toBe(true)
    expect(replayHalf.out.simTime).toBeCloseTo(recorded[12], 4)
  })
})

describe('Beat FX Roll / Pad FX Roll — genuine visual segment repeat', () => {
  it('repeats the real visual segment captured just before Beat FX Roll starts, synced to the beat grid', () => {
    const h = liveHarness()
    h.input.fx.beat.effect = 'roll'
    h.input.fx.beat.beats = '1'
    h.input.fx.bpm = 120
    // 1.2 s of live frames establish a history ring of rendered visual states.
    const dt = 1 / 60
    for (let k = 0; k < 72; k++) {
      h.input.fx.beatPosition += dt * 2 // 2 beats per second
      const r = h.step(dt)
      expect(r.result).toBe(false)
    }
    const activationNow = h.now
    const liveSimBeforeRoll = h.sim
    // Activate Beat FX Roll (1 beat = 0.5 s at 120 BPM).
    h.input.fx.beat.active = true
    const cycle: number[] = []
    let sawReplay = false
    for (let k = 0; k < 64; k++) {
      h.input.fx.beatPosition += dt * 2
      const r = h.step(dt)
      if (r.result) sawReplay = true
      if (r.target.kind === 'fx-roll') {
        const phase = r.target.phase
        if ((phase * 4) % 1 < 0.2) cycle.push(r.out.simTime)
      }
    }
    expect(sawReplay).toBe(true)
    expect(h.replay.stats.kind).toBe('fx-roll')
    // The replayed visual clock comes from the 0.5 s segment captured before activation, not from live.
    for (const st of cycle) {
      expect(st).toBeGreaterThan(activationNow - 0.7)
      expect(st).toBeLessThan(activationNow + 0.05)
      expect(st).toBeLessThan(liveSimBeforeRoll + 0.2)
    }
    // Live sim clock kept advancing while visuals repeated the old segment.
    expect(h.sim).toBeGreaterThan(liveSimBeforeRoll + 0.5)

    // Stopping the roll cross-fades back to live within EXIT_FADE_SEC.
    h.input.fx.beat.active = false
    let returnedLive = false
    for (let k = 0; k < 14; k++) {
      h.input.fx.beatPosition += dt * 2
      const r = h.step(dt)
      if (!r.result) {
        expect(r.out.simTime).toBeCloseTo(r.live.simTime, 6)
        returnedLive = true
      }
    }
    expect(returnedLive).toBe(true)
  })

  it('captures a fresh segment on cold activation, then repeats it exactly', () => {
    const h = liveHarness()
    h.input.fx.beat.effect = 'roll'
    h.input.fx.beat.beats = '1'
    h.input.fx.bpm = 300 // 1 beat = 0.2 s → roll segment 0.2 s
    // Only 2 frames of history → cold-ish activation; capture live segment from activation.
    const dt = 1 / 60
    h.step(dt)
    h.step(dt)
    // Clear any extra history by creating a fresh replay/resolver harness? Keep short history (2 frames < 0.2s).
    h.input.fx.beat.active = true
    let firstReplayAt = -1
    const samples: Array<{ phase: number; sim: number }> = []
    for (let k = 0; k < 80; k++) {
      h.input.fx.beatPosition += dt * 5 // 5 beats/s = 300 BPM
      const r = h.step(dt)
      if (r.result && firstReplayAt < 0) firstReplayAt = k
      if (r.result) samples.push({ phase: r.target.phase, sim: r.out.simTime })
    }
    expect(firstReplayAt).toBeGreaterThan(0)
    expect(samples.length).toBeGreaterThan(10)
    // Every replayed frame comes from the captured segment window (not from live time).
    const minSim = Math.min(...samples.map((s) => s.sim))
    const maxSim = Math.max(...samples.map((s) => s.sim))
    expect(maxSim - minSim).toBeLessThan(0.45)
    expect(maxSim).toBeLessThan(h.sim - 0.2)
  })
})

describe('pack/unpack, signatures, memory bounds', () => {
  it('packs and unpacks every render parameter and leaves post settings live', () => {
    const h = liveHarness()
    h.input.channels[0].eqHigh = 0.85
    h.input.channels[0].eqMid = 0.3
    h.input.channels[0].eqLow = 0.7
    h.input.channels[0].filter = -0.4
    h.input.settings.effect = 8
    h.input.decks[0].keyShift = 4
    h.input.fx.beat.active = true
    h.input.fx.beat.effect = 'echo'
    h.input.decks[0].loop.active = true
    h.step(1 / 60)
    const live = h.live
    live.post.bloom = 1.23
    const buf = new Float32Array(PACK_STRIDE)
    const written = packParams(live, buf, 0)
    expect(written).toBeGreaterThan(60)
    expect(written).toBeLessThanOrEqual(PACK_STRIDE)
    const dst = createEmptyVisualParams()
    dst.post.bloom = 9 // must stay untouched by unpack
    unpackParams(buf, 0, dst)
    expect(dst.effect).toBe(live.effect)
    expect(dst.palette).toBe(live.palette)
    expect(dst.simTime).toBeCloseTo(live.simTime, 5)
    expect(dst.audioBass).toBeCloseTo(live.audioBass, 5)
    expect(dst.audioLevel).toBeCloseTo(live.audioLevel, 5)
    expect(dst.beatPulse).toBeCloseTo(live.beatPulse, 5)
    expect(dst.axes.detailGain).toBeCloseTo(live.axes.detailGain, 5)
    expect(dst.axes.structureMod).toBeCloseTo(live.axes.structureMod, 5)
    expect(Array.from(dst.signals)).toEqual(Array.from(live.signals))
    expect(Array.from(dst.signals2)).toEqual(Array.from(live.signals2))
    expect(Array.from(dst.energies)).toEqual(Array.from(live.energies))
    expect(dst.transforms.echoMix).toBeCloseTo(live.transforms.echoMix, 5)
    expect(dst.transforms.echoLifetime).toBeCloseTo(live.transforms.echoLifetime, 4)
    expect(dst.transforms.echoOffset).toBeCloseTo(live.transforms.echoOffset, 5)
    expect(dst.transforms.transGate).toBeCloseTo(live.transforms.transGate, 5)
    expect(dst.transforms.fxBeatSec).toBeCloseTo(live.transforms.fxBeatSec, 5)
    expect(dst.transforms.pitchZoom).toBeCloseTo(live.transforms.pitchZoom, 5)
    expect(dst.keyHueDeg).toBeCloseTo(live.keyHueDeg, 4)
    expect(dst.filterLP).toBeCloseTo(live.filterLP, 5)
    expect(dst.resonance).toBeCloseTo(live.resonance, 5)
    expect(dst.post.bloom).toBe(9) // live post untouched
  })

  it('replaySignature changes with effect / palette / toggles and is stable otherwise', () => {
    const s = defaultVisualSettings()
    const a = replaySignature(s)
    expect(replaySignature({ ...s, post: { ...s.post } })).toBe(a)
    expect(replaySignature({ ...s, effect: 3 })).not.toBe(a)
    expect(replaySignature({ ...s, palette: 4 })).not.toBe(a)
    expect(replaySignature({ ...s, audioReact: false })).not.toBe(a)
    expect(replaySignature({ ...s, controllerReact: false })).not.toBe(a)
    expect(replaySignature({ ...s, source: 0 })).not.toBe(a)
    expect(replaySignature({ ...s, post: { ...s.post, mirror: true } })).not.toBe(a)
    expect(replaySignature({ ...s, post: { ...s.post, lutLook: 1 } })).not.toBe(a)
    expect(replaySignature({ ...s, speed: 1.5 })).toBe(a) // speed/intensity don't invalidate recorded loops
  })

  it('computes loop phase robustly, including short and long loops', () => {
    expect(loopPhase(10.5, 10, 12)).toBeCloseTo(0.25, 9)
    expect(loopPhase(12.5, 10, 12)).toBeCloseTo(0.25, 9) // wraps
    expect(loopPhase(9.5, 10, 12)).toBeCloseTo(0.75, 9) // before start wraps to end region
    expect(loopPhase(5, 10, 10)).toBe(0) // degenerate
    expect(loopPhase(10 + 0.25 / 64, 10, 10 + 0.25 / 64)).toBeCloseTo(0, 9)
    expect(loopPhase(10 + 0.5 * 32, 10, 10 + 32)).toBeCloseTo(0.5, 9)
  })

  it('keeps timelines bounded for very long loops (> capacity) and still replays after decimation', () => {
    const h = liveHarness()
    const start = 0
    const end = 32 // 64 beats at 120 BPM = 32 s, sampled densely
    Object.assign(h.input.decks[0].loop, { active: true, start, end, beats: 64, auto: false, slip: false, rollActive: false })
    const M = 3000
    const dt = 32 / M
    for (let k = 0; k < M; k++) {
      h.input.decks[0].positionSec = (k / M) * 32
      const r = h.step(dt)
      expect(r.result).toBe(false)
    }
    // Pass 2: timeline complete, replays from recorded samples (no live).
    let replayed = 0
    for (let k = 0; k < 40; k++) {
      h.input.decks[0].positionSec = (k / M) * 32
      const r = h.step(dt)
      if (r.result) replayed++
      if (k === 0) expect(r.out.simTime).toBeLessThan(r.live.simTime - 20)
    }
    expect(replayed).toBe(40)
    expect(h.replay.getMemoryBytes()).toBeLessThan(4 * 1024 * 1024)
    expect(h.replay.getMemoryBytes()).toBeGreaterThan(0)
    void TIMELINE_CAP
    void PACK_STRIDE
  })

  it('bounds the number of remembered timeline keys', () => {
    const replay = new VisualReplay()
    const live = createEmptyVisualParams()
    const out = createEmptyVisualParams()
    for (let i = 0; i < 20; i++) {
      const t: ReplayTarget = { ...emptyReplayTarget(), active: true, kind: 'deck-loop', key: `key:${i}`, deck: 0, startSec: 0, endSec: 1, beats: 2, phase: 0.1, signature: 1 }
      replay.update(t, live, i * 0.02, 0.02, out)
    }
    expect(replay.stats.timelineCount).toBeLessThanOrEqual(8)
    replay.reset()
    expect(replay.stats.timelineCount).toBe(0)
  })
})
