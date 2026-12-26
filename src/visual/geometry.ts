import type { VisualParams } from './types'
import { paletteColor, COLOR_STORIES, paletteIndex } from './palettes'
import { hash11, type SpaceTreeData, SPLAT_STRIDE, TAU } from './sims'

const clamp = (v: number, a: number, b: number) => (v < a ? a : v > b ? b : v)
const clamp01 = (v: number) => clamp(v, 0, 1)
const fract = (x: number) => x - Math.floor(x)
const smoothstep = (a: number, b: number, x: number) => {
  const t = clamp((x - a) / (b - a || 1e-12), 0, 1)
  return t * t * (3 - 2 * t)
}
const sin = Math.sin
const cos = Math.cos

/** Amplitude curve from Amazing VR (`audioCurve` in vulkan_renderer.cpp). */
export function audioCurve(v: number): number {
  return clamp(Math.pow(clamp01(v), 0.65) * 1.15, 0, 1)
}

/** Project a view-space point (camera at origin looking -Z, 64° FOV) to stage p-space. */
export function projectX(x: number, z: number): number {
  return x / Math.max(0.6, -z * 1.2498)
}
export function projectY(y: number, z: number): number {
  return y / Math.max(0.6, -z * 1.2498)
}

function ctrlFromSignals(p: VisualParams): { d: number; s: number; m: number } {
  return {
    d: clamp((p.signals[3] - 0.5) * 2, -1.5, 1.5),
    s: clamp((p.signals[2] - 0.5) * 2, -1.5, 1.5),
    m: clamp((p.signals[1] - 0.5) * 2, -1.5, 1.5),
  }
}

/* ------------------------------------------------------------------ */
/* Petal / crystal instances (Amazing VR buildMeshes, 2D projection)   */
/* ------------------------------------------------------------------ */

export const MESH_STRIDE = 12
const MAX_MESH = 400

export class MeshBuilder {
  readonly data = new Float32Array(MAX_MESH * MESH_STRIDE)
  count = 0

  private push(
    x: number, y: number, angle: number, len: number, widthRatio: number,
    hue: number, glow: number, phase: number, seed: number, kind: number, unfold = 0, twist = 0,
  ): void {
    if (this.count >= MAX_MESH) return
    const o = this.count * MESH_STRIDE
    const d = this.data
    d[o] = x; d[o + 1] = y; d[o + 2] = angle; d[o + 3] = len
    d[o + 4] = widthRatio; d[o + 5] = hue; d[o + 6] = glow; d[o + 7] = phase
    d[o + 8] = seed; d[o + 9] = kind; d[o + 10] = unfold; d[o + 11] = twist
    this.count++
  }

