<script setup lang="ts">
import { computed } from 'vue'
import { useRoute } from 'vue-router'
import { getDj } from '@/app/dj'
import TopToolbar from '@/components/layout/TopToolbar.vue'
import Toasts from '@/components/common/Toasts.vue'
import AudioSetupWizard from '@/components/settings/AudioSetupWizard.vue'
import MidiWizard from '@/components/midi/MidiWizard.vue'
import HelpModal from '@/components/settings/HelpModal.vue'

const dj = getDj()
const route = useRoute()
const system = dj.systemStore
const isSettings = computed(() => route.path.startsWith('/settings'))
const showResume = computed(() => system.booted && system.audio.initialized && !system.audio.running && !isSettings.value)

const resume = async () => {
  await dj.engine.ensureStarted()
}
</script>

<template>
  <div class="app-shell" :class="{ embedded: isSettings }">
    <TopToolbar />
    <main class="app-main">
      <router-view v-slot="{ Component }">
        <keep-alive include="WorkspaceView">
          <component :is="Component" v-if="!isSettings" />
        </keep-alive>
        <component :is="Component" v-if="isSettings" />
      </router-view>

      <Transition name="fade">
        <div v-if="showResume" class="resume-banner" @click="resume">
          <span class="dot warn" />
          <span><b>Audio engine suspended</b> — the browser paused audio. Click anywhere or press any key to resume playback.</span>
          <button class="btn sm primary" @click.stop="resume">Resume audio</button>
        </div>
      </Transition>
    </main>
    <Toasts />
    <AudioSetupWizard />
    <MidiWizard />
    <HelpModal />
  </div>
</template>

<style scoped>
.app-shell { height: 100%; display: flex; flex-direction: column; min-width: 0; }
.app-main { flex: 1 1 auto; min-height: 0; display: flex; flex-direction: column; position: relative; }
.resume-banner { position: absolute; top: 12px; left: 50%; transform: translateX(-50%); z-index: 40; display: flex; align-items: center; gap: 10px; padding: 8px 12px; border-radius: 10px; background: rgba(30, 22, 8, 0.96); border: 1px solid rgba(255, 176, 32, 0.55); box-shadow: 0 12px 34px rgba(0, 0, 0, 0.5); font-size: 12px; color: #ffe0a8; cursor: pointer; max-width: 90vw; }
</style>
