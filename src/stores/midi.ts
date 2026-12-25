import { defineStore } from 'pinia'
import type { MidiDeviceInfo, MidiLogEntry, MidiMappingOverride } from '@/types'

export type MidiPermission = 'unknown' | 'granted' | 'denied' | 'unavailable'

export const useMidiStore = defineStore('midi', {
  state: () => ({
    supported: typeof navigator !== 'undefined' && 'requestMIDIAccess' in navigator,
    permission: 'unknown' as MidiPermission,
    error: '' as string,
    inputs: [] as MidiDeviceInfo[],
    outputs: [] as MidiDeviceInfo[],
    selectedInputId: '' as string,
    selectedOutputId: '' as string,
    simulated: false,
    activityAt: 0,
    lastMessageAt: 0,
    shiftStates: [false, false, false, false] as boolean[],
    sideDecks: [0, 1] as [number, number],
    log: [] as MidiLogEntry[],
    logPaused: false,
    logSeq: 0,
    lastControl: null as { controlName: string; action: string; at: number } | null,
    overrides: [] as MidiMappingOverride[],
    learn: { active: false, controlId: '', variantSignature: '', action: '' },
    feedbackCount: 0,
    latency: { lastMs: 0, avgMs: 0, maxMs: 0, count: 0 },
  }),
  getters: {
    grv6Input(state): MidiDeviceInfo | undefined {
      return state.inputs.find((d) => d.isGrv6 && d.state === 'connected')
    },
    grv6Output(state): MidiDeviceInfo | undefined {
      return state.outputs.find((d) => d.isGrv6 && d.state === 'connected')
    },
    anyInputConnected(state): boolean {
      return state.inputs.some((d) => d.state === 'connected')
    },
    connected(): boolean {
      return this.inputs.some((d) => d.state === 'connected' && d.isGrv6) || (this.simulated && this.inputs.some((d) => d.state === 'connected'))
    },
    activeInput(): MidiDeviceInfo | undefined {
      return this.inputs.find((d) => d.state === 'connected' && d.id === this.selectedInputId) ?? this.grv6Input ?? this.inputs.find((d) => d.state === 'connected')
    },
    activeOutput(): MidiDeviceInfo | undefined {
      return this.outputs.find((d) => d.state === 'connected' && d.id === this.selectedOutputId) ?? this.grv6Output ?? this.outputs.find((d) => d.state === 'connected')
    },
  },
  actions: {
    pushLog(entry: Omit<MidiLogEntry, 'id'>): void {
      if (this.logPaused) return
      const full = { ...entry, id: ++this.logSeq }
      this.log.push(full)
      if (this.log.length > 600) this.log.splice(0, this.log.length - 600)
    },
    clearLog(): void {
      this.log = []
    },
  },
})
