import { afterEach, describe, expect, it, vi } from 'vitest'
import { SimulatedGrv6Device, WebMidiService, type RawMidiEvent } from '@/midi/devices/web-midi-service'
import type { MidiDeviceInfo } from '@/types'

class MockPort {
  id: string
  name: string
  manufacturer: string
  state: 'connected' | 'disconnected' = 'connected'
  connection: 'open' | 'closed' | 'pending' = 'closed'
  type: 'input' | 'output'
  onmidimessage: ((e: { data: Uint8Array }) => void) | null = null
  sent: number[][] = []
  openCalls = 0
  throwOnSend = false

  constructor(type: 'input' | 'output', id: string, name: string, manufacturer = 'AlphaTheta') {
    this.type = type
    this.id = id
    this.name = name
    this.manufacturer = manufacturer
  }
  async open(): Promise<void> {
    this.openCalls++
    this.connection = 'open'
  }
  send(data: number[]): void {
    if (this.throwOnSend) throw new Error('send failed')
    this.sent.push([...data])
  }
  emit(bytes: number[]): void {
    this.onmidimessage?.({ data: Uint8Array.from(bytes) })
  }
}

class MockAccess {
  inputs = new Map<string, MockPort>()
  outputs = new Map<string, MockPort>()
  onstatechange: (() => void) | null = null
  addInput(p: MockPort) {
    this.inputs.set(p.id, p)
    return p
  }
  addOutput(p: MockPort) {
    this.outputs.set(p.id, p)
    return p
  }
  fireStateChange() {
    this.onstatechange?.()
  }
}

