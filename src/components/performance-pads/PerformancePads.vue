<script setup lang="ts">
import { computed, ref } from 'vue'
import type { DeckId, PadModeId } from '@/types'
import { DECK_COLORS, DECK_LABELS, GROOVE_LAYER_IDS, HARDWARE_PAD_MODES } from '@/types'
import { getDj } from '@/app/dj'
import { PAD_BEAT_JUMP_SIZES, PAD_LOOP_SIZES, divisionToBeats } from '@/audio/synchronisation/beatgrid'
import { PAD_FX_PRESETS, HOT_CUE_COLORS, HOT_CUE_LABELS } from '@/stores/defaults'
import { formatTime } from '@/utils/audio-math'

const dj = getDj()
const deckId = computed(() => dj.deckStore.focusedDeck)
const deck = computed(() => dj.deck(deckId.value))
const color = computed(() => DECK_COLORS[deckId.value])
const modeIdx = computed(() => HARDWARE_PAD_MODES.indexOf(deck.value.padMode))
const activePad = ref(-1)
const lastPadPointerAt = [-1e9, -1e9, -1e9, -1e9, -1e9, -1e9, -1e9, -1e9]
const padMouseFallbackDown = [false, false, false, false, false, false, false, false]
const nowMs = () => (typeof performance !== 'undefined' ? performance.now() : Date.now())

const MODES: Array<{ id: PadModeId; label: string; hw: string }> = [
  { id: 'hotCue', label: 'Hot Cue', hw: 'P9' },
  { id: 'stems', label: 'Stems', hw: 'P10' },
  { id: 'beatJump', label: 'Beat Jump', hw: 'P11' },
  { id: 'sampler', label: 'Sampler', hw: 'P12' },
  { id: 'keyboard', label: 'Keyboard', hw: 'SHIFT+P9' },
  { id: 'padFx', label: 'Pad FX', hw: 'SHIFT+P10' },
  { id: 'beatLoop', label: 'Beat Loop', hw: 'SHIFT+P11' },
  { id: 'keyShift', label: 'Key Shift', hw: 'SHIFT+P12' },
]

const LAYER_LABELS: Record<string, string> = { drums: 'Drums', bass: 'Bass', melody: 'Melody', vocals: 'Vocals' }
const KEY_NAMES = ['C', 'D', 'E', 'F', 'G', 'A', 'B', 'C+']
const KEY_SHIFT_PAD_OFFSETS = [-4, -3, -2, -1, 1, 2, 3, 4]

interface PadInfo {
  title: string
  sub: string
  color?: string
  lit: boolean
  /** True while a momentary effect / loop function is actively processing (LED blinks while ON). */
  blink?: boolean
  disabled?: boolean
}

