import { defineStore } from 'pinia'
import type {
  HistoryEntry,
  LibrarySortKey,
  Playlist,
  SmartPlaylist,
  TrackRecord,
} from '@/types'
import { compatibleCamelot } from '@/utils/music-key'
import { evaluateSmartPlaylist } from '@/utils/smart-playlist'
import { defaultSamplerSlots } from './defaults'
import type { SamplerSlot } from '@/types'

export type LibraryPanel = 'tracks' | 'playlists' | 'smart' | 'history'

interface ImportProgress {
  active: boolean
  total: number
  done: number
  currentName: string
}

export const useLibraryStore = defineStore('library', {
  state: () => ({
    tracks: [] as TrackRecord[],
    playlists: [] as Playlist[],
    smartPlaylists: [] as SmartPlaylist[],
    history: [] as HistoryEntry[],
    selectedTrackId: null as string | null,
    search: '',
    sortKey: 'artist' as LibrarySortKey,
    sortDir: 'asc' as 'asc' | 'desc',
    favoritesOnly: false,
    panel: 'tracks' as LibraryPanel,
    activePlaylistId: null as string | null,
    activeSmartId: null as string | null,
    discoverOpen: false,
    previewTrackId: null as string | null,
    importProgress: { active: false, total: 0, done: 0, currentName: '' } as ImportProgress,
    samplerSlots: defaultSamplerSlots() as SamplerSlot[],
    loaded: false,
  }),
  getters: {
    trackById: (state) => (id: string | null | undefined): TrackRecord | undefined =>
      id ? state.tracks.find((t) => t.id === id) : undefined,
    /** Base list filtered by search / favourites and sorted. */
    baseFiltered(state): TrackRecord[] {
      const q = state.search.trim().toLowerCase()
      let list = state.tracks.filter((t) => {
        if (state.favoritesOnly && !t.favorite) return false
        if (!q) return true
        const key = t.analysis?.key
        return (
          t.title.toLowerCase().includes(q) ||
          t.artist.toLowerCase().includes(q) ||
          t.album.toLowerCase().includes(q) ||
          t.fileName.toLowerCase().includes(q) ||
          (key ? key.name.toLowerCase().includes(q) || key.camelot.toLowerCase().includes(q) : false)
        )
      })
      list = sortTracks(list, state.sortKey, state.sortDir)
      return list
    },
    /** Tracks currently visible in the library panel. */
    visibleTracks(): TrackRecord[] {
      const state = this
      let list: TrackRecord[]
      if (state.panel === 'playlists' && state.activePlaylistId) {
        const pl = state.playlists.find((p) => p.id === state.activePlaylistId)
        const ids = new Set(pl?.trackIds ?? [])
        list = state.baseFiltered.filter((t) => ids.has(t.id))
      } else if (state.panel === 'smart' && state.activeSmartId) {
        const smart = state.smartPlaylists.find((s) => s.id === state.activeSmartId)
        if (!smart) {
          list = []
        } else {
          const matched = new Set(evaluateSmartPlaylist(state.tracks, smart).map((t) => t.id))
          list = state.baseFiltered.filter((t) => matched.has(t.id))
        }
      } else {
        list = state.baseFiltered
      }
      if (state.discoverOpen) {
        const base = state.trackById(state.selectedTrackId)
        if (base) {
          const related = new Set(
            state.baseFiltered
              .filter((t) => t.id !== base.id && isRelated(base, t))
              .map((t) => t.id),
          )
          list = list.filter((t) => related.has(t.id))
        }
      }
      return list
    },
    selectedTrack(): TrackRecord | undefined {
      return this.trackById(this.selectedTrackId) ?? this.visibleTracks[0]
    },
    selectedIndex(): number {
      return this.visibleTracks.findIndex((t) => t.id === this.selectedTrackId)
    },
    historyEntries(state): Array<HistoryEntry & { track?: TrackRecord }> {
      return state.history
        .slice()
        .sort((a, b) => b.startedAt - a.startedAt)
        .map((h) => ({ ...h, track: state.tracks.find((t) => t.id === h.trackId) }))
    },
    analyzingCount: (state): number => state.tracks.filter((t) => t.analysisStatus === 'pending' || t.analysisStatus === 'analyzing').length,
    analyzedCount: (state): number => state.tracks.filter((t) => t.analysisStatus === 'done').length,
  },
  actions: {
    selectTrack(id: string | null): void {
      this.selectedTrackId = id
    },
    moveSelection(delta: number): void {
      const list = this.visibleTracks
      if (list.length === 0) return
      const idx = list.findIndex((t) => t.id === this.selectedTrackId)
      const next = Math.max(0, Math.min(list.length - 1, (idx < 0 ? 0 : idx) + delta))
      this.selectedTrackId = list[next].id
    },
    setPanel(panel: LibraryPanel): void {
      this.panel = panel
    },
    cyclePanel(dir = 1): void {
      const panels: LibraryPanel[] = ['tracks', 'playlists', 'smart', 'history']
      const idx = panels.indexOf(this.panel)
      this.panel = panels[(idx + dir + panels.length) % panels.length]
    },
  },
})

function sortTracks(list: TrackRecord[], key: LibrarySortKey, dir: 'asc' | 'desc'): TrackRecord[] {
  const sign = dir === 'asc' ? 1 : -1
  const val = (t: TrackRecord): string | number => {
    switch (key) {
      case 'title':
        return t.title.toLowerCase()
      case 'artist':
        return `${t.artist.toLowerCase()} ${t.title.toLowerCase()}`
      case 'bpm':
        return t.analysis?.grid.bpm ?? 0
      case 'key':
        return t.analysis?.key.camelot ?? 'ZZ'
      case 'keyCamelot':
        return t.analysis?.key.camelot ?? 'ZZ'
      case 'duration':
        return t.duration
      case 'addedAt':
        return t.addedAt
    }
  }
  return list.slice().sort((a, b) => {
    const va = val(a)
    const vb = val(b)
    if (typeof va === 'number' && typeof vb === 'number') {
      if (va === vb) return a.title.localeCompare(b.title)
      return (va - vb) * sign
    }
    return String(va).localeCompare(String(vb)) * sign
  })
}

function isRelated(base: TrackRecord, other: TrackRecord): boolean {
  if (!other.analysis || !base.analysis) return false
  const compatible = compatibleCamelot(base.analysis.key.camelot)
  const keyOk = compatible.includes(other.analysis.key.camelot)
  const bpmRatio = other.analysis.grid.bpm / Math.max(1, base.analysis.grid.bpm)
  const bpmOk = (bpmRatio > 0.94 && bpmRatio < 1.06) || (bpmRatio > 0.47 && bpmRatio < 0.53) || (bpmRatio > 1.88 && bpmRatio < 2.12)
  const artistOk = base.artist && other.artist && base.artist.toLowerCase() === other.artist.toLowerCase()
  return keyOk || (bpmOk && (artistOk || Math.abs(bpmRatio - 1) < 0.03))
}
