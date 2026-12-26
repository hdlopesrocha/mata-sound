<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { getDj } from '@/app/dj'
import { getAudioEngine } from '@/audio/engine/audio-engine'
import type { DeckId } from '@/types'
import { DECK_LABELS } from '@/types'
import { formatTime } from '@/utils/audio-math'
import Icon from '@/components/common/Icon.vue'

const dj = getDj()
const lib = dj.libraryStore
const decks = dj.deckStore

/* ------------------------------------------------------------ preview progress (polled, no reactive audio) */
const previewActive = ref(false)
const previewPlaying = ref(false)
const previewPaused = ref(false)
const previewTime = ref(0)
const previewDur = ref(0)
let previewTimer: ReturnType<typeof setInterval> | null = null

const previewTrack = computed(() => lib.trackById(lib.previewTrackId))
const previewProgress = computed(() => (previewDur.value > 0 ? Math.max(0, Math.min(1, previewTime.value / previewDur.value)) : 0))

function refreshPreviewTelemetry(): void {
  const p = getAudioEngine().preview
  if (!p) {
    previewActive.value = false
    previewPlaying.value = false
    previewPaused.value = false
    previewTime.value = 0
    previewDur.value = 0
    return
  }
  previewActive.value = p.active
  previewPlaying.value = p.playing
  previewPaused.value = p.paused
  previewTime.value = p.currentTime
  previewDur.value = p.duration
}

onMounted(() => {
  refreshPreviewTelemetry()
  previewTimer = setInterval(refreshPreviewTelemetry, 90)
})
onBeforeUnmount(() => {
  if (previewTimer) clearInterval(previewTimer)
  previewTimer = null
})

/* ------------------------------------------------------------ browser entries & context display */
const VIEW_LABELS: Record<string, string> = {
  library: 'LIBRARY',
  playlists: 'PLAYLISTS',
  folders: 'FOLDERS',
  expanded: 'EXPANDED',
}

const contextLabel = computed(() => {
  if (lib.discoverOpen) return 'DISCOVER'
  if (lib.panel === 'playlists') return lib.playlistTracksOpen ? 'PLAYLIST TRACKS' : 'PLAYLIST BROWSER'
  if (lib.panel === 'folders') return lib.folderTracksOpen ? 'FOLDER TRACKS' : 'FOLDER NAVIGATION'
  if (lib.panel === 'smart') return 'SMART PLAYLISTS'
  if (lib.panel === 'history') return 'HISTORY'
  return lib.expandedList ? 'EXPANDED TRACKS' : 'LIBRARY TRACKS'
})

interface BrowseEntry {
  key: string
  kind: 'track' | 'recommendation' | 'playlist' | 'folder' | 'history'
  id: string
  title: string
  sub: string
  selected: boolean
  meta?: string
}

