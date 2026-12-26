import type { SmartPlaylist, SmartRule, TrackAnalysis, TrackRecord } from '@/types'
import type { DjController } from '@/app/dj'
import { decodeForAnalysis, getTrackAnalyzer, type PcmAnalysisResult } from '@/audio/analysis/track-analyzer'
import { assetStore, kvGet, kvSet } from '@/services/db'
import {
  clearHistoryRecords,
  deletePlaylistRecord,
  deleteSmartPlaylistRecord,
  deleteTrackRecord,
  loadHistory,
  loadPlaylists,
  loadSmartPlaylists,
  loadTracks,
  savePlaylist,
  saveSmartPlaylist,
  saveTrack,
} from '@/services/track-repo'
import { clonePlain, reviveBytes } from '@/utils/clone'

const ANALYZER_VERSION = 1
const AUDIO_EXT = /\.(mp3|wav|flac|aac|m4a|ogg|oga|opus|webm|aiff?)$/i

function hashId(input: string): string {
  let h = 5381
  for (let i = 0; i < input.length; i++) h = ((h << 5) + h + input.charCodeAt(i)) | 0
  return `t${(h >>> 0).toString(36)}`
}

function parseFileName(name: string): { artist: string; title: string } {
  const base = name.replace(/\.[^.]+$/, '').replace(/_/g, ' ').trim()
  const sep = base.indexOf(' - ')
  if (sep > 0) {
    return { artist: base.slice(0, sep).trim(), title: base.slice(sep + 3).trim() }
  }
  return { artist: 'Unknown Artist', title: base || name }
}

function toPlain<T>(value: T): T {
  return clonePlain(value)
}

export class LibraryService {
  private dj!: DjController
  private chain: Promise<void> = Promise.resolve()
  private queued = new Set<string>()
  private inFlight = new Set<string>()
  initialized = false

  async init(dj: DjController): Promise<void> {
    if (this.initialized) return
    this.initialized = true
    this.dj = dj
    const lib = dj.libraryStore
    const [tracks, playlists, smart, history] = await Promise.all([
      loadTracks(),
      loadPlaylists(),
      loadSmartPlaylists(),
      loadHistory(),
    ])
    const migrated: TrackRecord[] = []
    lib.tracks = tracks.map((t) => {
      const restored = restoreTrackRecord(t)
      if (restored.migrated) migrated.push(restored.track)
      return restored.track
    })
    for (const t of migrated) void saveTrack(clonePlain(t))
    lib.playlists = playlists
    lib.smartPlaylists = smart
    lib.history = history
    // Seed default smart playlists once
    const seeded = await kvGet<boolean>('smart-defaults-seeded', false)
    if (!seeded && lib.smartPlaylists.length === 0) {
      const defaults: SmartPlaylist[] = [
        {
          id: 'smart-warmup',
          name: 'Warm-up · 100–118 BPM',
          rules: [{ field: 'bpm', op: 'between', value: 100, value2: 118 }],
          matchAll: true,
          createdAt: Date.now(),
        },
        {
          id: 'smart-peak',
          name: 'Peak time · 122+ BPM',
          rules: [{ field: 'bpm', op: 'gte', value: 122 }],
          matchAll: true,
          createdAt: Date.now(),
        },
        {
          id: 'smart-favourites',
          name: 'Favourites',
          rules: [{ field: 'favorite', op: 'is', value: true }],
          matchAll: true,
          createdAt: Date.now(),
        },
      ]
      lib.smartPlaylists = defaults
      for (const s of defaults) await saveSmartPlaylist(s)
      await kvSet('smart-defaults-seeded', true)
    }
    lib.loaded = true
    if (!lib.selectedTrackId && lib.visibleTracks.length > 0) lib.selectedTrackId = lib.visibleTracks[0].id
    dj.onAnalysisNeeded = (trackId) => {
      this.enqueue(trackId)
    }
    // Tracks left pending from a previous session get analysed now
    for (const t of lib.tracks) if (t.analysisStatus === 'pending' || t.analysisStatus === 'analyzing') this.enqueue(t.id)
  }

