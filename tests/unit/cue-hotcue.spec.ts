import { describe, expect, it } from 'vitest'
import { cuePlacementPosition, cueTriggerPosition } from '@/audio/decks/cue-targets'
import { HOT_CUE_COLORS, HOT_CUE_LABELS } from '@/stores/defaults'

// 120 BPM → beat duration 0.5 s, first beat at 0.25 s (beats at 0.25, 0.75, 1.25, 1.75 …)
const GRID = { bpm: 120, firstBeat: 0.25 }
const DURATION = 100

describe('Quantize — cue / hot cue placement and triggering', () => {
  it('Quantize ON snaps placement to the nearest beat-grid position', () => {
    // 0.99 s is 1.48 beats → nearest beat is beat 1 → 0.75 s? beats: (0.99-0.25)/0.5 = 1.48 → round 1 → 0.75.
    expect(cuePlacementPosition(0.99, GRID, true, DURATION)).toBeCloseTo(0.75, 6)
    // 1.02 s is 1.54 beats → rounds to beat 2 → 1.25 s.
    expect(cuePlacementPosition(1.02, GRID, true, DURATION)).toBeCloseTo(1.25, 6)
    // Exactly on a beat stays there.
    expect(cuePlacementPosition(1.25, GRID, true, DURATION)).toBeCloseTo(1.25, 6)
    // Before the first beat: beats = -0.5 → tie rounds to beat 0 → 0.25 s (the first grid line).
    expect(cuePlacementPosition(0.0, GRID, true, DURATION)).toBeCloseTo(0.25, 6)
  })

  it('Quantize OFF places cue points at the exact playback position', () => {
    expect(cuePlacementPosition(1.02, GRID, false, DURATION)).toBe(1.02)
    expect(cuePlacementPosition(4.137946, GRID, false, DURATION)).toBe(4.137946)
  })

  it('no beat grid (or invalid BPM) leaves the position exact even with Quantize ON', () => {
    expect(cuePlacementPosition(4.137946, null, true, DURATION)).toBe(4.137946)
    expect(cuePlacementPosition(4.137946, undefined, true, DURATION)).toBe(4.137946)
    expect(cuePlacementPosition(4.137946, { bpm: 0, firstBeat: 0 }, true, DURATION)).toBe(4.137946)
  })

  it('placement is clamped to the track bounds', () => {
    expect(cuePlacementPosition(-3, GRID, false, DURATION)).toBe(0)
    // Negative input clamps to 0 s first, then snaps to the nearest grid line (0.25 s here).
    expect(cuePlacementPosition(-3, GRID, true, DURATION)).toBeCloseTo(0.25, 6)
    expect(cuePlacementPosition(250, GRID, false, DURATION)).toBe(DURATION)
    expect(cuePlacementPosition(250, GRID, true, DURATION)).toBe(DURATION)
    for (const p of [-3, 0, 250]) {
      const placed = cuePlacementPosition(p, GRID, true, DURATION)
      expect(placed).toBeGreaterThanOrEqual(0)
      expect(placed).toBeLessThanOrEqual(DURATION)
    }
  })

  it('sub-beat divisions snap to the requested grid division', () => {
    // 1/2 beat = 0.25 s at 120 BPM; 0.99 s → beats 1.48 → round to 1.5 → 0.25 + 0.75 = 1.0 s.
    expect(cuePlacementPosition(0.99, GRID, true, DURATION, 0.5)).toBeCloseTo(1.0, 6)
  })

  it('Quantize ON synchronizes hot cue triggering with the beat grid; OFF triggers the exact stored position', () => {
    const stored = 4.137946 // off-grid: beats = 7.775 → nearest beat 8 → 4.25 s
    expect(cueTriggerPosition(stored, GRID, true, DURATION)).toBeCloseTo(4.25, 6)
    expect(cueTriggerPosition(stored, GRID, false, DURATION)).toBe(stored)
  })

  it('a cue placed with Quantize ON triggers at the same position when Quantize stays ON', () => {
    const placed = cuePlacementPosition(9.33, GRID, true, DURATION)
    expect(cueTriggerPosition(placed, GRID, true, DURATION)).toBeCloseTo(placed, 6)
    // Turning Quantize OFF afterwards triggers its stored position exactly.
    expect(cueTriggerPosition(placed, GRID, false, DURATION)).toBe(placed)
  })
})

describe('HOT CUE identity — eight color-coded pads A–H', () => {
  it('defines exactly eight pads labelled A through H', () => {
    expect(HOT_CUE_LABELS).toEqual(['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'])
    expect(HOT_CUE_LABELS).toHaveLength(8)
  })

  it('gives each hot cue its own distinct identifiable colour', () => {
    expect(HOT_CUE_COLORS).toHaveLength(8)
    const unique = new Set(HOT_CUE_COLORS.map((c) => c.toLowerCase()))
    expect(unique.size).toBe(8)
    for (const c of HOT_CUE_COLORS) expect(c).toMatch(/^#[0-9a-fA-F]{6}$/)
  })
})