const entries = computed<BrowseEntry[]>(() => {
  if (lib.discoverOpen) {
    return lib.discoverRecommendations.map((r) => {
      const t = r.track
      const bpm = t.analysis?.grid.bpm
      const key = t.analysis?.key.camelot
      return {
        key: `rec:${t.id}`,
        kind: 'recommendation' as const,
        id: t.id,
        title: t.title,
        sub: `${t.artist} · ${bpm ? bpm.toFixed(1) + ' BPM' : '— BPM'} · ${key ?? '—'}`,
        meta: r.reasons.slice(0, 2).join(' · ') || `score ${r.score.toFixed(1)}`,
        selected: lib.selectedTrackId === t.id,
      }
    })
  }
  if (lib.panel === 'playlists' && !lib.playlistTracksOpen) {
    return lib.playlists.map((p) => ({
      key: `pl:${p.id}`,
      kind: 'playlist' as const,
      id: p.id,
      title: p.name,
      sub: `${p.trackIds.length} track${p.trackIds.length === 1 ? '' : 's'}`,
      selected: lib.selectedPlaylistId === p.id,
    }))
  }
  if (lib.panel === 'folders' && !lib.folderTracksOpen) {
    return lib.folderEntries.map((f) => ({
      key: `folder:${f.id}`,
      kind: 'folder' as const,
      id: f.id,
      title: f.name,
      sub: `${f.count} track${f.count === 1 ? '' : 's'}`,
      selected: lib.selectedFolderId === f.id,
    }))
  }
  if (lib.panel === 'history') {
    return lib.historyEntries.slice(0, 60).map((h) => ({
      key: `hist:${h.id}`,
      kind: 'history' as const,
      id: h.trackId,
      title: h.title,
      sub: `${h.artist} · Deck ${DECK_LABELS[h.deck]}${h.bpm ? ' · ' + h.bpm.toFixed(1) + ' BPM' : ''}`,
      selected: lib.selectedTrackId === h.trackId,
    }))
  }
  const list = lib.visibleTracks
  return list.map((t) => ({
    key: `track:${t.id}`,
    kind: 'track' as const,
    id: t.id,
    title: t.title,
    sub: `${t.artist}${t.analysis ? ' · ' + t.analysis.grid.bpm.toFixed(1) + ' BPM · ' + t.analysis.key.camelot : ''}`,
    selected: lib.selectedTrackId === t.id,
  }))
})

const selectedEntry = computed(() => entries.value.find((e) => e.selected) ?? entries.value[0])

function selectEntry(entry: BrowseEntry): void {
  if (entry.kind === 'playlist') lib.selectedPlaylistId = entry.id
  else if (entry.kind === 'folder') lib.selectedFolderId = entry.id
  else if (entry.id) {
    const track = lib.trackById(entry.id)
    if (track) lib.selectedTrackId = entry.id
  }
}

function activateEntry(entry: BrowseEntry): void {
  selectEntry(entry)
  dj.browsePress()
}

const listEl = ref<HTMLDivElement | null>(null)
watch(
  () => selectedEntry.value?.key,
  async () => {
    await nextTick()
    const el = listEl.value?.querySelector('[data-entry-selected="true"]') as HTMLElement | null
    el?.scrollIntoView({ block: 'nearest' })
  },
)

/* ------------------------------------------------------------ Smart Rotary Selector interaction */
const dragging = ref(false)
const pushPressed = ref(false)
const swept = ref(0)
const rotation = ref(0)
let dragStartY = 0
let dragStartX = 0
let dragStepAccum = 0
let wheelAccum = 0
let lastWheelAt = 0

const dialEl = ref<HTMLDivElement | null>(null)

const onWheel = (e: WheelEvent) => {
  e.preventDefault()
  const now = typeof performance !== 'undefined' ? performance.now() : Date.now()
  const fast = now - lastWheelAt < 95
  lastWheelAt = now
  const unit = e.deltaMode === 1 ? 18 : 1
  const raw = e.deltaY * unit
  if (!raw) return
  wheelAccum += raw
  const threshold = fast ? 50 : 90
  let steps = 0
  while (Math.abs(wheelAccum) >= threshold) {
    const dir = Math.sign(wheelAccum)
    steps += dir
    wheelAccum -= dir * threshold
  }
  if (steps === 0) return
  const delta = steps * (fast ? 2 : 1)
  rotation.value += delta * 18
  if (e.shiftKey) dj.browseRotate(delta, true)
  else dj.browseMove(delta)
}

const onDialPointerDown = (e: PointerEvent) => {
  if (e.button !== 0) return
  dragging.value = true
  dragStartY = e.clientY
  dragStartX = e.clientX
  dragStepAccum = 0
  swept.value = 0
  try {
    ;(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId)
  } catch { /* ignore */ }
  e.preventDefault()
}

const onDialPointerMove = (e: PointerEvent) => {
  if (!dragging.value) return
  const deltaPx = (dragStartY - e.clientY) + (e.clientX - dragStartX) * 0.25
  const totalSteps = Math.trunc(deltaPx / 20)
  const diff = totalSteps - dragStepAccum
  if (diff !== 0) {
    dragStepAccum = totalSteps
    swept.value += diff
    rotation.value += diff * 18
    dj.browseMove(diff)
  }
}

