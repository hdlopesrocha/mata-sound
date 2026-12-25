import { describe, expect, it } from 'vitest'
import {
  HARDWARE_BEAT_VALUES,
  computeCrossfaderGains,
  crossfaderGainForAssign,
  headphoneBlendGains,
  meterLevelFromTimeDomain,
  meterToHardwareValue,
  outputLevelToGain,
} from '@/audio/mixer/mixer-math'
import { encodeWavFromPcm16, floatChunksToInt16, parseWavHeader } from '@/audio/recording/wav'
import { evaluateSmartPlaylist } from '@/utils/smart-playlist'
import { validateMidiVariant } from '@/utils/validation'
import { detectOutputSupport } from '@/audio/engine/output-router'
import type { SmartPlaylist, TrackRecord } from '@/types'

describe('mixer gain staging & crossfader', () => {
  it('smooth curve is constant power and linear/sharp behave as documented', () => {
    const [aL, bL] = computeCrossfaderGains(0, 'smooth', false)
    expect(aL).toBeCloseTo(1, 6)
    expect(bL).toBeCloseTo(0, 6)
    const [aC, bC] = computeCrossfaderGains(0.5, 'smooth', false)
    expect(aC).toBeCloseTo(Math.SQRT1_2, 6)
    expect(bC).toBeCloseTo(Math.SQRT1_2, 6)
    // constant power: a² + b² = 1 along the curve
    for (const p of [0.1, 0.3, 0.7, 0.9]) {
      const [a, b] = computeCrossfaderGains(p, 'smooth', false)
      expect(a * a + b * b).toBeCloseTo(1, 6)
    }
    const [aR, bR] = computeCrossfaderGains(1, 'smooth', false)
    expect(aR).toBeCloseTo(0, 6)
    expect(bR).toBeCloseTo(1, 6)
    // linear
    expect(computeCrossfaderGains(0.25, 'linear', false)).toEqual([0.75, 0.25])
    // sharp: both closed at centre, fully open away from the middle
    const [aS, bS] = computeCrossfaderGains(0.5, 'sharp', false)
    expect(aS).toBe(0)
    expect(bS).toBe(0)
    const [aQ, bQ] = computeCrossfaderGains(0.25, 'sharp', false)
    expect(aQ).toBeCloseTo(Math.pow(0.5, 0.7), 6)
    expect(bQ).toBe(0)
    const [aT, bT] = computeCrossfaderGains(0.75, 'sharp', false)
    expect(aT).toBe(0)
    expect(bT).toBeCloseTo(Math.pow(0.5, 0.7), 6)
    expect(computeCrossfaderGains(0, 'sharp', false)).toEqual([1, 0])
    expect(computeCrossfaderGains(1, 'sharp', false)).toEqual([0, 1])
    // reverse
    expect(computeCrossfaderGains(0.25, 'linear', true)).toEqual([0.25, 0.75])
  })

  it('channel assignment A / B / THRU', () => {
    expect(crossfaderGainForAssign(0.2, 'linear', false, 'A')).toBeCloseTo(0.8, 6)
    expect(crossfaderGainForAssign(0.2, 'linear', false, 'B')).toBeCloseTo(0.2, 6)
    expect(crossfaderGainForAssign(0.2, 'linear', false, 'THRU')).toBe(1)
    expect(crossfaderGainForAssign(0.2, 'linear', true, 'A')).toBeCloseTo(0.2, 6)
  })

  it('output level mapping stays within unity and is monotonic', () => {
    expect(outputLevelToGain(0)).toBe(0)
    expect(outputLevelToGain(1)).toBe(1)
    let prev = -1
    for (let i = 0; i <= 10; i++) {
      const g = outputLevelToGain(i / 10)
      expect(g).toBeGreaterThan(prev)
      expect(g).toBeLessThanOrEqual(1)
      prev = g
    }
  })

  it('headphone cue/master blend', () => {
    expect(headphoneBlendGains(0, false)).toEqual([1, 0])
    expect(headphoneBlendGains(1, false)).toEqual([0, 1])
    expect(headphoneBlendGains(0.5, false)).toEqual([0.5, 0.5])
    // master cue adds full master alongside the cue mix
    const [cue, master] = headphoneBlendGains(0.2, true)
    expect(cue).toBeCloseTo(0.8, 6)
    expect(master).toBe(1)
  })

  it('computes peak and RMS from a time-domain buffer', () => {
    const buf = new Float32Array(1024)
    for (let i = 0; i < buf.length; i++) buf[i] = Math.sin((2 * Math.PI * 440 * i) / 48000) * 0.5
    const { peak, rms } = meterLevelFromTimeDomain(buf)
    expect(peak).toBeCloseTo(0.5, 3)
    expect(rms).toBeGreaterThan(0.3)
    expect(rms).toBeLessThan(0.4)
  })

  it('maps peaks to the documented hardware channel-meter LED steps', () => {
    expect(meterToHardwareValue(0)).toBe(0)
    expect(meterToHardwareValue(1.0)).toBe(0x7f)
    const steps = [0.001, 0.03, 0.08, 0.25, 0.5, 0.95].map(meterToHardwareValue)
    for (let i = 1; i < steps.length; i++) expect(steps[i]).toBeGreaterThanOrEqual(steps[i - 1])
    expect(steps[steps.length - 1]).toBe(0x7f)
  })

  it('uses the official Beat indicator codes', () => {
    expect(HARDWARE_BEAT_VALUES).toEqual({
      '1/4': 0x03,
      '1/2': 0x04,
      '3/4': 0x21,
      '1': 0x05,
      '2': 0x06,
      '4': 0x07,
      '8': 0x08,
      '16': 0x09,
      '32': 0x0a,
    })
  })

  it('detects output support flags without throwing in non-DOM environments', () => {
    expect(detectOutputSupport(null).contextSetSinkId).toBe(false)
    const fakeCtx = { setSinkId: async () => undefined } as unknown as AudioContext
    expect(detectOutputSupport(fakeCtx).contextSetSinkId).toBe(true)
  })
})

