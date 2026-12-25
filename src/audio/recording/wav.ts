/** WAV (RIFF PCM 16-bit) encoding from Int16 chunks — pure & testable. */

export function encodeWavFromPcm16(chunks: Int16Array[], sampleRate: number, channels = 2): ArrayBuffer {
  let frames = 0
  for (const c of chunks) frames += Math.floor(c.length / channels)
  const dataBytes = frames * channels * 2
  const buffer = new ArrayBuffer(44 + dataBytes)
  const view = new DataView(buffer)
  const writeStr = (offset: number, s: string) => {
    for (let i = 0; i < s.length; i++) view.setUint8(offset + i, s.charCodeAt(i))
  }
  writeStr(0, 'RIFF')
  view.setUint32(4, 36 + dataBytes, true)
  writeStr(8, 'WAVE')
  writeStr(12, 'fmt ')
  view.setUint32(16, 16, true)
  view.setUint16(20, 1, true) // PCM
  view.setUint16(22, channels, true)
  view.setUint32(24, sampleRate, true)
  view.setUint32(28, sampleRate * channels * 2, true)
  view.setUint16(32, channels * 2, true)
  view.setUint16(34, 16, true)
  writeStr(36, 'data')
  view.setUint32(40, dataBytes, true)
  const out = new Int16Array(buffer, 44, frames * channels)
  let offset = 0
  for (const c of chunks) {
    out.set(c, offset)
    offset += c.length
  }
  return buffer
}

/** Build a WAV File/Blob from raw float chunks (used in tests and diagnostics). */
export function floatChunksToInt16(chunks: Float32Array[]): Int16Array[] {
  return chunks.map((chunk) => {
    const out = new Int16Array(chunk.length)
    for (let i = 0; i < chunk.length; i++) {
      const v = Math.max(-1, Math.min(1, chunk[i]))
      out[i] = v < 0 ? Math.round(v * 0x8000) : Math.round(v * 0x7fff)
    }
    return out
  })
}

/** Parse a PCM WAV header (diagnostics / tests). */
export function parseWavHeader(buffer: ArrayBuffer): {
  riff: string
  riffSize: number
  wave: string
  channels: number
  sampleRate: number
  bitsPerSample: number
  dataBytes: number
} {
  const view = new DataView(buffer)
  const str = (o: number, n: number) => String.fromCharCode(...new Uint8Array(buffer, o, n))
  return {
    riff: str(0, 4),
    riffSize: view.getUint32(4, true),
    wave: str(8, 4),
    channels: view.getUint16(22, true),
    sampleRate: view.getUint32(24, true),
    bitsPerSample: view.getUint16(34, true),
    dataBytes: view.getUint32(40, true),
  }
}