const endDrag = (e: PointerEvent) => {
  if (!dragging.value) return
  dragging.value = false
  try {
    ;(e.currentTarget as HTMLElement).releasePointerCapture(e.pointerId)
  } catch { /* ignore */ }
}

const onDialKeydown = (e: KeyboardEvent) => {
  if (e.target !== dialEl.value) return
  if (e.key === 'ArrowUp') {
    e.preventDefault()
    dj.browseMove(-1)
    rotation.value -= 18
  } else if (e.key === 'ArrowDown') {
    e.preventDefault()
    dj.browseMove(1)
    rotation.value += 18
  } else if (e.key === 'ArrowLeft') {
    e.preventDefault()
    dj.browseBack()
  } else if (e.key === 'ArrowRight') {
    e.preventDefault()
    dj.browseEnter()
  } else if (e.key === 'Enter' || e.key === ' ') {
    e.preventDefault()
    dj.browsePress()
  }
}

const onPushDown = () => { pushPressed.value = true }
const onPushUp = () => { pushPressed.value = false }
const onPush = () => {
  pushPressed.value = false
  dj.browsePress()
}

/* ------------------------------------------------------------ LOAD buttons (physical order 3 — 1 — 2 — 4) */
const LOAD_ORDER: Array<{ deck: DeckId; label: string }> = [
  { deck: 2, label: 'LOAD 3' },
  { deck: 0, label: 'LOAD 1' },
  { deck: 1, label: 'LOAD 2' },
  { deck: 3, label: 'LOAD 4' },
]

const deckState = (deck: DeckId) => decks.decks[deck]
const isLoadedSelected = (deck: DeckId) => {
  const d = decks.decks[deck]
  return !!lib.selectedTrackId && d.trackId === lib.selectedTrackId
}

const onLoad = (deck: DeckId) => {
  void dj.browseLoad(deck)
}

/* Buttons */
const discoverOn = computed(() => lib.discoverOpen)
const previewIsSelected = computed(() => !!lib.selectedTrackId && lib.previewTrackId === lib.selectedTrackId && previewActive.value)
</script>

