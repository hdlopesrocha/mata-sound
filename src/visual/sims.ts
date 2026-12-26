/**
 * CPU procedural simulations and geometry templates ported from Amazing VR
 * (`app/src/main/cpp/effects.cpp`). All algorithms are deterministic, seeded
 * and bounded; they run on the main thread only when the visual engine's rAF
 * loop requests them (never in the audio thread).
 */

export const TAU = Math.PI * 2
export const PI = Math.PI

const clamp = (v: number, a: number, b: number) => (v < a ? a : v > b ? b : v)
const clamp01 = (v: number) => clamp(v, 0, 1)
const fract = (x: number) => x - Math.floor(x)
const smoothstep = (a: number, b: number, x: number) => {
  const t = clamp((x - a) / (b - a || 1e-12), 0, 1)
  return t * t * (3 - 2 * t)
}

/* ------------------------------------------------------------------ */
/* GLSL-compatible hash helpers (used to place geometry deterministically) */
/* ------------------------------------------------------------------ */

export function hash11(p: number): number {
  p = fract(p * 0.1031)
  p *= p + 33.33
  p *= p + p
  return fract(p)
}

export function hash21(px: number, py: number): number {
  let x = fract(px * 0.1031)
  let y = fract(py * 0.1031)
  let z = fract(px * 0.1031)
  const d = x * (y + 33.33) + y * (z + 33.33) + z * (x + 33.33)
  x += d
  y += d
  z += d
  return fract((x + y) * z)
}

export function hash22(px: number, py: number): [number, number] {
  let x = fract(px * 0.1031)
  let y = fract(py * 0.1030)
  let z = fract(px * 0.0973)
  const d = x * (y + 33.33) + y * (z + 33.33) + z * (x + 33.33)
  x += d
  y += d
  z += d
  return [fract((x + x) * z), fract((y + z) * y)]
}

/** Unsigned 32-bit xorshift, matching the C++ `rng` lambdas in effects.cpp. */
class XorShift {
  rng: number
  constructor(seed: number) {
    this.rng = seed >>> 0 || 1
  }
  next(): number {
    let r = this.rng >>> 0
    r = (r ^ (r << 13)) >>> 0
    r = (r ^ (r >>> 17)) >>> 0
    r = (r ^ (r << 5)) >>> 0
    this.rng = r
    return (r & 0xffffff) / 16777216
  }
}

/* ------------------------------------------------------------------ */
/* Gray–Scott reaction–diffusion (Turing Bloom, Aurora Mycelium)       */
/* ------------------------------------------------------------------ */

export class GrayScott {
  static readonly kW = 128
  static readonly kH = 128
  static readonly texSize = 128 * 128 * 4
  private readonly n = 128 * 128
  private a = new Float32Array(128 * 128)
  private b = new Float32Array(128 * 128)
  private a2 = new Float32Array(128 * 128)
  private b2 = new Float32Array(128 * 128)
  readonly pixels = new Uint8Array(GrayScott.texSize)
  steps = 0

  constructor(seed = 1, prewarmSteps = 1600) {
    this.init(seed, prewarmSteps)
  }

  init(seed: number, prewarmSteps = 1600): void {
    const kW = GrayScott.kW
    const kH = GrayScott.kH
    this.a.fill(1)
    this.b.fill(0)
    const seedAt = (nxp: number, nyp: number, rad: number) => {
      const cx = Math.floor(nxp * kW)
      const cy = Math.floor(nyp * kH)
      const r = Math.floor(rad)
      for (let y = cy - r; y <= cy + r; y++) {
        for (let x = cx - r; x <= cx + r; x++) {
          const xx = ((x % kW) + kW) % kW
          const yy = ((y % kH) + kH) % kH
          const dx = x - nxp * kW
          const dy = y - nyp * kH
          if (dx * dx + dy * dy <= rad * rad) {
            const i = yy * kW + xx
            this.b[i] = 1
            this.a[i] = 0.35
          }
        }
      }
    }
    seedAt(0.5, 0.5, 2.0)
    for (let k = 0; k < 11; k++) {
      const ang = (TAU * k) / 11 + 0.17 * hash11(seed + k)
      seedAt(0.5 + 0.3 * Math.cos(ang), 0.5 + 0.3 * Math.sin(ang), 1.7 + hash11(k + seed) * 0.8)
    }
    this.steps = 0
    if (prewarmSteps > 0) this.step(prewarmSteps, 0.0545, 0.062)
    else this.uploadPixels()
  }

