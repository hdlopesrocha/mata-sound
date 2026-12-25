import type { SmartPlaylist, SmartRule, TrackRecord } from '@/types'

function toCamelot(track: TrackRecord): string {
  return track.analysis?.key.camelot ?? ''
}

function ruleMatches(track: TrackRecord, rule: SmartRule, now: number): boolean {
  const analysis = track.analysis
  const num = typeof rule.value === 'number' ? rule.value : Number(rule.value)
  switch (rule.field) {
    case 'bpm': {
      if (!analysis) return false
      const bpm = analysis.grid.bpm
      switch (rule.op) {
        case 'gte':
          return bpm >= num
        case 'lte':
          return bpm <= num
        case 'between':
          return bpm >= num && bpm <= Number(rule.value2 ?? num)
        case 'eq':
          return Math.abs(bpm - num) < 0.5
        default:
          return true
      }
    }
    case 'duration': {
      // minutes
      const mins = track.duration / 60
      if (rule.op === 'gte') return mins >= num
      if (rule.op === 'lte') return mins <= num
      if (rule.op === 'between') return mins >= num && mins <= Number(rule.value2 ?? num)
      return Math.abs(mins - num) < 0.25
    }
    case 'addedDays': {
      const days = (now - track.addedAt) / 86400000
      return rule.op === 'lte' ? days <= num : days >= num
    }
    case 'key':
      return (analysis?.key.name ?? '').toLowerCase().includes(String(rule.value).toLowerCase())
    case 'camelot': {
      const c = toCamelot(track).toUpperCase()
      return rule.op === 'contains' ? c.includes(String(rule.value).toUpperCase()) : c === String(rule.value).toUpperCase()
    }
    case 'artist':
      return track.artist.toLowerCase().includes(String(rule.value).toLowerCase())
    case 'title':
      return track.title.toLowerCase().includes(String(rule.value).toLowerCase())
    case 'favorite':
      return track.favorite === !!rule.value
    default:
      return true
  }
}

/** Evaluate a smart playlist's rules against the library. */
export function evaluateSmartPlaylist(
  tracks: TrackRecord[],
  smart: Pick<SmartPlaylist, 'rules' | 'matchAll'>,
  now = Date.now(),
): TrackRecord[] {
  if (smart.rules.length === 0) return []
  return tracks.filter((t) =>
    smart.matchAll ? smart.rules.every((r) => ruleMatches(t, r, now)) : smart.rules.some((r) => ruleMatches(t, r, now)),
  )
}

export const SMART_FIELD_LABELS: Record<string, string> = {
  bpm: 'BPM',
  key: 'Key',
  camelot: 'Camelot',
  artist: 'Artist',
  title: 'Title',
  favorite: 'Favourite',
  duration: 'Duration (min)',
  addedDays: 'Added in last N days',
}