  build(effect: number, p: VisualParams, aspect: number): void {
    this.count = 0
    const T = p.simTime
    const beat = p.beatPulse
    const aBass = audioCurve(p.audioBass)
    const aMid = audioCurve(p.audioMid)
    const aHigh = audioCurve(p.audioHigh)
    const aLevel = audioCurve(p.audioLevel)
    void aLevel
    const ctrl = ctrlFromSignals(p)
    const mass = p.axes.massGain
    const detail = p.axes.detailGain
    const struct = p.axes.structureGain

    const addPetal = (
      px: number, py: number, az: number, lenWorld: number, tilt: number,
      hue: number, glow: number, phase: number, seed: number, wide = 1, r0World = 0, z = -3.25,
      sway = 0,
    ) => {
      const wx = px + cos(az) * r0World
      const wy = py + sin(az) * r0World
      const x = projectX(wx, z)
      const y = projectY(wy, z)
      const foreshort = 0.55 + 0.45 * cos(tilt)
      const lenP = (lenWorld * (0.75 + 0.25 * mass) * foreshort * (1 + (struct - 1) * 0.10)) / Math.max(0.6, -z * 1.2498)
      const angle = az - Math.PI / 2 + sway
      this.push(x, y, angle, lenP, 0.86 * wide, hue, glow, phase, seed, 0, 0, sway)
    }
    const addCrystal = (
      px: number, py: number, z: number, angle: number, sWorld: number,
      hue: number, glow: number, phase: number, seed: number,
    ) => {
      const x = projectX(px, z)
      const y = projectY(py, z)
      const lenP = (sWorld * (0.85 + 0.15 * detail) * (1.45 + 0.35 * beat)) / Math.max(0.6, -z * 1.2498)
      this.push(x, y, angle, lenP, 1, hue, glow, phase, seed, 1)
    }

    if (effect === 0) {
      // Lotus Mandala: four unfolding rings (13/9/7/5) + six orbiting crystals.
      const C = { x: 0, y: 0, z: -3.25 }
      const ns = [13, 9, 7, 5]
      const r0s = [0.28, 0.17, 0.1, 0.05]
      const lens = [1.24, 0.98, 0.78, 0.55]
      const tilts = [0.1, 0.3, 0.58, 0.88]
      const cols = [0.04, 0.32, 0.61, 0.9]
      const rot = T * (0.07 + 0.22 * aBass)
      const structureSpeed = 0.75 + 0.25 * struct
      for (let r = 0; r < 4; r++) {
        for (let k = 0; k < ns[r]; k++) {
          const fk = k
          const az = rot + (fk * TAU) / ns[r] + r * 0.35 + 0.04 * sin(T * 0.3 * structureSpeed + r)
          const unfold = 0.5 + 0.5 * sin(T * (0.55 + 0.1 * r) * structureSpeed - r * 0.8 + fk * 0.15)
          const len = lens[r] * (0.9 + 0.14 * unfold + 0.04 * beat + 0.24 * aBass + 0.1 * aHigh)
          const tilt = tilts[r] * (0.72 + 0.28 * struct) + (0.07 + 0.03 * r) * sin(T * (0.8 + 0.4 * aMid) + r * 1.4 + fk * 0.5)
            + 0.06 * (1 - unfold) + 0.12 * aMid * sin(T * 1.1 + fk * 0.7 + r)
          const cant = 0.12 * sin(T * 0.6 + az * 2 + r) + 0.1 * aMid + 0.05 * ctrl.s
          const twist = 0.22 * sin(T * (0.5 + 0.4 * aMid) + fk) + 0.2 * aMid
          const colIdx = cols[r] + 0.07 * sin(T * 0.25 + az * 2) + 0.16 * aMid + 0.05 * ctrl.d
          const wide = 1 + 0.08 * sin(T * 0.4 + r + fk) + 0.12 * aHigh
          addPetal(C.x, C.y, az, len, tilt, colIdx, (0.8 + 0.22 * beat + 0.1 * unfold + 0.35 * aHigh) * (0.8 + 0.2 * detail),
            hash11(fk * 7.1 + r * 3.3), hash11(fk * 2.7 + r * 5.1), wide, r0s[r] * (1 + 0.04 * beat + 0.1 * aBass) * (0.6 + 0.4 * mass),
            C.z, cant + twist * 0.4)
        }
      }
      for (let k = 0; k < 6; k++) {
        const a = T * 0.45 + (k * TAU) / 6
        const cr = 0.14 * (1 + 0.35 * aBass + 0.15 * aMid)
        const s = (0.07 + 0.028 * beat) * (1 + 0.45 * aHigh)
        addCrystal(cos(a) * cr * 1.6, sin(a) * cr, C.z + 0.16, T * 0.4 + k, s, 0.95 + 0.05 * aMid,
          (1.15 + 0.45 * aHigh) * (0.8 + 0.2 * detail), hash11(k * 1.3), hash11(k * 2.1))
      }
    } else if (effect === 1) {
      // Helix Spirals: 52 petals/crystals wrapped around a double helix.
      for (let i = 0; i < 52; i++) {
        const fi = i
        const a = fi * 0.44 + T * (0.55 + 0.45 * aMid + 0.2 * ctrl.s)
        const R = (0.94 + 0.16 * sin(fi * 0.37 + T * 0.3)) * (1 + 0.28 * aBass) * (0.8 + 0.2 * mass)
        const z = -3.25 + 1.45 * (1 + 0.2 * aHigh) * cos(fi * 0.23 + T * 0.22)
        const px = cos(a) * R
        const py = sin(a) * R * 0.78
        const hue = fract(fi * 0.093 + T * 0.025 + 0.12 * aMid + 0.04 * ctrl.d)
        if (i % 3 === 0) {
          const tilt = 0.55 + 0.3 * sin(fi + T * structureMode(struct)) + 0.15 * aMid
          const len = (0.34 + 0.12 * hash11(fi + 1)) * (1 + 0.35 * aHigh)
          addPetal(px, py, a + 1.2 + 0.4 * sin(T * 0.5 + fi), len, tilt, hue,
            1.0 + 0.2 * beat + 0.35 * aHigh, hash11(fi * 1.7), hash11(fi * 2.9),
            1 + 0.12 * aHigh, 0, z, 0.25 * sin(T + fi) + 0.35 * sin(fi * 1.3 + T * (0.4 + 0.4 * aMid)))
        } else {
          const s = (0.065 + 0.075 * hash11(fi * 3.1 + 0.5)) * (1 + 0.35 * aHigh)
          addCrystal(px, py, z, T * 0.5 + fi, s, hue, (1.15 + 0.4 * aHigh) * (0.8 + 0.2 * detail), hash11(fi * 4.1), hash11(fi * 6.3))
        }
      }
    } else if (effect === 2) {
      // Flowing Ribbons: 30 drifting petals + 20 crystals released around the streams.
      const spread = clamp(aspect / 1.78, 0.75, 2.4)
      for (let i = 0; i < 30; i++) {
        const fi = i
        const rad = (0.62 + 1.15 * hash11(fi * 1.7 + 2.0)) * (1 + 0.22 * aBass) * (0.75 + 0.25 * mass)
        const ang = hash11(fi * 2.3 + 1.0) * TAU + T * (0.1 + 0.08 * hash11(fi * 3.1) + 0.28 * aMid + 0.1 * ctrl.s)
        const z = -2.4 - 2.2 * hash11(fi * 5.7 + 0.5) * (1 + 0.16 * aHigh)
        const px = cos(ang) * rad * 1.12 * spread
        const py = sin(ang) * rad * 0.72 + 0.24 * (1 + 0.35 * aBass) * sin(T * (0.6 + 0.4 * aMid) + fi * 1.7)
        addPetal(px, py, ang + 1.6 + T * 0.2 + 0.4 * sin(T * 0.4 + fi),
          0.22 + 0.2 * hash11(fi * 6.1 + 0.9), 0.45 + 0.55 * hash11(fi * 4.3 + 0.2) + 0.15 * sin(T + fi) + 0.15 * aMid,
          fract(fi * 0.137 + 0.2 + 0.12 * aMid), (0.9 + 0.2 * beat + 0.35 * aHigh) * (0.8 + 0.2 * detail),
          hash11(fi * 1.3), hash11(fi * 2.3), 1 + 0.3 * aHigh, 0, z, 0.22 * sin(T * 0.7 + fi) + 0.5 * sin(T * (0.5 + 0.4 * aMid) + fi * 2.0))
      }
      for (let i = 0; i < 20; i++) {
        const fi = i + 0.5
        const rad = (0.7 + 1.2 * hash11(fi * 2.9 + 4.0)) * (1 + 0.22 * aBass) * (0.75 + 0.25 * mass)
        const ang = hash11(fi * 1.9 + 6.0) * TAU - T * (0.08 + 0.07 * hash11(fi * 3.7) + 0.26 * aMid)
        const z = -2.2 - 2.6 * hash11(fi * 4.9 + 1.1) * (1 + 0.16 * aHigh)
        const px = cos(ang) * rad * 1.15 * spread
        const py = sin(ang) * rad * 0.68
        const s = (0.05 + 0.06 * hash11(fi * 5.3)) * (1 + 0.35 * aHigh)
        addCrystal(px, py, z, T * 0.4 + fi, s, fract(fi * 0.17 + 0.1 + 0.12 * aMid), (1.1 + 0.4 * aHigh) * (0.8 + 0.2 * detail), hash11(fi * 7.1), hash11(fi * 8.3))
      }
    } else if (effect === 3) {
      // Swarm Vortex: 44 petals/crystals caught in twin vortices.
      const spreadX = clamp(aspect / 2.0, 1, 2.4)
      for (let i = 0; i < 44; i++) {
        const fi = i
        const side = i % 2 === 0 ? 1 : -1
        const r = (0.18 + 0.85 * hash11(fi * 2.1 + 0.3)) * (1 + 0.2 * aBass) * (0.75 + 0.25 * mass)
        const th = fi * 1.3 + T * (0.5 + 0.6 / (0.4 + r) + 0.5 * aMid + 0.15 * ctrl.s) * side
        const z = -3.45 + (hash11(fi * 3.7) - 0.5) * 1.7 * (1 + 0.45 * aHigh)
        const px = side * 0.88 * (1 + 0.12 * aBass) * spreadX + cos(th) * r * spreadX
        const py = 0.04 * sin(T * 0.4 + side) + sin(th) * r * 0.82 + 0.06 * aMid * sin(T * 0.9 + fi)
        const hue = fract(fi * 0.173 + 0.1 + side * 0.12 + T * 0.02 + 0.12 * aMid)
        if (i % 4 === 0) {
          const tilt = 0.6 + 0.4 * sin(fi + T * structureMode(struct)) + 0.15 * aMid
          addPetal(px, py, th + 1.5, 0.28 + 0.16 * hash11(fi * 4.1), tilt, hue,
            (1.0 + 0.45 * aHigh) * (0.8 + 0.2 * detail), hash11(fi * 1.1), hash11(fi * 2.2), 1, 0, z, 0.3 * sin(T + fi) + 0.4 * sin(fi * 2 + T * (0.5 + 0.4 * aMid)))
        } else {
          const s = (0.055 + 0.075 * hash11(fi * 4.7)) * (1 + 0.35 * aHigh)
          addCrystal(px, py, z, T * 0.6 + fi, s, hue, (1.2 + 0.45 * aHigh) * (0.8 + 0.2 * detail), hash11(fi * 5.1), hash11(fi * 6.7))
        }
      }
    } else if (effect === 4) {
      // Particle Fields: 44 elemental petals/crystals across the near and mid field.
      const spread = clamp(aspect / 1.78, 0.75, 2.6)
      for (let i = 0; i < 44; i++) {
        const fi = i
        const z = -1.8 - 3.4 * hash11(fi * 3.53 + 2.4) * (1 + 0.15 * aHigh)
        const px = (hash11(fi * 1.31 + 0.4) - 0.5) * 4.8 * spread + 0.16 * aMid * sin(T * 0.7 + fi * 1.3)
        const py = (hash11(fi * 2.17 + 1.4) - 0.5) * 2.5 + 0.1 * (1 + 0.45 * aBass) * sin(T * (0.45 + 0.4 * aMid) + fi * 1.9)
        const len = (0.16 + 0.22 * hash11(fi * 4.71 + 3.1)) * (1 + 0.35 * aHigh)
        const hue = fract(fi * 0.181 + 0.08 + T * 0.015 + 0.12 * aMid)
        if (i % 2 === 0) {
          addPetal(px, py, T * (0.12 + 0.1 * hash11(fi * 5.1) + 0.18 * aBass) + fi * 1.7, len,
            0.5 + 0.5 * sin(T * 0.5 + fi * 1.3) + 0.2 * aMid, hue,
            (0.85 + 0.25 * sin(T * 1.2 + fi) + 0.35 * aHigh) * (0.8 + 0.2 * detail),
            hash11(fi * 6.1), hash11(fi * 7.3), 1, 0, z, 0.3 * sin(T * 0.4 + fi) + 0.4 * sin(T * (0.35 + 0.35 * aMid) + fi * 2.0))
        } else {
          const s = (0.045 + 0.07 * hash11(fi * 4.1 + 0.8)) * (1 + 0.35 * aHigh)
          addCrystal(px, py, z, T * 0.3 + fi, s, hue, (1.1 + 0.35 * aHigh) * (0.8 + 0.2 * detail), hash11(fi * 8.1), hash11(fi * 9.3))
        }
      }
    } else if (effect === 6) {
      // Alchemy Pulse: 12 outer + 8 inner petals and 24 crystals.
      const C = { x: 0, y: 0, z: -3.2 }
      for (let k = 0; k < 12; k++) {
        const fi = k
        const az = (fi * TAU) / 12 + T * (0.1 + 0.18 * aMid) + 0.12 * sin(T * (0.4 + 0.4 * aMid) + fi) + 0.12 * aBass * sin(fi)
        const len = 1.16 * (0.9 + 0.1 * p.energies[k % 4] + 0.1 * beat) * (1 + 0.25 * aBass)
        const tilt = 0.14 + 0.12 * sin(T * 0.9 + fi * 1.3) + 0.15 * aMid * sin(T * 1.2 + fi)
        const colIdx = 0.1 + 0.25 * (k % 4) + 0.05 * sin(T * 0.5 + fi) + 0.1 * aMid
        addPetal(C.x, C.y, az, len, tilt, colIdx,
          (0.85 + 0.3 * beat + 0.2 * p.energies[k % 4] + 0.35 * aHigh) * (0.8 + 0.2 * detail),
          hash11(fi * 2.3 + 0.7), hash11(fi * 3.9 + 0.1), 1, 0.24 * (0.6 + 0.4 * mass), C.z,
          0.14 * sin(T * 0.6 + fi) + 0.2 * sin(T * (0.5 + 0.5 * aMid) + fi))
      }
      for (let k = 0; k < 8; k++) {
        const fi = k
        const az = (fi * TAU) / 8 - T * (0.08 + 0.16 * aMid) + 0.2 + 0.1 * aHigh * sin(fi * 1.7)
        const len = 0.7 * (0.9 + 0.12 * p.energies[(k + 2) % 4] + 0.1 * beat) * (1 + 0.24 * aMid)
        const tilt = 0.74 + 0.2 * sin(T * 0.8 + fi * 1.1) + 0.14 * aHigh
        addPetal(C.x, C.y, az, len, tilt, 0.74 + 0.16 * (k % 2) + 0.1 * aHigh,
          (0.95 + 0.35 * beat + 0.35 * aHigh) * (0.8 + 0.2 * detail), hash11(fi * 4.3 + 1.7), hash11(fi * 5.1 + 2.3),
          1, 0.08 * (0.6 + 0.4 * mass), C.z, 0.15 * sin(T * 0.7 + fi) + 0.22 * sin(T * (0.5 + 0.5 * aMid) + fi * 2.0))
      }
      for (let k = 0; k < 24; k++) {
        const fi = k
        const a = (fi * TAU) / 24 * 1.6 + T * (0.18 + 0.22 * aMid)
        let rad = k < 14 ? 1.02 + 0.1 * beat + 0.06 * sin(T * 0.7 + fi) : 0.34 + 0.04 * sin(T + fi * 2.0)
        rad *= (1 + 0.22 * aBass + 0.1 * aHigh) * (0.72 + 0.28 * mass)
        const px = cos(a) * rad
        const py = sin(a) * rad * 0.92
        const s = (k < 14 ? 0.075 + 0.075 * beat + 0.045 * p.energies[k % 4] : 0.045 + 0.03 * beat) * (1 + 0.35 * aHigh)
        addCrystal(px, py, C.z + 0.25 * sin(a * 2.0 + T * 0.6), T * 0.5 + fi, s, 0.1 + 0.25 * (k % 4),
          (1.25 + 0.25 * beat) * (0.8 + 0.2 * detail), hash11(fi * 5.3 + 1.2), hash11(fi * 7.7 + 4.4))
      }
    } else if (effect === 8) {
      // Turing Bloom: five rings (11/9/7/5/3 petals) with RD textures + central crystal.
      const C = { x: 0, y: 0, z: -3.15 }
      const ns = [11, 9, 7, 5, 3]
      const lens = [1.28, 1.17, 1.02, 0.86, 0.67]
      const tilts = [0.16, 0.44, 0.74, 1.04, 1.3]
      const r0s = [0.03, 0.03, 0.028, 0.024, 0.02]
      const sSpeed = 0.75 + 0.25 * struct
      for (let r = 0; r < 5; r++) {
        for (let k = 0; k < ns[r]; k++) {
          const fk = k
          const az = (fk * TAU) / ns[r] + r * 0.32 + 0.08 * sin(T * (0.25 + 0.4 * aMid) * sSpeed + r * 1.1 + 0.5 * aMid)
          const len = lens[r] * (1 + 0.015 * sin(T * 0.8 + r + fk * 0.2)) * (1 + 0.18 * aBass + 0.08 * aHigh)
          const tilt = tilts[r] * (0.72 + 0.28 * struct) + 0.05 * sin(T * 0.7 + fk * 0.4 + r) + 0.04 * (beat - 0.5)
            + 0.16 * aMid * sin(T * 0.9 + fk * 0.6 + r)
          const wide = 1 + 0.04 * sin(fk * 1.3 + r)
          const colIdx = clamp(0.62 + 0.12 * aMid + 0.08 * aHigh + 0.04 * ctrl.d, 0, 1)
          addPetal(C.x, C.y, az, len, tilt, colIdx,
            (1.0 + 0.22 * beat + 0.06 * sin(T * 1.3 + fk + r) + 0.35 * aHigh) * (0.8 + 0.2 * detail),
            hash11(fk * 3.3 + r * 9.1 + 0.4), hash11(fk * 1.9 + r * 4.7 + 0.2),
            wide, r0s[r] * (0.6 + 0.4 * mass), C.z, 0.06 * sin(T * 0.5 + fk + r) + 0.12 * sin(T * (0.4 + 0.4 * aMid) + fk * 2 + r))
        }
      }
      const cs = 1 + 0.35 * aHigh + 0.15 * aBass
      addCrystal(0, 0, C.z + 0.18, T * 0.3, 0.09 * cs, 0.95, (1.3 + 0.4 * aHigh) * (0.8 + 0.2 * detail), 0.4, 0.8)
    } else if (effect === 16) {
      // Aurora Mycelium: 18 petals + 10 crystals around the canopy.
      const spread = clamp(aspect / 1.78, 0.75, 2.2)
      for (let i = 0; i < 18; i++) {
        const fi = i
        const a = (fi * TAU) / 18 + T * (0.06 + 0.15 * aMid) + 0.2 * sin(T * 0.3 + fi * 1.7)
        const rad = (0.82 + 0.42 * hash11(fi * 2.1 + 0.5)) * (1 + 0.2 * aBass) * (0.8 + 0.2 * mass)
        const z = -3.0 - 1.0 * hash11(fi * 3.3) * (1 + 0.14 * aHigh)
        const px = cos(a) * rad * 1.15 * spread
        const py = 0.02 + sin(a) * rad * 0.62 + 0.08 * sin(T * 0.5 + fi)
        const tilt = 0.55 + 0.3 * sin(T * 0.4 + fi) + 0.15 * aMid
        addPetal(px, py, a + 1.6 + 0.4 * sin(T * 0.4 + fi), 0.2 + 0.17 * hash11(fi * 4.9 + 0.3), tilt,
          fract(0.62 + 0.25 * hash11(fi * 1.3) + 0.12 * aMid),
          (1.05 + 0.25 * beat + 0.35 * aHigh) * (0.8 + 0.2 * detail),
          hash11(fi * 5.1), hash11(fi * 6.7), 1, 0, z, 0.2 * sin(T * 0.5 + fi) + 0.3 * sin(T * (0.3 + 0.4 * aMid) + fi * 2.0))
      }
      for (let i = 0; i < 10; i++) {
        const fi = i
        const a = (fi * TAU) / 10 - T * 0.08
        const z = -2.7 - 0.7 * hash11(fi * 2.7) * (1 + 0.16 * aHigh)
        const px = cos(a) * 1.05 * spread * (1 + 0.18 * aBass) * (0.75 + 0.25 * mass)
        const py = -0.14 + 0.18 * sin(a * 2.0 + T * 0.4)
        const s = (0.045 + 0.04 * hash11(fi * 3.1)) * (1 + 0.35 * aHigh)
        addCrystal(px, py, z, T * 0.4 + fi, s, 0.85 + 0.08 * aMid, (1.2 + 0.4 * aHigh) * (0.8 + 0.2 * detail), hash11(fi * 7.3), hash11(fi * 8.1))
      }
    }
  }
}

