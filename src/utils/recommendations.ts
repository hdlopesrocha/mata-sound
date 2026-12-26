import type { TrackRecord } from '@/types'
import { compatibleCamelot } from '@/utils/music-key'

export interface DiscoverRecommendation {
  track: TrackRecord
  score: number
  reasons: string[]
}

/**
 * Score real library tracks against the currently playing seed tracks.
 * Uses only metadata already present in the library/analysis: Camelot key
 * compatibility, BPM proximity (including half/double-time), artist, analysis
 * loudness (energy proxy) and duration. No external or fake recommendations.
 */
export function recommendTracks(
  seedIds: readonly string[],
  tracks: readonly TrackRecord[],
  limit = 16,
): DiscoverRecommendation[] {
  const seedSet = new Set(seedIds)
  const seeds = tracks.filter((t) => seedSet.has(t.id))
  if (seeds.length === 0) return []
  const seedIdsFound = new Set(seeds.map((s) => s.id))
  const out: DiscoverRecommendation[] = []

  for (const candidate of tracks) {
    if (seedIdsFound.has(candidate.id)) continue
    let score = 0
    const reasonSet = new Set<string>()

    for (const seed of seeds) {
      const sa = seed.analysis
      const ca = candidate.analysis
      if (sa && ca) {
        // Harmonic compatibility (Camelot wheel)
        const seedKey = sa.key.camelot
        if (ca.key.camelot === seedKey) {
          score += 3.5
          reasonSet.add(`Same key ${ca.key.camelot}`)
        } else if (compatibleCamelot(seedKey).includes(ca.key.camelot)) {
          score += 2.5
          reasonSet.add(`Key ${ca.key.camelot} compatible with ${seedKey}`)
        }

        // Tempo proximity
        const seedBpm = sa.grid.bpm
        const candBpm = ca.grid.bpm
        if (seedBpm > 0 && candBpm > 0) {
          const ratio = candBpm / seedBpm
          const delta = Math.abs(ratio - 1)
          if (delta <= 0.06) {
            score += 1.8 + 1.7 * (1 - delta / 0.06)
            reasonSet.add(`Tempo ${candBpm.toFixed(1)} BPM near ${seedBpm.toFixed(1)}`)
          } else if ((ratio > 0.47 && ratio < 0.53) || (ratio > 1.88 && ratio < 2.12)) {
            score += 0.9
            reasonSet.add(`Half/double-time tempo (${candBpm.toFixed(1)} vs ${seedBpm.toFixed(1)} BPM)`)
          }
        }

        // Energy proxy: analysis loudness
        if (Number.isFinite(sa.loudnessDb) && Number.isFinite(ca.loudnessDb)) {
          const diff = Math.abs(sa.loudnessDb - ca.loudnessDb)
          if (diff <= 3) {
            score += 0.8 + 0.4 * (1 - diff / 3)
            reasonSet.add('Similar energy')
          } else if (diff <= 6) {
            score += 0.3
          }
        }
      }

      if (seed.artist && candidate.artist && seed.artist.toLowerCase() === candidate.artist.toLowerCase()) {
        score += 1.2
        reasonSet.add('Same artist')
      }

      if (seed.duration > 0 && candidate.duration > 0) {
        const dRatio = Math.abs(candidate.duration - seed.duration) / seed.duration
        if (dRatio <= 0.2) score += 0.15
      }
    }

    if (candidate.favorite) score += 0.1

    const reasons = Array.from(reasonSet).slice(0, 3)
    if (score <= 0.05) score = 0.01
    if (reasons.length === 0) reasons.push('In your library')
    out.push({ track: candidate, score: Math.round(score * 1000) / 1000, reasons })
  }

  out.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score
    return a.track.title.localeCompare(b.track.title)
  })
  return out.slice(0, Math.max(1, limit))
}