<template>
  <section class="browse panel" data-grv6-browse>
    <header class="sec-head">
      <div class="sec-title">
        <span class="sec-led" :class="{ on: lib.loaded }" />
        <span class="upper">BROWSE</span>
        <span class="sec-sub">SMART ROTARY SELECTOR</span>
      </div>
      <div class="head-chips">
        <span class="chip mono" data-browse-view>{{ VIEW_LABELS[lib.browseView] ?? 'LIBRARY' }}</span>
        <span class="chip" :class="{ on: lib.discoverOpen }">{{ contextLabel }}</span>
        <span class="chip">CUE / PHONES PREVIEW</span>
      </div>
    </header>

    <div class="browse-body">
      <!-- Navigation buttons -->
      <div class="browse-buttons">
        <button
          class="hw-btn discover"
          :class="{ on: discoverOn, blink: discoverOn }"
          :aria-pressed="discoverOn"
          data-browse-discover
          data-tip="DISCOVER — real library recommendations based on the currently playing tracks (key, BPM, artist, energy)"
          @click="dj.toggleDiscover()"
        >
          <span class="led" :class="{ on: discoverOn }" />
          <span>DISCOVER</span>
        </button>
        <button
          class="hw-btn"
          data-browse-back
          data-tip="BACK — return to the previous browser panel/list, preserving selection (never closes the browser)"
          @click="dj.browseBack()"
        >
          <span class="led" :class="{ on: lib.browseHistory.length > 0 }" />
          <span>BACK</span>
        </button>
        <button
          class="hw-btn"
          data-browse-view-btn
          data-tip="VIEW — cycle browser views: Library track list → Playlist browser → Folder navigation → Expanded track list"
          @click="dj.cycleBrowseView()"
        >
          <span class="led on" />
          <span>VIEW</span>
        </button>
        <button
          class="hw-btn preview"
          :class="{ on: previewIsSelected, blink: previewIsSelected && previewPlaying }"
          :aria-pressed="previewIsSelected"
          data-browse-preview
          data-tip="PREVIEW — pre-listen the selected track on the dedicated cue/headphone path (never the decks or master). Press again to stop."
          @click="dj.togglePreview()"
        >
          <span class="led" :class="{ on: previewIsSelected }" />
          <span>PREVIEW</span>
        </button>
      </div>

      <!-- Central Smart Rotary Selector -->
      <div
        ref="dialEl"
        class="rotary"
        :class="{ dragging, turned: Math.abs(rotation) > 0 }"
        tabindex="0"
        role="group"
        aria-label="Smart Rotary Selector: drag or use arrow keys to navigate, Enter to open or load"
        data-smart-rotary
        @wheel.prevent="onWheel"
        @keydown="onDialKeydown"
      >
        <button class="dir up" aria-label="Move selection up" data-rotary-up data-tip="Up — previous entry" @click="dj.browseMove(-1)">▲</button>
        <button class="dir down" aria-label="Move selection down" data-rotary-down data-tip="Down — next entry" @click="dj.browseMove(1)">▼</button>
        <button class="dir left" aria-label="Back to previous browser panel" data-rotary-left data-tip="Left — back to previous panel / library tree" @click="dj.browseBack()">◀</button>
        <button class="dir right" aria-label="Enter selected folder, playlist or library panel" data-rotary-right data-tip="Right — enter selected folder/playlist or confirm track" @click="dj.browseEnter()">▶</button>
        <div
          class="dial"
          data-rotary-dial
          @pointerdown="onDialPointerDown"
          @pointermove="onDialPointerMove"
          @pointerup="endDrag"
          @pointercancel="endDrag"
        >
          <svg class="dial-ticks" viewBox="0 0 120 120" aria-hidden="true">
            <circle cx="60" cy="60" r="54" class="ring" />
            <g :transform="`rotate(${rotation % 360} 60 60)`">
              <line v-for="n in 24" :key="n" :x1="60" :y1="8" :x2="60" :y2="n % 6 === 0 ? 18 : 13" :transform="`rotate(${n * 15} 60 60)`" class="tick" :class="{ major: n % 6 === 0 }" />
            </g>
          </svg>
          <div class="knob" :style="{ transform: `rotate(${rotation % 360}deg)` }">
            <span class="knob-marker" />
          </div>
          <button
            class="push"
            :class="{ pressed: pushPressed }"
            aria-label="Press Smart Rotary Selector to open or load"
            data-rotary-push
            data-tip="PUSH — open selected playlist/folder or load selected track to the focused deck"
            @pointerdown.stop="onPushDown"
            @pointerup.stop="onPushUp"
            @pointercancel="onPushUp"
            @pointerleave="onPushUp"
            @click.stop="onPush"
          >
            <span class="push-ring" />
            <span class="push-label">PUSH</span>
          </button>
        </div>
      </div>

      <!-- Browser display / preview status -->
      <div class="browse-screen">
        <div class="screen-top">
          <div class="ctx-line">
            <span class="ctx-tag">{{ contextLabel }}</span>
            <span v-if="selectedEntry" class="ctx-selected ellipsis" data-browse-selected>{{ selectedEntry.title }}</span>
            <span v-else class="ctx-selected muted">No entries</span>
          </div>
          <div class="entry-list" ref="listEl" data-browse-list>
            <div v-if="entries.length === 0" class="entry-empty tiny muted">
              {{ lib.discoverOpen ? 'No recommendations yet — play a track or select one in the library.' : 'Library is empty or filtered.' }}
            </div>
            <button
              v-for="e in entries.slice(0, 80)"
              :key="e.key"
              class="entry"
              :class="{ selected: e.selected, rec: e.kind === 'recommendation' }"
              :data-entry-kind="e.kind"
              :data-entry-id="e.id"
              :data-entry-selected="e.selected ? 'true' : 'false'"
              @click="selectEntry(e)"
              @dblclick="activateEntry(e)"
            >
              <span class="entry-title ellipsis">{{ e.title }}</span>
              <span class="entry-sub ellipsis">{{ e.sub }}</span>
              <span v-if="e.meta" class="entry-meta ellipsis">{{ e.meta }}</span>
            </button>
          </div>
        </div>

        <div class="preview-strip" :class="{ active: previewActive }" data-preview-strip>
          <div class="pv-line">
            <span class="pv-led" :class="{ on: previewActive, blink: previewPlaying }" />
            <span class="pv-label">PREVIEW</span>
            <span class="pv-title ellipsis" data-preview-title>
              {{ previewTrack ? previewTrack.title : selectedEntry ? 'Press PREVIEW → ' + selectedEntry.title : 'No track selected' }}
            </span>
            <span class="pv-time mono">{{ formatTime(previewTime) }} / {{ formatTime(previewDur) }}</span>
          </div>
          <div class="pv-bar" data-preview-progress :data-progress="previewProgress.toFixed(3)">
            <div class="pv-fill" :style="{ width: `${(previewProgress * 100).toFixed(1)}%` }" />
          </div>
          <div class="pv-actions">
            <button
              class="pv-btn"
              :disabled="!previewActive"
              data-preview-pause
              :data-preview-playing="previewPlaying ? 'true' : 'false'"
              :data-tip="previewPlaying ? 'Pause preview' : 'Resume preview'"
              @click="dj.togglePreviewPause()"
            >
              {{ previewPlaying ? '⏸ PAUSE' : '▶ RESUME' }}
            </button>
            <button class="pv-btn" :disabled="!previewActive" data-preview-stop data-tip="Stop preview" @click="dj.stopPreview()">■ STOP</button>
            <span class="pv-path muted">cue bus only</span>
          </div>
        </div>
      </div>
    </div>

    <!-- LOAD buttons: physical order LOAD 3 — LOAD 1 — LOAD 2 — LOAD 4 -->
    <div class="load-row">
      <button
        v-for="l in LOAD_ORDER"
        :key="l.deck"
        class="top-load-btn"
        :class="{
          here: isLoadedSelected(l.deck),
          armed: lib.loadArmedDecks[l.deck],
          playing: deckState(l.deck).playing,
          loading: deckState(l.deck).loading,
        }"
        :style="{ '--deck-color': `var(--deck-${['a', 'b', 'c', 'd'][l.deck]})` }"
        :data-load-deck="l.deck"
        :data-load-label="l.label"
        :data-load-armed="lib.loadArmedDecks[l.deck] ? 'true' : 'false'"
        :data-load-loading="deckState(l.deck).loading ? 'true' : 'false'"
        :aria-busy="deckState(l.deck).loading"
        :data-tip="`${l.label} — load the selected track into Deck ${DECK_LABELS[l.deck]}. ${lib.loadArmedDecks[l.deck] ? 'Press again to confirm replacing the playing track.' : 'Double-press = Instant Double when the selected track is playing on another deck.'}`"
        @click="onLoad(l.deck)"
      >
        <span class="load-top">
          <span class="load-deck-badge">{{ DECK_LABELS[l.deck] }}</span>
          <span class="load-name">{{ l.label }}</span>
          <span class="load-led" :class="{ on: deckState(l.deck).playing, blink: deckState(l.deck).playing, armed: lib.loadArmedDecks[l.deck] }" />
        </span>
        <span class="load-track ellipsis" :title="deckState(l.deck).title">
          {{ deckState(l.deck).loading ? 'Loading…' : deckState(l.deck).loaded ? deckState(l.deck).title : 'Empty' }}
        </span>
        <span class="load-sub ellipsis">
          {{ deckState(l.deck).loading ? 'decoding…' : lib.loadArmedDecks[l.deck] ? 'PRESS AGAIN TO REPLACE' : deckState(l.deck).loaded ? (deckState(l.deck).playing ? 'PLAYING' : 'LOADED · READY') : 'LOAD SELECTED' }}
        </span>
      </button>
    </div>
  </section>