function structureMode(struct: number): number {
  // structureGain 1 = neutral; lets the structure axis modulate oscillation speed.
  return 0.65 + 0.35 * struct
}

/* ------------------------------------------------------------------ */
/* Ribbon pattern-brush geometry (buildRibbons port)                   */
/* ------------------------------------------------------------------ */

export interface RibbonLayerRanges {
  offset: number
  count: number
  mask: number
}

const RIBBON_SEGS = 144
const FLOATS_PER_VERT = 4
const VERTS_PER_LAYER = RIBBON_SEGS * 6 + 6
export const RIBBON_LAYER_MASK: Record<number, [number, number, number]> = {
  0: [0, 0.2, 0.4],
  1: [0.62, 0.42, 0.55],
  2: [0.62, 0.6, 0.58],
  3: [0.36, 0, 0.32],
  4: [0, 0, 0.28],
  6: [0.52, 0.36, 0.52],
}

export class RibbonBuilder {
  readonly data = new Float32Array(3 * VERTS_PER_LAYER * FLOATS_PER_VERT)
  readonly ranges: RibbonLayerRanges[] = [
    { offset: 0, count: 0, mask: 0 },
    { offset: 0, count: 0, mask: 0 },
    { offset: 0, count: 0, mask: 0 },
  ]
  // Preallocated scratch buffers keep the per-frame ribbon build allocation-free.
  private readonly sx = new Float32Array(RIBBON_SEGS + 1)
  private readonly sy = new Float32Array(RIBBON_SEGS + 1)
  private readonly lx = new Float32Array(RIBBON_SEGS + 1)
  private readonly ly = new Float32Array(RIBBON_SEGS + 1)
  private readonly lu = new Float32Array(RIBBON_SEGS + 1)
  private readonly rx = new Float32Array(RIBBON_SEGS + 1)
  private readonly ry = new Float32Array(RIBBON_SEGS + 1)
  private readonly ru = new Float32Array(RIBBON_SEGS + 1)
  private readonly cA = new Float32Array(3)
  private readonly cB = new Float32Array(3)
  private readonly cC = new Float32Array(3)

