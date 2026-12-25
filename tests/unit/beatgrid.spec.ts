import { describe, expect, it } from 'vitest'
import {
  autoLoopBounds,
  barBeatAt,
  beatDuration,
  beatJumpTarget,
  beatPhaseAt,
  beatToSeconds,
  beatsToSeconds,
  clampPitch,
  computeSyncPitch,
  divisionToBeats,
  doubleLoopBeats,
  effectiveBpm,
  halveLoopBeats,
  nearestBeatTime,
  phaseAlignOffsetSeconds,
  phaseErrorBeats,
  quantizeTime,
  rollBounds,
  secondsToBeat,
} from '@/audio/synchronisation/beatgrid'
import {
  compatibleCamelot,
  estimateKeyFromChroma,
  makeMusicalKey,
  parseCamelot,
  semitoneDistance,
} from '@/utils/music-key'
import { clamp, dbToGain, eqPositionToDb, faderPositionToGain, gainToDb, knobToBipolar, percentToRate, rateToPercent, semitonesToRatio, softClip } from '@/utils/audio-math'

describe('beat grid & synchronisation math', () => {
  const grid = { bpm: 128, firstBeat: 0.125, beatsPerBar: 4 }

  it('converts between seconds and beats', () => {
    expect(beatDuration(120)).toBe(0.5)
    expect(secondsToBeat(0.125, grid)).toBe(0)
    expect(secondsToBeat(0.125 + beatDuration(128) * 8, grid)).toBeCloseTo(8, 8)
    expect(beatToSeconds(8, grid)).toBeCloseTo(0.125 + beatsToSeconds(8, 128), 10)
    expect(beatPhaseAt(0.125 + beatDuration(128) * 2.25, grid)).toBeCloseTo(0.25, 8)
  })

  it('computes bar/beat position', () => {
    expect(barBeatAt(0.125, grid)).toEqual({ bar: 1, beat: 1 })
    expect(barBeatAt(beatToSeconds(5, grid), grid)).toEqual({ bar: 2, beat: 2 })
    expect(barBeatAt(beatToSeconds(8, grid), grid)).toEqual({ bar: 3, beat: 1 })
  })

  it('quantizes to beat divisions and finds the nearest beat', () => {
    const t = beatToSeconds(2.3, grid)
    expect(nearestBeatTime(t, grid)).toBeCloseTo(beatToSeconds(2, grid), 10)
    expect(quantizeTime(t, grid, 1)).toBeCloseTo(beatToSeconds(2, grid), 10)
    // 2.3 quantized to 1/4 beat grid (0.25 multiples) = 2.25
    expect(quantizeTime(t, grid, 0.25)).toBeCloseTo(beatToSeconds(2.25, grid), 10)
  })

  it('computes sync pitch to match BPM (128 -> 124 = -3.125%)', () => {
    expect(computeSyncPitch(128, 124)).toBeCloseTo(-3.125, 10)
    expect(computeSyncPitch(124, 128)).toBeCloseTo(3.225806, 4)
    expect(effectiveBpm(128, -3.125)).toBeCloseTo(124, 8)
    expect(effectiveBpm(128, -3.125, 0.125)).toBeCloseTo(124.16, 8)
    expect(clampPitch(-9, 6)).toBe(-6)
    expect(clampPitch(12, 16)).toBe(12)
  })

  it('aligns beat phase between decks', () => {
    const leaderGrid = { bpm: 126, firstBeat: 0.1 }
    const followerGrid = { bpm: 124, firstBeat: 0.2 }
    // Leader at beat 3.25, follower at beat 1.0 -> phase error leader-follower = 0.25
    const leader = { position: leaderGrid.firstBeat + 3.25 * beatDuration(126), bpm: 126, effectiveBpm: 126, grid: leaderGrid }
    const follower = { position: followerGrid.firstBeat + 1.0 * beatDuration(124), bpm: 124, effectiveBpm: 124, grid: followerGrid }
    expect(phaseErrorBeats(3.25, 1.0)).toBeCloseTo(0.25, 10)
    const shift = phaseAlignOffsetSeconds(follower, leader)
    expect(shift).toBeCloseTo(0.25 * beatDuration(124), 10)
    // Wrapping: leader 0.1, follower 0.95 -> error -0.85 -> wrapped +0.15 beats
    expect(phaseAlignOffsetSeconds(
      { position: followerGrid.firstBeat + 0.95 * beatDuration(124), bpm: 124, effectiveBpm: 124, grid: followerGrid },
      { position: leaderGrid.firstBeat + 0.1 * beatDuration(126), bpm: 126, effectiveBpm: 126, grid: leaderGrid },
    )).toBeCloseTo(0.15 * beatDuration(124), 10)
  })

  it('parses beat divisions and loop math', () => {
    expect(divisionToBeats('1/4')).toBe(0.25)
    expect(divisionToBeats('3/4')).toBe(0.75)
    expect(divisionToBeats('8')).toBe(8)
    expect(halveLoopBeats(4)).toBe(2)
    expect(halveLoopBeats(1 / 32)).toBe(1 / 32)
    expect(doubleLoopBeats(4)).toBe(8)
    expect(doubleLoopBeats(64)).toBe(64)
  })

  it('computes auto loop bounds (snapped & clamped) and roll bounds', () => {
    const dur = 100
    const b = autoLoopBounds(beatToSeconds(10.4, grid), 4, 128, dur, { grid })
    expect(b.start).toBeCloseTo(beatToSeconds(10, grid), 8)
    expect(b.end - b.start).toBeCloseTo(beatsToSeconds(4, 128), 8)
    const atEnd = autoLoopBounds(99.5, 4, 128, dur)
    expect(atEnd.end).toBeLessThanOrEqual(dur)
    expect(atEnd.end - atEnd.start).toBeCloseTo(beatsToSeconds(4, 128), 8)
    const r = rollBounds(50, 0.5, 128, dur)
    expect(r.end - r.start).toBeCloseTo(beatsToSeconds(0.5, 128), 8)
  })

  it('computes beat jump targets including loop wrap', () => {
    expect(beatJumpTarget(10, 4, 128, 100)).toBeCloseTo(10 + beatsToSeconds(4, 128), 8)
    expect(beatJumpTarget(0, -4, 128, 100)).toBe(0)
    // inside a 2 second loop, jumping +1 beat wraps around the loop length
    const loop = { active: true, start: 10, end: 12 }
    const t = beatJumpTarget(11.5, 1, 120, 100, loop)
    expect(t).toBeGreaterThanOrEqual(10)
    expect(t).toBeLessThan(12)
    expect(t).toBeCloseTo(10, 8)
  })
})

