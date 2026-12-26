import type { AnalysisStatus, HotCue, TrackAnalysis } from './audio'

/** A track stored in the local library. Audio data lives in the asset store. */
export interface TrackRecord {
  id: string
  title: string
  artist: string
  album: string
  /** File name as imported. */
  fileName: string
  /** Relative folder path when imported from a folder (webkitRelativePath), else omitted. */
  folder?: string
  fileSize: number
  mimeType: string
  duration: number
  sampleRate: number
  channels: number
  addedAt: number
  playCount: number
  lastPlayedAt: number | null
  favorite: boolean
  analysisStatus: AnalysisStatus
  analysisError?: string
  analysis?: TrackAnalysis
  hotCues?: Array<HotCue | null>
  /** Persisted main cue point in seconds (restored on load). */
  cuePoint?: number
  /** User comments / tags. */
  tags?: string[]
}

export interface Playlist {
  id: string
  name: string
  trackIds: string[]
  createdAt: number
  updatedAt: number
}

export type SmartField = 'bpm' | 'key' | 'camelot' | 'artist' | 'title' | 'favorite' | 'duration' | 'addedDays'
export type SmartOp = 'eq' | 'gte' | 'lte' | 'between' | 'contains' | 'is'

export interface SmartRule {
  field: SmartField
  op: SmartOp
  value: string | number | boolean
  value2?: string | number
}

export interface SmartPlaylist {
  id: string
  name: string
  rules: SmartRule[]
  matchAll: boolean
  createdAt: number
}

export interface HistoryEntry {
  id: string
  trackId: string
  title: string
  artist: string
  deck: number
  startedAt: number
  bpm: number | null
}

export type LibrarySortKey = 'title' | 'artist' | 'bpm' | 'key' | 'duration' | 'addedAt' | 'keyCamelot'

export interface LibraryFilter {
  search: string
  sortKey: LibrarySortKey
  sortDir: 'asc' | 'desc'
  favoritesOnly: boolean
}