  /** Write the projected center point for layer/sample into out[0..2] (world x,y,z). */
  private centerInto(layer: number, s: number, T: number, aBass: number, aMid: number, aHigh: number, wideBanner: number, out: Float32Array): void {
    if (layer === 0) {
      const a = s * TAU * 2 + T * (0.42 + 0.45 * aMid)
      const R = (1.22 + 0.16 * sin(s * 10 + T * 0.5)) * (1 + 0.24 * aBass)
      out[0] = cos(a) * R
      out[1] = sin(a) * R * 0.72 + 0.08 * sin(a * 2 + T * 0.3)
      out[2] = -3.55 + 3.6 * (1 + 0.15 * aHigh) * (s - 0.5)
    } else if (layer === 1) {
      out[0] = (-3.2 * (1 + 0.1 * aBass) + 6.4 * (1 + 0.1 * aBass) * s) * wideBanner
      out[1] = 0.62 * (1 + 0.35 * aMid) * sin(s * 5.2 + T * (0.48 + 0.35 * aMid))
        + 0.22 * (1 + 0.35 * aHigh) * sin(s * 11 - T * (0.65 + 0.45 * aMid))
      out[2] = -3.25 + 0.85 * (1 + 0.25 * aHigh) * sin(s * 6.1 + T * 0.3)
    } else {
      const a = s * TAU * 1.25 + T * (0.24 + 0.35 * aMid)
      out[0] = 1.45 * (1 + 0.22 * aBass) * sin(a * 1.3 + 0.4) * (0.55 + 0.45 * wideBanner)
      out[1] = 0.72 * (1 + 0.3 * aMid) * sin(a * 2 + 0.8) + 0.15 * sin(a * 0.7)
      out[2] = -3.15 + 0.85 * (1 + 0.28 * aHigh) * sin(a + 0.5)
    }
  }

