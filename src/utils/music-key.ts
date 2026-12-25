import type { KeyMode, MusicalKey } from '@/types'

export const PITCH_CLASS_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'] as const

/** Camelot wheel: pitch class + mode -> camelot code. */
const CAMELOT_MAJOR = ['8B', '3B', '10B', '5B', '12B', '7B', '2B', '9B', '4B', '11B', '6B', '1B']
const CAMELOT_MINOR = ['5A', '12A', '7A', '2A', '9A', '4A', '11A', '6A', '1A', '8A', '3A', '10A']

export function camelotFor(tonic: number, mode: KeyMode): string {
  const t = ((tonic % 12) + 12) % 12
  return mode === 'major' ? CAMELOT_MAJOR[t] : CAMELOT_MINOR[t]
}

export function keyNameFor(tonic: number, mode: KeyMode): string {
  const t = ((tonic % 12) + 12) % 12
  return `${PITCH_CLASS_NAMES[t]} ${mode === 'major' ? 'maj' : 'min'}`
}

export function makeMusicalKey(tonic: number, mode: KeyMode, confidence = 1): MusicalKey {
  const t = ((tonic % 12) + 12) % 12
  return {
    tonic: t,
    mode,
    name: keyNameFor(t, mode),
    camelot: camelotFor(t, mode),
    confidence,
  }
}

export function parseCamelot(code: string): { tonic: number; mode: KeyMode } | null {
  const m = /^(\d{1,2})([AB])$/i.exec(code.trim())
  if (!m) return null
  const num = Number(m[1])
  if (num < 1 || num > 12) return null
  const mode: KeyMode = m[2].toUpperCase() === 'B' ? 'major' : 'minor'
  const table = mode === 'major' ? CAMELOT_MAJOR : CAMELOT_MINOR
  const idx = table.indexOf(`${num}${m[2].toUpperCase()}`)
  return idx >= 0 ? { tonic: idx, mode } : null
}

/**
 * Compatible keys (Camelot neighbours): same key, +/-1 on the wheel, and relative major/minor.
 * Returns camelot codes.
 */
export function compatibleCamelot(code: string): string[] {
  const parsed = parseCamelot(code)
  if (!parsed) return []
  const num = Number(code.slice(0, -1))
  const letter = code.slice(-1).toUpperCase()
  const wrap = (n: number) => ((n - 1 + 12) % 12) + 1
  const other = letter === 'A' ? 'B' : 'A'
  return [`${num}${letter}`, `${wrap(num + 1)}${letter}`, `${wrap(num - 1)}${letter}`, `${num}${other}`]
}

/**
 * Semitone distance required to move key A to key B (shortest, -5..+6).
 * Relative major/minor pairs need no shift (0). Otherwise the shortest tonic
 * distance is returned.
 */
export function semitoneDistance(from: { tonic: number; mode: KeyMode }, to: { tonic: number; mode: KeyMode }): number {
  const isRelative =
    from.mode !== to.mode &&
    ((from.mode === 'minor' && (from.tonic + 3) % 12 === to.tonic) ||
      (from.mode === 'major' && (to.tonic + 3) % 12 === from.tonic))
  if (isRelative) return 0
  let d = (((to.tonic - from.tonic) % 12) + 12) % 12
  if (d > 6) d -= 12
  return d
}

/** Krumhansl-Schmuckler key profiles (C major / C minor). */
export const KS_MAJOR_PROFILE = [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88]
export const KS_MINOR_PROFILE = [6.33, 2.68, 3.52, 5.38, 2.6, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17]

function correlate(a: number[], b: number[]): number {
  const n = a.length
  let ma = 0
  let mb = 0
  for (let i = 0; i < n; i++) {
    ma += a[i]
    mb += b[i]
  }
  ma /= n
  mb /= n
  let num = 0
  let da = 0
  let db = 0
  for (let i = 0; i < n; i++) {
    const xa = a[i] - ma
    const xb = b[i] - mb
    num += xa * xb
    da += xa * xa
    db += xb * xb
  }
  const den = Math.sqrt(da * db)
  return den > 1e-12 ? num / den : 0
}

/**
 * Estimate the key from a 12-bin chroma vector (pitch class energy) using
 * Krumhansl-Schmuckler profile correlation over all 24 keys.
 */
export function estimateKeyFromChroma(chroma: number[]): MusicalKey {
  const total = chroma.reduce((s, v) => s + v, 0)
  if (total <= 1e-9) return makeMusicalKey(0, 'major', 0)
  let best = { tonic: 0, mode: 'major' as KeyMode, score: -Infinity }
  let second = -Infinity
  for (let tonic = 0; tonic < 12; tonic++) {
    for (const mode of ['major', 'minor'] as KeyMode[]) {
      const profile = mode === 'major' ? KS_MAJOR_PROFILE : KS_MINOR_PROFILE
      // Rotate chroma so that the candidate tonic is at index 0.
      const rotated = new Array<number>(12)
      for (let i = 0; i < 12; i++) rotated[i] = chroma[(tonic + i) % 12]
      const score = correlate(rotated, profile)
      if (score > best.score) {
        second = best.score
        best = { tonic, mode, score }
      } else if (score > second) {
        second = score
      }
    }
  }
  const confidence = Math.max(0, Math.min(1, 0.5 + (best.score - second) * 2 + best.score * 0.25))
  return makeMusicalKey(best.tonic, best.mode, confidence)
}
