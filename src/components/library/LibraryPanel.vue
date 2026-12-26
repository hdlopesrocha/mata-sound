<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import type { DeckId, LibrarySortKey, SmartField, SmartRule } from '@/types'
import { DECK_COLORS, DECK_LABELS } from '@/types'
import { getDj } from '@/app/dj'
import { getLibraryService } from '@/services/library-service'
import { formatTime } from '@/utils/audio-math'
import { SMART_FIELD_LABELS } from '@/utils/smart-playlist'
import Icon from '@/components/common/Icon.vue'

const dj = getDj()
const lib = dj.libraryStore
const service = getLibraryService()

const fileInput = ref<HTMLInputElement | null>(null)
const folderInput = ref<HTMLInputElement | null>(null)
const dragOver = ref(false)
const newPlaylistName = ref('')
const showSmartForm = ref(false)
const smartName = ref('')
const smartMatchAll = ref(true)
const smartRules = ref<SmartRule[]>([{ field: 'bpm', op: 'gte', value: 120 }])
const reanalyzingId = ref<string | null>(null)

const TABS: Array<{ id: 'tracks' | 'playlists' | 'folders' | 'smart' | 'history'; label: string }> = [
  { id: 'tracks', label: 'Tracks' },
  { id: 'playlists', label: 'Playlists' },
  { id: 'folders', label: 'Folders' },
  { id: 'smart', label: 'Smart' },
  { id: 'history', label: 'History' },
]

const tracks = computed(() => lib.visibleTracks)
const selected = computed(() => lib.selectedTrack)
const discoverBaseLabel = computed(() => {
  const seeds = lib.discoverSeedTracks
  if (seeds.length === 0) return 'no playing track or selection'
  const names = seeds.map((s) => s.title).join(', ')
  return lib.discoverBasedOnPlaying ? `playing: ${names}` : `selected: ${names}`
})
const discoverReasons = computed(() => {
  const map = new Map<string, { score: number; reasons: string[] }>()
  if (!lib.discoverOpen) return map
  for (const r of lib.discoverRecommendations) map.set(r.track.id, { score: r.score, reasons: r.reasons })
  return map
})

const ensureSelection = () => {
  lib.ensureSelection()
}
watch(
  () => [
    lib.panel, lib.browseView, lib.activePlaylistId, lib.playlistTracksOpen,
    lib.activeFolderId, lib.folderTracksOpen, lib.activeSmartId,
    lib.search, lib.favoritesOnly, lib.discoverOpen, lib.tracks.length,
  ],
  () => ensureSelection(),
)

const setTab = (tab: 'tracks' | 'playlists' | 'folders' | 'smart' | 'history') => {
  lib.setPanel(tab)
}

const toggleSort = (key: LibrarySortKey) => {
  if (lib.sortKey === key) lib.sortDir = lib.sortDir === 'asc' ? 'desc' : 'asc'
  else {
    lib.sortKey = key
    lib.sortDir = key === 'bpm' || key === 'addedAt' ? 'desc' : 'asc'
  }
}
const sortArrow = (key: LibrarySortKey) => (lib.sortKey === key ? (lib.sortDir === 'asc' ? '▲' : '▼') : '')

const onPickFiles = async (e: Event) => {
  const input = e.target as HTMLInputElement
  if (input.files && input.files.length > 0) {
    await service.importFiles(input.files)
    input.value = ''
    ensureSelection()
  }
}
const onDrop = async (e: DragEvent) => {
  dragOver.value = false
  const files = e.dataTransfer?.files
  if (files && files.length > 0) {
    await service.importFiles(files)
    ensureSelection()
  }
}

const loadTo = (deckId: DeckId, play = false) => {
  if (selected.value) void dj.loadTrackToDeck(selected.value.id, deckId, { play })
}
const preview = () => {
  if (selected.value) void dj.togglePreview(selected.value.id)
}
const openPlaylist = (id: string) => { lib.openPlaylist(id) }
const openFolder = (id: string) => { lib.openFolder(id) }
const deckHas = (trackId: string, deckId: DeckId) => dj.deckStore.decks[deckId].trackId === trackId
const bpmOf = (idx: number) => tracks.value[idx]?.analysis?.grid.bpm
const statusOf = (idx: number) => tracks.value[idx]?.analysisStatus
const errOf = (idx: number) => tracks.value[idx]?.analysisError

