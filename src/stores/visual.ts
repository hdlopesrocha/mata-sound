import { defineStore } from 'pinia'
import type { VisualSettings, VisualSource } from '@/visual/types'
import { defaultVisualSettings } from '@/visual/defaults'
import { defaultPaletteForEffect } from '@/visual/presets'
import { EFFECTS } from '@/visual/effects'

/** UI-owned visual engine settings (consumed read-only by the rAF engine). */
export const useVisualStore = defineStore('visual', {
  state: () => ({
    settings: defaultVisualSettings() as VisualSettings,
    /** Collapsed by default so the panoramic viewport stays the hero. */
    lookOpen: false,
  }),
  getters: {
    effectMeta: (state) => EFFECTS[Math.max(0, Math.min(16, state.settings.effect))],
  },
  actions: {
    setEffect(index: number): void {
      const i = Math.max(0, Math.min(EFFECTS.length - 1, Math.trunc(index)))
      if (this.settings.effect === i) return
      this.settings.effect = i
      // Suggest the effect's signature Color Story from Amazing VR's catalogue preset.
      this.settings.palette = defaultPaletteForEffect(i)
    },
    setPalette(index: number): void {
      this.settings.palette = ((Math.trunc(index) % 12) + 12) % 12
      this.settings.autoPalette = false
    },
    setSource(source: VisualSource): void {
      this.settings.source = source
    },
    toggleAudio(): void {
      this.settings.audioReact = !this.settings.audioReact
    },
    toggleController(): void {
      this.settings.controllerReact = !this.settings.controllerReact
    },
    toggleLook(): void {
      this.lookOpen = !this.lookOpen
    },
    resetAll(): void {
      const d = defaultVisualSettings()
      // Deep copy into the reactive state while keeping nested post reactive.
      this.settings.effect = d.effect
      this.settings.palette = d.palette
      this.settings.autoPalette = d.autoPalette
      this.settings.audioReact = d.audioReact
      this.settings.controllerReact = d.controllerReact
      this.settings.speed = d.speed
      this.settings.intensity = d.intensity
      this.settings.source = d.source
      this.settings.quality = d.quality
      Object.assign(this.settings.post, d.post)
    },
  },
})
