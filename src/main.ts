import { createApp } from 'vue'
import { createPinia } from 'pinia'
import App from './App.vue'
import router from './app/router'
import { initDj } from './app/dj'
import { installKeyboardShortcuts } from './app/keyboard'
import { getLibraryService } from './services/library-service'
import { getMidiService } from './midi/midi-service'
import { LedFeedback } from './midi/led-feedback'
import './assets/styles/main.css'

async function bootstrap(): Promise<void> {
  const pinia = createPinia()
  const app = createApp(App)
  app.use(pinia)
  app.use(router)
  const dj = initDj(pinia)
  app.mount('#app')

  // Resume audio on the first user gesture anywhere (autoplay policy).
  const resume = () => {
    void dj.engine.ensureStarted()
  }
  window.addEventListener('pointerdown', resume, { capture: true, passive: true })
  window.addEventListener('keydown', resume, { capture: true, passive: true })
  // Re-enumerate audio devices on hot-plug and inform the user when the engine is interrupted.
  if (navigator.mediaDevices?.addEventListener) {
    navigator.mediaDevices.addEventListener('devicechange', () => {
      void dj.refreshAudioDevices()
    })
  }
  dj.engine.events.on('context:interrupted', () => {
    // The resume banner in App.vue takes care of prompting for a user gesture.
  })

  installKeyboardShortcuts(dj)

  try {
    await dj.init()
    await getLibraryService().init(dj)
    const midi = getMidiService()
    await midi.init(dj)
    const leds = new LedFeedback(midi, dj)
    leds.start()
    // Expose a small debug / hardware-test handle (used by e2e tests and the MIDI monitor)
    const visualHandle = (window as unknown as Record<string, unknown>).__mataVisual
    ;(window as unknown as Record<string, unknown>).__mata = { dj, midi, leds, visual: visualHandle }
  } catch (err) {
    console.error('[bootstrap] failed', err)
    dj.systemStore.toast(`Initialisation error: ${String(err)}`, 'error', 8000)
  }
}

void bootstrap()