const addToPlaylist = async (playlistId: string) => {
  if (!selected.value) return
  await service.addSelectedToPlaylist(playlistId)
}
const createPlaylist = async () => {
  const name = newPlaylistName.value.trim()
  if (!name) return
  const id = await service.createPlaylist(name, selected.value ? [selected.value.id] : [])
  newPlaylistName.value = ''
  lib.selectedPlaylistId = id
  lib.openPlaylist(id)
}
const removeSelectedFromActivePlaylist = async () => {
  if (lib.activePlaylistId && selected.value) await service.removeFromPlaylist(lib.activePlaylistId, selected.value.id)
}
const removeTrack = async (id: string) => {
  const t = lib.trackById(id)
  if (!t) return
  if (window.confirm(`Remove “${t.title}” from the library? The original file on disk is not touched.`)) {
    await service.removeTrack(id)
    ensureSelection()
  }
}
const reanalyze = async (id: string) => {
  reanalyzingId.value = id
  await service.reanalyzeTrack(id)
  reanalyzingId.value = null
}
const loadToSampler = async () => {
  if (!selected.value) return
  const slots = dj.engine.sampler?.slots ?? []
  const empty = slots.findIndex((s) => !s.buffer)
  await dj.loadTrackToSampler(selected.value.id, empty >= 0 ? empty : 0)
}

/* smart playlist form */
const smartOpsFor = (field: SmartField): Array<{ id: SmartRule['op']; label: string }> => {
  switch (field) {
    case 'bpm':
    case 'duration':
      return [{ id: 'between', label: 'between' }, { id: 'gte', label: '≥' }, { id: 'lte', label: '≤' }]
    case 'addedDays':
      return [{ id: 'lte', label: 'in last N days' }, { id: 'gte', label: 'older than N days' }]
    case 'favorite':
      return [{ id: 'is', label: 'is' }]
    case 'camelot':
      return [{ id: 'is', label: 'is' }, { id: 'contains', label: 'contains' }]
    default:
      return [{ id: 'contains', label: 'contains' }]
  }
}
const onSmartFieldChange = (rule: SmartRule) => {
  rule.op = smartOpsFor(rule.field)[0].id
  rule.value = rule.field === 'favorite' ? true : rule.field === 'camelot' ? '8A' : rule.field === 'addedDays' ? 30 : ''
  rule.value2 = undefined
}
const addRule = () => smartRules.value.push({ field: 'bpm', op: 'gte', value: 120 })
const removeRule = (i: number) => smartRules.value.splice(i, 1)
const createSmart = async () => {
  const name = smartName.value.trim() || 'Smart playlist'
  const rules = smartRules.value.map((r) => ({
    ...r,
    value: typeof r.value === 'string' && r.value !== '' && !Number.isNaN(Number(r.value)) && r.field !== 'camelot' ? Number(r.value) : r.value,
    value2: r.value2 !== undefined && r.value2 !== '' && !Number.isNaN(Number(r.value2)) ? Number(r.value2) : undefined,
  }))
  const id = await service.createSmartPlaylist(name, rules, smartMatchAll.value)
  smartName.value = ''
  showSmartForm.value = false
  smartRules.value = [{ field: 'bpm', op: 'gte', value: 120 }]
  lib.activeSmartId = id
  lib.setPanel('smart')
}
const deleteSmart = async (id: string) => {
  if (window.confirm('Delete this smart playlist?')) await service.deleteSmartPlaylist(id)
}
const deletePlaylist = async (id: string) => {
  if (window.confirm('Delete this playlist? (Tracks stay in your library)')) await service.deletePlaylist(id)
}
const fmtHistoryTime = (ts: number) => {
  const d = new Date(ts)
  return `${d.getHours().toString().padStart(2, '0')}:${d.getMinutes().toString().padStart(2, '0')}`
}
</script>