  build(effect: number, p: VisualParams, aspect: number): void {
    const mask = RIBBON_LAYER_MASK[effect]
    if (!mask) {
      for (const r of this.ranges) r.count = 0
      return
    }
    const T = p.simTime
    const aBass = audioCurve(p.audioBass)
    const aMid = audioCurve(p.audioMid)
    const aHigh = audioCurve(p.audioHigh)
    const aLevel = audioCurve(p.audioLevel)
    const ctrl = ctrlFromSignals(p)
    const wideBanner = clamp(aspect / 1.95, 1, 3.2)
    const mass = 0.75 + 0.25 * p.axes.massGain
    const detail = 0.8 + 0.2 * p.axes.detailGain
    const widths = [0.34, 0.34, 0.26]
    const uRepeats = [2.5, 3.2, 2.2]
    const scrolls = [0.15, -0.22, 0.1]
    const d = this.data
    const cA = this.cA, cB = this.cB, cC = this.cC
    const sx = this.sx, sy = this.sy
    const lx = this.lx, ly = this.ly, lu = this.lu
    const rx = this.rx, ry = this.ry, ru = this.ru
    for (let layer = 0; layer < 3; layer++) {
      const range = this.ranges[layer]
      range.mask = mask[layer]
      range.offset = layer * VERTS_PER_LAYER * FLOATS_PER_VERT
      range.count = 0
      if (range.mask <= 0.001) continue
      // Sample the projected center curve.
      for (let i = 0; i <= RIBBON_SEGS; i++) {
        const s = i / RIBBON_SEGS
        this.centerInto(layer, s, T, aBass, aMid, aHigh, wideBanner, cA)
        sx[i] = projectX(cA[0], cA[2])
        sy[i] = projectY(cA[1], cA[2])
      }
      // Build 2D ribbon quads from the projected tangent.
      for (let i = 0; i <= RIBBON_SEGS; i++) {
        const s = i / RIBBON_SEGS
        this.centerInto(layer, s, T, aBass, aMid, aHigh, wideBanner, cA)
        this.centerInto(layer, Math.min(1.001, s + 0.002), T, aBass, aMid, aHigh, wideBanner, cB)
        this.centerInto(layer, Math.max(-0.001, s - 0.002), T, aBass, aMid, aHigh, wideBanner, cC)
        const tx = projectX(cB[0], cB[2]) - projectX(cC[0], cC[2])
        const ty = projectY(cB[1], cB[2]) - projectY(cC[1], cC[2])
        const tl = Math.hypot(tx, ty) || 1
        const nx = -ty / tl
        const ny = tx / tl
        let w = widths[layer] * (0.74 + 0.26 * sin(Math.PI * clamp(s * 1.08, 0, 1)) + 0.12 * sin(s * 16 + T * 1.1 + layer * 1.7))
        w *= 1 + 0.30 * aBass + 0.14 * aHigh + 0.08 * aMid * sin(s * 12 + T * 2 + layer)
        w *= mass * detail
        const wP = Math.max(0.004, w / Math.max(0.6, -cA[2] * 1.2498))
        const cx = sx[i]
        const cy = sy[i]
        const u = s * uRepeats[layer] + scrolls[layer] * T + layer * 0.37 + 0.22 * aLevel + 0.10 * aHigh * sin(s * 8 + T) + 0.12 * ctrl.s
        lx[i] = cx - nx * wP
        ly[i] = cy - ny * wP
        lu[i] = u
        rx[i] = cx + nx * wP
        ry[i] = cy + ny * wP
        ru[i] = u + 0.12
      }
      let cursor = range.offset
      const put = (x: number, y: number, u: number, v: number) => {
        d[cursor++] = x
        d[cursor++] = y
        d[cursor++] = u
        d[cursor++] = v
      }
      for (let i = 0; i < RIBBON_SEGS; i++) {
        put(lx[i], ly[i], lu[i], 0)
        put(rx[i], ry[i], ru[i], 1)
        put(lx[i + 1], ly[i + 1], lu[i + 1], 0)
        put(rx[i], ry[i], ru[i], 1)
        put(rx[i + 1], ry[i + 1], ru[i + 1], 1)
        put(lx[i + 1], ly[i + 1], lu[i + 1], 0)
      }
      range.count = RIBBON_SEGS * 6
    }
  }
}

