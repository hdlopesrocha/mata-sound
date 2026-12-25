<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import type { DeckId } from '@/types'
import { DECK_COLORS, DECK_LABELS } from '@/types'
import { getAudioEngine } from '@/audio/engine/audio-engine'
import { getDj } from '@/app/dj'
import { HOT_CUE_LABELS } from '@/stores/defaults'
import { barBeatAt, beatDuration, secondsToBeat } from '@/audio/synchronisation/beatgrid'
import { formatPercent, formatTime, formatTimePrecise } from '@/utils/audio-math'
import DeckWaveform from '@/components/waveforms/DeckWaveform.vue'
import DeckOverview from '@/components/waveforms/DeckOverview.vue'
import JogWheel from '@/components/jog-wheel/JogWheel.vue'
import Fader from '@/components/common/Fader.vue'
import Icon from '@/components/common/Icon.vue'

const props = defineProps<{ deckId: DeckId }>()
const dj = getDj()
const deck = computed(() => dj.deck(props.deckId))
const color = computed(() => DECK_COLORS[props.deckId])
const label = computed(() => DECK_LABELS[props.deckId])
const focused = computed(() => dj.deckStore.focusedDeck === props.deckId)

const pos = ref(0)
const beatPulse = ref(false)
const activeCue = ref(-1)
let raf = 0
// Timestamps of pointer-initiated presses, used to ignore the synthetic click that follows a real
// pointer click while still supporting programmatic element.click() / keyboard Enter activation.
const nowMs = () => (typeof performance !== 'undefined' ? performance.now() : Date.now())
let lastCuePointerAt = -1e9
const lastPadPointerAt = [-1e9, -1e9, -1e9, -1e9, -1e9, -1e9, -1e9, -1e9]
// Tracks mousedown/mouseup-only event sequences (tests/accessibility tooling without pointer events).
let cueMouseFallbackDown = false
const padMouseFallbackDown = [false, false, false, false, false, false, false, false]
let lastUpdate = 0
let disposed = false

const tick = (now: number) => {
  if (disposed) return
  raf = requestAnimationFrame(tick)
  if (now - lastUpdate < 45) return
  lastUpdate = now
  const eng = getAudioEngine()
  const tel = eng.telemetry[props.deckId]
  if (!tel?.loaded) {
    if (pos.value !== 0) pos.value = 0
    beatPulse.value = false
    return
  }
  const p = eng.decks[props.deckId].currentPositionSec()
  if (Math.abs(p - pos.value) > 0.02) pos.value = p
  const d = deck.value
  if (d.grid && d.playing) {
    const beat = secondsToBeat(p, { bpm: d.bpm, firstBeat: d.grid.firstBeat })
    beatPulse.value = beat - Math.floor(beat) < 0.16
  } else {
    beatPulse.value = false
  }
}

const pitchNorm = computed(() => {
  const d = deck.value
  return (d.pitch + d.tempoRange) / (d.tempoRange * 2)
})
const onPitch = (norm: number) => {
  const d = deck.value
  dj.setPitch(d.id, (norm - 0.5) * 2 * d.tempoRange)
}

const beatLabel = computed(() => {
  const d = deck.value
  if (!d.grid || d.bpm <= 0) return '– · –'
  const { bar, beat } = barBeatAt(pos.value, d.grid)
  return `${bar}.${beat}`
})

const loopLabel = computed(() => {
  const d = deck.value
  if (d.loop.active) {
    const beats = d.loop.beats
    const txt = beats >= 1 ? `${Math.round(beats * 100) / 100}` : `1/${Math.round(1 / beats)}`
    return `LOOP ${txt} beat${beats === 1 ? '' : 's'} · ${(d.loop.end - d.loop.start).toFixed(2)} s`
  }
  if (d.loop.pendingIn !== null) return 'LOOP IN SET — press OUT'
  if (d.sync && d.syncLeader !== null) return `SYNC → ${DECK_LABELS[d.syncLeader]}`
  if (d.loadTimeMs) return `load ${d.loadTimeMs} ms`
  return ''
})

