import { defineStore } from 'pinia'
import type { BeatFxId, BeatFxState, PadFxPreset } from '@/types'
import { defaultBeatFxState, PAD_FX_PRESETS } from './defaults'

export const useFxStore = defineStore('fx', {
  state: () => ({
    beat: defaultBeatFxState() as BeatFxState,
    padFxPresets: PAD_FX_PRESETS as PadFxPreset[],
    /** Active momentary Pad FX per deck (pad index or -1). */
    activePadFx: [-1, -1, -1, -1],
    /** Beat FX release hold (SHIFT + ON/OFF): stop feeding the unit while the tail rings out. */
    releaseHold: false,
    /** Tap tempo timestamps for the Beat FX master clock. */
    clockTapTimes: [] as number[],
    /** Manual BPM override from tap tempo (null = follow the sync leader deck). */
    bpmOverride: null as number | null,
  }),
  getters: {
    effectLabel: (state) => state.beat.effect as BeatFxId,
  },
  actions: {
    setEffect(effect: BeatFxId): void {
      this.beat.effect = effect
    },
  },
})