const padInfos = computed<PadInfo[]>(() => {
  const d = deck.value
  const gs = dj.grooveStore.decks[deckId.value]
  const mode = d.padMode
  const out: PadInfo[] = []
  for (let i = 0; i < 8; i++) {
    let info: PadInfo = { title: String(i + 1), sub: '', lit: false }
    switch (mode) {
      case 'hotCue': {
        const cue = d.hotCues[i]
        info = {
          title: HOT_CUE_LABELS[i],
          sub: cue ? formatTime(cue.position) : 'SET',
          color: cue?.color ?? HOT_CUE_COLORS[i],
          lit: !!cue,
          disabled: !d.loaded,
        }
        break
      }
      case 'stems': {
        if (i < 4) {
          const l = GROOVE_LAYER_IDS[i]
          const layer = gs.layers[l]
          const audible = layer.enabled && !layer.swapped
          info = { title: LAYER_LABELS[l], sub: audible ? 'MUTE' : 'MUTED', color: ['#ff8a3d', '#23d5ff', '#b07bff', '#ff5aa5'][i], lit: !audible }
        } else {
          const l = GROOVE_LAYER_IDS[i - 4]
          const solo = GROOVE_LAYER_IDS.every((x) => x === l || !gs.layers[x].enabled)
          info = { title: `Solo ${LAYER_LABELS[l]}`, sub: solo ? 'SOLO ON' : 'SOLO', color: ['#ff8a3d', '#23d5ff', '#b07bff', '#ff5aa5'][i - 4], lit: solo }
        }
        break
      }
      case 'beatJump': {
        const s = PAD_BEAT_JUMP_SIZES[i]
        info = { title: s ? `${s.beats > 0 ? '+' : '−'}${Math.abs(s.beats)}` : '', sub: 'beats', color: '#ffb020', lit: false, disabled: !d.loaded }
        break
      }
      case 'sampler': {
        const meta = dj.libraryStore.samplerSlots[i]
        const loaded = !!meta?.loaded
        info = { title: `Slot ${i + 1}`, sub: loaded ? meta.name : 'EMPTY', color: ['#ff4d6d', '#ff8a3d', '#ffe14d', '#5dff8a', '#23d5ff', '#7b8cff', '#d47bff', '#ff7bd5'][i], lit: loaded }
        break
      }
      case 'keyboard':
        info = { title: KEY_NAMES[i], sub: `+${[0, 2, 4, 5, 7, 9, 11, 12][i]} st`, color: '#b07bff', lit: false, disabled: !d.loaded }
        break
      case 'padFx': {
        const p = PAD_FX_PRESETS[i]
        const on = dj.fxStore.activePadFx[deckId.value] === i
        info = { title: p.name, sub: on ? 'FX ON' : 'HOLD', color: '#23d5ff', lit: on, blink: on, disabled: !d.loaded }
        break
      }
      case 'beatLoop': {
        const b = PAD_LOOP_SIZES[i]
        const label = b >= 1 ? `${b}` : `1/${Math.round(1 / b)}`
        const isActive = d.loop.active && Math.abs(d.loop.beats - b) < 0.001
        info = { title: `${label}`, sub: isActive ? 'LOOPING' : 'beats', color: '#ffb020', lit: isActive, blink: isActive, disabled: !d.loaded }
        break
      }
      case 'keyShift': {
        const off = KEY_SHIFT_PAD_OFFSETS[i]
        info = { title: `${off > 0 ? '+' : ''}${off}`, sub: 'semis', color: '#b07bff', lit: d.keyShift === off, disabled: !d.loaded }
        break
      }
    }
    out.push(info)
  }
  return out
})

const onDown = (i: number, e: PointerEvent) => {
  if (e.button !== 0) return
  lastPadPointerAt[i] = nowMs()
  activePad.value = i
  dj.padPress(deckId.value, modeIdx.value, i, e.shiftKey, 1)
  if (e.pointerType !== 'mouse') e.preventDefault()
}
const onClick = (i: number, e: MouseEvent) => {
  // Fallback for programmatic click() / keyboard activation (no preceding pointerdown on the pad).
  if (e.detail > 0 && nowMs() - (lastPadPointerAt[i] ?? -1e9) < 700) return
  dj.padPress(deckId.value, modeIdx.value, i, e.shiftKey, 1)
  dj.padRelease(deckId.value, modeIdx.value, i, e.shiftKey)
}
const onMouseDown = (i: number, e: MouseEvent) => {
  if (e.button !== 0) return
  if (nowMs() - (lastPadPointerAt[i] ?? -1e9) < 120) return // real pointer sequence already handled it
  lastPadPointerAt[i] = nowMs()
  padMouseFallbackDown[i] = true
  activePad.value = i
  dj.padPress(deckId.value, modeIdx.value, i, e.shiftKey, 1)
}
const onMouseUp = (i: number, e: MouseEvent) => {
  if (!padMouseFallbackDown[i]) return
  padMouseFallbackDown[i] = false
  lastPadPointerAt[i] = nowMs()
  if (activePad.value === i) activePad.value = -1
  dj.padRelease(deckId.value, modeIdx.value, i, e.shiftKey)
}
const onUp = (i: number, e: PointerEvent) => {
  lastPadPointerAt[i] = nowMs()
  if (activePad.value === i) activePad.value = -1
  dj.padRelease(deckId.value, modeIdx.value, i, e.shiftKey)
}
const onContext = (i: number, e: MouseEvent) => {
  e.preventDefault()
  if (deck.value.padMode === 'hotCue') dj.clearHotCue(deckId.value, i)
}