describe('musical key helpers', () => {
  it('builds names and Camelot codes', () => {
    expect(makeMusicalKey(9, 'minor', 0.9)).toMatchObject({ name: 'A min', camelot: '8A' })
    expect(makeMusicalKey(0, 'major', 0.9).camelot).toBe('8B')
    expect(makeMusicalKey(1, 'minor').camelot).toBe('12A')
    expect(parseCamelot('8a')).toEqual({ tonic: 9, mode: 'minor' })
    expect(parseCamelot('8B')).toEqual({ tonic: 0, mode: 'major' })
    expect(parseCamelot('13B')).toBeNull()
  })

  it('lists compatible Camelot neighbours', () => {
    expect(compatibleCamelot('8A')).toEqual(['8A', '9A', '7A', '8B'])
    expect(compatibleCamelot('12B')).toEqual(['12B', '1B', '11B', '12A'])
  })

  it('computes semitone distances', () => {
    expect(semitoneDistance({ tonic: 0, mode: 'major' }, { tonic: 2, mode: 'major' })).toBe(2)
    expect(semitoneDistance({ tonic: 0, mode: 'major' }, { tonic: 11, mode: 'major' })).toBe(-1)
    // A minor -> C major is relative (same key signature, no shift needed by simplest metric)
    expect(semitoneDistance({ tonic: 9, mode: 'minor' }, { tonic: 0, mode: 'major' })).toBe(0)
  })

  it('estimates a key from a C major chroma vector', () => {
    const chroma = [10, 0, 3, 0, 7, 8, 0, 7, 0, 0, 0, 1]
    const key = estimateKeyFromChroma(chroma)
    expect(key.name).toMatch(/maj/)
    expect(key.tonic).toBe(0)
  })
})

describe('audio math helpers', () => {
  it('converts dB/gain, percent/rate and semitones', () => {
    expect(dbToGain(0)).toBe(1)
    expect(dbToGain(6)).toBeCloseTo(1.995, 3)
    expect(gainToDb(1)).toBe(0)
    expect(percentToRate(8)).toBe(1.08)
    expect(rateToPercent(0.96)).toBeCloseTo(-4, 8)
    expect(semitonesToRatio(12)).toBeCloseTo(2, 8)
    expect(semitonesToRatio(-12)).toBeCloseTo(0.5, 8)
    expect(clamp(5, 0, 3)).toBe(3)
  })

  it('implements EQ and fader curves', () => {
    expect(eqPositionToDb(0.5)).toBe(0)
    expect(eqPositionToDb(1)).toBeCloseTo(9, 6)
    expect(eqPositionToDb(0)).toBeCloseTo(-26, 6)
    expect(knobToBipolar(0.5)).toBe(0)
    expect(knobToBipolar(1)).toBe(1)
    expect(faderPositionToGain(0)).toBe(0)
    expect(faderPositionToGain(0.8)).toBeCloseTo(1, 6)
    expect(faderPositionToGain(1)).toBeCloseTo(dbToGain(6), 6)
  })

  it('soft clips without exceeding unity', () => {
    expect(softClip(0.5)).toBe(0.5)
    expect(softClip(2)).toBeLessThanOrEqual(1)
    expect(softClip(-2)).toBeGreaterThanOrEqual(-1)
  })
})