const capturePointer = (e: PointerEvent) => {
  // Keep receiving pointerup even when the pointer leaves the button while held (no premature release).
  const el = e.currentTarget as HTMLElement | null
  if (el && typeof el.setPointerCapture === 'function') {
    try {
      el.setPointerCapture(e.pointerId)
    } catch { /* ignore */ }
  }
}
const onCueDown = (i: number, e: PointerEvent) => {
  // Only the primary button triggers a hot cue; secondary button opens the context-menu delete.
  if (e.button !== 0) return
  capturePointer(e)
  lastPadPointerAt[i] = nowMs()
  activeCue.value = i
  dj.hotCuePress(props.deckId, i, e.shiftKey, true)
}
const onCueClick = (i: number, e: MouseEvent) => {
  // Fallback for programmatic click() / keyboard activation (no preceding pointerdown on the pad).
  if (e.detail > 0 && nowMs() - (lastPadPointerAt[i] ?? -1e9) < 700) return
  dj.setFocusedDeck(props.deckId)
  dj.hotCuePress(props.deckId, i, e.shiftKey, true)
  dj.hotCueRelease(props.deckId, i)
}
const onCueMouseDown = (i: number, e: MouseEvent) => {
  if (e.button !== 0) return
  if (nowMs() - (lastPadPointerAt[i] ?? -1e9) < 120) return // real pointer sequence already handled it
  lastPadPointerAt[i] = nowMs()
  padMouseFallbackDown[i] = true
  dj.setFocusedDeck(props.deckId)
  dj.hotCuePress(props.deckId, i, e.shiftKey, true)
}
const onCueMouseUp = (i: number) => {
  if (!padMouseFallbackDown[i]) return
  padMouseFallbackDown[i] = false
  lastPadPointerAt[i] = nowMs()
  activeCue.value = -1
  dj.hotCueRelease(props.deckId, i)
}
const onCueUp = (i: number) => {
  lastPadPointerAt[i] = nowMs()
  activeCue.value = -1
  dj.hotCueRelease(props.deckId, i)
}
const playPause = () => {
  dj.setFocusedDeck(props.deckId)
  void dj.togglePlay(props.deckId)
}
const cueDown = (e: PointerEvent) => {
  if (e.button !== 0) return
  capturePointer(e)
  lastCuePointerAt = nowMs()
  dj.setFocusedDeck(props.deckId)
  dj.cuePress(props.deckId)
}
const cueUp = () => {
  lastCuePointerAt = nowMs()
  dj.cueRelease(props.deckId)
}
const cueClick = (e: MouseEvent) => {
  // Fallback for programmatic click() / keyboard Enter activation (no preceding pointerdown on CUE).
  if (e.detail > 0 && nowMs() - lastCuePointerAt < 700) return
  e.preventDefault()
  dj.setFocusedDeck(props.deckId)
  dj.cuePress(props.deckId)
  dj.cueRelease(props.deckId)
}
const cueMouseDown = (e: MouseEvent) => {
  if (e.button !== 0) return
  if (nowMs() - lastCuePointerAt < 120) return // real pointer sequence already handled it
  lastCuePointerAt = nowMs()
  cueMouseFallbackDown = true
  dj.setFocusedDeck(props.deckId)
  dj.cuePress(props.deckId)
}
const cueMouseUp = () => {
  if (!cueMouseFallbackDown) return
  cueMouseFallbackDown = false
  lastCuePointerAt = nowMs()
  dj.cueRelease(props.deckId)
}
const focus = () => {
  if (dj.deckStore.focusedDeck !== props.deckId) dj.setFocusedDeck(props.deckId)
}

onMounted(() => {
  raf = requestAnimationFrame(tick)
})
onBeforeUnmount(() => {
  disposed = true
  cancelAnimationFrame(raf)
})
void beatDuration
</script>

