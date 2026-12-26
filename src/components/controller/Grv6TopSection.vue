<script setup lang="ts">
import BrowseSection from './BrowseSection.vue'
import GrooveTopSection from './GrooveTopSection.vue'
</script>

<template>
  <!-- DDJ-GRV6 upper control section: Browse + Groove Circuit, above every knob/potentiometer in the workspace -->
  <div class="grv6-top" data-grv6-top>
    <BrowseSection />
    <GrooveTopSection />
  </div>
</template>

<style scoped>
.grv6-top {
  display: grid;
  grid-template-columns: minmax(0, 0.94fr) minmax(0, 1.06fr);
  gap: 8px;
  align-items: stretch;
  min-width: 0;
}
.grv6-top > :deep(*) { min-height: 172px; }
</style>
