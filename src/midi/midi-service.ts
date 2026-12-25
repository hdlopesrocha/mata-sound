import type { MidiInteraction, MidiMappingOverride, ParsedMidiMessage, ValueTransform } from '@/types'
import { describeMidiMessage, formatHex, parseMidiMessage } from './parsers/midi-messages'
import { MidiMappingEngine } from './mapping-engine'
import { actionLabel, getActionDefinition } from './mappings/action-catalog'
import { WebMidiService, SimulatedGrv6Device } from './devices/web-midi-service'
import { MidiActionDispatcher } from './action-dispatcher'
import { deleteOverrideRecord, loadOverrideRecords, saveOverrideRecord } from '@/services/track-repo'
import type { DjController } from '@/app/dj'
import type { MidiDeviceInfo } from '@/types'

const MOMENTARY_ACTIONS = new Set([
  'deck.cue',
  'jog.touch',
  'groove.drumRoll',
  'groove.drumTrans',
  'groove.drumRelease',
  'beatfx.releaseHold',
  'deck.censor',
  'pad.press',
])

const ABSOLUTE_14_ACTIONS = new Set([
  'deck.tempo',
  'mixer.crossfader',
  'mixer.channelFader',
  'mixer.trim',
  'mixer.eqHigh',
  'mixer.eqMid',
  'mixer.eqLow',
  'mixer.masterLevel',
  'mixer.boothLevel',
  'mixer.headphoneLevel',
  'mixer.headphoneMix',
  'mixer.micLevel',
  'beatfx.levelDepth',
  'groove.gain',
  'scfx.knob',
])

export type LearnHandler = (msg: ParsedMidiMessage) => boolean

/**
 * Application-level MIDI coordinator: Web MIDI + simulated device, official
 * mapping engine, dispatcher, diagnostics log, latency statistics and the
 * mapping editor's learn mode.
 */
export class MidiService {
  readonly web = new WebMidiService()
  readonly sim = new SimulatedGrv6Device()
  readonly engine = new MidiMappingEngine()
  readonly dispatcher = new MidiActionDispatcher()
  private dj!: DjController
  private learnHandler: LearnHandler | null = null
  private cacheClearedListeners = new Set<() => void>()
  initialized = false

  async init(dj: DjController): Promise<void> {
    if (this.initialized) return
    this.initialized = true
    this.dj = dj
    const store = dj.midiStore
    store.supported = this.web.supported
    // Restore persistent mapping overrides
    try {
      const overrides = await loadOverrideRecords()
      store.overrides = overrides
      this.engine.setOverrides(overrides)
    } catch (err) {
      console.warn('[midi] overrides load failed', err)
    }
    this.web.onMessage = (e) => this.handleRaw(e.data, e.deviceId, e.deviceName)
    this.web.onDevicesChanged = () => this.syncDevices()
    this.sim.attach((e) => this.handleRaw(e.data, e.deviceId, e.deviceName))
    if (!this.web.supported) {
      store.permission = 'unavailable'
      store.error = 'Web MIDI API is not supported in this browser. Use a Chromium-based desktop browser (Chrome, Edge, Opera, Brave) over HTTPS or localhost.'
      return
    }
    await this.retryAccess()
  }

  async retryAccess(): Promise<boolean> {
    const store = this.dj.midiStore
    try {
      await this.web.requestAccess()
      store.permission = 'granted'
      store.error = ''
      this.syncDevices()
      return true
    } catch (err) {
      store.permission = 'denied'
      store.error = err instanceof Error ? err.message : String(err)
      store.inputs = []
      store.outputs = []
      return false
    }
  }