  step(substeps: number, feed: number, kill: number): void {
    const kW = GrayScott.kW
    const kH = GrayScott.kH
    feed = clamp(feed, 0.03, 0.07)
    kill = clamp(kill, 0.055, 0.065)
    const n = Math.max(0, Math.min(2000, Math.floor(substeps)))
    const a = this.a
    const b = this.b
    const a2 = this.a2
    const b2 = this.b2
    const dA = 1.0
    const dB = 0.5
    for (let s = 0; s < n; s++) {
      for (let y = 0; y < kH; y++) {
        const yu = ((y - 1 + kH) % kH) * kW
        const yc = y * kW
        const yd = ((y + 1) % kH) * kW
        for (let x = 0; x < kW; x++) {
          const xl = x === 0 ? kW - 1 : x - 1
          const xr = x === kW - 1 ? 0 : x + 1
          const av = a[yc + x]
          const bv = b[yc + x]
          const la =
            0.2 * (a[yc + xl] + a[yc + xr] + a[yu + x] + a[yd + x]) +
            0.05 * (a[yu + xl] + a[yu + xr] + a[yd + xl] + a[yd + xr]) - av
          const lb =
            0.2 * (b[yc + xl] + b[yc + xr] + b[yu + x] + b[yd + x]) +
            0.05 * (b[yu + xl] + b[yu + xr] + b[yd + xl] + b[yd + xr]) - bv
          const abb = av * bv * bv
          a2[yc + x] = clamp(av + dA * la - abb + feed * (1 - av), 0, 1)
          b2[yc + x] = clamp(bv + dB * lb + abb - (kill + feed) * bv, 0, 1)
        }
      }
      // swap a ↔ a2, b ↔ b2
      this.a = a2
      this.a2 = a
      this.b = b2
      this.b2 = b
    }
    this.steps += n
    this.uploadPixels()
  }

  uploadPixels(): void {
    const a = this.a
    const b = this.b
    const tex = this.pixels
    const n = this.n
    for (let i = 0; i < n; i++) {
      const av = clamp01(a[i])
      const bv = clamp01(b[i])
      const o = i * 4
      tex[o] = (av * 255) | 0
      tex[o + 1] = (clamp01(bv * 2.55) * 255) | 0
      tex[o + 2] = (clamp01(bv * 4.8) * 255) | 0
      tex[o + 3] = 255
    }
  }
}

/* ------------------------------------------------------------------ */
/* Physarum polycephalum transport network (Mycelial Choir, Aurora)    */
/* ------------------------------------------------------------------ */

export class Physarum {
  static readonly kW = 288
  static readonly kH = 162
  static readonly kAgents = 16000
  static readonly texSize = 288 * 162 * 4
  private readonly w = Physarum.kW
  private readonly h = Physarum.kH
  private readonly agents: number
  private readonly ax: Float32Array
  private readonly ay: Float32Array
  private readonly aa: Float32Array
  private trail = new Float32Array(Physarum.kW * Physarum.kH)
  private trail2 = new Float32Array(Physarum.kW * Physarum.kH)
  readonly pixels = new Uint8Array(Physarum.texSize)
  private readonly foodX = [0.24, 0.73, 0.52, 0.86]
  private readonly foodY = [0.34, 0.3, 0.72, 0.74]
  private displayMax = 80.0
  steps = 0
  private rng: number
  private readonly agentCount: number