<template>
  <section class="deck panel" :class="{ focused, playing: deck.playing, empty: !deck.loaded }" :style="{ '--deck-color': color }" @pointerdown="focus">
    <!-- header -->
    <div class="deck-top">
      <div class="deck-badge" :class="{ pulse: beatPulse }">{{ label }}</div>
      <div class="deck-meta">
        <div class="deck-title ellipsis" :title="deck.title">{{ deck.title || 'No track loaded' }}</div>
        <div class="deck-artist ellipsis" :title="deck.artist">{{ deck.artist || (deck.loading ? 'Loading…' : 'Load from library or drop audio files') }}</div>
      </div>
      <div class="deck-time mono">
        <div class="time-main">{{ deck.loaded ? '-' + formatTime(Math.max(0, deck.duration - pos)) : '--:--' }}</div>
        <div class="time-sub">{{ formatTimePrecise(pos) }} / {{ formatTime(deck.duration) }}</div>
      </div>
    </div>

    <!-- waveforms -->
    <div class="deck-wave">
      <div v-if="!deck.loaded" class="drop-hint">
        <button class="btn sm primary" :disabled="deck.loading" @click="dj.loadSelectedToDeck(deckId)">
          <Icon :name="deck.loading ? 'sync' : 'download'" :size="13" :class="{ spin: deck.loading }" />
          {{ deck.loading ? 'Loading…' : 'Load selected track' }}
        </button>
      </div>
      <DeckWaveform :deck-id="deckId" />
      <div class="ov-row">
        <DeckOverview :deck-id="deckId" />
        <span class="beat-pos mono" data-tip="Bar . Beat">{{ beatLabel }}</span>
      </div>
    </div>

    <!-- transport -->
    <div class="deck-transport">
      <button
        class="t-btn play"
        :class="{ on: deck.playing }"
        :disabled="!deck.loaded"
        :aria-label="deck.playing ? 'Pause' : 'Play'"
        :aria-pressed="deck.playing"
        :data-icon="deck.playing ? 'pause' : 'play'"
        data-tip="Play / Pause (Space) — SHIFT + PLAY on hardware = censor"
        @click="playPause"
      >
        <Icon :name="deck.playing ? 'pause' : 'play'" :size="18" />
      </button>
      <button
        class="t-btn cue"
        :class="{ on: deck.cuePressed, lit: deck.loaded && !deck.playing }"
        :disabled="!deck.loaded"
        data-tip="CUE (C): during playback → pause & return to the main cue · while paused/stopped → set & save the main cue at the current position (snapped when Quantize is ON) and preview while held · release pauses at the main cue · PLAY while holding continues normal playback · after any Hot Cue, CUE always returns to the original main cue without overwriting it"
        @pointerdown="cueDown"
        @pointerup="cueUp"
        @pointercancel="cueUp"
        @mousedown="cueMouseDown"
        @mouseup="cueMouseUp"
        @click="cueClick"
      >
        CUE
      </button>
      <button
        class="t-btn sync"
        :class="{ on: deck.sync, master: deck.isSyncMaster }"
        :disabled="!deck.loaded || deck.bpm <= 0"
        data-tip="BEAT SYNC (S) — SHIFT-click to make sync leader"
        @click="dj.toggleSync(deckId)"
        @contextmenu.prevent="dj.setSyncMaster(deckId)"
      >
        <Icon name="sync" :size="14" />
        <span>SYNC</span>
      </button>
      <div class="bpm-box">
        <div class="bpm-line">
          <span class="bpm mono">{{ deck.bpm ? deck.bpm.toFixed(2) : '---.--' }}</span>
          <span class="tiny muted">BPM</span>
          <span class="pitch-val mono" :class="{ zero: Math.abs(deck.pitch) < 0.005 }">{{ formatPercent(deck.pitch) }}</span>
        </div>
        <div class="key-line">
          <span class="key-pill" :class="{ empty: !deck.key }">{{ deck.key ? deck.key.name : '— KEY —' }}</span>
          <span v-if="deck.key" class="tiny muted">{{ deck.key.camelot }}</span>
          <span v-if="deck.keyShift" class="tiny shift-tag">{{ deck.keyShift > 0 ? '+' : '' }}{{ deck.keyShift }} st</span>
        </div>
      </div>
      <JogWheel :deck-id="deckId" :size="56" />
    </div>

    <!-- lower controls -->
    <div class="deck-lower">
      <div class="pitch-col">
        <Fader
          vertical
          :length="78"
          :thickness="24"
          :model-value="pitchNorm"
          :bipolar="true"
          :default-value="0.5"
          color="var(--deck-color)"
          :display="formatPercent(deck.pitch)"
          tooltip="Tempo / pitch fader — double-click to reset to 0%"
          @update:model-value="onPitch"
        />
        <button class="range-btn mono" data-tip="Tempo range — click to cycle ±6/10/16/25/50%" @click="dj.cycleTempoRange(deckId)">±{{ deck.tempoRange }}%</button>
      </div>
      <div class="ctl-col">
        <div class="toggle-row">
          <button class="tg" :class="{ on: deck.keyLock }" data-tip="MASTER TEMPO — key lock keeps pitch constant when changing tempo" @click="dj.toggleKeyLock(deckId)">KEY LOCK</button>
          <button class="tg" :class="{ on: deck.quantize }" data-tip="QUANTIZE — snap main/hot cue placement and hot cue triggers to the beat grid (off = exact positions)" @click="dj.toggleQuantize(deckId)">QUANT</button>
          <button class="tg" :class="{ on: deck.slipMode }" data-tip="SLIP — playback continues underneath scratch / censor / hot cues" @click="dj.toggleSlip(deckId)">SLIP</button>
          <button class="tg" :class="{ on: deck.vinylMode }" data-tip="VINYL — platter touch scratches (off = CDJ search / bend)" @click="dj.toggleVinyl(deckId)">VINYL</button>
        </div>
        <div class="cue-row">
          <button
            v-for="(cue, i) in deck.hotCues"
            :key="i"
            class="hc"
            :class="{ filled: !!cue, active: activeCue === i }"
            :style="cue ? { '--cue': cue.color } : {}"
            :disabled="!deck.loaded"
            :aria-label="`Hot Cue ${HOT_CUE_LABELS[i]}${cue ? ' — jump to ' + formatTimePrecise(cue.position) : ' — empty, click to set'}`"
            :data-hotcue="HOT_CUE_LABELS[i]"
            :data-filled="cue ? 'true' : 'false'"
            data-tip="Hot Cue (A–H): empty pad saves the current position · assigned pad jumps & plays · right-click or SHIFT-click deletes · Quantize snaps placement and triggering · completely independent of the main CUE"
            @pointerdown="onCueDown(i, $event)"
            @pointerup="onCueUp(i)"
            @pointercancel="onCueUp(i)"
            @mousedown="onCueMouseDown(i, $event)"
            @mouseup="onCueMouseUp(i)"
            @click="onCueClick(i, $event)"
            @contextmenu.prevent="dj.clearHotCue(deckId, i)"
          >
            {{ HOT_CUE_LABELS[i] }}
          </button>
        </div>
        <div class="loop-row">
          <button class="lb" :class="{ on: deck.loop.active && Math.abs(deck.loop.beats - 4) < 0.01 }" data-tip="4-beat auto loop (IN/4BEAT)" @click="dj.autoLoopToggle(deckId, 4)">4 BEAT</button>
          <button class="lb" :class="{ on: deck.loop.pendingIn !== null }" data-tip="Loop In (SHIFT + IN/4BEAT or long press)" @click="dj.loopIn(deckId)">IN</button>
          <button class="lb" data-tip="Loop Out" @click="dj.loopOut(deckId)">OUT</button>
          <button class="lb" :class="{ on: deck.loop.active }" data-tip="RELOOP / EXIT — shift-click = reloop & stop" @click="dj.reloopExit(deckId, $event.shiftKey)">RELOOP</button>
          <button class="lb" data-tip="Halve loop (CUE/LOOP CALL ◀ + SHIFT)" @click="dj.halveLoop(deckId)">½</button>
          <button class="lb" data-tip="Double loop (CUE/LOOP CALL ▶ + SHIFT)" @click="dj.doubleLoop(deckId)">×2</button>
        </div>
        <div class="jump-row">
          <button class="lb" data-tip="Beat jump back" @click="dj.beatJump(deckId, -(deck.beatJumpBeats || 4))">◀ {{ deck.beatJumpBeats || 4 }}</button>
          <button class="lb" data-tip="Beat jump forward" @click="dj.beatJump(deckId, deck.beatJumpBeats || 4)">{{ deck.beatJumpBeats || 4 }} ▶</button>
          <button class="lb setcue" :disabled="!deck.loaded" data-tip="SET CUE: manually store the main cue at the current position (snapped to the beat grid when Quantize is ON, exact when OFF) without stopping playback — also Shift+C · never touches Hot Cues" @click="dj.setCueAtPlayhead(deckId)">SET CUE</button>
          <span class="loop-info ellipsis" :class="{ active: deck.loop.active || deck.sync }">{{ loopLabel }}</span>
        </div>
      </div>
    </div>
    <div v-if="deck.error" class="deck-error ellipsis">{{ deck.error }}</div>
  </section>
