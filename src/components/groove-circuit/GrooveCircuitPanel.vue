<script setup lang="ts">
import { computed } from 'vue'
import type { DeckId } from '@/types'
import { DECK_COLORS, DECK_LABELS, GROOVE_LAYER_IDS } from '@/types'
import { getDj } from '@/app/dj'
import GrooveLayer from './GrooveLayer.vue'
import Icon from '@/components/common/Icon.vue'

const dj = getDj()
const target = computed(() => dj.grooveStore.targetDeck)
const gs = computed(() => dj.grooveStore.decks[target.value])

const selectDeck = (d: DeckId) => dj.setFocusedDeck(d)
const bankLabel = computed(() =>
  gs.value.swapBank === 'A' ? 'Bank A: kick · hats · all drums · drums only' : 'Bank B: bass · melody · vocals · vocals only',
)
const toggleBank = () => {
  gs.value.swapBank = gs.value.swapBank === 'A' ? 'B' : 'A'
}
const toggleMulti = () => {
  gs.value.swapMulti = !gs.value.swapMulti
}
const cycleCapture = () => {
  const order = [1, 2, 4, 8]
  const idx = order.indexOf(gs.value.captureBars)
  gs.value.captureBars = order[(idx + 1) % order.length]
  dj.grooveCaptureLength // keeps type-checked reference; real change applied below
  // Apply new length to the worklet
  dj.engine.grooves[target.value]?.captureBars(gs.value.captureBars)
}
</script>

<template>
  <section class="groove panel">
    <div class="panel-head groove-head">
      <div class="gc-title">
        <Icon name="groove" :size="14" />
        <span class="panel-title">Groove Circuit</span>
      </div>
      <span
        class="mode-badge"
        data-tip="Spectral DSP mode: real-time complementary band/centre heuristic separation (drums = highs, bass = lows, vocals = centre mids, melody = residual). This is NOT AI stem separation — no neural model is bundled."
      >
        SPECTRAL DSP · HEURISTIC — NOT AI STEMS
      </span>
      <div class="deck-tabs">
        <button
          v-for="d in ([0, 1, 2, 3] as DeckId[])"
          :key="d"
          class="deck-tab"
          :class="{ on: target === d, playing: dj.deck(d).playing }"
          :style="{ '--tab-color': DECK_COLORS[d] }"
          data-tip="Groove Circuit deck target (follows the focused deck)"
          @click="selectDeck(d)"
        >
          {{ DECK_LABELS[d] }}
        </button>
      </div>
      <span class="grow" />
      <div class="hw-state" data-tip="Hardware DRUM SWAP bank & mode (SHIFT + DRUM SWAP 1/2 selects bank A/B, 3/4 selects single/multi)">
        <button class="mini" :class="{ on: gs.swapBank === 'A' }" :data-tip="bankLabel" @click="toggleBank">BANK {{ gs.swapBank }}</button>
        <button class="mini" :class="{ on: gs.swapMulti }" data-tip="Single: one swap at a time · Multi: swaps add up (SHIFT + DRUM SWAP 3/4 on hardware)" @click="toggleMulti">
          {{ gs.swapMulti ? 'MULTI' : 'SINGLE' }}
        </button>
      </div>
      <div class="capture-group">
        <button
          class="cap-btn"
          :class="{ on: gs.captureActive }"
          data-tip="CAPTURE: grab the last bars of this deck's Groove output and loop them in place. Press again to return to live playback."
          @click="dj.grooveCapture(target)"
        >
          <Icon name="record" :size="11" />
          {{ gs.captureActive ? 'STOP LOOP' : 'CAPTURE' }}
        </button>
        <button class="mini" data-tip="Capture length in bars (SHIFT + CAPTURE on hardware cycles 1 → 2 → 4 → 8)" @click="cycleCapture">
          {{ gs.captureBars }} BAR{{ gs.captureBars > 1 ? 'S' : '' }}
        </button>
      </div>
      <button class="mini" data-tip="Reset all four layers and hardware swaps on this deck" @click="dj.resetGrooveDeck(target)">
        RESET
      </button>
    </div>
    <div class="groove-body">
      <GrooveLayer v-for="layerId in GROOVE_LAYER_IDS" :key="layerId" :deck-id="target" :layer-id="layerId" />
    </div>
  </section>
</template>

<style scoped>
.groove { display: flex; flex-direction: column; overflow: visible; border-color: rgba(35, 213, 255, 0.22); }
.groove::before { content: ''; position: absolute; inset: -1px; border-radius: var(--radius); pointer-events: none; background: linear-gradient(90deg, rgba(35, 213, 255, 0.28), rgba(255, 61, 139, 0.16), rgba(176, 123, 255, 0.22), rgba(57, 229, 140, 0.2)); -webkit-mask: linear-gradient(#000 0 0) content-box, linear-gradient(#000 0 0); -webkit-mask-composite: xor; mask-composite: exclude; padding: 1px; }
.groove-head { height: 34px; gap: 8px; flex-wrap: nowrap; overflow: hidden; }
.gc-title { display: flex; align-items: center; gap: 6px; color: var(--accent); }
.gc-title .panel-title { color: var(--text-0); font-size: 12px; letter-spacing: 0.16em; }
.mode-badge { font-size: 8.8px; font-weight: 800; letter-spacing: 0.07em; color: #ffcf6b; border: 1px solid rgba(255, 176, 32, 0.45); background: rgba(255, 176, 32, 0.1); padding: 2px 7px; border-radius: 999px; white-space: nowrap; }
.deck-tabs { display: flex; gap: 2px; padding: 2px; border-radius: 7px; background: rgba(4, 8, 14, 0.6); border: 1px solid var(--line); }
.deck-tab { width: 26px; height: 21px; border-radius: 5px; font-size: 11px; font-weight: 800; color: var(--text-2); }
.deck-tab:hover { color: var(--text-0); }
.deck-tab.on { color: #041018; background: var(--tab-color); box-shadow: 0 0 10px color-mix(in srgb, var(--tab-color) 50%, transparent); }
.hw-state, .capture-group { display: flex; align-items: center; gap: 4px; }
.mini { height: 20px; padding: 0 7px; font-size: 8.8px; font-weight: 800; letter-spacing: 0.05em; border-radius: 5px; border: 1px solid var(--line); background: rgba(255, 255, 255, 0.03); color: var(--text-2); white-space: nowrap; }
.mini:hover { color: var(--text-0); border-color: var(--line-strong); }
.mini.on { color: var(--accent); border-color: rgba(35, 213, 255, 0.55); background: rgba(35, 213, 255, 0.12); }
.cap-btn { height: 21px; padding: 0 8px; font-size: 9px; font-weight: 800; letter-spacing: 0.05em; border-radius: 5px; border: 1px solid rgba(255, 77, 90, 0.45); background: rgba(255, 77, 90, 0.1); color: #ff9ba3; display: inline-flex; align-items: center; gap: 4px; white-space: nowrap; }
.cap-btn.on { background: rgba(255, 77, 90, 0.28); color: #fff; border-color: #ff4d5a; box-shadow: 0 0 12px rgba(255, 77, 90, 0.35); animation: pulse 1.2s infinite; }
.groove-body { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 7px; padding: 6px 8px 8px; flex: 1 1 auto; min-height: 0; }
</style>