  /** Import local audio files (file picker or folder picker). Never uploads anything. */
  async importFiles(fileList: FileList | File[]): Promise<{ imported: number; skipped: number; errors: string[] }> {
    const lib = this.dj.libraryStore
    const files = Array.from(fileList).filter((f) => AUDIO_EXT.test(f.name) || f.type.startsWith('audio/'))
    const result = { imported: 0, skipped: 0, errors: [] as string[] }
    if (files.length === 0) {
      this.dj.systemStore.toast('No supported audio files selected (WAV, MP3, FLAC, AAC, OGG)', 'warning', 2600)
      return result
    }
    lib.importProgress = { active: true, total: files.length, done: 0, currentName: '' }
    for (const file of files) {
      lib.importProgress.currentName = file.name
      try {
        const id = hashId(`${file.name}|${file.size}|${file.lastModified}`)
        if (lib.tracks.some((t) => t.id === id || (t.fileName === file.name && t.fileSize === file.size))) {
          result.skipped++
        } else {
          const { artist, title } = parseFileName(file.name)
          await assetStore.save(id, file)
          const relPath = (file as File & { webkitRelativePath?: string }).webkitRelativePath || ''
          const folder = relPath.includes('/') ? relPath.slice(0, relPath.lastIndexOf('/')) : undefined
          const record: TrackRecord = {
            id,
            title,
            artist,
            album: '',
            fileName: file.name,
            folder,
            fileSize: file.size,
            mimeType: file.type || 'audio/*',
            duration: 0,
            sampleRate: 0,
            channels: 0,
            addedAt: Date.now(),
            playCount: 0,
            lastPlayedAt: null,
            favorite: false,
            analysisStatus: this.dj.systemStore.settings.autoAnalyze ? 'pending' : 'pending',
            hotCues: new Array(8).fill(null),
          }
          lib.tracks.push(record)
          await saveTrack(toPlain(record))
          result.imported++
          if (!lib.selectedTrackId) lib.selectedTrackId = id
          if (this.dj.systemStore.settings.autoAnalyze) this.enqueue(id)
        }
      } catch (err) {
        result.errors.push(`${file.name}: ${err instanceof Error ? err.message : String(err)}`)
      }
      lib.importProgress.done++
    }
    lib.importProgress = { active: false, total: files.length, done: files.length, currentName: '' }
    if (result.imported > 0) {
      this.dj.systemStore.toast(
        `Imported ${result.imported} track${result.imported === 1 ? '' : 's'}${result.skipped ? ` (${result.skipped} already in library)` : ''}`,
        'success',
        2800,
      )
    }
    if (result.errors.length > 0) {
      this.dj.systemStore.toast(`${result.errors.length} file(s) could not be imported`, 'error', 3500)
    }
    return result
  }

  /** Queue a track for background analysis (sequential to avoid CPU contention with playback). */
  enqueue(trackId: string): void {
    if (this.queued.has(trackId) || this.inFlight.has(trackId)) return
    this.queued.add(trackId)
    this.chain = this.chain
      .then(async () => {
        this.queued.delete(trackId)
        await this.analyzeTrack(trackId)
      })
      .catch((err) => {
        console.warn('[library] analysis chain error', err)
      })
  }

