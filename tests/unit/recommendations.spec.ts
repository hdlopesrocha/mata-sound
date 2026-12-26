import { describe, expect, it } from 'vitest'
import type { TrackRecord } from '@/types'
import { recommendTracks } from '@/utils/recommendations'

function track(partial: Partial<TrackRecord> & { id: string; title: string; artist?: string }): TrackRecord {
  const base: TrackRecord = {
    id: partial.id,
    title: partial.title,
    artist: partial.artist ?? 'Artist',
    album: '',
    fileName: `${partial.title}.wav`,
    fileSize: 1,
    mimeType: 'audio/wav',
    duration: partial.duration ?? 180,
    sampleRate: 48000,
    channels: 2,
    addedAt: 1,
    playCount: 0,
    lastPlayedAt: null,
    favorite: partial.favorite ?? false,
    analysisStatus: partial.analysis ? 'done' : 'pending',
  }
  return {
    ...base,
    ...partial,
    analysis: partial.analysis
      ? {
          duration: partial.duration ?? 180,
          sampleRate: 48000,
          channels: 2,
          loudnessDb: -12,
          peak: 0.9,
          key: { tonic: 0, mode: 'major', name: 'C maj', camelot: '8B', confidence: 0.9 },
          grid: { bpm: 128, firstBeat: 0, beatsPerBar: 4 },
          waveform: { columnRate: 60, low: new Uint8Array(), mid: new Uint8Array(), high: new Uint8Array() },
          overview: { columnRate: 2, low: new Uint8Array(), mid: new Uint8Array(), high: new Uint8Array() },
          analyzedAt: 1,
          analyzerVersion: 1,
          ...partial.analysis,
        }
      : undefined,
  }
}

const analysis = (camelot: string, bpm: number, loudnessDb = -12) => ({
  key: { tonic: 0, mode: 'major' as const, name: camelot, camelot, confidence: 0.9 },
  grid: { bpm, firstBeat: 0, beatsPerBar: 4 },
  loudnessDb,
}) as TrackRecord['analysis']

describe('Discover recommendation engine (real library metadata)', () => {
  it('returns no recommendations without seed tracks or when the library only contains the seed', () => {
    const a = track({ id: 'a', title: 'Seed', analysis: analysis('8B', 128) })
    expect(recommendTracks([], [a])).toEqual([])
    expect(recommendTracks(['a'], [a])).toEqual([])
    expect(recommendTracks(['missing'], [a])).toEqual([])
  })

  it('ranks compatible key + close BPM + same artist + similar energy above unrelated tracks, with real reasons', () => {
    const seed = track({ id: 'seed', title: 'Neon', artist: 'Neon Skyline', analysis: analysis('8B', 128, -10) })
    const related = track({ id: 'rel', title: 'Velvet', artist: 'Velvet Circuit', analysis: analysis('8A', 124.4, -11) })
    const sameArtist = track({ id: 'artist', title: 'B-side', artist: 'Neon Skyline', analysis: analysis('10B', 170, -6) })
    const unrelated = track({ id: 'un', title: 'Slow', artist: 'Other', analysis: analysis('3A', 90, -3), duration: 60 })
    const recs = recommendTracks(['seed'], [seed, unrelated, sameArtist, related])
    expect(recs[0].track.id).toBe('rel')
    expect(recs.map((r) => r.track.id)).not.toContain('seed')
    expect(recs[0].reasons.join(' ')).toMatch(/Key 8A compatible with 8B/)
    expect(recs[0].reasons.join(' ')).toMatch(/Tempo 124\.4 BPM near 128\.0/)
    expect(recs[0].reasons.join(' ')).toMatch(/Similar energy/)
    const artistRec = recs.find((r) => r.track.id === 'artist')!
    expect(artistRec.reasons).toContain('Same artist')
    expect(artistRec.score).toBeGreaterThan(recs.find((r) => r.track.id === 'un').score)
  })

  it('detects half/double-time BPM candidates and combines multiple playing seeds', () => {
    const a = track({ id: 'a', title: 'A', analysis: analysis('8B', 128) })
    const b = track({ id: 'b', title: 'B', analysis: analysis('9A', 124) })
    const half = track({ id: 'half', title: 'Half', analysis: analysis('2A', 64) })
    const both = track({ id: 'both', title: 'Both', analysis: analysis('8B', 127) })
    const recs = recommendTracks(['a', 'b'], [a, b, half, both])
    expect(recs[0].track.id).toBe('both')
    const halfRec = recs.find((r) => r.track.id === 'half')!
    expect(halfRec.reasons.join(' ')).toMatch(/Half\/double-time/)
    expect(halfRec.score).toBeGreaterThan(0)
  })

  it('keeps real unanalysed library tracks available at the bottom (no fake data) and is deterministic', () => {
    const seed = track({ id: 'seed', title: 'Seed', analysis: analysis('8B', 128) })
    const raw = track({ id: 'raw', title: 'Unanalysed', artist: 'New' })
    const r1 = recommendTracks(['seed'], [seed, raw])
    const r2 = recommendTracks(['seed'], [seed, raw])
    expect(r1).toEqual(r2)
    expect(r1).toHaveLength(1)
    expect(r1[0].track.id).toBe('raw')
    expect(r1[0].reasons).toContain('In your library')
    expect(r1[0].score).toBeGreaterThan(0)
    expect(r1[0].score).toBeLessThan(0.5)
  })
})
