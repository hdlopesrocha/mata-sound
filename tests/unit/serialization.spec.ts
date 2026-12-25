import { describe, expect, it } from 'vitest'
import { clonePlain, reviveBytes } from '@/utils/clone'

describe('clonePlain / reviveBytes — IndexedDB analysis persistence', () => {
  it('clonePlain deep-clones tracks while preserving Uint8Array waveform/overview peaks', () => {
    const original = {
      id: 't1',
      analysis: {
        grid: { bpm: 128, firstBeat: 0.084 },
        waveform: {
          columnRate: 60,
          low: new Uint8Array([1, 2, 3]),
          mid: new Uint8Array([4, 5, 6]),
          high: new Uint8Array([7, 8, 9]),
        },
        overview: {
          low: new Uint8Array([10, 11]),
          mid: new Uint8Array([12, 13]),
          high: new Uint8Array([14, 15]),
        },
      },
      hotCues: [null, { position: 4.2, color: '#ff4d6d', label: 'B' }],
      cuePoint: 1.5,
    }
    const copy = clonePlain(original)
    expect(copy).not.toBe(original)
    expect(copy.analysis).not.toBe(original.analysis)
    expect(ArrayBuffer.isView(copy.analysis.waveform.low)).toBe(true)
    expect(copy.analysis.waveform.low).toBeInstanceOf(Uint8Array)
    expect(Array.from(copy.analysis.waveform.low)).toEqual([1, 2, 3])
    expect(Array.from(copy.analysis.waveform.high)).toEqual([7, 8, 9])
    expect(Array.from(copy.analysis.overview.high)).toEqual([14, 15])
    expect(copy.analysis.grid).toEqual({ bpm: 128, firstBeat: 0.084 })
    expect(copy.hotCues[1]).toEqual({ position: 4.2, color: '#ff4d6d', label: 'B' })
    expect(copy.cuePoint).toBe(1.5)
    // Mutating the copy must not mutate the original.
    copy.analysis.waveform.low[0] = 99
    copy.hotCues[1]!.position = 9.9
    expect(original.analysis.waveform.low[0]).toBe(1)
    expect(original.hotCues[1]!.position).toBe(4.2)
  })

  it('clonePlain handles arrays, Date instances and primitive values', () => {
    const date = new Date(1700000000000)
    const source = { list: [{ a: 1 }, { a: 2 }], date, n: 4, s: 'x', b: true, nil: null }
    const copy = clonePlain(source)
    expect(copy.list).toEqual([{ a: 1 }, { a: 2 }])
    expect(copy.list).not.toBe(source.list)
    expect(copy.list[0]).not.toBe(source.list[0])
    expect(copy.date).toBeInstanceOf(Date)
    expect(copy.date.getTime()).toBe(date.getTime())
    expect(copy.date).not.toBe(date)
    expect(copy.n).toBe(4)
    expect(copy.s).toBe('x')
    expect(copy.b).toBe(true)
    expect(copy.nil).toBeNull()
    expect(clonePlain(null)).toBeNull()
    expect(clonePlain(7)).toBe(7)
  })

  it('reviveBytes converts legacy JSON-cloned numeric-key objects back into Uint8Array', () => {
    // Older builds passed analysis through JSON.stringify, turning Uint8Array into {"0":..,"1":..}.
    const corrupted = JSON.parse(JSON.stringify(new Uint8Array([0, 127, 255, 4])))
    expect(ArrayBuffer.isView(corrupted)).toBe(false)
    expect(corrupted.length).toBeUndefined()
    const revived = reviveBytes(corrupted)
    expect(revived).toBeInstanceOf(Uint8Array)
    expect(Array.from(revived!)).toEqual([0, 127, 255, 4])
  })

  it('reviveBytes accepts real typed arrays and number arrays unchanged in content', () => {
    const typed = new Uint8Array([1, 2, 3])
    const fromTyped = reviveBytes(typed)
    expect(fromTyped).toBe(typed)
    const fromArray = reviveBytes([9, 8, 7])
    expect(fromArray).toBeInstanceOf(Uint8Array)
    expect(Array.from(fromArray!)).toEqual([9, 8, 7])
    const fromClamped = reviveBytes({ 0: 300, 1: -1, 2: 5 })
    expect(Array.from(fromClamped!)).toEqual([44, 255, 5])
  })

  it('reviveBytes rejects unusable shapes', () => {
    expect(reviveBytes(null)).toBeNull()
    expect(reviveBytes(undefined)).toBeNull()
    expect(reviveBytes(42)).toBeNull()
    expect(reviveBytes('abc')).toBeNull()
    expect(reviveBytes({ notNumeric: [1, 2] })).toBeNull()
  })
})