const beatJumpOptions = [1, 2, 4, 8, 16, 32]
const footerHint = computed(() => {
  switch (deck.value.padMode) {
    case 'hotCue': return 'Hot Cues A–H: empty pad saves the current position · assigned pad jumps & plays · right-click or SHIFT-click deletes · Quantize snaps placement + triggering · hardware pads 1–8 map to A–H'
    case 'stems': return 'Pads 1-4 toggle Groove layers · pads 5-8 solo a layer · SHIFT + 5-8 restores all (heuristic DSP layers, not AI stems)'
    case 'beatJump': return 'Jump by the listed amount · SHIFT-click doubles it · quantize snaps to the beat grid when enabled'
    case 'sampler': return 'Hold a pad to play its slot · load tracks via “→ Sampler” in the library (or right-click empty slot)'
    case 'keyboard': return 'Hold pads to pitch the deck momentarily (key lock keeps tempo constant)'
    case 'padFx': return 'Hold pads for momentary Pad FX presets — real audio processing per deck'
    case 'beatLoop': return 'Click starts a beat loop of that length · click again exits · SHIFT-click stores/recalls saved loops'
    case 'keyShift': return `Permanent key shift pads · current shift ${deck.value.keyShift > 0 ? '+' : ''}${deck.value.keyShift} st · SHIFT-click resets`
  }
  return ''
})

const samplerLoadSelected = async () => {
  const lib = dj.libraryStore
  const sel = lib.selectedTrackId
  if (!sel) {
    dj.systemStore.toast('Select a track in the library first', 'info', 1600)
    return
  }
  // load into the first empty slot
  const slots = dj.engine.sampler?.slots ?? []
  const idx = slots.findIndex((s) => !s.buffer)
  const target = idx >= 0 ? idx : 0
  await dj.loadTrackToSampler(sel, target)
}

const loopSyncLabel = (b: string) => `${divisionToBeats(b)}`
void DECK_LABELS
void loopSyncLabel
</script>

<template>
  <section class="pads panel">
    <div class="panel-head pads-head">
      <span class="panel-title">Pads</span>
      <div class="deck-pill" :style="{ '--p-color': color }">DECK {{ DECK_LABELS[deckId] }}</div>
      <span class="grow" />
      <span class="hw-hint tiny muted">HW: P9–P12 · +SHIFT</span>
    </div>
    <div class="mode-tabs">
      <button
        v-for="m in MODES"
        :key="m.id"
        class="mode-tab"
        :class="{ on: deck.padMode === m.id }"
        :data-tip="`${m.label} pads (hardware: ${m.hw})`"
        @click="dj.setPadMode(deckId, m.id)"
      >
        {{ m.label }}
      </button>
    </div>
    <div class="pad-grid">
      <button
        v-for="(p, i) in padInfos"
        :key="i"
        class="pad"
        :class="{ lit: p.lit, blink: p.blink, active: activePad === i, disabled: p.disabled }"
        :style="{ '--pad-color': p.color ?? color }"
        :disabled="p.disabled"
        :aria-label="deck.padMode === 'hotCue' ? `Pad ${HOT_CUE_LABELS[i]}` : `Pad ${i + 1} ${p.title}`"
        :data-pad-mode="deck.padMode"
        :data-pad="i"
        @pointerdown="onDown(i, $event)"
        @pointerup="onUp(i, $event)"
        @pointercancel="onUp(i, $event)"
        @pointerleave="onUp(i, $event)"
        @mousedown="onMouseDown(i, $event)"
        @mouseup="onMouseUp(i, $event)"
        @click="onClick(i, $event)"
        @contextmenu="onContext(i, $event)"
      >
        <span class="pad-title ellipsis">{{ p.title }}</span>
        <span class="pad-sub ellipsis">{{ p.sub }}</span>
      </button>
    </div>
    <div class="pad-foot">
      <span class="pad-hint">{{ footerHint }}</span>
      <div v-if="deck.padMode === 'beatJump'" class="foot-opts">
        <span class="tiny muted">Jump size</span>
        <button v-for="b in beatJumpOptions" :key="b" class="opt" :class="{ on: deck.beatJumpBeats === b }" @click="deck.beatJumpBeats = b">{{ b }}</button>
      </div>
      <button v-if="deck.padMode === 'sampler'" class="btn xs" @click="samplerLoadSelected">Load selected → next slot</button>
      <button v-if="deck.padMode === 'keyShift' && deck.keyShift !== 0" class="btn xs" @click="dj.keyReset(deckId)">Reset key</button>
    </div>
  </section>