  async analyzeTrack(trackId: string, force = false): Promise<boolean> {
    const lib = this.dj.libraryStore
    const track = lib.trackById(trackId)
    if (!track) return false
    if (this.inFlight.has(trackId)) return false
    if (track.analysisStatus === 'done' && !force && track.analysis) return true
    this.inFlight.add(trackId)
    track.analysisStatus = 'analyzing'
    track.analysisError = undefined
    try {
      const blob = await assetStore.load(trackId)
      if (!blob) throw new Error('Audio asset missing from local storage')
      const data = await blob.arrayBuffer()
      const { channels, sampleRate, duration } = await decodeForAnalysis(data, 44100)
      const pcm: PcmAnalysisResult = await getTrackAnalyzer().analyze(channels, sampleRate, duration, 60)
      const analysis: TrackAnalysis = {
        duration,
        sampleRate,
        channels: 2,
        loudnessDb: pcm.loudnessDb,
        peak: pcm.peak,
        grid: { ...pcm.grid, beatsPerBar: pcm.grid.beatsPerBar || 4 },
        key: pcm.key,
        waveform: pcm.waveform,
        overview: pcm.overview,
        analyzedAt: Date.now(),
        analyzerVersion: ANALYZER_VERSION,
      }
      const target = lib.trackById(trackId)
      if (!target) return false
      // Preserve manual grid edits when re-analysing
      if (!force && target.analysis?.grid.manual && target.analysisStatus === 'done') {
        analysis.grid = target.analysis.grid
      }
      target.analysis = analysis
      target.duration = duration
      target.sampleRate = sampleRate
      target.channels = 2
      target.analysisStatus = 'done'
      await saveTrack(toPlain(target))
      this.dj.applyAnalysisToDecks(trackId, toPlain(analysis))
      return true
    } catch (err) {
      const target = lib.trackById(trackId)
      if (target) {
        target.analysisStatus = 'error'
        target.analysisError = err instanceof Error ? err.message : String(err)
        await saveTrack(toPlain(target))
      }
      this.dj.systemStore.toast(
        `Analysis failed for “${track.title}”: ${err instanceof Error ? err.message : String(err)}`,
        'error',
        4000,
      )
      return false
    } finally {
      this.inFlight.delete(trackId)
    }
  }

  async reanalyzeTrack(trackId: string): Promise<boolean> {
    return this.analyzeTrack(trackId, true)
  }

  async reanalyzeAll(): Promise<void> {
    const lib = this.dj.libraryStore
    for (const t of lib.tracks) {
      if (t.analysisStatus !== 'pending' && t.analysisStatus !== 'analyzing') this.enqueue(t.id)
    }
    this.dj.systemStore.toast('Re-analysing library in the background…', 'info', 2200)
  }

  async removeTrack(trackId: string): Promise<void> {
    const dj = this.dj
    const lib = dj.libraryStore
    for (let i = 0; i < 4; i++) {
      if (dj.deckStore.decks[i].trackId === trackId) await dj.unloadDeck(i as 0 | 1 | 2 | 3)
    }
    lib.tracks = lib.tracks.filter((t) => t.id !== trackId)
    for (const pl of lib.playlists) {
      if (pl.trackIds.includes(trackId)) {
        pl.trackIds = pl.trackIds.filter((id) => id !== trackId)
        pl.updatedAt = Date.now()
        await savePlaylist(toPlain(pl))
      }
    }
    await deleteTrackRecord(trackId)
    await assetStore.remove(trackId)
    if (lib.selectedTrackId === trackId) lib.selectedTrackId = lib.visibleTracks[0]?.id ?? null
  }

  async toggleFavorite(trackId: string): Promise<void> {
    const track = this.dj.libraryStore.trackById(trackId)
    if (!track) return
    track.favorite = !track.favorite
    await saveTrack(toPlain(track))
  }

  /* ------------------------------------------------------------ playlists */

