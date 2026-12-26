/**
 * The 12 Color Stories from Amazing VR (`kPalettes` in vulkan_renderer.cpp).
 * Each palette is five linear-ish HDR RGB stops; `pal(x)` interpolates across them.
 */
export interface ColorStory {
  readonly index: number
  readonly name: string
  readonly stops: readonly [readonly [number, number, number], readonly [number, number, number], readonly [number, number, number], readonly [number, number, number], readonly [number, number, number]]
  readonly accent: string
}

export const COLOR_STORIES: readonly ColorStory[] = [
  {
    index: 0,
    name: 'Solar Lotus',
    accent: '#42f5e6',
    stops: [
      [0.03, 0.48, 0.56],
      [0.05, 0.76, 0.86],
      [0.93, 0.12, 0.52],
      [1.0, 0.55, 0.11],
      [1.0, 0.86, 0.6],
    ],
  },
  {
    index: 1,
    name: 'Deep Aurora',
    accent: '#3fe08a',
    stops: [
      [0.015, 0.04, 0.16],
      [0.03, 0.56, 0.5],
      [0.08, 0.83, 0.4],
      [0.46, 0.2, 0.95],
      [0.92, 0.9, 0.6],
    ],
  },
  {
    index: 2,
    name: 'Coral Garden',
    accent: '#ff6a55',
    stops: [
      [0.14, 0.08, 0.45],
      [1.0, 0.26, 0.29],
      [1.0, 0.52, 0.33],
      [0.94, 0.14, 0.58],
      [1.0, 0.85, 0.76],
    ],
  },
  {
    index: 3,
    name: 'Oceanic Portal',
    accent: '#38cfff',
    stops: [
      [0.01, 0.06, 0.25],
      [0.04, 0.36, 0.94],
      [0.04, 0.8, 0.84],
      [0.95, 0.3, 0.4],
      [0.88, 0.95, 1.0],
    ],
  },
  {
    index: 4,
    name: 'Violet Halo',
    accent: '#b35cff',
    stops: [
      [0.18, 0.05, 0.55],
      [0.7, 0.15, 0.94],
      [1.0, 0.5, 0.11],
      [0.07, 0.76, 0.92],
      [1.0, 0.88, 0.72],
    ],
  },
  {
    index: 5,
    name: 'Fire Alchemy',
    accent: '#ff8a4c',
    stops: [
      [0.35, 0.02, 0.12],
      [0.95, 0.09, 0.07],
      [1.0, 0.4, 0.045],
      [1.0, 0.7, 0.14],
      [1.0, 0.9, 0.7],
    ],
  },
  {
    index: 6,
    name: 'Emerald Canopy',
    accent: '#7fe04a',
    stops: [
      [0.015, 0.1, 0.09],
      [0.05, 0.52, 0.27],
      [0.33, 0.83, 0.21],
      [1.0, 0.64, 0.17],
      [0.94, 0.94, 0.74],
    ],
  },
  {
    index: 7,
    name: 'Jewel Dream',
    accent: '#4b8dff',
    stops: [
      [0.02, 0.03, 0.16],
      [0.07, 0.15, 0.72],
      [0.05, 0.7, 0.85],
      [1.0, 0.54, 0.1],
      [1.0, 0.92, 0.76],
    ],
  },
  {
    index: 8,
    name: 'Rose Nebula',
    accent: '#ff6bb5',
    stops: [
      [0.18, 0.03, 0.26],
      [0.85, 0.14, 0.44],
      [1.0, 0.43, 0.7],
      [1.0, 0.66, 0.21],
      [0.85, 0.7, 1.0],
    ],
  },
  {
    index: 9,
    name: 'Electric Prism',
    accent: '#3fd4ff',
    stops: [
      [0.05, 0.15, 0.95],
      [0.05, 0.78, 1.0],
      [0.1, 0.88, 0.34],
      [1.0, 0.83, 0.1],
      [1.0, 0.15, 0.44],
    ],
  },
  {
    index: 10,
    name: 'Sakura Dusk',
    accent: '#ff9cc4',
    stops: [
      [0.12, 0.04, 0.26],
      [0.88, 0.33, 0.64],
      [1.0, 0.63, 0.6],
      [1.0, 0.77, 0.34],
      [1.0, 0.9, 0.88],
    ],
  },
  {
    index: 11,
    name: 'Cyan Bloom',
    accent: '#2be8d0',
    stops: [
      [0.01, 0.05, 0.16],
      [0.04, 0.68, 0.76],
      [0.14, 0.93, 0.76],
      [1.0, 0.28, 0.6],
      [1.0, 0.84, 0.68],
    ],
  },
]

export const LUT_NAMES = ['JEWEL', 'EMBER', 'GLACIER'] as const

export function paletteIndex(index: number): number {
  return ((Math.round(index) % COLOR_STORIES.length) + COLOR_STORIES.length) % COLOR_STORIES.length
}

/** Flat 15-float palette uniform for WebGL (5 RGB stops). */
export function paletteToUniform(index: number, out: Float32Array, offset = 0): Float32Array {
  const p = COLOR_STORIES[paletteIndex(index)]
  for (let i = 0; i < 5; i++) {
    out[offset + i * 3] = p.stops[i][0]
    out[offset + i * 3 + 1] = p.stops[i][1]
    out[offset + i * 3 + 2] = p.stops[i][2]
  }
  return out
}

/** JS palette lookup matching `pal(x)` in Amazing VR (for CPU overlay colours). */
export function paletteColor(index: number, x: number, out: [number, number, number] = [0, 0, 0]): [number, number, number] {
  const stops = COLOR_STORIES[paletteIndex(index)].stops
  const c = Math.max(0, Math.min(1, x)) * 4
  const i = Math.floor(c)
  let f = c - i
  f = f * f * (3 - 2 * f)
  const j = Math.min(i + 1, 4)
  out[0] = stops[i][0] + (stops[j][0] - stops[i][0]) * f
  out[1] = stops[i][1] + (stops[j][1] - stops[i][1]) * f
  out[2] = stops[i][2] + (stops[j][2] - stops[i][2]) * f
  return out
}

/** Hack-free palette colour mix for CPU geometry (same smoothstep interpolation as pal()). */
export function lerpPaletteStops(a: number, b: number, t: number, out: Float32Array, offset = 0): void {
  const pa = COLOR_STORIES[paletteIndex(a)].stops
  const pb = COLOR_STORIES[paletteIndex(b)].stops
  const k = Math.max(0, Math.min(1, t))
  for (let i = 0; i < 5; i++) {
    out[offset + i * 3] = pa[i][0] + (pb[i][0] - pa[i][0]) * k
    out[offset + i * 3 + 1] = pa[i][1] + (pb[i][1] - pa[i][1]) * k
    out[offset + i * 3 + 2] = pa[i][2] + (pb[i][2] - pa[i][2]) * k
  }
}
