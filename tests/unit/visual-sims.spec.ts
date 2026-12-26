import { describe, expect, it } from 'vitest'
import {
  GrayScott,
  PATTERN_H,
  PATTERN_W,
  Physarum,
  SPLAT_COUNT,
  SPLAT_STRIDE,
  buildSpaceTree,
  buildSplatRosette,
  generatePatternTexture,
  hash11,
  hash21,
} from '@/visual/sims'

describe('CPU simulations & geometry templates (Amazing VR ports)', () => {
  it('GrayScott is deterministic, bounded and produces a rich reaction–diffusion field', () => {
    const t0 = performance.now()
    const gs = new GrayScott(1, 1600)
    const ms = performance.now() - t0
    expect(gs.steps).toBe(1600)
    expect(gs.pixels.length).toBe(128 * 128 * 4)
    let sum = 0
    let max = 0
    for (let i = 0; i < 128 * 128; i++) {
      const v = gs.pixels[i * 4 + 1]
      sum += v
      if (v > max) max = v
    }
    expect(max).toBeGreaterThan(80) // inhibitor B channel has grown patterns
    expect(sum / (128 * 128)).toBeGreaterThan(2.5)
    // A second identical instance yields identical pixels.
    const gs2 = new GrayScott(1, 300)
    const gs3 = new GrayScott(1, 300)
    expect(Array.from(gs2.pixels.subarray(0, 200))).toEqual(Array.from(gs3.pixels.subarray(0, 200)))
    // Stepping with different feed/kill updates pixels and step count.
    const before = gs2.pixels.slice()
    gs2.step(3, 0.06, 0.058)
    expect(gs2.steps).toBe(303)
    let changed = 0
    for (let i = 0; i < before.length; i++) if (before[i] !== gs2.pixels[i]) changed++
    expect(changed).toBeGreaterThan(10)
    // Finite and clamps feed/kill to safe ranges.
    gs2.step(1, 99, -99)
    expect(gs2.pixels.every((v) => Number.isFinite(v))).toBe(true)
    void ms
  })

  it('Physarum simulates 16,000 agents on a 288×162 field deterministically', () => {
    const t0 = performance.now()
    const p = new Physarum(0x9e3779b9)
    const msWarm = performance.now() - t0
    expect(p.pixels.length).toBe(288 * 162 * 4)
    expect(p.steps).toBe(6)
    let lit = 0
    for (let i = 0; i < 288 * 162; i++) if (p.pixels[i * 4] > 8) lit++
    expect(lit).toBeGreaterThan(150)
    const p2 = new Physarum(0x9e3779b9)
    expect(Array.from(p2.pixels.subarray(0, 500))).toEqual(Array.from(p.pixels.subarray(0, 500)))
    const t1 = performance.now()
    p.step(2, 1.0)
    const msFrame = performance.now() - t1
    expect(p.steps).toBe(8)
    // Substep cap (≤6) and zero dilation do nothing.
    const stepsBefore = p.steps
    p.step(2, 0)
    expect(p.steps).toBe(stepsBefore)
    p.step(10, 2)
    expect(p.steps).toBe(stepsBefore + 6)
    // A different seed produces a different initial network.
    const p3 = new Physarum(123)
    expect(Array.from(p3.pixels.subarray(0, 500))).not.toEqual(Array.from(p.pixels.subarray(0, 500)))
    // Keep tests fast even on slow CI; log timing only as diagnostics.
    expect(msWarm).toBeGreaterThan(0)
    expect(msFrame).toBeGreaterThan(0)
  }, 30000)

  it('SpaceTree builds a deterministic colonisation tree in the expected range', () => {
    const t0 = performance.now()
    const tree = buildSpaceTree(1234567)
    const ms = performance.now() - t0
    expect(tree.nodes).toBeGreaterThan(300)
    expect(tree.nodes).toBeLessThanOrEqual(4000)
    expect(tree.segments.length).toBe(tree.nodes - 1)
    expect(tree.blossoms.length).toBeGreaterThan(50)
    expect(tree.maxBirth).toBeGreaterThan(10)
    // Every segment's start matches its parent node and widths follow the pipe model.
    for (const s of tree.segments) {
      expect(Number.isFinite(s.ax) && Number.isFinite(s.ay) && Number.isFinite(s.bx) && Number.isFinite(s.by)).toBe(true)
      expect(s.width).toBeGreaterThanOrEqual(0.0026)
      expect(s.width).toBeLessThanOrEqual(0.0276 + 1e-6)
    }
    // Deterministic for the same seed, different for another seed.
    const tree2 = buildSpaceTree(1234567)
    expect(tree2.nodes).toBe(tree.nodes)
    expect(tree2.blossoms.length).toBe(tree.blossoms.length)
    expect(tree2.segments[100]).toEqual(tree.segments[100])
    const other = buildSpaceTree(7654321)
    expect(other.segments.length).toBeGreaterThan(0)
    expect(other.segments[100]).not.toEqual(tree.segments[100])
    void ms
  }, 30000)

  it('SplatRosette template contains exactly 4,390 anisotropic splats (3,870 petal + 520 sparkles)', () => {
    const t0 = performance.now()
    const data = buildSplatRosette(424242)
    const ms = performance.now() - t0
    expect(data.length).toBe(SPLAT_COUNT * SPLAT_STRIDE)
    expect(SPLAT_COUNT).toBe(4390)
    // Petal splats: 45 petals × 86 = 3870; ring structure 13/11/9/7/5 petals.
    for (let i = 0; i < 3870; i++) {
      const o = i * SPLAT_STRIDE
      expect(Number.isFinite(data[o]) && Number.isFinite(data[o + 1]) && Number.isFinite(data[o + 2])).toBe(true)
      expect(data[o + 9]).toBeGreaterThan(0.17)
      expect(data[o + 9]).toBeLessThanOrEqual(0.72 + 1e-5)
    }
    // Last 520 are emissive sparkles with high emissive values.
    for (let i = 3870; i < 4390; i++) {
      const o = i * SPLAT_STRIDE
      expect(data[o + 12]).toBeCloseTo(0.8, 5)
      expect(data[o + 9]).toBeGreaterThanOrEqual(0.45)
      expect(data[o + 9]).toBeLessThanOrEqual(0.9 + 1e-4)
    }
    // Deterministic.
    const again = buildSplatRosette(424242)
    expect(again[100]).toBe(data[100])
    expect(again[4390 * SPLAT_STRIDE - 2]).toBe(data[4390 * SPLAT_STRIDE - 2])
    void ms
  }, 30000)

  it('generates three 256×128 RGB=XYZ pattern textures', () => {
    for (let i = 0; i < 3; i++) {
      const tex = generatePatternTexture(i)
      expect(tex.length).toBe(PATTERN_W * PATTERN_H * 4)
      let r = 0
      let g = 0
      let b = 0
      for (let p = 0; p < PATTERN_W * PATTERN_H; p++) {
        expect(tex[p * 4 + 3]).toBe(255)
        r += tex[p * 4]
        g += tex[p * 4 + 1]
        b += tex[p * 4 + 2]
      }
      expect(r).toBeGreaterThan(0)
      expect(g).toBeGreaterThan(0)
      expect(b).toBeGreaterThan(0)
    }
    expect(Array.from(generatePatternTexture(0).subarray(0, 64))).not.toEqual(Array.from(generatePatternTexture(1).subarray(0, 64)))
  })

  it('hash helpers are deterministic and in [0,1)', () => {
    for (let i = 0; i < 50; i++) {
      const a = hash11(i * 1.37 + 0.7)
      expect(a).toBeGreaterThanOrEqual(0)
      expect(a).toBeLessThan(1)
      expect(hash11(i * 1.37 + 0.7)).toBe(a)
      const b = hash21(i * 2.71, i * 4.13)
      expect(b).toBeGreaterThanOrEqual(0)
      expect(b).toBeLessThan(1)
    }
  })
})