describe('WAV recording encoder', () => {
  it('writes a valid RIFF/WAVE PCM16 header and interleaved data', () => {
    // two chunks of 3 stereo frames = 6 frames total
    const c1 = Int16Array.from([100, -100, 200, -200, 300, -300])
    const c2 = Int16Array.from([400, -400, 500, -500, 600, -600])
    const buf = encodeWavFromPcm16([c1, c2], 48000, 2)
    expect(buf.byteLength).toBe(44 + 6 * 2 * 2)
    const header = parseWavHeader(buf)
    expect(header).toMatchObject({ riff: 'RIFF', wave: 'WAVE', channels: 2, sampleRate: 48000, bitsPerSample: 16, dataBytes: 24 })
    expect(header.riffSize).toBe(36 + 24)
    const pcm = new Int16Array(buf, 44, 12)
    expect(Array.from(pcm)).toEqual([100, -100, 200, -200, 300, -300, 400, -400, 500, -500, 600, -600])
  })

  it('encodes an empty recording as a valid 44-byte WAV', () => {
    const buf = encodeWavFromPcm16([], 44100, 2)
    expect(buf.byteLength).toBe(44)
    expect(parseWavHeader(buf)).toMatchObject({ riff: 'RIFF', channels: 2, sampleRate: 44100, dataBytes: 0 })
  })

  it('clamps float samples when converting to 16-bit PCM', () => {
    const [pcm] = floatChunksToInt16([Float32Array.from([0, 0.5, -0.5, 2, -2])])
    expect(pcm[0]).toBe(0)
    expect(pcm[1]).toBe(Math.round(0.5 * 0x7fff))
    expect(pcm[2]).toBe(Math.round(-0.5 * 0x8000))
    expect(pcm[3]).toBe(0x7fff)
    expect(pcm[4]).toBe(-0x8000)
  })
})