</template>

<style scoped>
.browse { display: flex; flex-direction: column; overflow: hidden; border-color: rgba(255, 176, 32, 0.22); min-width: 0; }
.sec-head { display: flex; align-items: center; gap: 8px; height: 30px; padding: 0 9px; border-bottom: 1px solid var(--line); background: linear-gradient(180deg, rgba(30, 41, 62, 0.72), rgba(12, 18, 30, 0.5)); flex: 0 0 auto; }
.sec-title { display: flex; align-items: baseline; gap: 6px; font-size: 11px; font-weight: 800; letter-spacing: 0.15em; color: var(--text-0); white-space: nowrap; }
.sec-sub { font-size: 8.5px; font-weight: 700; letter-spacing: 0.1em; color: var(--text-3); }
.sec-led { width: 7px; height: 7px; border-radius: 50%; background: rgba(130, 160, 200, 0.28); align-self: center; }
.sec-led.on { background: var(--amber); box-shadow: 0 0 8px rgba(255, 176, 32, 0.7); }
.head-chips { display: flex; align-items: center; gap: 4px; margin-left: auto; overflow: hidden; }
.head-chips .chip { height: 18px; padding: 0 6px; font-size: 8.5px; letter-spacing: 0.05em; }
.browse-body { display: grid; grid-template-columns: 92px 122px minmax(0, 1fr); gap: 7px; padding: 5px 8px 3px; align-items: center; min-height: 0; flex: 1 1 auto; }
.browse-buttons { display: grid; grid-template-columns: 1fr; gap: 3px; }
.hw-btn { display: flex; align-items: center; gap: 5px; height: 22px; padding: 0 6px; border-radius: 5px; border: 1px solid var(--line); background: linear-gradient(180deg, #1a2538, #0d1421); color: var(--text-1); font-size: 8.6px; font-weight: 800; letter-spacing: 0.04em; white-space: nowrap; }
.hw-btn:hover { border-color: var(--line-strong); color: #fff; }
.hw-btn:active { transform: translateY(1px); }
.hw-btn.on { color: var(--amber); border-color: rgba(255, 176, 32, 0.65); background: linear-gradient(180deg, rgba(255, 176, 32, 0.2), rgba(255, 176, 32, 0.06)); }
.hw-btn .led { width: 6px; height: 6px; border-radius: 50%; background: rgba(130, 160, 200, 0.28); flex: 0 0 auto; }
.hw-btn .led.on { background: var(--amber); box-shadow: 0 0 8px var(--amber); }
.hw-btn.discover.on .led { background: var(--accent); box-shadow: 0 0 8px var(--accent); }
.hw-btn.discover.on { color: var(--accent); border-color: rgba(35, 213, 255, 0.65); background: linear-gradient(180deg, rgba(35, 213, 255, 0.18), rgba(35, 213, 255, 0.05)); }
.rotary { position: relative; width: 120px; height: 120px; margin: 0 auto; touch-action: none; outline: none; border-radius: 50%; }
.rotary:focus-visible { box-shadow: 0 0 0 2px rgba(35, 213, 255, 0.55); }
.dial { position: absolute; inset: 10px; border-radius: 50%; background: radial-gradient(circle at 35% 30%, #2a3852, #101826 68%, #070b12); border: 1px solid rgba(140, 175, 225, 0.28); box-shadow: 0 8px 18px rgba(0, 0, 0, 0.55), inset 0 1px 0 rgba(255, 255, 255, 0.08); cursor: grab; touch-action: none; }
.rotary.dragging .dial { cursor: grabbing; }
.dial-ticks { position: absolute; inset: -9px; width: calc(100% + 18px); height: calc(100% + 18px); pointer-events: none; }
.ring { fill: none; stroke: rgba(120, 155, 210, 0.18); stroke-width: 1.2; }
.tick { stroke: rgba(140, 170, 215, 0.35); stroke-width: 1.1; }
.tick.major { stroke: rgba(255, 176, 32, 0.75); stroke-width: 1.6; }
.knob { position: absolute; inset: 12px; border-radius: 50%; background: repeating-conic-gradient(from 0deg, #1d2a40 0deg 5deg, #162033 5deg 10deg); border: 1px solid rgba(150, 180, 225, 0.24); box-shadow: inset 0 2px 6px rgba(255, 255, 255, 0.07), inset 0 -4px 10px rgba(0, 0, 0, 0.5); pointer-events: none; }
.knob-marker { position: absolute; left: 50%; top: 4px; width: 3px; height: 11px; margin-left: -1.5px; border-radius: 2px; background: var(--amber); box-shadow: 0 0 6px rgba(255, 176, 32, 0.75); }
.push { position: absolute; inset: 36px; border-radius: 50%; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 2px; background: radial-gradient(circle at 35% 30%, #34435f, #131c2c 70%); border: 1px solid rgba(160, 190, 235, 0.35); color: var(--text-1); box-shadow: 0 3px 8px rgba(0, 0, 0, 0.5); z-index: 1; }
.push:hover { color: #fff; border-color: rgba(35, 213, 255, 0.6); }
.push:active, .push.pressed { transform: translateY(1px) scale(0.97); background: radial-gradient(circle at 35% 30%, #213049, #0d1421 70%); }
.push-ring { width: 10px; height: 10px; border-radius: 50%; border: 1.5px solid rgba(35, 213, 255, 0.7); box-shadow: 0 0 6px rgba(35, 213, 255, 0.35) inset; }
.push-label { font-size: 7px; font-weight: 800; letter-spacing: 0.08em; color: var(--text-2); }
.dir { position: absolute; width: 20px; height: 20px; border-radius: 50%; display: inline-flex; align-items: center; justify-content: center; font-size: 8px; color: var(--text-2); background: rgba(10, 16, 27, 0.94); border: 1px solid var(--line); z-index: 2; }
.dir:hover { color: var(--accent); border-color: rgba(35, 213, 255, 0.55); }
.dir.up { top: -3px; left: 50%; transform: translateX(-50%); }
.dir.down { bottom: -3px; left: 50%; transform: translateX(-50%); }
.dir.left { left: -6px; top: 50%; transform: translateY(-50%); }
.dir.right { right: -6px; top: 50%; transform: translateY(-50%); }
.browse-screen { display: flex; flex-direction: column; gap: 3px; min-width: 0; }
.screen-top { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
.ctx-line { display: flex; align-items: center; gap: 5px; min-width: 0; height: 16px; }
.ctx-tag { font-size: 8px; font-weight: 800; letter-spacing: 0.07em; color: #041018; background: var(--amber); padding: 1px 5px; border-radius: 4px; white-space: nowrap; flex: 0 0 auto; }
.ctx-selected { font-size: 11.5px; font-weight: 700; color: var(--text-0); }
.entry-list { height: 50px; overflow-y: auto; border: 1px solid var(--line); border-radius: 6px; background: rgba(3, 7, 13, 0.7); padding: 2px; display: flex; flex-direction: column; gap: 1px; }
.entry { display: grid; grid-template-columns: minmax(0, 1fr); text-align: left; padding: 1px 6px; border-radius: 4px; border: 1px solid transparent; min-height: 23px; flex: 0 0 auto; }
.entry:hover { background: rgba(255, 255, 255, 0.04); }
.entry.selected { background: rgba(35, 213, 255, 0.13); border-color: rgba(35, 213, 255, 0.35); }
.entry-title { font-size: 10.5px; font-weight: 700; color: var(--text-0); line-height: 1.2; }
.entry-sub { font-size: 8.8px; color: var(--text-2); line-height: 1.2; }
.entry-meta { font-size: 8.4px; color: var(--accent); line-height: 1.2; }
.entry-empty { padding: 8px; text-align: center; }
.preview-strip { border: 1px solid var(--line); border-radius: 6px; padding: 3px 6px; background: rgba(4, 8, 14, 0.55); display: flex; flex-direction: column; gap: 2px; }
.preview-strip.active { border-color: rgba(255, 176, 32, 0.4); }
.pv-line { display: flex; align-items: center; gap: 5px; min-width: 0; }
.pv-led { width: 6px; height: 6px; border-radius: 50%; background: rgba(130, 160, 200, 0.28); flex: 0 0 auto; }
.pv-led.on { background: var(--amber); box-shadow: 0 0 7px var(--amber); }
.pv-label { font-size: 8px; font-weight: 800; letter-spacing: 0.08em; color: var(--text-3); flex: 0 0 auto; }
.pv-title { font-size: 9.8px; font-weight: 600; color: var(--text-1); flex: 1 1 auto; }
.pv-time { font-size: 8.6px; color: var(--text-2); flex: 0 0 auto; }
.pv-bar { height: 4px; border-radius: 2px; background: rgba(255, 255, 255, 0.07); overflow: hidden; }
.pv-fill { height: 100%; background: linear-gradient(90deg, var(--amber), #ffd479); transition: width 0.1s linear; }
.pv-actions { display: flex; align-items: center; gap: 4px; line-height: 1; }
.pv-btn { height: 15px; padding: 0 5px; border-radius: 4px; border: 1px solid var(--line); background: rgba(255, 255, 255, 0.03); font-size: 7.8px; font-weight: 800; letter-spacing: 0.04em; color: var(--text-2); }
.pv-btn:hover:not(:disabled) { color: var(--amber); border-color: rgba(255, 176, 32, 0.5); }
.pv-btn:disabled { opacity: 0.35; }
.pv-path { font-size: 7.6px; margin-left: auto; }
.load-row { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 5px; padding: 2px 8px 5px; flex: 0 0 auto; }
.top-load-btn { display: flex; flex-direction: column; gap: 0; text-align: left; padding: 3px 6px; border-radius: 6px; border: 1px solid var(--line); background: linear-gradient(180deg, rgba(22, 32, 50, 0.85), rgba(8, 12, 20, 0.85)); min-width: 0; transition: border-color 0.1s, background 0.1s; }
.top-load-btn:hover:not(:disabled) { border-color: color-mix(in srgb, var(--deck-color) 50%, var(--line)); background: linear-gradient(180deg, color-mix(in srgb, var(--deck-color) 12%, #162032), rgba(8, 12, 20, 0.85)); }
.top-load-btn.here { border-color: color-mix(in srgb, var(--deck-color) 55%, var(--line)); }
.top-load-btn.armed { border-color: var(--red); background: rgba(255, 77, 90, 0.14); }
.top-load-btn.armed .load-sub { color: #ff9aa3; }
.top-load-btn.playing .load-led { background: var(--green); box-shadow: 0 0 7px var(--green); }
.load-top { display: flex; align-items: center; gap: 4px; min-width: 0; }
.load-deck-badge { width: 17px; height: 17px; border-radius: 4px; display: inline-flex; align-items: center; justify-content: center; font-size: 9px; font-weight: 800; color: #041018; background: var(--deck-color); flex: 0 0 auto; }
.load-name { font-size: 9px; font-weight: 800; letter-spacing: 0.05em; color: var(--text-1); white-space: nowrap; }
.load-led { width: 6px; height: 6px; border-radius: 50%; background: rgba(130, 160, 200, 0.25); margin-left: auto; flex: 0 0 auto; }
.load-led.armed { background: var(--red); box-shadow: 0 0 7px var(--red); }
.load-track { font-size: 9px; font-weight: 600; color: var(--text-2); white-space: nowrap; }
.load-sub { font-size: 7.6px; font-weight: 700; letter-spacing: 0.04em; color: var(--text-3); white-space: nowrap; }
</style>
