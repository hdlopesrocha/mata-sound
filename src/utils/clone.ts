/**
 * Deep-clone plain / reactive data for storage while preserving typed arrays.
 *
 * `JSON.parse(JSON.stringify(x))` turns Uint8Array waveform peaks into plain
 * `{ "0": .., "1": .. }` objects, which breaks waveform rendering after the
 * track is restored from IndexedDB. This clone copies typed arrays as typed
 * arrays, arrays as arrays and unwraps Vue reactive proxies into plain objects.
 */
export function clonePlain<T>(value: T): T {
  if (value === null || typeof value !== 'object') return value
  if (ArrayBuffer.isView(value)) {
    if (value instanceof DataView) {
      return new DataView(value.buffer.slice(value.byteOffset, value.byteOffset + value.byteLength)) as unknown as T
    }
    const view = value as unknown as { constructor: new (src: ArrayLike<number>) => T }
    return new view.constructor(value as unknown as ArrayLike<number>)
  }
  if (Array.isArray(value)) {
    return value.map((item) => clonePlain(item)) as unknown as T
  }
  if (value instanceof Date) {
    return new Date(value.getTime()) as unknown as T
  }
  const out: Record<string, unknown> = {}
  for (const key of Object.keys(value as Record<string, unknown>)) {
    out[key] = clonePlain((value as Record<string, unknown>)[key])
  }
  return out as T
}

/** Revive a byte peak field that may have been stored as a plain numeric-key object by older builds. */
export function reviveBytes(value: unknown): Uint8Array | null {
  if (ArrayBuffer.isView(value)) {
    if (value instanceof Uint8Array) return value
    return new Uint8Array(value.buffer.slice(value.byteOffset, value.byteOffset + value.byteLength))
  }
  if (Array.isArray(value)) return Uint8Array.from(value as number[])
  if (value && typeof value === 'object') {
    const obj = value as Record<string, unknown>
    const keys = Object.keys(obj)
    if (keys.length > 0 && keys.every((k) => /^\d+$/.test(k))) {
      let max = 0
      for (const k of keys) {
        const n = Number(k)
        if (n > max) max = n
      }
      const out = new Uint8Array(max + 1)
      for (const k of keys) out[Number(k)] = Number(obj[k]) & 0xff
      return out
    }
  }
  return null
}
