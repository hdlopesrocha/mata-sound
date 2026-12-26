<script setup lang="ts">
import { computed } from 'vue'
import type { DeckId } from '@/types'
import { DECK_LABELS } from '@/types'
import { getDj } from '@/app/dj'
import Grv6TopSection from '@/components/controller/Grv6TopSection.vue'
import DeckPanel from '@/components/decks/DeckPanel.vue'
import MixerPanel from '@/components/mixer/MixerPanel.vue'
import GrooveCircuitPanel from '@/components/groove-circuit/GrooveCircuitPanel.vue'
import BeatFxPanel from '@/components/beat-fx/BeatFxPanel.vue'
import SoundColorFxPanel from '@/components/sound-color-fx/SoundColorFxPanel.vue'
import PerformancePads from '@/components/performance-pads/PerformancePads.vue'
import LibraryPanel from '@/components/library/LibraryPanel.vue'
import VisualizerPanel from '@/components/visualizer/VisualizerPanel.vue'

const dj = getDj()
const layout = computed(() => dj.systemStore.settings.layout)

type TopColumn = { type: 'deck'; deck: DeckId } | { type: 'mixer' }
const deckColumn = (deck: DeckId): TopColumn => ({ type: 'deck', deck })
const MIXER_COLUMN: TopColumn = { type: 'mixer' }

/**
 * Explicit top-row column order (rendered directly in the DOM — no CSS `order` shuffling):
 *  - studio (default): Deck A, Deck B, Mixer, Deck C, Deck D (mixer in the centre)
 *  - wide:             Deck A, Deck B, Deck C, Deck D, Mixer (decks in a row, mixer on the right)
 */
const topColumns = computed<TopColumn[]>(() => {
  if (layout.value === 'wide') {
    return [deckColumn(0), deckColumn(1), deckColumn(2), deckColumn(3), MIXER_COLUMN]
  }
  return [deckColumn(0), deckColumn(1), MIXER_COLUMN, deckColumn(2), deckColumn(3)]
})
</script>

<template>
  <div class="workspace-scroll">
    <div class="workspace" :class="layout">
      <!-- DDJ-GRV6 upper control section: Browse + Groove Circuit (above all knobs/potentiometers) -->
      <Grv6TopSection class="top-controller" />

      <!-- Panoramic 2D music visualisation (does not replace any deck/mixer/control) -->
      <VisualizerPanel class="top-visual" />

      <!-- Top row: four decks + mixer, rendered in the exact order for the active layout -->
      <div class="top-row" :class="layout">
        <template v-for="col in topColumns" :key="col.type === 'deck' ? `deck-${col.deck}` : 'mixer'">
          <DeckPanel
            v-if="col.type === 'deck'"
            :deck-id="col.deck"
            :data-deck="DECK_LABELS[col.deck]"
          />
          <MixerPanel v-else class="mixer-slot" />
        </template>
      </div>

      <!-- Always-visible Groove Circuit -->
      <GrooveCircuitPanel />

      <!-- Bottom row: FX stack, performance pads, library -->
      <div class="bottom-row">
        <div class="fx-stack">
          <BeatFxPanel />
          <SoundColorFxPanel />
        </div>
        <PerformancePads class="pads-slot" />
        <LibraryPanel class="library-slot" />
      </div>
    </div>
  </div>
</template>

<style scoped>
.workspace-scroll { flex: 1 1 auto; min-height: 0; overflow: auto; }
.workspace {
  display: grid;
  grid-template-rows: auto auto minmax(392px, 1.08fr) auto minmax(300px, 1.22fr);
  gap: 8px;
  padding: 8px 10px 10px;
  height: 100%;
  min-height: 1500px;
  min-width: 1500px;
}
.top-controller { min-width: 0; min-height: 0; }
.top-visual { min-width: 0; min-height: 0; }
.top-row { display: grid; gap: 8px; min-height: 0; min-width: 0; }
.top-row.studio { grid-template-columns: minmax(0, 1fr) minmax(0, 1fr) minmax(438px, 1.2fr) minmax(0, 1fr) minmax(0, 1fr); }
.top-row.wide { grid-template-columns: minmax(0, 1fr) minmax(0, 1fr) minmax(0, 1fr) minmax(0, 1fr) minmax(418px, 1.12fr); }
.mixer-slot { min-width: 0; min-height: 0; }
.bottom-row { display: grid; grid-template-columns: minmax(420px, 1.08fr) minmax(292px, 0.72fr) minmax(0, 1.9fr); gap: 8px; min-height: 0; min-width: 0; }
.fx-stack { display: flex; flex-direction: column; gap: 8px; min-height: 0; min-width: 0; }
.fx-stack > :first-child { flex: 1 1 auto; min-height: 0; }
.fx-stack > :last-child { flex: 0 0 auto; }
.pads-slot, .library-slot { min-height: 0; min-width: 0; }
</style>