  async createPlaylist(name: string, trackIds: string[] = []): Promise<string> {
    const lib = this.dj.libraryStore
    const pl = {
      id: `pl-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
      name: name.trim() || 'New playlist',
      trackIds: [...trackIds],
      createdAt: Date.now(),
      updatedAt: Date.now(),
    }
    lib.playlists.push(pl)
    await savePlaylist(toPlain(pl))
    return pl.id
  }

  async deletePlaylist(id: string): Promise<void> {
    const lib = this.dj.libraryStore
    lib.playlists = lib.playlists.filter((p) => p.id !== id)
    if (lib.activePlaylistId === id) lib.activePlaylistId = null
    await deletePlaylistRecord(id)
  }

  async addToPlaylist(playlistId: string, trackId: string): Promise<void> {
    const pl = this.dj.libraryStore.playlists.find((p) => p.id === playlistId)
    if (!pl || pl.trackIds.includes(trackId)) return
    pl.trackIds.push(trackId)
    pl.updatedAt = Date.now()
    await savePlaylist(toPlain(pl))
  }

  async removeFromPlaylist(playlistId: string, trackId: string): Promise<void> {
    const pl = this.dj.libraryStore.playlists.find((p) => p.id === playlistId)
    if (!pl) return
    pl.trackIds = pl.trackIds.filter((id) => id !== trackId)
    pl.updatedAt = Date.now()
    await savePlaylist(toPlain(pl))
  }

  /** Add the currently selected track to a playlist (creating one if none exists). */
  async addSelectedToPlaylist(playlistId: string): Promise<void> {
    const lib = this.dj.libraryStore
    const id = lib.selectedTrackId
    if (!id) return
    await this.addToPlaylist(playlistId, id)
    this.dj.systemStore.toast('Track added to playlist', 'success', 1500)
  }

  /* ------------------------------------------------------------ smart playlists */

  async createSmartPlaylist(name: string, rules: SmartRule[], matchAll = true): Promise<string> {
    const lib = this.dj.libraryStore
    const sp: SmartPlaylist = {
      id: `smart-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
      name: name.trim() || 'Smart playlist',
      rules,
      matchAll,
      createdAt: Date.now(),
    }
    lib.smartPlaylists.push(sp)
    await saveSmartPlaylist(toPlain(sp))
    return sp.id
  }

  async deleteSmartPlaylist(id: string): Promise<void> {
    const lib = this.dj.libraryStore
    lib.smartPlaylists = lib.smartPlaylists.filter((s) => s.id !== id)
    if (lib.activeSmartId === id) lib.activeSmartId = null
    await deleteSmartPlaylistRecord(id)
  }

  /* ------------------------------------------------------------ history */

  async clearHistory(): Promise<void> {
    this.dj.libraryStore.history = []
    await clearHistoryRecords()
  }
}

let librarySingleton: LibraryService | null = null

/**
 * Normalise a track record loaded from IndexedDB. Older builds stored analysis
 * peaks through JSON.stringify, turning Uint8Array fields into numeric-key
 * objects; revive them so waveform/overview rendering keeps working.
 */
function restoreTrackRecord(t: TrackRecord): { track: TrackRecord; migrated: boolean } {
  let migrated = false
  const track: TrackRecord = { ...t, hotCues: t.hotCues ?? new Array(8).fill(null) }
  const analysis = track.analysis
  if (analysis) {
    const wf = analysis.waveform
    const ov = analysis.overview
    const wfLow = wf ? reviveBytes(wf.low) : null
    const wfMid = wf ? reviveBytes(wf.mid) : null
    const wfHigh = wf ? reviveBytes(wf.high) : null
    const ovLow = ov ? reviveBytes(ov.low) : null
    const ovMid = ov ? reviveBytes(ov.mid) : null
    const ovHigh = ov ? reviveBytes(ov.high) : null
    if (wfLow && wfMid && wfHigh && ovLow && ovMid && ovHigh) {
      if (!ArrayBuffer.isView(wf?.low) || !ArrayBuffer.isView(wf?.mid) || !ArrayBuffer.isView(wf?.high)) migrated = true
      if (!ArrayBuffer.isView(ov?.low) || !ArrayBuffer.isView(ov?.mid) || !ArrayBuffer.isView(ov?.high)) migrated = true
      track.analysis = {
        ...analysis,
        waveform: { ...wf, low: wfLow, mid: wfMid, high: wfHigh },
        overview: { ...ov, low: ovLow, mid: ovMid, high: ovHigh },
      }
    } else {
      // Unusable analysis data: drop it so the track can be re-analysed cleanly.
      track.analysis = undefined
      track.analysisStatus = 'pending'
      migrated = true
    }
  }
  return { track, migrated }
}

export function getLibraryService(): LibraryService {
  if (!librarySingleton) librarySingleton = new LibraryService()
  return librarySingleton
}
