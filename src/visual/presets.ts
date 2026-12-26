/** Signature Color Story defaults per effect (matching the Amazing VR catalogue accent/composition). */
const EFFECT_PALETTE = [0, 9, 7, 9, 3, 0, 5, 2, 6, 10, 4, 11, 8, 5, 3, 10, 8]

export function defaultPaletteForEffect(effectIndex: number): number {
  const i = Math.max(0, Math.min(EFFECT_PALETTE.length - 1, Math.trunc(effectIndex)))
  return EFFECT_PALETTE[i]
}