  syncDevices(): void {
    const store = this.dj.midiStore
    const real = this.web.getDevices()
    const inputs: MidiDeviceInfo[] = [...real.inputs]
    const outputs: MidiDeviceInfo[] = [...real.outputs]
    if (store.simulated) {
      inputs.unshift({
        id: this.sim.deviceId,
        name: this.sim.deviceName,
        manufacturer: 'MATA Sound (simulator)',
        state: 'connected',
        type: 'input',
        connection: 'open',
        isGrv6: true,
        role: 'all',
      })
      outputs.unshift({
        id: this.sim.deviceId,
        name: this.sim.deviceName,
        manufacturer: 'MATA Sound (simulator)',
        state: 'connected',
        type: 'output',
        connection: 'open',
        isGrv6: true,
        role: 'all',
      })
    }
    store.inputs = inputs
    store.outputs = outputs
    for (const fn of this.cacheClearedListeners) fn()
  }

  onCacheClear(fn: () => void): () => void {
    this.cacheClearedListeners.add(fn)
    return () => this.cacheClearedListeners.delete(fn)
  }

  setSimulated(enabled: boolean): void {
    this.dj.midiStore.simulated = enabled
    if (enabled) this.sim.connect()
    else this.sim.disconnect()
    this.syncDevices()
    this.dj.systemStore.toast(
      enabled ? 'Simulated DDJ-GRV6 connected (testing only — not physical hardware)' : 'Simulated DDJ-GRV6 disconnected',
      'info',
      2400,
    )
  }

  realGrv6OutputConnected(): boolean {
    return this.web.getDevices().outputs.some((o) => o.isGrv6 && o.state === 'connected')
  }

  realGrv6InputConnected(): boolean {
    return this.web.getDevices().inputs.some((o) => o.isGrv6 && o.state === 'connected')
  }

  /** Send MIDI OUT bytes (LED feedback, etc.). Uses the simulated device when no hardware output exists. */
  sendRaw(bytes: number[], opts: { log?: boolean; label?: string } = {}): boolean {
    const store = this.dj.midiStore
    const device = store.activeOutput
    let ok = false
    const useSim = store.simulated && (!this.realGrv6OutputConnected() || device?.id === this.sim.deviceId)
    if (useSim) {
      this.sim.captureOut(bytes)
      ok = true
    } else {
      ok = this.web.send(bytes, device?.id)
    }
    if (ok && opts.log !== false) {
      store.feedbackCount++
      this.logOutgoing(bytes, opts.label ?? 'Feedback')
    }
    return ok
  }

  private logOutgoing(bytes: number[], label: string): void {
    const store = this.dj.midiStore
    const parsed = parseMidiMessage(bytes, Date.now())
    if (!parsed) return
    store.pushLog({
      timestamp: Date.now(),
      direction: 'out',
      deviceName: store.activeOutput?.name ?? 'MIDI Out',
      bytes,
      hex: formatHex(bytes),
      type: parsed.type,
      channel: parsed.channel,
      number: parsed.number,
      value: parsed.value,
      summary: describeMidiMessage(parsed),
      controlName: label,
    })
  }

  /** Entry point for every incoming MIDI message (Web MIDI or simulated device). */
  handleRaw(data: Uint8Array, deviceId: string, deviceName: string): void {
    const store = this.dj.midiStore
    store.activityAt = Date.now()
    store.lastMessageAt = performance.now()
    const parsed = parseMidiMessage(data, performance.now())
    if (!parsed) return
    const lookup = this.engine.describeMessage(parsed)
    const events = this.engine.handleMessage(parsed)
    store.shiftStates = [...this.engine.shiftHeld]
    const first = events[0]
    const actionId = first?.action
    store.pushLog({
      timestamp: Date.now(),
      direction: 'in',
      deviceName,
      bytes: Array.from(parsed.bytes),
      hex: formatHex(parsed.bytes),
      type: parsed.type,
      channel: parsed.channel,
      number: parsed.number,
      value: parsed.value,
      summary: describeMidiMessage(parsed),
      controlName: lookup.controlName ?? first?.controlName,
      action: actionId ? actionLabel(actionId) : lookup.action,
    })
    // Mapping editor learn mode captures the next message instead of dispatching it.
    if (this.learnHandler && this.learnHandler(parsed)) return
    for (const ev of events) {
      if (ev.latencyMs > 0) {
        const lat = store.latency
        lat.lastMs = ev.latencyMs
        lat.count++
        lat.avgMs = lat.avgMs + (ev.latencyMs - lat.avgMs) / Math.min(lat.count, 200)
        if (ev.latencyMs > lat.maxMs) lat.maxMs = ev.latencyMs
      }
      if (!ev.action.startsWith('internal.') && !ev.action.startsWith('ignored.')) {
        store.lastControl = { controlName: ev.controlName, action: actionLabel(ev.action), at: Date.now() }
      }
      try {
        this.dispatcher.dispatch(ev)
      } catch (err) {
        console.error('[midi] dispatch error', ev.action, err)
      }
    }
    void deviceId
  }