</template>

<style scoped>
.deck { display: flex; flex-direction: column; gap: 7px; padding: 8px 9px 8px; min-height: 0; overflow: hidden; border-top: 2px solid color-mix(in srgb, var(--deck-color) 55%, transparent); }
.deck.focused { border-color: color-mix(in srgb, var(--deck-color) 45%, var(--line)); box-shadow: 0 0 0 1px color-mix(in srgb, var(--deck-color) 35%, transparent), 0 12px 34px rgba(0, 0, 0, 0.45); }
.deck-top { display: flex; align-items: center; gap: 8px; flex: 0 0 auto; min-width: 0; }
.deck-badge { width: 30px; height: 30px; border-radius: 8px; display: flex; align-items: center; justify-content: center; font-weight: 800; font-size: 16px; color: #041018; background: var(--deck-color); box-shadow: 0 0 14px color-mix(in srgb, var(--deck-color) 45%, transparent); flex: 0 0 auto; transition: transform 0.08s; }
.deck-badge.pulse { transform: scale(1.1); }
.deck-meta { flex: 1 1 auto; min-width: 0; }
.deck-title { font-weight: 700; font-size: 13.5px; color: var(--text-0); }
.deck-artist { font-size: 11px; color: var(--text-2); margin-top: 1px; }
.deck-time { text-align: right; flex: 0 0 auto; }
.time-main { font-size: 17px; font-weight: 700; color: var(--text-0); letter-spacing: 0.02em; }
.time-sub { font-size: 9.5px; color: var(--text-2); }
.deck-wave { position: relative; display: flex; flex-direction: column; gap: 4px; flex: 1 1 auto; min-height: 84px; }
.ov-row { display: flex; align-items: center; gap: 6px; flex: 0 0 auto; }
.beat-pos { font-size: 10.5px; font-weight: 700; color: var(--deck-color); background: rgba(255, 255, 255, 0.04); border: 1px solid var(--line); border-radius: 5px; padding: 2px 6px; min-width: 40px; text-align: center; }
.deck-transport { display: flex; align-items: center; gap: 6px; flex: 0 0 auto; }
.t-btn { height: 38px; border-radius: 8px; border: 1px solid var(--line); background: linear-gradient(180deg, var(--bg-4), var(--bg-3)); color: var(--text-1); font-weight: 700; font-size: 11px; letter-spacing: 0.06em; display: inline-flex; align-items: center; justify-content: center; gap: 4px; transition: all 0.1s; }
.t-btn:hover:not(:disabled) { border-color: var(--line-strong); color: var(--text-0); }
.t-btn.play { width: 66px; color: var(--deck-color); border-color: color-mix(in srgb, var(--deck-color) 40%, var(--line)); }
.t-btn.play.on { background: linear-gradient(180deg, color-mix(in srgb, var(--deck-color) 85%, #fff), color-mix(in srgb, var(--deck-color) 75%, #000)); color: #041018; box-shadow: 0 0 16px color-mix(in srgb, var(--deck-color) 45%, transparent); }
.t-btn.cue { width: 52px; }
.t-btn.cue.lit { color: var(--amber); border-color: rgba(255, 176, 32, 0.35); }
.t-btn.cue.on { background: linear-gradient(180deg, #ffc247, #d98a00); color: #1b1100; }
.t-btn.sync { width: 54px; font-size: 10px; }
.t-btn.sync.on { color: var(--accent); border-color: rgba(35, 213, 255, 0.55); background: rgba(35, 213, 255, 0.12); }
.t-btn.sync.master { color: #041018; background: linear-gradient(180deg, #7fe7ff, #1aa7d6); border-color: #7fe7ff; }
.bpm-box { flex: 1 1 auto; min-width: 0; padding-left: 2px; }
.bpm-line { display: flex; align-items: baseline; gap: 4px; white-space: nowrap; }
.bpm { font-size: 15px; font-weight: 700; color: var(--text-0); }
.pitch-val { margin-left: auto; font-size: 10.5px; color: var(--deck-color); font-weight: 600; }
.pitch-val.zero { color: var(--text-2); }
.key-line { display: flex; align-items: center; gap: 4px; margin-top: 2px; }
.key-pill { font-size: 10.5px; font-weight: 700; padding: 1px 6px; border-radius: 5px; background: color-mix(in srgb, var(--deck-color) 16%, transparent); color: var(--deck-color); border: 1px solid color-mix(in srgb, var(--deck-color) 30%, transparent); white-space: nowrap; }
.key-pill.empty { background: rgba(255, 255, 255, 0.03); color: var(--text-3); border-color: var(--line); }
.shift-tag { color: var(--amber); font-weight: 700; }
.deck-lower { display: flex; gap: 8px; flex: 0 0 auto; min-height: 0; }
.pitch-col { display: flex; flex-direction: column; align-items: center; gap: 4px; flex: 0 0 auto; padding-top: 1px; }
.range-btn { font-size: 9.5px; font-weight: 700; height: 19px; padding: 0 6px; border-radius: 5px; border: 1px solid var(--line); background: var(--bg-3); color: var(--text-2); }
.range-btn:hover { color: var(--deck-color); border-color: color-mix(in srgb, var(--deck-color) 40%, var(--line)); }
.ctl-col { flex: 1 1 auto; min-width: 0; display: flex; flex-direction: column; gap: 5px; }
.toggle-row { display: grid; grid-template-columns: repeat(4, 1fr); gap: 3px; }
.tg { height: 21px; font-size: 8.6px; font-weight: 800; letter-spacing: 0.04em; border-radius: 5px; border: 1px solid var(--line); background: rgba(255, 255, 255, 0.025); color: var(--text-3); white-space: nowrap; overflow: hidden; }
.tg:hover { color: var(--text-1); border-color: var(--line-strong); }
.tg.on { color: var(--deck-color); border-color: color-mix(in srgb, var(--deck-color) 50%, transparent); background: color-mix(in srgb, var(--deck-color) 12%, transparent); }
.cue-row { display: grid; grid-template-columns: repeat(8, 1fr); gap: 3px; }
.hc { height: 25px; border-radius: 5px; border: 1px solid var(--line); background: rgba(255, 255, 255, 0.025); color: var(--text-3); font-size: 10px; font-weight: 700; position: relative; overflow: hidden; transition: all 0.08s; }
.hc:hover:not(:disabled) { border-color: var(--line-strong); color: var(--text-1); }
.hc.filled { background: color-mix(in srgb, var(--cue) 22%, #0c1320); border-color: var(--cue); color: #fff; }
.hc.filled::after { content: ''; position: absolute; left: 0; right: 0; bottom: 0; height: 3px; background: var(--cue); }
.hc.active { transform: translateY(1px) scale(0.96); background: var(--cue); color: #041018; }
.loop-row, .jump-row { display: flex; gap: 3px; align-items: center; }
.lb { height: 23px; flex: 1 1 0; min-width: 0; padding: 0 3px; font-size: 9px; font-weight: 700; letter-spacing: 0.02em; border-radius: 5px; border: 1px solid var(--line); background: rgba(255, 255, 255, 0.025); color: var(--text-2); white-space: nowrap; overflow: hidden; }
.lb:hover:not(:disabled) { color: var(--text-0); border-color: var(--line-strong); background: rgba(255, 255, 255, 0.05); }
.lb.on { color: var(--amber); border-color: rgba(255, 176, 32, 0.5); background: rgba(255, 176, 32, 0.12); }
.jump-row .lb { flex: 0 0 52px; }
.jump-row .lb.setcue { flex: 0 0 54px; color: var(--amber); border-color: rgba(255, 176, 32, 0.35); }
.jump-row .lb.setcue:hover:not(:disabled) { color: #1b1100; background: linear-gradient(180deg, #ffc247, #d98a00); border-color: #ffc247; }
.loop-info { flex: 1 1 auto; min-width: 0; font-size: 9.5px; color: var(--text-2); text-align: right; }
.loop-info.active { color: var(--amber); }
.drop-hint { position: absolute; inset: 0 0 28px 0; z-index: 2; display: flex; align-items: center; justify-content: center; pointer-events: none; }
.drop-hint .btn { pointer-events: auto; box-shadow: 0 6px 18px rgba(0, 0, 0, 0.5); }
.deck-error { position: absolute; left: 8px; right: 8px; bottom: 6px; background: rgba(60, 10, 16, 0.94); border: 1px solid rgba(255, 77, 90, 0.6); color: #ffb5bb; font-size: 10.5px; padding: 4px 8px; border-radius: 6px; }
</style>