describe('smart playlists', () => {
  const mk = (id: string, over: Partial<TrackRecord> & { bpm?: number; key?: string; camelot?: string }): TrackRecord => {
    const { bpm, key, camelot, ...rest } = over
    return {
      id,
      title: `Track ${id}`,
      artist: 'Artist',
      album: '',
      fileName: `${id}.wav`,
      fileSize: 1,
      mimeType: 'audio/wav',
      duration: 300,
      sampleRate: 44100,
      channels: 2,
      addedAt: Date.now() - 5 * 86400000,
      playCount: 0,
      lastPlayedAt: null,
      favorite: false,
      analysisStatus: 'done',
      ...(bpm && key && camelot
        ? {
            analysis: {
              duration: 300,
              sampleRate: 44100,
              channels: 2,
              loudnessDb: -10,
              peak: 0.8,
              grid: { bpm, firstBeat: 0, beatsPerBar: 4, confidence: 0.9 },
              key: { tonic: 0, mode: 'major', name: key, camelot, confidence: 0.9 },
              waveform: { columnRate: 60, low: new Uint8Array(1), mid: new Uint8Array(1), high: new Uint8Array(1) },
              overview: { low: new Uint8Array(1), mid: new Uint8Array(1), high: new Uint8Array(1) },
              analyzedAt: 0,
              analyzerVersion: 1,
            },
          }
        : {}),
      ...rest,
    }
  }
  const tracks = [
    mk('a', { bpm: 108, key: 'A min', camelot: '8A' }),
    mk('b', { bpm: 126, key: 'C maj', camelot: '8B', favorite: true }),
    mk('c', { bpm: 132, key: 'F maj', camelot: '7B', artist: 'Other Artist', duration: 150 }),
    mk('d', { bpm: 124, key: 'D min', camelot: '7A', addedAt: Date.now() - 60 * 86400000 }),
  ]
  const evalSmart = (rules: SmartPlaylist['rules'], matchAll = true) =>
    evaluateSmartPlaylist(tracks, { rules, matchAll }).map((t) => t.id)

  it('evaluates BPM between / gte / lte', () => {
    expect(evalSmart([{ field: 'bpm', op: 'between', value: 100, value2: 118 }])).toEqual(['a'])
    expect(evalSmart([{ field: 'bpm', op: 'gte', value: 124 }])).toEqual(['b', 'c', 'd'])
    expect(evalSmart([{ field: 'bpm', op: 'lte', value: 124 }])).toEqual(['a', 'd'])
  })

  it('evaluates key, camelot, artist, favourite, duration and addedDays rules', () => {
    expect(evalSmart([{ field: 'favorite', op: 'is', value: true }])).toEqual(['b'])
    expect(evalSmart([{ field: 'camelot', op: 'is', value: '7A' }])).toEqual(['d'])
    expect(evalSmart([{ field: 'key', op: 'contains', value: 'maj' }])).toEqual(['b', 'c'])
    expect(evalSmart([{ field: 'artist', op: 'contains', value: 'other' }])).toEqual(['c'])
    expect(evalSmart([{ field: 'duration', op: 'lte', value: 3 }])).toEqual(['c'])
    expect(evalSmart([{ field: 'addedDays', op: 'lte', value: 10 }])).toEqual(['a', 'b', 'c'])
  })

  it('combines rules with AND / OR', () => {
    expect(
      evalSmart(
        [
          { field: 'bpm', op: 'gte', value: 120 },
          { field: 'camelot', op: 'is', value: '7B' },
        ],
        true,
      ),
    ).toEqual(['c'])
    expect(
      evalSmart(
        [
          { field: 'favorite', op: 'is', value: true },
          { field: 'bpm', op: 'lte', value: 110 },
        ],
        false,
      ),
    ).toEqual(['a', 'b'])
    expect(evalSmart([])).toEqual([])
  })
})

describe('mapping variant validation', () => {
  it('reports problems and accepts a valid variant', () => {
    expect(
      validateMidiVariant({
        shift: false,
        channels: [0, 1, 2, 3],
        type: 'cc',
        number: 0,
        lsbNumber: 32,
        interaction: 'absolute-fader-14',
        transform: 'absolute-14-bipolar',
        action: 'deck.tempo',
      }),
    ).toEqual([])
    const errors = validateMidiVariant({
      shift: false,
      channels: [],
      type: 'note',
      number: 200,
      lsbNumber: 5,
      interaction: 'button-push',
      transform: 'toggle',
      action: '',
    })
    expect(errors.length).toBeGreaterThanOrEqual(3)
  })
})
