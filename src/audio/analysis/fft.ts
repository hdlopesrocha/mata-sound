/** Minimal in-place radix-2 FFT (pure TypeScript, runs in workers and Node tests). */
export class FFT {
  readonly size: number
  private readonly cosTable: Float32Array
  private readonly sinTable: Float32Array
  private readonly bitRev: Uint32Array

  constructor(size: number) {
    if (size < 2 || (size & (size - 1)) !== 0) throw new Error('FFT size must be a power of two')
    this.size = size
    const half = size >> 1
    this.cosTable = new Float32Array(half)
    this.sinTable = new Float32Array(half)
    for (let i = 0; i < half; i++) {
      this.cosTable[i] = Math.cos((-2 * Math.PI * i) / size)
      this.sinTable[i] = Math.sin((-2 * Math.PI * i) / size)
    }
    this.bitRev = new Uint32Array(size)
    const bits = Math.log2(size)
    for (let i = 0; i < size; i++) {
      let r = 0
      for (let b = 0; b < bits; b++) r |= ((i >> b) & 1) << (bits - 1 - b)
      this.bitRev[i] = r
    }
  }

  /** Forward transform. re and im are modified in place. */
  transform(re: Float32Array, im: Float32Array): void {
    const n = this.size
    for (let i = 0; i < n; i++) {
      const j = this.bitRev[i]
      if (j > i) {
        const tr = re[i]
        re[i] = re[j]
        re[j] = tr
        const ti = im[i]
        im[i] = im[j]
        im[j] = ti
      }
    }
    for (let len = 2; len <= n; len <<= 1) {
      const half = len >> 1
      const step = n / len
      for (let i = 0; i < n; i += len) {
        for (let j = 0, k = 0; j < half; j++, k += step) {
          const wr = this.cosTable[k]
          const wi = this.sinTable[k]
          const a = i + j
          const b = a + half
          const xr = re[b] * wr - im[b] * wi
          const xi = re[b] * wi + im[b] * wr
          re[b] = re[a] - xr
          im[b] = im[a] - xi
          re[a] += xr
          im[a] += xi
        }
      }
    }
  }
}

/** Magnitude spectrum of a real frame (returns the first half + 1 bins). */
export function magnitudeSpectrum(fft: FFT, frame: Float32Array, re: Float32Array, im: Float32Array, out: Float32Array): void {
  const n = fft.size
  for (let i = 0; i < n; i++) {
    re[i] = i < frame.length ? frame[i] : 0
    im[i] = 0
  }
  fft.transform(re, im)
  const bins = n / 2 + 1
  for (let i = 0; i < bins; i++) {
    out[i] = Math.sqrt(re[i] * re[i] + im[i] * im[i])
  }
}

/** In-place iterative FFT on plain number arrays / Float32Arrays. */
export function fftInPlace(re: Float32Array, im: Float32Array): void {
  new FFT(re.length).transform(re, im)
}
