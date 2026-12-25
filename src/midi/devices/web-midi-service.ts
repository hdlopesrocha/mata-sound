import type { MidiDeviceInfo } from '@/types'
import { isGrv6Name } from '../mappings/grv6-profile'

export interface RawMidiEvent {
  data: Uint8Array
  deviceId: string
  deviceName: string
}

function infoFromPort(port: MIDIPort, type: 'input' | 'output'): MidiDeviceInfo {
  const name = port.name ?? 'Unknown MIDI device'
  const manufacturer = port.manufacturer ?? ''
  return {
    id: port.id,
    name,
    manufacturer,
    state: port.state === 'connected' ? 'connected' : 'disconnected',
    type,
    connection: port.connection,
    isGrv6: isGrv6Name(name) || isGrv6Name(`${manufacturer} ${name}`),
    role: 'all',
  }
}

/**
 * Thin wrapper around the Web MIDI API. Handles permission, device enumeration,
 * hot-plug (connect / disconnect / reconnect) and message send/receive.
 * Kept free of Pinia so it can be driven by unit tests with a mocked MIDIAccess.
 */
export class WebMidiService {
  private access: MIDIAccess | null = null
  private inputs = new Map<string, MIDIInput>()
  private outputs = new Map<string, MIDIOutput>()
  onMessage: ((event: RawMidiEvent) => void) | null = null
  onDevicesChanged: (() => void) | null = null

  get supported(): boolean {
    return typeof navigator !== 'undefined' && typeof navigator.requestMIDIAccess === 'function'
  }

  get hasAccess(): boolean {
    return this.access !== null
  }

  /** Request Web MIDI access; rejects with an Error on permission denial. */
  async requestAccess(): Promise<void> {
    if (!this.supported) throw new Error('Web MIDI API is not supported by this browser')
    const access = await navigator.requestMIDIAccess({ sysex: false })
    this.access = access
    access.onstatechange = () => this.refresh()
    this.refresh()
  }

  /**
   * Re-enumerate ports, attach/detach handlers and open connections. Called on
   * every MIDI statechange so disconnection and reconnection are handled
   * automatically by the browser.
   */
  refresh(): void {
    const access = this.access
    if (!access) return
    const seenInputs = new Set<string>()
    const seenOutputs = new Set<string>()
    access.inputs.forEach((port) => {
      seenInputs.add(port.id)
      const existing = this.inputs.get(port.id)
      if (!existing) {
        this.inputs.set(port.id, port)
        port.onmidimessage = (event: MIDIMessageEvent) => {
          if (!event.data) return
          this.onMessage?.({
            data: new Uint8Array(event.data),
            deviceId: port.id,
            deviceName: port.name ?? 'MIDI Input',
          })
        }
      }
      if (port.state === 'connected' && port.connection !== 'open') {
        port.open().catch(() => undefined)
      }
    })
    // Drop inputs that vanished completely
    for (const [id, port] of this.inputs) {
      if (!seenInputs.has(id)) {
        port.onmidimessage = null
        this.inputs.delete(id)
      }
    }
    access.outputs.forEach((port) => {
      seenOutputs.add(port.id)
      if (!this.outputs.has(port.id)) this.outputs.set(port.id, port)
    })
    for (const [id, port] of this.outputs) {
      if (!seenOutputs.has(id)) {
        this.outputs.delete(id)
      }
    }
    this.onDevicesChanged?.()
  }

  getDevices(): { inputs: MidiDeviceInfo[]; outputs: MidiDeviceInfo[] } {
    const inputs: MidiDeviceInfo[] = []
    const outputs: MidiDeviceInfo[] = []
    if (this.access) {
      this.access.inputs.forEach((port) => inputs.push(infoFromPort(port, 'input')))
      this.access.outputs.forEach((port) => outputs.push(infoFromPort(port, 'output')))
    }
    return { inputs, outputs }
  }

  /** Send raw MIDI bytes to the chosen output, else the GRV6, else the first connected output. */
  send(bytes: number[] | Uint8Array, outputId?: string): boolean {
    const data = Array.from(bytes)
    let port: MIDIOutput | undefined
    if (outputId) port = this.outputs.get(outputId)
    if (!port) {
      for (const p of this.outputs.values()) {
        if (p.state === 'connected' && isGrv6Name(p.name)) {
          port = p
          break
        }
      }
    }
    if (!port) {
      for (const p of this.outputs.values()) {
        if (p.state === 'connected') {
          port = p
          break
        }
      }
    }
    if (!port) return false
    try {
      if (port.state !== 'connected') return false
      port.send(data)
      return true
    } catch {
      return false
    }
  }

  /** Close ports and drop the MIDIAccess reference. */
  dispose(): void {
    for (const port of this.inputs.values()) port.onmidimessage = null
    this.inputs.clear()
    this.outputs.clear()
    if (this.access) this.access.onstatechange = null
    this.access = null
  }
}

/**
 * Simulated DDJ-GRV6 used for hardware integration test mode and for recorded
 * MIDI fixtures. It never pretends to be real hardware: the UI labels it clearly.
 */
export class SimulatedGrv6Device {
  readonly deviceId = 'sim-grv6'
  readonly deviceName = 'DDJ-GRV6 (simulated)'
  sent: Array<{ bytes: number[]; at: number }> = []
  private onMessage: ((event: RawMidiEvent) => void) | null = null
  connected = false

  attach(onMessage: (event: RawMidiEvent) => void): void {
    this.onMessage = onMessage
  }

  connect(): void {
    this.connected = true
  }

  disconnect(): void {
    this.connected = false
  }

  /** Inject raw MIDI bytes as if they came from the controller. */
  inject(bytes: number[]): void {
    if (!this.connected) return
    this.onMessage?.({ data: Uint8Array.from(bytes), deviceId: this.deviceId, deviceName: this.deviceName })
  }

  noteOn(channel: number, note: number, velocity = 0x7f): void {
    this.inject([0x90 | (channel & 0x0f), note & 0x7f, velocity & 0x7f])
  }

  noteOff(channel: number, note: number): void {
    this.inject([0x90 | (channel & 0x0f), note & 0x7f, 0])
  }

  cc(channel: number, controller: number, value: number): void {
    this.inject([0xb0 | (channel & 0x0f), controller & 0x7f, value & 0x7f])
  }

  cc14(channel: number, msb: number, lsb: number, value: number): void {
    const v = Math.max(0, Math.min(16383, Math.round(value)))
    this.cc(channel, msb, (v >> 7) & 0x7f)
    this.cc(channel, lsb, v & 0x7f)
  }

  /** Tap a button: note on then note off. */
  press(channel: number, note: number, holdMs = 30): void {
    this.noteOn(channel, note)
    setTimeout(() => this.noteOff(channel, note), holdMs)
  }

  /** Called by the MIDI service for MIDI-OUT feedback when the simulated device is active. */
  captureOut(bytes: number[]): void {
    this.sent.push({ bytes: [...bytes], at: typeof performance !== 'undefined' ? performance.now() : Date.now() })
    if (this.sent.length > 500) this.sent.splice(0, this.sent.length - 500)
  }
}