  /* ------------------------------------------------------------ mapping editor helpers */

  private async applyOverrides(overrides: MidiMappingOverride[]): Promise<void> {
    this.dj.midiStore.overrides = overrides
    this.engine.setOverrides(overrides)
  }

  async assignActionToVariant(controlId: string, variantSignature: string, action: string): Promise<void> {
    const id = `${controlId}|${variantSignature}`
    const existing = this.dj.midiStore.overrides.find((o) => o.id === id)
    const next: MidiMappingOverride = {
      id,
      controlId,
      variantSignature,
      action,
      enabled: true,
      ...(existing?.learned ? { learned: existing.learned } : {}),
    }
    const list = this.dj.midiStore.overrides.filter((o) => o.id !== id).concat(next)
    await saveOverrideRecord(next)
    await this.applyOverrides(list)
  }

  /** Disable an official variant (keeps the profile intact, stored as a disabled override). */
  async disableVariant(controlId: string, variantSignature: string, originalAction: string): Promise<void> {
    const id = `${controlId}|${variantSignature}`
    const existing = this.dj.midiStore.overrides.find((o) => o.id === id)
    const next: MidiMappingOverride = {
      id,
      controlId,
      variantSignature,
      action: existing?.action ?? originalAction,
      enabled: false,
      ...(existing?.learned ? { learned: existing.learned } : {}),
    }
    const list = this.dj.midiStore.overrides.filter((o) => o.id !== id).concat(next)
    await saveOverrideRecord(next)
    await this.applyOverrides(list)
  }

  async setOverrideEnabled(id: string, enabled: boolean): Promise<void> {
    const list = this.dj.midiStore.overrides.map((o) => (o.id === id ? { ...o, enabled } : o))
    const changed = list.find((o) => o.id === id)
    if (changed) await saveOverrideRecord(changed)
    await this.applyOverrides(list)
  }

  async removeOverride(id: string): Promise<void> {
    await deleteOverrideRecord(id)
    await this.applyOverrides(this.dj.midiStore.overrides.filter((o) => o.id !== id))
  }

  async resetControl(controlId: string): Promise<void> {
    const toRemove = this.dj.midiStore.overrides.filter((o) => o.controlId === controlId)
    for (const o of toRemove) await deleteOverrideRecord(o.id)
    await this.applyOverrides(this.dj.midiStore.overrides.filter((o) => o.controlId !== controlId))
  }

  async resetAllOverrides(): Promise<void> {
    for (const o of this.dj.midiStore.overrides) await deleteOverrideRecord(o.id)
    await this.applyOverrides([])
  }

  exportOverridesJson(): string {
    return JSON.stringify({ format: 'mata-sound-midi-overrides', version: 1, overrides: this.dj.midiStore.overrides }, null, 2)
  }

