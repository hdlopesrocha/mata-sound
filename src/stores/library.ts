import { defineStore } from 'pinia'
import type {
  HistoryEntry,
  LibrarySortKey,
  Playlist,
  SmartPlaylist,
  TrackRecord,
} from '@/types'
import { evaluateSmartPlaylist } from '@/utils/smart-playlist'
import { recommendTracks, type DiscoverRecommendation } from '@/utils/recommendations'
import { defaultSamplerSlots } from './defaults'
import type { SamplerSlot } from '@/types'

export type LibraryPanel = 'tracks' | 'playlists' | 'smart' | 'history' | 'folders'
export type BrowseView = 'library' | 'playlists' | 'folders' | 'expanded'

export interface FolderEntry {
  id: string
  name: string
  count: number
  virtual?: 'all' | 'favorites'
}

export interface BrowseSnapshot {
  panel: LibraryPanel
  browseView: BrowseView
  expandedList: boolean
  activePlaylistId: string | null
  selectedPlaylistId: string | null
  playlistTracksOpen: boolean
  activeSmartId: string | null
  activeFolderId: string | null
  selectedFolderId: string | null
  folderTracksOpen: boolean
  discoverOpen: boolean
  selectedTrackId: string | null
  search: string
  favoritesOnly: boolean
}

interface ImportProgress {
  active: boolean
  total: number
  done: number
  currentName: string
}