/* ------------------------------------------------------------------ */
/* Space-tree geometry (buildTreeLines port)                           */
/* ------------------------------------------------------------------ */

export const TREE_STRIDE = 8 // pos2, color4, uv2
const MAX_TREE_VERTS = 809 * 6 + 16
const MAX_TREE_BLOSSOM_VERTS = 520 * 6

function palAt(palette: number, x: number, out: [number, number, number]): [number, number, number] {
  return paletteColor(palette, x, out)
}

function palCycAt(palette: number, x: number, out: [number, number, number]): [number, number, number] {
  const stops = COLOR_STORIES[paletteIndex(palette)].stops
  let xx = fract(x) * 4
  const i = Math.floor(xx) % 4
  let f = fract(xx)
  f = f * f * (3 - 2 * f)
  const a = stops[i]
  const b = stops[i + 1]
  out[0] = a[0] + (b[0] - a[0]) * f
  out[1] = a[1] + (b[1] - a[1]) * f
  out[2] = a[2] + (b[2] - a[2]) * f
  return out
}

export class TreeBuilder {
  readonly branches = new Float32Array(MAX_TREE_VERTS * TREE_STRIDE)
  readonly blossoms = new Float32Array(MAX_TREE_BLOSSOM_VERTS * TREE_STRIDE)
  branchVerts = 0
  blossomVerts = 0
  private readonly c0: [number, number, number] = [0, 0, 0]
  private readonly c1: [number, number, number] = [0, 0, 0]

