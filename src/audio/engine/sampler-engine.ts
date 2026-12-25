/** Simple 8-slot one-shot sampler routed into the mixer sum (and Beat FX sampler route). */
export interface SamplerSlotRuntime {
  index: number
  name: string
  buffer: AudioBuffer | null
  gain: GainNode
  level: number
  source: AudioBufferSourceNode | null
}

export class SamplerEngine {
  readonly output: GainNode
  readonly slots: SamplerSlotRuntime[] = []

  constructor(
    private readonly ctx: BaseAudioContext,
    destination: AudioNode,
    slotCount = 8,
  ) {
    this.output = ctx.createGain()
    this.output.gain.value = 1
    this.output.connect(destination)
    for (let i = 0; i < slotCount; i++) {
      const gain = ctx.createGain()
      gain.gain.value = 0.9
      gain.connect(this.output)
      this.slots.push({ index: i, name: '', buffer: null, gain, level: 0.9, source: null })
    }
  }

  async loadSlot(index: number, data: ArrayBuffer, name: string): Promise<boolean> {
    const slot = this.slots[index]
    if (!slot) return false
    try {
      const buffer = await this.ctx.decodeAudioData(data.slice(0))
      slot.buffer = buffer
      slot.name = name
      return true
    } catch {
      return false
    }
  }

  clearSlot(index: number): void {
    const slot = this.slots[index]
    if (!slot) return
    this.stop(index)
    slot.buffer = null
    slot.name = ''
  }

  setLevel(index: number, level: number): void {
    const slot = this.slots[index]
    if (!slot) return
    slot.level = Math.max(0, Math.min(1.5, level))
    slot.gain.gain.setTargetAtTime(slot.level, this.ctx.currentTime, 0.01)
  }

  trigger(index: number, velocity = 1): boolean {
    const slot = this.slots[index]
    if (!slot || !slot.buffer) return false
    this.stop(index)
    const src = this.ctx.createBufferSource()
    src.buffer = slot.buffer
    src.connect(slot.gain)
    const v = Math.max(0.1, Math.min(1, velocity))
    src.start()
    src.onended = () => {
      if (slot.source === src) slot.source = null
    }
    slot.source = src
    // velocity: temporarily scale the slot gain around its configured level
    slot.gain.gain.cancelScheduledValues(this.ctx.currentTime)
    slot.gain.gain.setValueAtTime(slot.level * v, this.ctx.currentTime)
    return true
  }

  stop(index: number): void {
    const slot = this.slots[index]
    if (!slot || !slot.source) return
    try {
      slot.source.stop()
    } catch { /* already stopped */ }
    slot.source = null
  }

  stopAll(): void {
    for (const slot of this.slots) {
      if (slot.source) {
        try {
          slot.source.stop()
        } catch { /* ignore */ }
        slot.source = null
      }
    }
  }

  dispose(): void {
    this.stopAll()
    this.output.disconnect()
  }
}