<template>
  <section
    class="library panel"
    :class="{ 'drag-over': dragOver }"
    @dragover.prevent="dragOver = true"
    @dragleave.self="dragOver = false"
    @drop.prevent="onDrop"
  >
    <div class="panel-head lib-head">
      <span class="panel-title">Music Library</span>
      <div class="lib-tabs">
        <button v-for="t in TABS" :key="t.id" class="lib-tab" :class="{ on: lib.panel === t.id }" @click="setTab(t.id)">{{ t.label }}</button>
      </div>
      <span class="grow" />
      <span class="counts tiny muted">
        {{ lib.tracks.length }} tracks · {{ lib.analyzedCount }} analysed
        <template v-if="lib.analyzingCount"> · <span class="analyzing">{{ lib.analyzingCount }} analysing…</span></template>
      </span>
      <button class="btn xs" data-tip="Re-analyse every track in the background (BPM, key, waveform)" @click="service.reanalyzeAll()">Re-analyse all</button>
      <button class="btn xs primary" data-tip="Import local audio files (WAV, MP3, FLAC, AAC, OGG) — nothing leaves your computer" @click="fileInput?.click()">
        <Icon name="plus" :size="11" /> Import files
      </button>
      <button class="btn xs" data-tip="Import an entire folder of music" @click="folderInput?.click()"><Icon name="folder" :size="12" /> Folder</button>
      <input ref="fileInput" type="file" accept="audio/*,.mp3,.wav,.flac,.aac,.m4a,.ogg,.oga,.opus,.aiff,.aif" multiple hidden @change="onPickFiles" />
      <input ref="folderInput" type="file" webkitdirectory multiple hidden @change="onPickFiles" />
    </div>

    <div class="lib-toolbar">
      <div class="search-box">
        <Icon name="search" :size="13" />
        <input v-model="lib.search" type="search" placeholder="Search title, artist, key or Camelot…" spellcheck="false" />
      </div>
      <button class="chip" :class="{ warn: lib.favoritesOnly }" data-tip="Show favourites only" @click="lib.favoritesOnly = !lib.favoritesOnly">
        <Icon name="star" :size="11" /> Favourites
      </button>
      <button
        class="chip"
        :class="{ on: lib.discoverOpen }"
        data-discover-toggle
        data-tip="DISCOVER: show real library recommendations scored from the currently playing track(s) (key, BPM, artist, energy)"
        @click="dj.toggleDiscover()"
      >
        <Icon name="wave" :size="11" /> Discover
      </button>
      <select v-model="lib.sortKey" class="sort-select" data-tip="Sort library">
        <option value="artist">Artist</option>
        <option value="title">Title</option>
        <option value="bpm">BPM</option>
        <option value="key">Key (Camelot)</option>
        <option value="duration">Duration</option>
        <option value="addedAt">Date added</option>
      </select>
      <button class="btn xs ghost" data-tip="Toggle sort direction" @click="lib.sortDir = lib.sortDir === 'asc' ? 'desc' : 'asc'">
        {{ lib.sortDir === 'asc' ? '↑' : '↓' }}
      </button>
      <span class="grow" />
      <button
        class="btn xs"
        :disabled="!selected"
        data-tip="Pre-listen the selected track in headphones (hardware PREVIEW)"
        @click="preview"
      >
        <Icon name="headphones" :size="12" /> {{ lib.previewTrackId && lib.previewTrackId === lib.selectedTrackId ? 'Stop' : 'Preview' }}
      </button>
      <button
        class="btn xs"
        :disabled="!selected"
        data-tip="Load the selected track into the focused deck (hardware LOAD button, rotary press, or SPACE on hardware)"
        @click="dj.loadSelectedToDeck(dj.deckStore.focusedDeck)"
      >
        Load → {{ DECK_LABELS[dj.deckStore.focusedDeck] }}
      </button>
    </div>

    <div class="lib-body">
      <!-- Sidebar: playlists / folders / smart lists -->
      <aside v-if="lib.panel === 'playlists'" class="sidebar">
        <div class="side-title">Playlists</div>
        <div class="side-list">
          <button
            v-for="p in lib.playlists"
            :key="p.id"
            class="side-item"
            :class="{ on: (lib.playlistTracksOpen ? lib.activePlaylistId : lib.selectedPlaylistId) === p.id }"
            @click="openPlaylist(p.id)"
          >
            <span class="ellipsis">{{ p.name }}</span>
            <span class="side-count">{{ p.trackIds.length }}</span>
          </button>
          <div v-if="lib.playlists.length === 0" class="side-empty tiny muted">No playlists yet. Create one below.</div>
        </div>
        <div class="side-form">
          <input v-model="newPlaylistName" type="text" placeholder="New playlist name" @keydown.enter="createPlaylist" />
          <button class="btn xs primary" :disabled="!newPlaylistName.trim()" @click="createPlaylist">Create</button>
        </div>
        <div v-if="lib.activePlaylistId && lib.playlistTracksOpen" class="side-actions">
          <button class="btn xs" :disabled="!selected" @click="addToPlaylist(lib.activePlaylistId)">＋ Add selected</button>
          <button class="btn xs" :disabled="!selected" @click="removeSelectedFromActivePlaylist">－ Remove selected</button>
          <button class="btn xs danger" @click="deletePlaylist(lib.activePlaylistId)">Delete playlist</button>
        </div>
      </aside>

      <aside v-if="lib.panel === 'folders'" class="sidebar">
        <div class="side-title">Folders</div>
        <div class="side-list">
          <button
            v-for="f in lib.folderEntries"
            :key="f.id"
            class="side-item"
            :class="{ on: (lib.folderTracksOpen ? lib.activeFolderId : lib.selectedFolderId) === f.id }"
            @click="openFolder(f.id)"
          >
            <span class="ellipsis">{{ f.name }}</span>
            <span class="side-count">{{ f.count }}</span>
          </button>
        </div>
      </aside>

      <aside v-if="lib.panel === 'smart'" class="sidebar">
        <div class="side-title">Smart playlists</div>
        <div class="side-list">
          <button
            v-for="s in lib.smartPlaylists"
            :key="s.id"
            class="side-item"
            :class="{ on: lib.activeSmartId === s.id }"
            @click="lib.activeSmartId = s.id"
          >
            <span class="ellipsis">{{ s.name }}</span>
            <span class="side-count">⚙</span>
          </button>
        </div>
        <div class="side-actions">
          <button class="btn xs" @click="showSmartForm = !showSmartForm">{{ showSmartForm ? 'Close form' : '＋ New smart playlist' }}</button>
          <button v-if="lib.activeSmartId" class="btn xs danger" @click="deleteSmart(lib.activeSmartId)">Delete smart playlist</button>
        </div>
        <div v-if="showSmartForm" class="smart-form">
          <input v-model="smartName" type="text" placeholder="Smart playlist name" />
          <label class="tiny row gap-4"><input v-model="smartMatchAll" type="checkbox" /> Match all rules (AND)</label>
          <div v-for="(r, i) in smartRules" :key="i" class="smart-rule">
            <select v-model="r.field" @change="onSmartFieldChange(r)">
              <option v-for="(label, f) in SMART_FIELD_LABELS" :key="f" :value="f">{{ label }}</option>
            </select>
            <select v-model="r.op">
              <option v-for="o in smartOpsFor(r.field)" :key="o.id" :value="o.id">{{ o.label }}</option>
            </select>
            <select v-if="r.field === 'favorite'" v-model="r.value">
              <option :value="true">favourite</option>
              <option :value="false">not favourite</option>
            </select>
            <input v-else v-model="r.value" :type="r.field === 'key' || r.field === 'camelot' || r.field === 'artist' || r.field === 'title' ? 'text' : 'number'" placeholder="Value" />
            <input v-if="r.op === 'between'" v-model="r.value2" type="number" placeholder="and" />
            <button v-if="smartRules.length > 1" class="btn xs ghost" @click="removeRule(i)">✕</button>
          </div>
          <div class="row gap-4">
            <button class="btn xs" @click="addRule">＋ Rule</button>
            <button class="btn xs primary" @click="createSmart">Create smart playlist</button>
          </div>
        </div>
      </aside>

      <!-- Main list -->
      <div class="list-wrap scroll-y" :class="{ expanded: lib.expandedList }">
        <div v-if="lib.discoverOpen" class="discover-banner" data-discover-panel>
          <Icon name="wave" :size="12" /> Discover: {{ lib.discoverRecommendations.length }} recommendation{{ lib.discoverRecommendations.length === 1 ? '' : 's' }} based on <b>{{ discoverBaseLabel }}</b>
          <button class="btn xs ghost" @click="dj.toggleDiscover()">Close</button>
        </div>

        <!-- Playlist browser list -->
        <div v-if="lib.panel === 'playlists' && !lib.playlistTracksOpen" class="browser-cards" data-browser-view="playlists">
          <div class="bc-head">
            <span class="bc-title">Playlists</span>
            <span class="tiny muted">Rotate to choose · press or → to open · BACK/← returns</span>
          </div>
          <div v-if="lib.playlists.length === 0" class="empty tiny muted">No playlists yet. Create one in the sidebar.</div>
          <div class="bc-grid">
            <button
              v-for="p in lib.playlists"
              :key="p.id"
              class="bc-card"
              :class="{ selected: lib.selectedPlaylistId === p.id }"
              :data-playlist="p.id"
              @click="lib.selectedPlaylistId = p.id"
              @dblclick="openPlaylist(p.id)"
            >
              <span class="bc-name ellipsis">{{ p.name }}</span>
              <span class="bc-meta tiny muted">{{ p.trackIds.length }} track{{ p.trackIds.length === 1 ? '' : 's' }} · press ▶ to open</span>
              <span class="bc-open" @click.stop="openPlaylist(p.id)">Open ▶</span>
            </button>
          </div>
        </div>

        <!-- Folder navigation list -->
        <div v-else-if="lib.panel === 'folders' && !lib.folderTracksOpen" class="browser-cards" data-browser-view="folders">
          <div class="bc-head">
            <span class="bc-title">Folder navigation</span>
            <span class="tiny muted">Imported folder paths where available, otherwise artist folders · press or → to enter</span>
          </div>
          <div class="bc-grid">
            <button
              v-for="f in lib.folderEntries"
              :key="f.id"
              class="bc-card"
              :class="{ selected: lib.selectedFolderId === f.id }"
              :data-folder="f.id"
              @click="lib.selectedFolderId = f.id"
              @dblclick="openFolder(f.id)"
            >
              <span class="bc-name ellipsis">{{ f.virtual === 'all' ? '▦' : f.virtual === 'favorites' ? '★' : '▸' }} {{ f.name }}</span>
              <span class="bc-meta tiny muted">{{ f.count }} track{{ f.count === 1 ? '' : 's' }} · press ▶ to enter</span>
              <span class="bc-open" @click.stop="openFolder(f.id)">Open ▶</span>
            </button>
          </div>
        </div>

        <!-- History view -->
        <div v-else-if="lib.panel === 'history'" class="history">
          <div class="hist-head row gap-8">
            <span class="tiny muted">{{ lib.historyEntries.length }} played entries (most recent first)</span>
            <span class="grow" />
            <button class="btn xs danger" :disabled="lib.historyEntries.length === 0" @click="service.clearHistory()">Clear history</button>
          </div>
          <div v-if="lib.historyEntries.length === 0" class="empty tiny muted">Nothing played yet. Tracks appear here as soon as you press play on any deck.</div>
          <div v-for="h in lib.historyEntries" :key="h.id" class="hist-row" :class="{ clickable: !!h.track }" @dblclick="h.track && dj.loadTrackToDeck(h.track.id, dj.deckStore.focusedDeck)">
            <span class="mono tiny muted">{{ fmtHistoryTime(h.startedAt) }}</span>
            <span class="hist-deck" :style="{ background: DECK_COLORS[h.deck] }">{{ DECK_LABELS[h.deck] }}</span>
            <span class="ellipsis grow"><b>{{ h.title }}</b> <span class="muted">— {{ h.artist }}</span></span>
            <span class="mono tiny muted">{{ h.bpm ? h.bpm.toFixed(1) + ' BPM' : '' }}</span>
          </div>
        </div>

        <!-- Track table -->
        <table v-else class="track-table">
          <thead>
            <tr>
              <th class="c-num">#</th>
              <th class="c-title sortable" @click="toggleSort('title')">Title / Artist <span class="arrow">{{ sortArrow('title') }}</span></th>
              <th class="c-bpm sortable" @click="toggleSort('bpm')">BPM <span class="arrow">{{ sortArrow('bpm') }}</span></th>
              <th class="c-key sortable" @click="toggleSort('key')">Key <span class="arrow">{{ sortArrow('key') }}</span></th>
              <th class="c-dur sortable" @click="toggleSort('duration')">Time <span class="arrow">{{ sortArrow('duration') }}</span></th>
              <th class="c-act">Load</th>
              <th class="c-icons" />
            </tr>
          </thead>
          <tbody>
            <tr v-for="(t, idx) in tracks" :key="t.id" class="track-row" :class="{ selected: lib.selectedTrackId === t.id, previewing: lib.previewTrackId === t.id }" @click="lib.selectedTrackId = t.id" @dblclick="loadTo(dj.deckStore.focusedDeck)">
              <td class="c-num mono">
                <span v-if="lib.previewTrackId === t.id" class="playing-badge">▶</span>
                <span v-else>{{ idx + 1 }}</span>
              </td>
              <td class="c-title">
                <div class="t-title ellipsis">
                  {{ t.title }}
                  <span v-if="t.favorite" class="fav">★</span>
                </div>
                <div class="t-artist ellipsis">
                  {{ t.artist }}<span v-if="t.album" class="muted"> · {{ t.album }}</span>
                  <template v-if="lib.expandedList && t.analysis">
                    <span class="muted"> · {{ t.analysis.loudnessDb.toFixed(1) }} dB · {{ t.analysis.key.name }}</span>
                  </template>
                  <template v-if="lib.expandedList && t.tags && t.tags.length">
                    <span class="muted"> · #{{ t.tags.join(' #') }}</span>
                  </template>
                </div>
                <div v-if="lib.discoverOpen && discoverReasons.get(t.id)" class="t-reason">
                  score {{ discoverReasons.get(t.id)!.score.toFixed(1) }} · {{ discoverReasons.get(t.id)!.reasons.join(' · ') }}
                </div>
              </td>
              <td class="c-bpm mono">
                <template v-if="t.analysis">{{ t.analysis.grid.bpm.toFixed(1) }}</template>
                <span v-else class="muted">—</span>
              </td>
              <td class="c-key">
                <template v-if="t.analysis">
                  <span class="key-pill">{{ t.analysis.key.camelot }}</span>
                  <span class="key-name tiny muted">{{ t.analysis.key.name }}</span>
                </template>
                <span v-else class="muted">—</span>
              </td>
              <td class="c-dur mono">{{ t.duration ? formatTime(t.duration) : '—' }}</td>
              <td class="c-act">
                <div class="load-btns">
                  <button
                    v-for="d in ([0, 1, 2, 3] as DeckId[])"
                    :key="d"
                    class="load-btn"
                    :class="{ here: deckHas(t.id, d) }"
                    :style="{ '--b-color': DECK_COLORS[d] }"
                    :data-tip="`Load to Deck ${DECK_LABELS[d]} (double-click row loads to focused deck)`"
                    @click.stop="dj.loadTrackToDeck(t.id, d)"
                  >
                    {{ DECK_LABELS[d] }}
                  </button>
                </div>
              </td>
              <td class="c-icons">
                <button class="ic" :class="{ on: t.favorite }" data-tip="Favourite" @click.stop="service.toggleFavorite(t.id)">
                  <Icon name="star" :size="12" />
                </button>
                <button class="ic" data-tip="Pre-listen in headphones (PREVIEW)" @click.stop="dj.togglePreview(t.id)">
                  <Icon name="headphones" :size="12" />
                </button>
                <button class="ic" data-tip="Load to next free sampler slot" @click.stop="dj.loadTrackToSampler(t.id, Math.max(0, (dj.engine.sampler?.slots ?? []).findIndex((s) => !s.buffer)))">
                  <Icon name="pads" :size="12" />
                </button>
                <button class="ic" :class="{ spinning: reanalyzingId === t.id || t.analysisStatus === 'analyzing' }" data-tip="Re-analyse BPM, key & waveform" @click.stop="reanalyze(t.id)">
                  <Icon name="sync" :size="12" />
                </button>
                <button class="ic danger" data-tip="Remove from library" @click.stop="removeTrack(t.id)">
                  <Icon name="trash" :size="12" />
                </button>
              </td>
            </tr>
          </tbody>
        </table>

        <div v-if="lib.loaded && lib.tracks.length === 0" class="empty-state">
          <div class="empty-icon"><Icon name="library" :size="26" /></div>
          <div class="empty-title">Your library is empty</div>
          <div class="empty-text">
            Import local audio files or drop them anywhere on this panel. Every file is decoded and analysed on your
            machine (BPM, key, multi-band waveform &amp; beat grid, computed in Web Workers) and stored locally in
            IndexedDB / OPFS. Nothing is uploaded.
          </div>
          <div class="row gap-8">
            <button class="btn primary" @click="fileInput?.click()">Import files</button>
            <button class="btn" @click="folderInput?.click()">Import a folder</button>
          </div>
        </div>
        <div v-else-if="tracks.length === 0" class="empty tiny muted">
          No tracks match the current filter ({{ lib.panel }}<template v-if="lib.discoverOpen"> · Discover</template>).
        </div>
      </div>
    </div>

    <div v-if="lib.importProgress.active" class="import-bar">
      <span class="tiny">Importing {{ lib.importProgress.done + 1 }}/{{ lib.importProgress.total }} — {{ lib.importProgress.currentName }}</span>
      <div class="import-progress"><div class="import-fill" :style="{ width: `${(lib.importProgress.done / Math.max(1, lib.importProgress.total)) * 100}%` }" /></div>
    </div>
    <div v-if="dragOver" class="drop-overlay">
      <Icon name="upload" :size="22" />
      <span>Drop audio files to import them into your local library</span>
    </div>
  </section>
