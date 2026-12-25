import type {
  AppSettings,
  HistoryEntry,
  MidiMappingOverride,
  Playlist,
  SmartPlaylist,
  TrackRecord,
} from '@/types'
import { idbDelete, idbGetAll, idbPut, kvGet, kvSet, STORES } from './db'

/* Tracks */
export const loadTracks = () => idbGetAll<TrackRecord>(STORES.tracks).catch(() => [] as TrackRecord[])
export const saveTrack = (track: TrackRecord) => idbPut(STORES.tracks, track).catch((e) => console.warn('[repo] saveTrack', e))
export const deleteTrackRecord = (id: string) => idbDelete(STORES.tracks, id).catch(() => undefined)

/* Playlists */
export const loadPlaylists = () => idbGetAll<Playlist>(STORES.playlists).catch(() => [] as Playlist[])
export const savePlaylist = (p: Playlist) => idbPut(STORES.playlists, p).catch((e) => console.warn('[repo] savePlaylist', e))
export const deletePlaylistRecord = (id: string) => idbDelete(STORES.playlists, id).catch(() => undefined)

/* Smart playlists */
export const loadSmartPlaylists = () => idbGetAll<SmartPlaylist>(STORES.smartPlaylists).catch(() => [] as SmartPlaylist[])
export const saveSmartPlaylist = (s: SmartPlaylist) => idbPut(STORES.smartPlaylists, s).catch((e) => console.warn('[repo] saveSmart', e))
export const deleteSmartPlaylistRecord = (id: string) => idbDelete(STORES.smartPlaylists, id).catch(() => undefined)

/* History */
export const loadHistory = () => idbGetAll<HistoryEntry>(STORES.history).catch(() => [] as HistoryEntry[])
export const saveHistoryEntry = (h: HistoryEntry) => idbPut(STORES.history, h).catch((e) => console.warn('[repo] history', e))
export const clearHistoryRecords = () => import('./db').then((m) => m.idbClear(STORES.history)).catch(() => undefined)

/* Settings & MIDI mapping overrides (simple kv / store) */
export async function loadSettingsRecord(): Promise<AppSettings | null> {
  return kvGet<AppSettings | null>('app-settings', null)
}
export async function saveSettingsRecord(settings: AppSettings): Promise<void> {
  await kvSet('app-settings', settings)
}
export const loadOverrideRecords = () => idbGetAll<MidiMappingOverride>(STORES.overrides).catch(() => [] as MidiMappingOverride[])
export async function saveOverrideRecord(o: MidiMappingOverride): Promise<void> {
  await idbPut(STORES.overrides, o).catch((e) => console.warn('[repo] override', e))
}
export async function deleteOverrideRecord(id: string): Promise<void> {
  await idbDelete(STORES.overrides, id).catch(() => undefined)
}