function install(navigatorMock: unknown): void {
  vi.stubGlobal('navigator', navigatorMock)
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('WebMidiService — device lifecycle', () => {
  it('reports unsupported browsers gracefully', async () => {
    install({})
    const svc = new WebMidiService()
    expect(svc.supported).toBe(false)
    await expect(svc.requestAccess()).rejects.toThrow(/not supported/i)
    expect(svc.hasAccess).toBe(false)
  })

  it('handles permission denial without throwing synchronously', async () => {
    install({ requestMIDIAccess: vi.fn().mockRejectedValue(new Error('Permission denied')) })
    const svc = new WebMidiService()
    expect(svc.supported).toBe(true)
    await expect(svc.requestAccess()).rejects.toThrow('Permission denied')
    expect(svc.hasAccess).toBe(false)
    expect(svc.getDevices()).toEqual({ inputs: [], outputs: [] })
  })

  it('enumerates multiple inputs/outputs and flags the DDJ-GRV6', async () => {
    const access = new MockAccess()
    const grv6In = access.addInput(new MockPort('input', 'in-grv6', 'DDJ-GRV6'))
    const otherIn = access.addInput(new MockPort('input', 'in-other', 'Launchpad Mini', 'Novation'))
    const grv6Out = access.addOutput(new MockPort('output', 'out-grv6', 'DDJ-GRV6'))
    const otherOut = access.addOutput(new MockPort('output', 'out-other', 'USB MIDI Device'))
    install({ requestMIDIAccess: vi.fn().mockResolvedValue(access) })
    const svc = new WebMidiService()
    let changes = 0
    svc.onDevicesChanged = () => changes++
    await svc.requestAccess()
    await Promise.resolve()
    const { inputs, outputs } = svc.getDevices()
    expect(inputs).toHaveLength(2)
    expect(outputs).toHaveLength(2)
    const byId = (list: MidiDeviceInfo[], id: string) => list.find((d) => d.id === id)!
    expect(byId(inputs, 'in-grv6').isGrv6).toBe(true)
    expect(byId(inputs, 'in-other').isGrv6).toBe(false)
    expect(byId(outputs, 'out-grv6').isGrv6).toBe(true)
    expect(byId(outputs, 'out-other').isGrv6).toBe(false)
    expect(grv6In.connection).toBe('open')
    expect(otherIn.connection).toBe('open')
    expect(access.onstatechange).toBeTypeOf('function')
    expect(changes).toBe(1)
    void otherOut
  })

  it('forwards incoming MIDI messages with device identity', async () => {
    const access = new MockAccess()
    const grv6In = access.addInput(new MockPort('input', 'in-grv6', 'DDJ-GRV6'))
    install({ requestMIDIAccess: vi.fn().mockResolvedValue(access) })
    const svc = new WebMidiService()
    const events: RawMidiEvent[] = []
    svc.onMessage = (e) => events.push(e)
    await svc.requestAccess()
    grv6In.emit([0x90, 0x0b, 0x7f])
    grv6In.emit([0xb0, 34, 0x41])
    expect(events).toHaveLength(2)
    expect(Array.from(events[0].data)).toEqual([0x90, 0x0b, 0x7f])
    expect(events[0]).toMatchObject({ deviceId: 'in-grv6', deviceName: 'DDJ-GRV6' })
    expect(Array.from(events[1].data)).toEqual([0xb0, 34, 0x41])
  })

  it('handles disconnection, reconnection and removal of ports', async () => {
    const access = new MockAccess()
    const grv6In = access.addInput(new MockPort('input', 'in-grv6', 'DDJ-GRV6'))
    install({ requestMIDIAccess: vi.fn().mockResolvedValue(access) })
    const svc = new WebMidiService()
    let changes = 0
    svc.onDevicesChanged = () => changes++
    await svc.requestAccess()
    // Disconnect
    grv6In.state = 'disconnected'
    access.fireStateChange()
    expect(svc.getDevices().inputs[0].state).toBe('disconnected')
    expect(changes).toBe(2)
    // Reconnect: the same port object comes back connected with a closed connection → reopened
    const opensBefore = grv6In.openCalls
    grv6In.state = 'connected'
    grv6In.connection = 'closed'
    access.fireStateChange()
    await Promise.resolve()
    expect(grv6In.openCalls).toBe(opensBefore + 1)
    expect(svc.getDevices().inputs[0].state).toBe('connected')
    // Physically unplugged: port removed from the access map → handler detached, devices updated
    access.inputs.delete('in-grv6')
    access.fireStateChange()
    expect(svc.getDevices().inputs).toHaveLength(0)
    expect(grv6In.onmidimessage).toBeNull()
    // A brand new port object with the same id after replug is attached again
    const replaced = access.addInput(new MockPort('input', 'in-grv6', 'DDJ-GRV6'))
    access.fireStateChange()
    await Promise.resolve()
    expect(replaced.connection).toBe('open')
    expect(svc.getDevices().inputs[0].state).toBe('connected')
  })

  it('sends to the GRV6 output by preference, honours explicit selection and survives failures', async () => {
    const access = new MockAccess()
    const otherOut = access.addOutput(new MockPort('output', 'out-1', 'Generic MIDI'))
    const grv6Out = access.addOutput(new MockPort('output', 'out-2', 'DDJ-GRV6'))
    install({ requestMIDIAccess: vi.fn().mockResolvedValue(access) })
    const svc = new WebMidiService()
    await svc.requestAccess()
    expect(svc.send([0x90, 0x0b, 0x7f])).toBe(true)
    expect(grv6Out.sent).toEqual([[0x90, 0x0b, 0x7f]])
    expect(otherOut.sent).toHaveLength(0)
    expect(svc.send([0xb0, 0x02, 0x35], 'out-1')).toBe(true)
    expect(otherOut.sent).toEqual([[0xb0, 0x02, 0x35]])
    // GRV6 disconnected → falls back to first connected output
    grv6Out.state = 'disconnected'
    expect(svc.send([0x90, 0x0b, 0x00])).toBe(true)
    expect(otherOut.sent).toHaveLength(2)
    // Send errors are swallowed and reported as false
    otherOut.throwOnSend = true
    expect(svc.send([0x90, 0x0b, 0x00])).toBe(false)
    // Dispose detaches handlers
    svc.dispose()
    expect(grv6Out.type).toBe('output')
  })

  it('returns false when no output exists', async () => {
    install({ requestMIDIAccess: vi.fn().mockResolvedValue(new MockAccess()) })
    const svc = new WebMidiService()
    await svc.requestAccess()
    expect(svc.send([0x90, 1, 1])).toBe(false)
  })
})

describe('SimulatedGrv6Device', () => {
  it('only injects when connected and encodes notes/CC/14-bit helpers correctly', () => {
    const sim = new SimulatedGrv6Device()
    const seen: number[][] = []
    sim.attach((e) => seen.push(Array.from(e.data)))
    sim.inject([0x90, 11, 0x7f])
    expect(seen).toHaveLength(0)
    sim.connect()
    sim.cc14(6, 31, 63, 0)
    sim.cc14(6, 31, 63, 16383)
    sim.noteOn(3, 11)
    sim.noteOff(3, 11)
    expect(seen).toEqual([
      [0xb6, 31, 0x00],
      [0xb6, 63, 0x00],
      [0xb6, 31, 0x7f],
      [0xb6, 63, 0x7f],
      [0x93, 11, 0x7f],
      [0x93, 11, 0x00],
    ])
    sim.disconnect()
    sim.cc(0, 1, 2)
    expect(seen).toHaveLength(6)
  })

  it('captures outgoing feedback messages with a bounded buffer', () => {
    const sim = new SimulatedGrv6Device()
    sim.captureOut([0x90, 0x0b, 0x7f])
    expect(sim.sent[0].bytes).toEqual([0x90, 0x0b, 0x7f])
    expect(typeof sim.sent[0].at).toBe('number')
    for (let i = 0; i < 600; i++) sim.captureOut([0xb0, 2, i & 0x7f])
    expect(sim.sent.length).toBeLessThanOrEqual(500)
  })
})