</template>

<style scoped>
.library { display: flex; flex-direction: column; overflow: hidden; position: relative; }
.lib-head { gap: 6px; flex-wrap: wrap; height: auto; min-height: 32px; padding-top: 4px; padding-bottom: 4px; }
.lib-tabs { display: flex; gap: 2px; padding: 2px; border-radius: 6px; background: rgba(4, 8, 14, 0.6); border: 1px solid var(--line); }
.lib-tab { height: 20px; padding: 0 8px; font-size: 10px; font-weight: 700; border-radius: 4px; color: var(--text-2); white-space: nowrap; }
.lib-tab:hover { color: var(--text-0); }
.lib-tab.on { background: rgba(35, 213, 255, 0.15); color: var(--accent); }
.counts { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.analyzing { color: var(--amber); }
.lib-toolbar { display: flex; align-items: center; gap: 5px; padding: 6px 8px; border-bottom: 1px solid var(--line); flex-wrap: wrap; }
.search-box { display: flex; align-items: center; gap: 5px; flex: 1 1 160px; min-width: 120px; height: 26px; padding: 0 7px; border-radius: 6px; border: 1px solid var(--line); background: rgba(4, 8, 14, 0.7); color: var(--text-2); }
.search-box input { flex: 1 1 auto; min-width: 0; height: 22px; border: none; background: transparent; padding: 0; font-size: 11.5px; }
.sort-select { height: 24px; font-size: 10.5px; padding: 0 4px; max-width: 96px; }
.lib-body { display: flex; flex: 1 1 auto; min-height: 0; }
.sidebar { flex: 0 0 172px; display: flex; flex-direction: column; gap: 6px; padding: 8px; border-right: 1px solid var(--line); background: rgba(5, 9, 16, 0.4); overflow-y: auto; }
.side-title { font-size: 9px; font-weight: 800; letter-spacing: 0.1em; text-transform: uppercase; color: var(--text-3); }
.side-list { display: flex; flex-direction: column; gap: 2px; }
.side-item { display: flex; align-items: center; justify-content: space-between; gap: 4px; height: 25px; padding: 0 7px; border-radius: 5px; font-size: 11px; font-weight: 600; color: var(--text-1); text-align: left; }
.side-item:hover { background: rgba(255, 255, 255, 0.05); }
.side-item.on { background: rgba(35, 213, 255, 0.13); color: var(--accent); }
.side-count { font-size: 9.5px; color: var(--text-3); }
.side-form { display: flex; gap: 4px; }
.side-form input { flex: 1 1 auto; min-width: 0; height: 24px; font-size: 11px; }
.side-actions { display: flex; flex-direction: column; gap: 4px; margin-top: 4px; }
.side-empty { padding: 4px 2px; line-height: 1.4; }
.smart-form { display: flex; flex-direction: column; gap: 5px; padding-top: 6px; border-top: 1px solid var(--line); }
.smart-form input[type='text'], .smart-form input[type='number'] { height: 24px; font-size: 11px; width: 100%; }
.smart-rule { display: flex; flex-wrap: wrap; gap: 3px; padding: 4px; border-radius: 5px; background: rgba(255, 255, 255, 0.03); }
.smart-rule select { height: 23px; font-size: 10px; padding: 0 2px; flex: 1 1 60px; min-width: 0; }
.smart-rule input { flex: 1 1 58px; min-width: 0; }
.list-wrap { flex: 1 1 auto; min-width: 0; overflow-y: auto; overflow-x: hidden; position: relative; }
.track-table { width: 100%; border-collapse: collapse; table-layout: fixed; }
.track-table th { position: sticky; top: 0; z-index: 2; height: 25px; padding: 0 5px; font-size: 9px; font-weight: 800; letter-spacing: 0.08em; text-transform: uppercase; color: var(--text-3); text-align: left; background: rgba(10, 15, 25, 0.97); border-bottom: 1px solid var(--line); white-space: nowrap; }
.track-table th.sortable { cursor: pointer; }
.track-table th.sortable:hover { color: var(--text-1); }
.arrow { color: var(--accent); font-size: 8px; }
.c-num { width: 30px; text-align: center !important; padding: 0 2px !important; }
.c-title { width: auto; }
.c-bpm { width: 52px; }
.c-key { width: 74px; }
.c-dur { width: 44px; }
.c-act { width: 100px; }
.c-icons { width: 96px; }
.track-row { cursor: pointer; border-bottom: 1px solid rgba(120, 150, 200, 0.06); }
.track-row:hover { background: rgba(120, 160, 220, 0.06); }
.track-row.selected { background: rgba(35, 213, 255, 0.1); }
.track-row.previewing { background: rgba(255, 176, 32, 0.1); }
.track-row td { padding: 3px 5px; font-size: 11.5px; vertical-align: middle; overflow: hidden; }
.t-title { font-weight: 700; color: var(--text-0); }
.t-artist { font-size: 10.5px; color: var(--text-2); }
.fav { color: var(--amber); }
.playing-badge { color: var(--amber); }
.key-pill { font-size: 9.5px; font-weight: 800; padding: 1px 4px; border-radius: 4px; background: rgba(35, 213, 255, 0.12); color: var(--accent); }
.key-name { display: block; font-size: 9px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.load-btns { display: flex; gap: 2px; }
.load-btn { width: 21px; height: 20px; border-radius: 4px; border: 1px solid color-mix(in srgb, var(--b-color) 40%, var(--line)); background: rgba(255, 255, 255, 0.03); color: var(--b-color); font-size: 9.5px; font-weight: 800; }
.load-btn:hover { background: color-mix(in srgb, var(--b-color) 25%, transparent); color: #fff; }
.load-btn.here { background: var(--b-color); color: #041018; }
.c-icons { white-space: nowrap; }
.ic { width: 18px; height: 20px; border-radius: 4px; color: var(--text-3); display: inline-flex; align-items: center; justify-content: center; vertical-align: middle; }
.ic:hover { color: var(--text-0); background: rgba(255, 255, 255, 0.08); }
.ic.on { color: var(--amber); }
.ic.danger:hover { color: var(--red); }
.ic.spinning svg { animation: spin 1s linear infinite; }
.empty-state { display: flex; flex-direction: column; align-items: center; justify-content: center; text-align: center; gap: 10px; padding: 28px 24px; max-width: 520px; margin: 0 auto; }
.empty-icon { width: 52px; height: 52px; border-radius: 14px; display: flex; align-items: center; justify-content: center; background: rgba(35, 213, 255, 0.1); color: var(--accent); border: 1px solid rgba(35, 213, 255, 0.3); }
.empty-title { font-size: 16px; font-weight: 800; }
.empty-text { font-size: 12px; color: var(--text-2); line-height: 1.5; }
.empty { padding: 20px; text-align: center; }
.discover-banner { display: flex; align-items: center; gap: 6px; padding: 5px 9px; font-size: 10.5px; color: #bfeaff; background: rgba(35, 213, 255, 0.1); border-bottom: 1px solid rgba(35, 213, 255, 0.25); }
.t-reason { font-size: 9.5px; color: var(--accent); opacity: 0.9; margin-top: 1px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.list-wrap.expanded .track-row td { padding-top: 8px; padding-bottom: 8px; font-size: 12.5px; }
.list-wrap.expanded .t-title { font-size: 14px; }
.list-wrap.expanded .t-artist { font-size: 11px; }
.browser-cards { display: flex; flex-direction: column; gap: 7px; padding: 8px 10px; }
.bc-head { display: flex; align-items: baseline; gap: 8px; }
.bc-title { font-size: 10px; font-weight: 800; letter-spacing: 0.1em; text-transform: uppercase; color: var(--text-2); }
.bc-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(190px, 1fr)); gap: 6px; }
.bc-card { display: flex; flex-direction: column; align-items: flex-start; gap: 2px; padding: 7px 9px; border-radius: 7px; border: 1px solid var(--line); background: rgba(255, 255, 255, 0.025); text-align: left; position: relative; }
.bc-card:hover { border-color: var(--line-strong); background: rgba(35, 213, 255, 0.06); }
.bc-card.selected { border-color: rgba(35, 213, 255, 0.6); background: rgba(35, 213, 255, 0.1); }
.bc-name { font-size: 12px; font-weight: 700; color: var(--text-0); max-width: 100%; }
.bc-meta { max-width: 100%; }
.bc-open { font-size: 9.5px; font-weight: 800; color: var(--accent); margin-top: 2px; }
.history { padding: 6px 8px; display: flex; flex-direction: column; gap: 2px; }
.hist-head { padding: 2px 2px 6px; }
.hist-row { display: flex; align-items: center; gap: 8px; padding: 4px 6px; border-radius: 5px; font-size: 11.5px; }
.hist-row:nth-child(even) { background: rgba(255, 255, 255, 0.025); }
.hist-row.clickable { cursor: pointer; }
.hist-row.clickable:hover { background: rgba(35, 213, 255, 0.09); }
.hist-deck { width: 18px; height: 18px; border-radius: 4px; display: inline-flex; align-items: center; justify-content: center; font-size: 9.5px; font-weight: 800; color: #041018; flex: 0 0 auto; }
.import-bar { position: absolute; left: 0; right: 0; bottom: 0; padding: 6px 10px; background: rgba(8, 13, 22, 0.97); border-top: 1px solid var(--line-strong); display: flex; align-items: center; gap: 10px; }
.import-progress { flex: 1 1 auto; height: 5px; border-radius: 3px; background: rgba(255, 255, 255, 0.08); overflow: hidden; }
.import-fill { height: 100%; background: var(--accent); transition: width 0.2s; }
.drop-overlay { position: absolute; inset: 0; z-index: 5; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 8px; background: rgba(6, 20, 32, 0.9); border: 2px dashed var(--accent); border-radius: var(--radius); color: var(--accent); font-weight: 700; pointer-events: none; }
</style>