/** Folder/category key for a track: imported relative folder when known, otherwise artist. */
export function folderKeyOf(track: TrackRecord): string {
  const folder = track.folder?.replace(/\\/g, '/').replace(/^\/+|\/+$/g, '').trim()
  if (folder) return folder
  return track.artist?.trim() || 'Unknown Artist'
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
    browseView: 'library' as BrowseView,
    expandedList: false,
    activePlaylistId: null as string | null,
    selectedPlaylistId: null as string | null,
    playlistTracksOpen: false,
    activeSmartId: null as string | null,
    activeFolderId: null as string | null,
    selectedFolderId: null as string | null,
    folderTracksOpen: false,
    browseHistory: [] as BrowseSnapshot[],
    discoverOpen: false,
    /** Track ids currently playing on the performance decks (seed for real Discover recommendations). */
    discoverSeedIds: [] as string[],
    previewTrackId: null as string | null,
    /** LOAD buttons armed after the first press while the target deck is playing a different track. */
    loadArmedDecks: [false, false, false, false] as [boolean, boolean, boolean, boolean],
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
    /** Folder/category entries for the Folder navigation view. */
    folderEntries(): FolderEntry[] {
      const list = this.baseFiltered
      const map = new Map<string, number>()
      for (const t of list) {
        const key = folderKeyOf(t)
        map.set(key, (map.get(key) ?? 0) + 1)
      }
      const entries: FolderEntry[] = [
        { id: '__all__', name: 'All tracks', count: list.length, virtual: 'all' },
        { id: '__favorites__', name: 'Favourites', count: list.filter((t) => t.favorite).length, virtual: 'favorites' },
      ]
      for (const [name, count] of Array.from(map.entries()).sort((a, b) => a[0].localeCompare(b[0]))) {
        entries.push({ id: name, name, count })
      }
      return entries
    },
    discoverSeedTracks(state): TrackRecord[] {
      const ids = state.discoverSeedIds.length > 0
        ? state.discoverSeedIds
        : state.selectedTrackId
          ? [state.selectedTrackId]
          : []
      return ids.map((id) => state.tracks.find((t) => t.id === id)).filter((t): t is TrackRecord => !!t)
    },
    discoverBasedOnPlaying: (state): boolean => state.discoverSeedIds.length > 0,
    discoverRecommendations(): DiscoverRecommendation[] {
      const seeds = this.discoverSeedTracks
      if (seeds.length === 0) return []
      return recommendTracks(seeds.map((s) => s.id), this.tracks)
    },
    /** Tracks currently visible in the library panel. */
    visibleTracks(): TrackRecord[] {
      const state = this
      if (state.discoverOpen) {
        const recs = this.discoverRecommendations
        if (seedsAvailable(state)) return recs.map((r) => r.track)
      }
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
      } else if (state.panel === 'folders' && state.folderTracksOpen && state.activeFolderId) {
        if (state.activeFolderId === '__all__') list = state.baseFiltered
        else if (state.activeFolderId === '__favorites__') list = state.baseFiltered.filter((t) => t.favorite)
        else list = state.baseFiltered.filter((t) => folderKeyOf(t) === state.activeFolderId)
      } else {
        list = state.baseFiltered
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
    /** Context-aware up/down movement for the Smart Rotary Selector. */
    browseMove(delta: number): void {
      if (!delta) return
      if (this.panel === 'playlists' && !this.playlistTracksOpen) {
        if (this.playlists.length === 0) return
        const idx = this.playlists.findIndex((p) => p.id === this.selectedPlaylistId)
        const next = Math.max(0, Math.min(this.playlists.length - 1, (idx < 0 ? 0 : idx) + delta))
        this.selectedPlaylistId = this.playlists[next].id
        return
      }
      if (this.panel === 'folders' && !this.folderTracksOpen) {
        const entries = this.folderEntries
        if (entries.length === 0) return
        const idx = entries.findIndex((e) => e.id === this.selectedFolderId)
        const next = Math.max(0, Math.min(entries.length - 1, (idx < 0 ? 0 : idx) + delta))
        this.selectedFolderId = entries[next].id
        return
      }
      this.moveSelection(delta)
    },
    snapshotBrowser(): BrowseSnapshot {
      return {
        panel: this.panel,
        browseView: this.browseView,
        expandedList: this.expandedList,
        activePlaylistId: this.activePlaylistId,
        selectedPlaylistId: this.selectedPlaylistId,
        playlistTracksOpen: this.playlistTracksOpen,
        activeSmartId: this.activeSmartId,
        activeFolderId: this.activeFolderId,
        selectedFolderId: this.selectedFolderId,
        folderTracksOpen: this.folderTracksOpen,
        discoverOpen: this.discoverOpen,
        selectedTrackId: this.selectedTrackId,
        search: this.search,
        favoritesOnly: this.favoritesOnly,
      }
    },
    pushBrowseSnapshot(): void {
      const snap = this.snapshotBrowser()
      const prev = this.browseHistory[this.browseHistory.length - 1]
      if (prev && JSON.stringify(prev) === JSON.stringify(snap)) return
      this.browseHistory.push(snap)
      if (this.browseHistory.length > 30) this.browseHistory.shift()
    },
    restoreBrowser(snap: BrowseSnapshot): void {
      this.panel = snap.panel
      this.browseView = snap.browseView
      this.expandedList = snap.expandedList
      this.activePlaylistId = snap.activePlaylistId
      this.selectedPlaylistId = snap.selectedPlaylistId
      this.playlistTracksOpen = snap.playlistTracksOpen
      this.activeSmartId = snap.activeSmartId
      this.activeFolderId = snap.activeFolderId
      this.selectedFolderId = snap.selectedFolderId
      this.folderTracksOpen = snap.folderTracksOpen
      this.discoverOpen = snap.discoverOpen
      this.selectedTrackId = snap.selectedTrackId
      this.search = snap.search
      this.favoritesOnly = snap.favoritesOnly
      this.ensureSelection()
    },
    ensureSelection(): void {
      const list = this.visibleTracks
      if (list.length === 0) return
      if (!this.selectedTrackId || !list.some((t) => t.id === this.selectedTrackId)) {
        this.selectedTrackId = list[0].id
      }
    },
    privateApplyView(view: BrowseView): void {
      this.discoverOpen = false
      this.expandedList = false
      this.playlistTracksOpen = false
      this.folderTracksOpen = false
      this.browseView = view
      if (view === 'library') {
        this.panel = 'tracks'
      } else if (view === 'expanded') {
        this.panel = 'tracks'
        this.expandedList = true
      } else if (view === 'playlists') {
        this.panel = 'playlists'
        if (!this.selectedPlaylistId || !this.playlists.some((p) => p.id === this.selectedPlaylistId)) {
          this.selectedPlaylistId = this.activePlaylistId && this.playlists.some((p) => p.id === this.activePlaylistId)
            ? this.activePlaylistId
            : this.playlists[0]?.id ?? null
        }
      } else if (view === 'folders') {
        this.panel = 'folders'
        const entries = this.folderEntries
        if (!this.selectedFolderId || !entries.some((e) => e.id === this.selectedFolderId)) {
          this.selectedFolderId = entries[0]?.id ?? '__all__'
        }
      }
      this.ensureSelection()
    },
    setBrowseView(view: BrowseView, pushHistory = true): void {
      if (pushHistory) this.pushBrowseSnapshot()
      this.privateApplyView(view)
    },
    cycleBrowseView(dir: 1 | -1 = 1): BrowseView {
      const order: BrowseView[] = ['library', 'playlists', 'folders', 'expanded']
      const idx = order.indexOf(this.browseView)
      const next = order[(idx + dir + order.length) % order.length]
      this.setBrowseView(next, true)
      return next
    },
    setPanel(panel: LibraryPanel): void {
      if (panel === 'tracks') {
        this.setBrowseView('library')
        return
      }
      if (panel === 'playlists') {
        this.setBrowseView('playlists')
        return
      }
      if (panel === 'folders') {
        this.setBrowseView('folders')
        return
      }
      this.pushBrowseSnapshot()
      this.discoverOpen = false
      this.expandedList = false
      this.playlistTracksOpen = false
      this.folderTracksOpen = false
      this.panel = panel
      if (panel === 'smart' && !this.activeSmartId && this.smartPlaylists.length > 0) {
        this.activeSmartId = this.smartPlaylists[0].id
      }
      this.ensureSelection()
    },
    cyclePanel(dir = 1): void {
      this.cycleBrowseView(dir > 0 ? 1 : -1)
    },
    openPlaylist(id: string): boolean {
      const pl = this.playlists.find((p) => p.id === id)
      if (!pl) return false
      this.pushBrowseSnapshot()
      this.panel = 'playlists'
      this.browseView = 'playlists'
      this.expandedList = false
      this.discoverOpen = false
      this.folderTracksOpen = false
      this.selectedPlaylistId = id
      this.activePlaylistId = id
      this.playlistTracksOpen = true
      this.ensureSelection()
      return true
    },
    openFolder(id: string): boolean {
      const entries = this.folderEntries
      if (!entries.some((e) => e.id === id)) return false
      this.pushBrowseSnapshot()
      this.panel = 'folders'
      this.browseView = 'folders'
      this.expandedList = false
      this.discoverOpen = false
      this.playlistTracksOpen = false
      this.selectedFolderId = id
      this.activeFolderId = id
      this.folderTracksOpen = true
      this.ensureSelection()
      return true
    },
    backBrowse(): boolean {
      if (this.browseHistory.length > 0) {
        const snap = this.browseHistory.pop()!
        this.restoreBrowser(snap)
        return true
      }
      if (this.discoverOpen) {
        this.discoverOpen = false
        this.ensureSelection()
        return true
      }
      if (this.panel === 'playlists' && this.playlistTracksOpen) {
        this.playlistTracksOpen = false
        this.ensureSelection()
        return true
      }
      if (this.panel === 'folders' && this.folderTracksOpen) {
        this.folderTracksOpen = false
        this.ensureSelection()
        return true
      }
      if (this.panel !== 'tracks' || this.expandedList) {
        this.privateApplyView('library')
        return true
      }
      return false
    },
    setDiscoverOpen(open: boolean): void {
      if (this.discoverOpen === open) return
      if (open) {
        this.pushBrowseSnapshot()
        this.discoverOpen = true
        this.panel = 'tracks'
        this.browseView = 'library'
        this.expandedList = false
        this.playlistTracksOpen = false
        this.folderTracksOpen = false
        this.ensureSelection()
      } else {
        this.pushBrowseSnapshot()
        this.discoverOpen = false
        this.ensureSelection()
      }
    },
    toggleDiscover(): boolean {
      this.setDiscoverOpen(!this.discoverOpen)
      return this.discoverOpen
    },
    setPlayingTrackIds(ids: readonly string[]): void {
      const next = Array.from(new Set(ids)).sort()
      const cur = this.discoverSeedIds
      if (next.length === cur.length && next.every((id, i) => id === cur[i])) return
      this.discoverSeedIds = next
      if (this.discoverOpen) {
        const recs = this.visibleTracks
        if (recs.length > 0 && (!this.selectedTrackId || !recs.some((t) => t.id === this.selectedTrackId))) {
          this.selectedTrackId = recs[0].id
        }
      }
    },
    setLoadArmed(deck: number, armed: boolean): void {
      if (deck >= 0 && deck < 4) this.loadArmedDecks[deck] = armed
    },
  },
})

function seedsAvailable(state: { discoverSeedIds: string[]; selectedTrackId: string | null }): boolean {
  return state.discoverSeedIds.length > 0 || !!state.selectedTrackId
}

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
