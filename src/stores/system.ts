import { defineStore } from 'pinia'
import type {
  AppSettings,
  AudioDeviceInfo,
  AudioDiagnostics,
  RecordingState,
} from '@/types'
import { defaultAppSettings } from './defaults'

export interface Toast {
  id: number
  type: 'info' | 'success' | 'warning' | 'error'
  message: string
  timeout?: number
}

export const useSystemStore = defineStore('system', {
  state: () => ({
    booted: false,
    settings: defaultAppSettings() as AppSettings,
    audio: {
      initialized: false,
      running: false,
      ctxState: 'uninitialized' as string,
      sampleRate: 0,
      devices: [] as AudioDeviceInfo[],
      devicesLoaded: false,
      diagnostics: null as AudioDiagnostics | null,
      lastError: '' as string,
    },
    recording: {
      status: 'idle',
      durationSec: 0,
      sampleRate: 0,
      channels: 2,
      hasRecording: false,
      lastFileName: null,
      lastSizeBytes: 0,
      error: null,
    } as RecordingState,
    toasts: [] as Toast[],
    toastSeq: 0,
    fullscreen: false,
    audioWizardOpen: false,
    midiWizardOpen: false,
    helpOpen: false,
    clockNow: Date.now(),
  }),
  getters: {
    recordingActive: (state): boolean => state.recording.status === 'recording' || state.recording.status === 'paused',
  },
  actions: {
    toast(message: string, type: Toast['type'] = 'info', timeout = 3200): void {
      const id = ++this.toastSeq
      this.toasts.push({ id, type, message, timeout })
      if (this.toasts.length > 4) this.toasts.shift()
      if (timeout > 0) {
        setTimeout(() => this.dismissToast(id), timeout)
      }
    },
    dismissToast(id: number): void {
      this.toasts = this.toasts.filter((t) => t.id !== id)
    },
  },
})