</template>

<style scoped>
.pads { display: flex; flex-direction: column; overflow: hidden; }
.pads-head { gap: 8px; }
.deck-pill { font-size: 9.5px; font-weight: 800; color: #041018; background: var(--p-color); padding: 2px 7px; border-radius: 5px; letter-spacing: 0.05em; }
.hw-hint { white-space: nowrap; }
.mode-tabs { display: grid; grid-template-columns: repeat(4, 1fr); gap: 3px; padding: 6px 8px 0; }
.mode-tab { height: 22px; font-size: 9.5px; font-weight: 700; border-radius: 5px; border: 1px solid var(--line); background: rgba(255, 255, 255, 0.028); color: var(--text-2); white-space: nowrap; overflow: hidden; }
.mode-tab:hover { color: var(--text-0); border-color: var(--line-strong); }
.mode-tab.on { color: var(--accent); border-color: rgba(35, 213, 255, 0.55); background: rgba(35, 213, 255, 0.12); }
.pad-grid { display: grid; grid-template-columns: repeat(4, 1fr); grid-template-rows: repeat(2, 1fr); gap: 6px; padding: 7px 8px 4px; flex: 1 1 auto; min-height: 0; }
.pad { position: relative; min-height: 54px; border-radius: 9px; border: 1px solid color-mix(in srgb, var(--pad-color) 35%, var(--line)); background: linear-gradient(180deg, color-mix(in srgb, var(--pad-color) 10%, #141d2e), #0a111c); display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 2px; padding: 4px 5px; overflow: hidden; transition: transform 0.05s, box-shadow 0.1s, background 0.1s; touch-action: none; }
.pad:hover:not(:disabled) { border-color: var(--pad-color); box-shadow: 0 0 14px color-mix(in srgb, var(--pad-color) 25%, transparent); }
.pad.lit { background: linear-gradient(180deg, color-mix(in srgb, var(--pad-color) 34%, #141d2e), color-mix(in srgb, var(--pad-color) 14%, #0a111c)); border-color: var(--pad-color); box-shadow: inset 0 0 14px color-mix(in srgb, var(--pad-color) 22%, transparent); }
.pad.active, .pad:active:not(:disabled) { transform: translateY(1px) scale(0.97); background: linear-gradient(180deg, var(--pad-color), color-mix(in srgb, var(--pad-color) 65%, #000)); color: #041018; }
.pad.active .pad-title, .pad.active .pad-sub, .pad:active:not(:disabled) .pad-title, .pad:active:not(:disabled) .pad-sub { color: #041018; }
.pad.disabled { opacity: 0.45; }
.pad-title { font-size: 12px; font-weight: 800; color: var(--text-0); max-width: 100%; }
.pad-sub { font-size: 8.5px; font-weight: 700; letter-spacing: 0.06em; text-transform: uppercase; color: var(--text-2); max-width: 100%; }
.pad-foot { display: flex; align-items: center; gap: 6px; padding: 4px 9px 8px; min-height: 30px; flex-wrap: wrap; }
.pad-hint { font-size: 9.5px; color: var(--text-2); line-height: 1.3; flex: 1 1 160px; min-width: 0; }
.foot-opts { display: flex; align-items: center; gap: 2px; }
.opt { width: 22px; height: 19px; font-size: 9px; font-weight: 700; border-radius: 4px; border: 1px solid var(--line); color: var(--text-2); background: rgba(255, 255, 255, 0.03); }
.opt.on { color: var(--amber); border-color: rgba(255, 176, 32, 0.55); background: rgba(255, 176, 32, 0.12); }
</style>