  build(effect: number, p: VisualParams, tree: SpaceTreeData, palette: number): void {
    this.branchVerts = 0
    this.blossomVerts = 0
    const T = p.simTime
    const aBass = audioCurve(p.audioBass)
    const aMid = audioCurve(p.audioMid)
    const aHigh = audioCurve(p.audioHigh)
    const ctrl = ctrlFromSignals(p)
    const mass = p.axes.massGain
    const detail = p.axes.detailGain
    let grow = 1
    let env = 1
    if (effect === 10) {
      const lt = ((T + 1.5) % 26 + 26) % 26
      grow = clamp(lt / 15 + 0.12 * aBass + 0.08 * (mass - 1), 0, 1)
      env = smoothstep(0, 0.45, lt) * (1 - smoothstep(24.6, 25.8, lt))
    } else {
      const lt = ((T + 4) % 30 + 30) % 30
      grow = clamp(0.86 + 0.14 * clamp(lt / 11, 0, 1) + 0.08 * aBass + 0.06 * (mass - 1), 0, 1)
    }
    const birthLim = grow * (tree.maxBirth + 0.8)
    const intensity = clamp(0.75 + 0.25 * detail + 0.2 * p.intensity, 0.4, 2.4)
    const d = this.branches
    let vc = 0
    const put = (x: number, y: number, r: number, g: number, b: number, a: number, u: number, v: number) => {
      if (vc >= MAX_TREE_VERTS * TREE_STRIDE) return
      d[vc++] = x; d[vc++] = y; d[vc++] = r; d[vc++] = g; d[vc++] = b; d[vc++] = a; d[vc++] = u; d[vc++] = v
    }
    for (const seg of tree.segments) {
      if (seg.birth > birthLim) continue
      if (vc + 6 * TREE_STRIDE > MAX_TREE_VERTS * TREE_STRIDE) break
      const birthFrac = seg.birth / Math.max(1, tree.maxBirth)
      const sway = (0.02 + 0.038 * aMid + 0.015 * ctrl.s)
        * sin(T * (0.7 + 0.6 * aMid) + seg.birth * 0.45 + seg.ay * 5 + 2 * aBass)
        * smoothstep(0.05, 0.55, birthFrac)
      const ax = seg.ax
      const ay = seg.ay
      const bx = seg.bx + sway
      const by = seg.by + sway * 0.4
      let dx = bx - ax
      let dy = by - ay
      const dl = Math.hypot(dx, dy) || 1
      dx /= dl
      dy /= dl
      const pxn = -dy
      const pyn = dx
      const hw = (0.0016 + seg.width * 0.62) * (1 + 0.28 * aBass + 0.14 * aHigh + 0.1 * (mass - 1)) + 0.0018
      const a0x = ax - pxn * hw
      const a0y = ay - pyn * hw
      const a1x = ax + pxn * hw
      const a1y = ay + pyn * hw
      const b0x = bx - pxn * hw * 0.62
      const b0y = by - pyn * hw * 0.62
      const b1x = bx + pxn * hw * 0.62
      const b1y = by + pyn * hw * 0.62
      const tcol = clamp01(birthFrac)
      const heightMix = smoothstep(-0.42, 0.28, seg.by)
      let base: [number, number, number]
      if (effect === 16) {
        palAt(palette, clamp(0.1 + 0.78 * tcol + 0.12 * heightMix + 0.12 * aMid + 0.05 * ctrl.d, 0, 1), this.c0)
        const warm = 0.24 + 0.16 * aHigh
        this.c1[0] = this.c0[0] * 0.82 + 1.0 * warm
        this.c1[1] = this.c0[1] * 0.82 + 0.72 * warm
        this.c1[2] = this.c0[2] * 0.82 + 0.28 * warm
        base = this.c1
      } else {
        base = palAt(palette, clamp(0.08 + 0.62 * tcol + 0.25 * heightMix + 0.12 * aMid + 0.05 * ctrl.d, 0, 1), this.c1)
      }
      const pulse = 0.82 + 0.18 * sin(T * (2.2 + 2.0 * aHigh) + seg.birth * 1.3 + seg.by * 9) + 0.12 * ctrl.s
      const alpha = (0.5 + 0.48 * tcol + 0.14 * heightMix) * env * pulse * (effect === 16 ? 0.8 : 0.95)
        * (0.88 + 0.26 * aHigh + 0.12 * aBass) * intensity
      const r = base[0] * 1.25, g = base[1] * 1.25, b = base[2] * 1.25
      put(a0x, a0y, r, g, b, alpha, -1, 0)
      put(a1x, a1y, r, g, b, alpha, 1, 0)
      put(b0x, b0y, r, g, b, alpha, -1, 1)
      put(a1x, a1y, r, g, b, alpha, 1, 0)
      put(b1x, b1y, r, g, b, alpha, 1, 1)
      put(b0x, b0y, r, g, b, alpha, -1, 1)
    }
    this.branchVerts = vc / TREE_STRIDE
    // Blossoms
    const bd = this.blossoms
    let bc = 0
    const putB = (x: number, y: number, r: number, g: number, b: number, a: number, u: number, v: number) => {
      if (bc >= MAX_TREE_BLOSSOM_VERTS * TREE_STRIDE) return
      bd[bc++] = x; bd[bc++] = y; bd[bc++] = r; bd[bc++] = g; bd[bc++] = b; bd[bc++] = a; bd[bc++] = u; bd[bc++] = v
    }
    for (const bl of tree.blossoms) {
      if (bl.birth > birthLim + 3) continue
      if (bc + 6 * TREE_STRIDE > MAX_TREE_BLOSSOM_VERTS * TREE_STRIDE) break
      const size = bl.size * (1.15 + 0.22 * sin(T * (1.8 + 2.0 * aHigh) + bl.hue * 20))
        * (1 + 0.6 * aHigh + 0.18 * aBass + 0.12 * ctrl.d) * (0.8 + 0.2 * detail) * (0.85 + 0.15 * mass)
      const col = palCycAt(palette, bl.hue + 0.04 * T * 0.3 + 0.1 * aMid + 0.05 * ctrl.d, this.c0)
      let r = col[0] * 1.5, g = col[1] * 1.5, b = col[2] * 1.5
      if (effect === 16) {
        r = r * 0.8 + 1.0 * (0.26 + 0.16 * aHigh)
        g = g * 0.8 + 0.78 * (0.26 + 0.16 * aHigh)
        b = b * 0.8 + 0.36 * (0.26 + 0.16 * aHigh)
      }
      const alpha = (0.58 + 0.34 * bl.sparkle) * env * (0.8 + 0.2 * sin(T * 2.4 + bl.hue * 30))
        * (effect === 16 ? 0.78 : 0.95) * (0.86 + 0.28 * aHigh + 0.12 * aBass) * intensity
      putB(bl.x - size, bl.y - size, r, g, b, alpha, -1, -1)
      putB(bl.x + size, bl.y - size, r, g, b, alpha, 1, -1)
      putB(bl.x - size, bl.y + size, r, g, b, alpha, -1, 1)
      putB(bl.x - size, bl.y + size, r, g, b, alpha, -1, 1)
      putB(bl.x + size, bl.y - size, r, g, b, alpha, 1, -1)
      putB(bl.x + size, bl.y + size, r, g, b, alpha, 1, 1)
    }
    this.blossomVerts = bc / TREE_STRIDE
  }
}

/* ------------------------------------------------------------------ */
/* Prism Splat instances (prepareSplatWorld port, 2D projection)       */
/* ------------------------------------------------------------------ */

export const SPLAT_INSTANCE_FLOATS = 10 // aPosOp(4), aAxes(4), aMisc(2)
export const SPLAT_SPARKLE_START = 3870

export class SplatBuilder {
  readonly data = new Float32Array(4390 * SPLAT_INSTANCE_FLOATS)
  count = 0
  private readonly tmp = new Float32Array(3)