  constructor(seed = 0x9e3779b9, agentCount = Physarum.kAgents, prewarm = 6) {
    this.rng = (seed >>> 0) || 0x9e3779b9
    this.agentCount = Math.max(100, Math.min(Physarum.kAgents, Math.floor(agentCount)))
    this.agents = this.agentCount
    this.ax = new Float32Array(this.agents)
    this.ay = new Float32Array(this.agents)
    this.aa = new Float32Array(this.agents)
    for (let i = 0; i < this.agents; i++) {
      this.ax[i] = this.rand01() * this.w
      this.ay[i] = this.rand01() * this.h
      this.aa[i] = this.rand01() * TAU
    }
    this.displayMax = 80.0
    this.steps = 0
    if (prewarm > 0) this.step(prewarm, 1.0)
    else this.uploadPixels()
  }

  private rand01(): number {
    let r = this.rng >>> 0
    r = (r ^ (r << 13)) >>> 0
    r = (r ^ (r >>> 17)) >>> 0
    r = (r ^ (r << 5)) >>> 0
    this.rng = r
    return (r & 0xffffff) / 16777216
  }

  private sample(x: number, y: number): number {
    const kW = this.w
    const kH = this.h
    x = ((((x % kW) + kW) % kW))
    y = ((((y % kH) + kH) % kH))
    const x0 = Math.floor(x)
    const y0 = Math.floor(y)
    const x1 = x0 + 1 === kW ? 0 : x0 + 1
    const y1 = y0 + 1 === kH ? 0 : y0 + 1
    const fx = x - Math.floor(x)
    const fy = y - Math.floor(y)
    const tr = this.trail
    const a = tr[y0 * kW + x0]
    const b = tr[y0 * kW + x1]
    const c = tr[y1 * kW + x0]
    const d = tr[y1 * kW + x1]
    return (a * (1 - fx) + b * fx) * (1 - fy) + (c * (1 - fx) + d * fx) * fy
  }

  step(substeps: number, dilation: number): void {
    const n = Math.max(0, Math.min(6, Math.round(substeps * dilation)))
    if (n === 0) return
    const kW = this.w
    const kH = this.h
    const cellCount = kW * kH
    const dSense = 7.5
    const turn = 0.55
    const cTurn = Math.cos(turn)
    const sTurn = Math.sin(turn)
    const ax = this.ax
    const ay = this.ay
    const aa = this.aa
    const agents = this.agents
    for (let s = 0; s < n; s++) {
      const trail = this.trail
      for (let i = 0; i < agents; i++) {
        const x = ax[i]
        const y = ay[i]
        let a = aa[i]
        const ca = Math.cos(a)
        const sa = Math.sin(a)
        const hx = ca * dSense
        const hy = sa * dSense
        const F = this.sample(x + hx, y + hy)
        const dxl = hx * cTurn - hy * sTurn
        const dyl = hx * sTurn + hy * cTurn
        const dxr = hx * cTurn + hy * sTurn
        const dyr = -hx * sTurn + hy * cTurn
        const FL = this.sample(x + dxl, y + dyl)
        const FR = this.sample(x + dxr, y + dyr)
        if (F >= FL && F >= FR) {
          // keep heading
        } else if (FL > FR) {
          a += 0.42
        } else if (FR > FL) {
          a -= 0.84
        } else {
          a += (this.rand01() - 0.5) * 0.6
        }
        aa[i] = a
        let nx = x + Math.cos(a)
        let ny = y + Math.sin(a)
        if (nx < 0) nx += kW
        else if (nx >= kW) nx -= kW
        if (ny < 0) ny += kH
        else if (ny >= kH) ny -= kH
        ax[i] = nx
        ay[i] = ny
        const ix = nx < kW - 1 ? (nx < 0 ? 0 : nx | 0) : kW - 1
        const iy = ny < kH - 1 ? (ny < 0 ? 0 : ny | 0) : kH - 1
        trail[iy * kW + ix] += 4.2
      }
      // Diffuse (60% nine-point, 40% previous), decay and leak from food sources.
      const out = this.trail2
      for (let y = 0; y < kH; y++) {
        const yu = (y === 0 ? kH - 1 : y - 1) * kW
        const yc = y * kW
        const yd = (y === kH - 1 ? 0 : y + 1) * kW
        for (let x = 0; x < kW; x++) {
          const xl = x === 0 ? kW - 1 : x - 1
          const xr = x === kW - 1 ? 0 : x + 1
          const center = trail[yc + x]
          const diff =
            (4 * center +
              2 * (trail[yc + xl] + trail[yc + xr] + trail[yu + x] + trail[yd + x]) +
              (trail[yu + xl] + trail[yu + xr] + trail[yd + xl] + trail[yd + xr])) /
            16
          out[yc + x] = (0.6 * diff + 0.4 * center) * 0.91
        }
      }
      const radius = [16, 15, 17, 12]
      const strength = [0.5, 0.5, 0.55, 0.35]
      for (let f = 0; f < 4; f++) {
        const fx = this.foodX[f] * kW
        const fy = this.foodY[f] * kH
        const r = radius[f]
        const sigma2 = r * r * 0.36
        const x0 = Math.max(0, Math.floor(fx - r * 1.7))
        const x1 = Math.min(kW - 1, Math.floor(fx + r * 1.7))
        const y0 = Math.max(0, Math.floor(fy - r * 1.7))
        const y1 = Math.min(kH - 1, Math.floor(fy + r * 1.7))
        for (let y = y0; y <= y1; y++) {
          for (let x = x0; x <= x1; x++) {
            const dx = x - fx
            const dy = y - fy
            const g = Math.exp(-(dx * dx + dy * dy) / sigma2)
            out[y * kW + x] += strength[f] * g * 0.22
          }
        }
      }
      const tmp = this.trail
      this.trail = out
      this.trail2 = tmp
    }
    this.steps += n
    this.uploadPixels()
    void cellCount
  }

