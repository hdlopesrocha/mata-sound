import { defineStore } from 'pinia'
import type { MixerState } from '@/types'
import { defaultMixerState } from './defaults'

export const useMixerStore = defineStore('mixer', {
  state: () => ({
    mixer: defaultMixerState() as MixerState,
    /** Mono/stereo master switch (hardware M11). */
    mono: false,
    /** Microphone input enabled (Audio Setup; off by default). */
    micEnabled: false,
  }),
})