  build(templates: Float32Array, p: VisualParams, aspect: number): void {
    const T = p.simTime
    const beat = p.beatPulse
    const aBass = audioCurve(p.audioBass)
    const aMid = audioCurve(p.audioMid)
    const aHigh = audioCurve(p.audioHigh)
    const aLevel = audioCurve(p.audioLevel)
    const ctrl = ctrlFromSignals(p)
    const mass = p.axes.massGain
    const detail = p.axes.detailGain
    const centerX = 0, centerY = 0.02, centerZ = -3.35
    const rotZ = 0.24 * sin(T * 0.22 + 0.4) + 0.05 * T * (1 + 0.6 * aMid) + 0.35 * aMid + 0.18 * ctrl.s
    const tiltX = 0.20 * sin(T * 0.17) + 0.22 * aMid * sin(T * 0.7)
    const tiltY = 0.15 * cos(T * 0.19) + 0.18 * aHigh * cos(T * 0.6)
    const scale = 1.08 * (1 + 0.035 * sin(T * 0.8) + 0.045 * (beat - 0.5)) * (1 + 0.16 * aBass + 0.05 * aHigh) * mass
    const cx = Math.cos(tiltX), sx = Math.sin(tiltX)
    const cy = Math.cos(tiltY), sy = Math.sin(tiltY)
    const cz = Math.cos(rotZ), sz = Math.sin(rotZ)
    // Combined rotation R = Rz * Rx * Ry (applied to v: Ry then Rx then Rz).
    const rot = (x: number, y: number, z: number, out: Float32Array, o: number) => {
      // Ry
      let x1 = x * cy + z * sy
      let y1 = y
      let z1 = -x * sy + z * cy
      // Rx
      let x2 = x1
      let y2 = y1 * cx - z1 * sx
      let z2 = y1 * sx + z1 * cx
      // Rz
      out[o] = x2 * cz - y2 * sz
      out[o + 1] = x2 * sz + y2 * cz
      out[o + 2] = z2
    }
    const sparkSpread = clamp(aspect / 2.0, 1, 2.2)
    const d = this.data
    let cursor = 0
    const tmp = this.tmp
    const n = templates.length / SPLAT_STRIDE
    for (let i = 0; i < n; i++) {
      const src = i * SPLAT_STRIDE
      const spx = templates[src], spy = templates[src + 1], spz = templates[src + 2]
      const sux = templates[src + 3], suy = templates[src + 4], suz = templates[src + 5]
      const svx = templates[src + 6], svy = templates[src + 7], svz = templates[src + 8]
      const opacity = templates[src + 9], hue = templates[src + 10], glow = templates[src + 11], emissive = templates[src + 12]
      const isSparkle = i >= SPLAT_SPARKLE_START
      // position
      rot(spx * scale, spy * scale, spz * scale, tmp, 0)
      const wpx = centerX + tmp[0]
      const wpy = centerY + tmp[1]
      const wpz = centerZ + tmp[2]
      // axes
      rot(sux, suy, suz, tmp, 0)
      const uxW = tmp[0], uyW = tmp[1]
      rot(svx, svy, svz, tmp, 0)
      const vxW = tmp[0], vyW = tmp[1]
      const inv = 1 / Math.max(0.6, -wpz * 1.2498)
      const px = projectX(isSparkle ? wpx * sparkSpread : wpx, wpz)
      const py = projectY(wpy, wpz)
      const ax = (isSparkle ? uxW * sparkSpread : uxW) * inv
      const ay = uyW * inv
      const bx = (isSparkle ? vxW * sparkSpread : vxW) * inv
      const by = vyW * inv
      const o = cursor
      d[o] = px; d[o + 1] = py
      d[o + 2] = clamp(opacity * (0.86 + 0.24 * aLevel) * (0.85 + 0.15 * detail), 0, 1.2)
      d[o + 3] = hue
      d[o + 4] = ax; d[o + 5] = ay; d[o + 6] = bx; d[o + 7] = by
      d[o + 8] = glow * (0.9 + 0.25 * beat) * (1 + 0.26 * aHigh + 0.1 * aBass) * (0.8 + 0.2 * detail)
      d[o + 9] = emissive * (0.85 + 0.2 * aHigh + 0.1 * ctrl.s)
      cursor += SPLAT_INSTANCE_FLOATS
    }
    this.count = n
    void ctrl
  }
}

/* ------------------------------------------------------------------ */
/* GPU sprite draw table (recordSprites)                               */
/* ------------------------------------------------------------------ */

export interface SpriteDraw {
  variant: number
  count: number
  size: number
  bright: number
}

export const SPRITE_DRAWS: Record<number, SpriteDraw[]> = {
  0: [{ variant: 3, count: 190, size: 0.95, bright: 0.95 }, { variant: 0, count: 60, size: 0.7, bright: 0.7 }, { variant: 2, count: 90, size: 0.8, bright: 0.45 }],
  1: [{ variant: 0, count: 360, size: 1.0, bright: 0.95 }, { variant: 5, count: 190, size: 0.95, bright: 0.85 }, { variant: 2, count: 100, size: 0.8, bright: 0.4 }],
  2: [{ variant: 5, count: 220, size: 0.95, bright: 0.85 }, { variant: 2, count: 130, size: 0.8, bright: 0.45 }, { variant: 3, count: 90, size: 0.85, bright: 0.65 }],
  3: [{ variant: 1, count: 820, size: 0.9, bright: 0.95 }, { variant: 2, count: 150, size: 0.8, bright: 0.4 }],
  4: [{ variant: 2, count: 380, size: 0.9, bright: 0.6 }, { variant: 4, count: 90, size: 0.95, bright: 0.85 }],
  5: [{ variant: 2, count: 70, size: 0.8, bright: 0.45 }, { variant: 5, count: 48, size: 0.7, bright: 0.65 }],
  6: [{ variant: 3, count: 150, size: 0.95, bright: 0.85 }, { variant: 0, count: 100, size: 0.85, bright: 0.75 }, { variant: 1, count: 200, size: 0.9, bright: 0.75 }, { variant: 4, count: 36, size: 0.85, bright: 0.8 }],
  7: [{ variant: 2, count: 80, size: 0.8, bright: 0.45 }, { variant: 4, count: 20, size: 0.7, bright: 0.65 }],
  8: [{ variant: 4, count: 32, size: 0.8, bright: 0.75 }, { variant: 3, count: 48, size: 0.7, bright: 0.65 }],
  9: [{ variant: 4, count: 14, size: 0.6, bright: 0.55 }],
  10: [{ variant: 4, count: 64, size: 0.95, bright: 0.8 }, { variant: 2, count: 80, size: 0.8, bright: 0.55 }],
  11: [{ variant: 2, count: 56, size: 0.8, bright: 0.45 }],
  12: [{ variant: 4, count: 18, size: 0.6, bright: 0.6 }],
  13: [{ variant: 2, count: 70, size: 0.7, bright: 0.45 }],
  14: [],
  15: [],
  16: [{ variant: 4, count: 56, size: 0.95, bright: 0.85 }, { variant: 2, count: 110, size: 0.8, bright: 0.5 }, { variant: 5, count: 70, size: 0.8, bright: 0.8 }],
}

/** Effects that have mesh overlay geometry (determines whether to build/draw it). */
export const MESH_EFFECTS = new Set([0, 1, 2, 3, 4, 6, 8, 16])
export { smoothstep }

/* Buffer capacities exported for the WebGL engine. */
export const MESH_MAX = MAX_MESH
export const RIBBON_TOTAL_FLOATS = 3 * VERTS_PER_LAYER * FLOATS_PER_VERT
export const RIBBON_VERTS_PER_LAYER = VERTS_PER_LAYER
export const TREE_MAX_VERTS = MAX_TREE_VERTS
export const TREE_MAX_BLOSSOM_VERTS = MAX_TREE_BLOSSOM_VERTS
export const SPLAT_MAX_COUNT = 4390