  uploadPixels(): void {
    const kW = this.w
    const kH = this.h
    const tr = this.trail
    let mx = 1
    for (let i = 0; i < kW * kH; i++) if (tr[i] > mx) mx = tr[i]
    this.displayMax = this.displayMax * 0.9 + mx * 0.1
    const inv = 1 / Math.max(18, this.displayMax * 1.02)
    const tex = this.pixels
    for (let i = 0; i < kW * kH; i++) {
      const v = clamp01(tr[i] * inv)
      const o = i * 4
      tex[o] = (v * 255) | 0
      tex[o + 1] = 0
      tex[o + 2] = 0
      tex[o + 3] = 255
    }
  }
}

/* ------------------------------------------------------------------ */
/* Space colonisation tree (Lumen Roots, Aurora Mycelium)              */
/* ------------------------------------------------------------------ */

export interface TreeSegment {
  ax: number
  ay: number
  bx: number
  by: number
  width: number
  birth: number
  depth: number
}

export interface TreeBlossom {
  x: number
  y: number
  size: number
  birth: number
  hue: number
  sparkle: number
}

export interface SpaceTreeData {
  segments: TreeSegment[]
  blossoms: TreeBlossom[]
  nodes: number
  maxBirth: number
}

export function buildSpaceTree(seed = 1234567): SpaceTreeData {
  const rng = new XorShift(seed)
  const rnd = () => rng.next()
  const gauss = () => {
    const u1 = Math.max(1e-6, rnd())
    const u2 = rnd()
    return Math.sqrt(-2 * Math.log(u1)) * Math.cos(TAU * u2)
  }
  const rootX = 0
  const rootY = -0.405
  interface Attr {
    x: number
    y: number
    active: boolean
  }
  const attrs: Attr[] = []
  const angles = [24, 45, 67, 89, 111, 133, 155]
  const radii = [0.47, 0.56, 0.59, 0.63, 0.59, 0.57, 0.48]
  for (let c = 0; c < 7; c++) {
    const a = (angles[c] * PI) / 180
    const cx = rootX + Math.cos(a) * radii[c]
    const cy = rootY + Math.sin(a) * radii[c]
    for (let k = 0; k < 86; k++) {
      let px = cx + gauss() * 0.062
      let py = cy + gauss() * 0.052
      px = clamp(px, -0.82, 0.82)
      py = clamp(py, -0.42, 0.4)
      attrs.push({ x: px, y: py, active: true })
    }
  }
  interface TNode {
    x: number
    y: number
    width: number
    birth: number
    parent: number
    depth: number
  }
  const nodes: TNode[] = []
  nodes.push({ x: rootX, y: rootY, width: 0.02, birth: 0, parent: -1, depth: 0 })
  {
    const topX = 0.012
    const topY = -0.105
    for (let s = 1; s <= 10; s++) {
      const t = s / 10
      const px = rootX + (topX - rootX) * t + 0.018 * Math.sin(t * 5.5)
      const py = rootY + (topY - rootY) * t
      const parent = nodes.length - 1
      nodes.push({ x: px, y: py, width: 0.02, birth: 0, parent, depth: s })
    }
  }
  const stepLen = 0.0155
  const di2 = 0.36 * 0.36
  const dk2 = 0.036 * 0.036
  let maxIter = 190
  let lastBirth = 0
  const votesX: number[] = []
  const votesY: number[] = []
  for (let iter = 0; iter < maxIter; iter++) {
    const n = nodes.length
    votesX.length = n
    votesY.length = n
    votesX.fill(0)
    votesY.fill(0)
    let any = false
    for (let ai = 0; ai < attrs.length; ai++) {
      const at = attrs[ai]
      if (!at.active) continue
      let best = -1
      let bestD = 1e9
      for (let i = 0; i < n; i++) {
        const dx = at.x - nodes[i].x
        const dy = at.y - nodes[i].y
        const d2 = dx * dx + dy * dy
        if (d2 < bestD) {
          bestD = d2
          best = i
        }
      }
      if (best < 0) continue
      if (bestD < dk2) {
        at.active = false
        continue
      }
      if (bestD < di2) {
        const d = Math.sqrt(bestD)
        votesX[best] += (at.x - nodes[best].x) / d
        votesY[best] += (at.y - nodes[best].y) / d
        any = true
      }
    }
    if (!any) break
    let added = 0
    for (let i = 0; i < n; i++) {
      const vx = votesX[i]
      const vy = votesY[i]
      const l = Math.sqrt(vx * vx + vy * vy)
      if (l < 1e-4) continue
      const npX = nodes[i].x + (vx / l) * stepLen
      const npY = nodes[i].y + (vy / l) * stepLen
      if (npY > 0.4 || Math.abs(npX) > 0.8) continue
      const birth = iter + 1
      nodes.push({ x: npX, y: npY, width: 0.01, birth, parent: i, depth: nodes[i].depth + 1 })
      lastBirth = Math.max(lastBirth, birth)
      added++
    }
    if (added === 0) break
    if (nodes.length > 4000) break
  }
  const n = nodes.length
  const children = new Int32Array(n)
  for (let i = 1; i < n; i++) children[nodes[i].parent]++
  const leaves = new Float32Array(n)
  for (let i = n - 1; i >= 0; i--) {
    if (children[i] === 0) leaves[i] = 1
    if (nodes[i].parent >= 0) leaves[nodes[i].parent] += leaves[i]
  }
  let maxLeaves = 1
  for (let i = 0; i < n; i++) if (leaves[i] > maxLeaves) maxLeaves = leaves[i]
  for (let i = 0; i < n; i++) {
    const f = Math.sqrt(leaves[i] / maxLeaves)
    nodes[i].width = 0.0026 + 0.025 * f
  }
  const maxBirth = Math.max(1, lastBirth)
  const segments: TreeSegment[] = []
  for (let i = 1; i < n; i++) {
    const p = nodes[i].parent
    segments.push({
      ax: nodes[p].x,
      ay: nodes[p].y,
      bx: nodes[i].x,
      by: nodes[i].y,
      width: nodes[i].width,
      birth: nodes[i].birth,
      depth: nodes[i].depth,
    })
  }
  const blossoms: TreeBlossom[] = []
  for (let i = 1; i < n; i++) {
    const tip = children[i] === 0
    const h = rnd()
    if (tip || (h > 0.86 && nodes[i].depth > 2)) {
      blossoms.push({
        x: nodes[i].x,
        y: nodes[i].y,
        size: tip ? 0.012 + 0.013 * rnd() : 0.006 + 0.006 * rnd(),
        birth: nodes[i].birth + (tip ? 5 : 1),
        hue: rnd(),
        sparkle: rnd(),
      })
    }
  }
  void maxIter
  return { segments, blossoms, nodes: n, maxBirth }
}

