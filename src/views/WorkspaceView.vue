<script setup lang="ts">
import { computed } from 'vue'
import type { DeckId } from '@/types'
import { getDj } from '@/app/dj'
import DeckPanel from '@/components/decks/DeckPanel.vue'
import MixerPanel from '@/components/mixer/MixerPanel.vue'
import GrooveCircuitPanel from '@/components/groove-circuit/GrooveCircuitPanel.vue'
import BeatFxPanel from '@/components/beat-fx/BeatFxPanel.vue'
import SoundColorFxPanel from '@/components/sound-color-fx/SoundColorFxPanel.vue'
import PerformancePads from '@/components/performance-pads/PerformancePads.vue'
import LibraryPanel from '@/components/library/LibraryPanel.vue'

const dj = getDj()
const layout = computed(() => dj.systemStore.settings.layout)
const leftDecks: DeckId[] = [0, 1]
const rightDecks: DeckId[] = [2, 3]
</script>

<template>
  <div class="workspace-scroll">
    <div class="workspace" :class="layout">
      <!-- Top row: four decks + central mixer (mixer position differs per layout) -->
      <div class="top-row" :class="layout">
        <div class="deck-pair left">
          <DeckPanel v-for="d in leftDecks" :key="d" :deck-id="d" />
        </div>
        <MixerPanel class="mixer-slot" />
        <div class="deck-pair right">
          <DeckPanel v-for="d in rightDecks" :key="d" :deck-id="d" />
        </div>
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
  grid-template-rows: minmax(392px, 1.08fr) auto minmax(300px, 1.22fr);
  gap: 8px;
  padding: 8px 10px 10px;
  height: 100%;
  min-height: 1016px;
  min-width: 1500px;
}
.top-row { display: grid; gap: 8px; min-height: 0; min-width: 0; }
.top-row.studio { grid-template-columns: minmax(0, 1fr) minmax(0, 1fr) minmax(438px, 1.2fr) minmax(0, 1fr) minmax(0, 1fr); }
.top-row.wide { grid-template-columns: minmax(0, 1fr) minmax(0, 1fr) minmax(0, 1fr) minmax(0, 1fr) minmax(418px, 1.12fr); }
.deck-pair { display: contents; }
.top-row.wide .mixer-slot { order: 5; }
.top-row.studio .deck-pair.right :deep(.deck:first-child) { order: 4; }
.top-row.wide .deck-pair.left :deep(.deck:nth-child(1)) { order: 1; }
.top-row.wide .deck-pair.left :deep(.deck:nth-child(2)) { order: 2; }
.top-row.wide .deck-pair.right :deep(.deck:nth-child(1)) { order: 3; }
.top-row.wide .deck-pair.right :deep(.deck:nth-child(2)) { order: 4; }
.mixer-slot { order: 3; }
.top-row.studio .deck-pair.left :deep(.deck:nth-child(1)) { order: 1; }
.top-row.studio .deck-pair.left :deep(.deck:nth-child(2)) { order: 2; }
.top-row.studio .deck-pair.right :deep(.deck:nth-child(1)) { order: 4; }
.top-row.studio .deck-pair.right :deep(.deck:nth-child(2)) { order: 5; }
.bottom-row { display: grid; grid-template-columns: minmax(420px, 1.08fr) minmax(292px, 0.72fr) minmax(0, 1.9fr); gap: 8px; min-height: 0; min-width: 0; }
.fx-stack { display: flex; flex-direction: column; gap: 8px; min-height: 0; min-width: 0; }
.fx-stack > :first-child { flex: 1 1 auto; min-height: 0; }
.fx-stack > :last-child { flex: 0 0 auto; }
.pads-slot, .library-slot { min-height: 0; min-width: 0; }
</style>