  async importOverridesJson(json: string): Promise<number> {
    const data = JSON.parse(json) as { overrides?: MidiMappingOverride[] }
    if (!data || !Array.isArray(data.overrides)) throw new Error('Invalid mapping file')
    const valid: MidiMappingOverride[] = []
    for (const o of data.overrides) {
      if (o && typeof o.id === 'string' && typeof o.controlId === 'string' && typeof o.action === 'string') {
        valid.push({ ...o, enabled: o.enabled !== false })
      }
    }
    for (const o of valid) await saveOverrideRecord(o)
    const merged = new Map(this.dj.midiStore.overrides.map((o) => [o.id, o]))
    for (const o of valid) merged.set(o.id, o)
    await this.applyOverrides(Array.from(merged.values()))
    return valid.length
  }

  /** Enter learn mode for a specific action; the next incoming non-SHIFT message is captured. */
  beginLearn(controlId: string, variantSignature: string, action: string): void {
    const store = this.dj.midiStore
    store.learn = { active: true, controlId, variantSignature, action }
    this.learnHandler = (msg) => {
      if (msg.channel === null || msg.number === null) return false
      if (msg.type !== 'noteon' && msg.type !== 'noteoff' && msg.type !== 'cc') return false
      // ignore SHIFT state messages
      if (msg.number === 63 && msg.channel <= 3) return false
      if (msg.type === 'noteoff') return false
      const type: 'note' | 'cc' = msg.type === 'cc' ? 'cc' : 'note'
      const signature = `${store.shiftStates[msg.channel] ? 1 : 0}|${type}|${msg.number}`
      const { interaction, transform } = defaultBindingFor(action, type)
      const override: MidiMappingOverride = {
        id: `custom|${controlId}|${signature}|${Date.now().toString(36)}`,
        controlId,
        variantSignature: signature,
        action,
        enabled: true,
        learned: {
          type,
          channel: msg.channel,
          number: msg.number,
          shift: store.shiftStates[msg.channel] ?? false,
          interaction,
          transform,
        },
      }
      const list = this.dj.midiStore.overrides.concat(override)
      void saveOverrideRecord(override).then(() => this.applyOverrides(list))
      store.learn = { active: false, controlId: '', variantSignature: '', action: '' }
      store.lastControl = {
        controlName: `${controlId} (learned ${type === 'cc' ? 'CC' : 'Note'} ${msg.number}, ch ${msg.channel + 1})`,
        action: actionLabel(action),
        at: Date.now(),
      }
      this.dj.systemStore.toast(`Learned ${type === 'cc' ? 'CC' : 'Note'} ${msg.number} on channel ${msg.channel + 1} → ${actionLabel(action)}`, 'success', 2600)
      this.learnHandler = null
      return true
    }
    this.dj.systemStore.toast('Learn mode: move or press the control on your MIDI device…', 'info', 4000)
  }

  cancelLearn(): void {
    this.learnHandler = null
    this.dj.midiStore.learn = { active: false, controlId: '', variantSignature: '', action: '' }
  }
}

function defaultBindingFor(action: string, type: 'note' | 'cc'): { interaction: MidiInteraction; transform: ValueTransform } {
  const def = getActionDefinition(action)
  if (action.startsWith('jog.')) {
    return { interaction: 'relative-jog', transform: action === 'jog.search' ? 'relative-jog-search' : 'relative-jog' }
  }
  if (action === 'browse.rotate') return { interaction: 'relative-encoder', transform: 'relative-browse' }
  if (type === 'note') {
    if (MOMENTARY_ACTIONS.has(action) || def?.momentary) return { interaction: 'button-push', transform: 'momentary' }
    return { interaction: 'button-toggle', transform: 'toggle' }
  }
  if (ABSOLUTE_14_ACTIONS.has(action)) return { interaction: 'absolute-knob-14', transform: 'absolute-14' }
  return { interaction: 'button-toggle', transform: 'toggle' }
}

let midiServiceSingleton: MidiService | null = null

export function getMidiService(): MidiService {
  if (!midiServiceSingleton) midiServiceSingleton = new MidiService()
  return midiServiceSingleton
}