/* ------------------------------------------------------------------ */
/* Gaussian splat rosette template (Prism Splat Blossom)               */
/* ------------------------------------------------------------------ */

/** Per-splat template: pos(3), axisU(3), axisV(3), opacity, hue, glow, emissive → 13 floats. */
export const SPLAT_STRIDE = 13
export const SPLAT_COUNT = 4390

export function buildSplatRosette(seed = 424242): Float32Array {
  const rng = new XorShift(seed)
  const rnd = () => rng.next()
  const data = new Float32Array(SPLAT_COUNT * SPLAT_STRIDE)
  let idx = 0
  const push = (
    px: number, py: number, pz: number,
    ux: number, uy: number, uz: number,
    vx: number, vy: number, vz: number,
    opacity: number, hue: number, glow: number, emissive: number,
  ) => {
    const o = idx * SPLAT_STRIDE
    data[o] = px; data[o + 1] = py; data[o + 2] = pz
    data[o + 3] = ux; data[o + 4] = uy; data[o + 5] = uz
    data[o + 6] = vx; data[o + 7] = vy; data[o + 8] = vz
    data[o + 9] = opacity; data[o + 10] = hue; data[o + 11] = glow; data[o + 12] = emissive
    idx++
  }
  const counts = [13, 11, 9, 7, 5]
  const elevDeg = [-6, 15, 36, 58, 80]
  const lengths = [1.26, 1.19, 1.06, 0.9, 0.7]
  const widths = [0.27, 0.26, 0.245, 0.215, 0.17]
  const US = 17
  const VS = 5
  for (let r = 0; r < 5; r++) {
    const count = counts[r]
    const el = (elevDeg[r] * PI) / 180
    const ringOffset = r * 0.37
    for (let k = 0; k < count; k++) {
      const az = (TAU * k) / count + ringOffset
      const ca = Math.cos(az)
      const sa = Math.sin(az)
      const Dx = Math.cos(el) * ca
      const Dy = Math.cos(el) * sa
      const Dz = Math.sin(el)
      const Sx = -sa
      const Sy = ca
      const Sz = 0
      // N = normalize(cross(S, D))
      let Nx = Sy * Dz - Sz * Dy
      let Ny = Sz * Dx - Sx * Dz
      let Nz = Sx * Dy - Sy * Dx
      const nl = Math.hypot(Nx, Ny, Nz) || 1
      Nx /= nl; Ny /= nl; Nz /= nl
      const L = lengths[r]
      const W = widths[r]
      const curl = 0.14 + 0.12 * rnd()
      const petalHue = r * 0.17 + 0.08 * rnd()
      for (let iu = 0; iu < US; iu++) {
        const u = 0.06 + 0.92 * ((iu + 0.5) / US)
        const shape = Math.sin(PI * Math.pow(u, 0.82)) * (1 - 0.22 * u)
        const halfW = W * shape
        const cOff = curl * 0.35 * Math.sin(u * PI) * 0.5 - 0.1 * u * u
        const cX = Dx * (u * L) + Nx * cOff
        const cY = Dy * (u * L) + Ny * cOff
        const cZ = Dz * (u * L) + Nz * cOff
        for (let iv = 0; iv < VS; iv++) {
          let s = ((iv + 0.5) / VS) * 2 - 1
          s += (rnd() - 0.5) * 0.12
          s = clamp(s, -1.05, 1.05)
          const posX = cX + Sx * (s * halfW) + Nx * (0.11 * (1 - s * s) * shape)
          const posY = cY + Sy * (s * halfW) + Ny * (0.11 * (1 - s * s) * shape)
          const posZ = cZ + Sz * (s * halfW) + Nz * (0.11 * (1 - s * s) * shape)
          // tangent = normalize(D + N * (curl*0.35*cos(uπ)*1.4 - 0.20*u))
          const tm = curl * 0.35 * Math.cos(u * PI) * 1.4 - 0.2 * u
          let tx = Dx + Nx * tm
          let ty = Dy + Ny * tm
          let tz = Dz + Nz * tm
          const tl = Math.hypot(tx, ty, tz) || 1
          tx /= tl; ty /= tl; tz /= tl
          // across = normalize(S + N * (-0.22 * s * shape))
          let ax = Sx - Nx * 0.22 * s * shape
          let ay = Sy - Ny * 0.22 * s * shape
          let az2 = Sz - Nz * 0.22 * s * shape
          const al = Math.hypot(ax, ay, az2) || 1
          ax /= al; ay /= al; az2 /= al
          const rLong = (0.085 + 0.03 * shape) * (0.85 + 0.3 * rnd())
          const rShort = (0.038 + 0.018 * shape) * (0.85 + 0.3 * rnd())
          push(
            posX, posY, posZ,
            tx * rLong, ty * rLong, tz * rLong,
            ax * rShort, ay * rShort, az2 * rShort,
            clamp(0.28 + 0.32 * (1 - Math.abs(s)) + 0.18 * shape, 0.18, 0.72),
            clamp(petalHue + 0.28 * u + 0.05 * s, 0, 1),
            0.35 + 0.25 * shape + 0.2 * rnd(),
            (rnd() > 0.9 ? 0.8 : 0) + 0.12 * shape,
          )
        }
      }
      // Bright core splat near each petal root.
      push(
        Dx * 0.09, Dy * 0.09, Dz * 0.09,
        Dx * 0.075, Dy * 0.075, Dz * 0.075,
        Sx * 0.055, Sy * 0.055, Sz * 0.055,
        0.55, petalHue + 0.9, 0.9, 0.7,
      )
    }
  }
  for (let i = 0; i < 520; i++) {
    const a = rnd() * TAU
    const rad = 0.35 + 1.45 * Math.pow(rnd(), 0.7)
    const z = (rnd() - 0.35) * 1.2
    const px = Math.cos(a) * rad
    const py = Math.sin(a) * rad
    let ux = Math.cos(a + 1.2)
    let uy = Math.sin(a + 1.2)
    let uz = 0.35 * (rnd() - 0.5)
    const ul = Math.hypot(ux, uy, uz) || 1
    ux /= ul; uy /= ul; uz /= ul
    let vx = -Math.sin(a + 0.4)
    let vy = Math.cos(a + 0.4)
    let vz = 0.2 * (rnd() - 0.5)
    const vl = Math.hypot(vx, vy, vz) || 1
    vx /= vl; vy /= vl; vz /= vl
    const sz = 0.015 + 0.035 * Math.pow(rnd(), 2)
    const vs = sz * (0.35 + 0.5 * rnd())
    push(
      px, py, z,
      ux * sz, uy * sz, uz * sz,
      vx * vs, vy * vs, vz * vs,
      0.45 + 0.45 * rnd(), rnd(), 0.8 + 0.5 * rnd(), 0.8,
    )
  }
  return data
}

/* ------------------------------------------------------------------ */
/* Pattern brush textures (RGB = XYZ data, 1-bit mask in ribbon shader) */
/* ------------------------------------------------------------------ */

export const PATTERN_W = 256
export const PATTERN_H = 128

export function generatePatternTexture(index: number, w = PATTERN_W, h = PATTERN_H): Uint8Array {
  const rgba = new Uint8Array(w * h * 4)
  for (let y = 0; y < h; y++) {
    const v = (y + 0.5) / h
    for (let x = 0; x < w; x++) {
      const u = (x + 0.5) / w
      const X = u * TAU
      let R = 0
      let G = 0
      let B = 0
      if (index === 0) {
        const cyR = 0.5 + 0.15 * Math.sin(3 * X)
        const thR = 0.03 + 0.02 * Math.sin(2 * X + 1.3) * Math.sin(2 * X + 1.3)
        R = 1 - smoothstep(thR * 0.55, thR, Math.abs(v - cyR))
        const scallop = 0.5 + 0.5 * Math.sin(12 * X + 0.5 * Math.sin(3 * X))
        R *= 0.35 + 0.65 * smoothstep(0.18, 0.45, scallop)
        const cyG = 0.5 + 0.26 * Math.sin(2 * X + 0.8)
        const thG = 0.02 + 0.014 * Math.sin(4 * X + 0.4) * Math.sin(4 * X + 0.4)
        const curl = 0.5 + 0.5 * Math.sin(5 * X + 0.9)
        G = 1 - smoothstep(thG * 0.5, thG, Math.abs(v - cyG))
        G *= 0.3 + 0.7 * smoothstep(0.22, 0.42, curl + 0.15 * Math.sin(16 * X))
        const cyB = 0.5 - 0.17 * Math.sin(3 * X)
        const beads = Math.pow(clamp01(0.5 + 0.5 * Math.cos(14 * X)), 2)
        const beadMask = smoothstep(0.15, 0.55, 0.5 + 0.5 * Math.sin(14 * X))
        B = (1 - smoothstep(0.025, 0.05 + 0.03 * beads, Math.abs(v - cyB + 0.028 * Math.sin(9 * X)))) * beadMask
      } else if (index === 1) {
        const l1 = Math.abs(Math.sin(TAU * (4 * u + 2 * v)))
        const l2 = Math.abs(Math.sin(TAU * (4 * u - 2 * v)))
        R = 1 - smoothstep(0.08, 0.3, l1)
        G = 1 - smoothstep(0.08, 0.3, l2)
        const cu = (fract(4 * u) - 0.5) * 0.52
        const cv = v - 0.5
        const d = Math.sqrt(cu * cu + cv * cv)
        const ring = 1 - smoothstep(0.025, 0.07, Math.abs(d - 0.2))
        const dot = 1 - smoothstep(0.03, 0.065, d)
        const petals = 1 - smoothstep(0.025, 0.06, Math.abs(d - 0.31 - 0.04 * Math.cos(6 * Math.atan2(cv, cu))))
        B = Math.max(ring, Math.max(dot, petals))
        const edge = 1 - smoothstep(0.022, 0.05, Math.abs(Math.abs(v - 0.5) - 0.41 - 0.025 * Math.sin(8 * X)))
        R = Math.max(R, edge * 0.85)
      } else {
        const cyR = 0.5 + 0.21 * Math.sin(2 * X + 0.5)
        const thR = 0.026 + 0.018 * (0.5 + 0.5 * Math.sin(3 * X))
        R = 1 - smoothstep(thR * 0.5, thR, Math.abs(v - cyR))
        const cyG = 0.5 - 0.23 * Math.sin(2 * X + 1.2)
        const thG = 0.022 + 0.02 * (0.5 + 0.5 * Math.sin(3 * X + 1))
        G = 1 - smoothstep(thG * 0.5, thG, Math.abs(v - cyG))
        const cyB = 0.5 + 0.085 * Math.sin(5 * X + 2)
        const gate = smoothstep(-0.2, 0.3, Math.sin(9 * X + 0.7))
        B = (1 - smoothstep(0.018, 0.042, Math.abs(v - cyB))) * (0.25 + 0.75 * gate)
      }
      const o = (y * w + x) * 4
      rgba[o] = (clamp01(R) * 255) | 0
      rgba[o + 1] = (clamp01(G) * 255) | 0
      rgba[o + 2] = (clamp01(B) * 255) | 0
      rgba[o + 3] = 255
    }
  }
  return rgba
}
