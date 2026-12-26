export interface FxConfig {
  effect: string
  active: boolean
  beatSec: number
  level: number
  wet: number
  depth: number
  time: number
  feedback: number
  /** SC FX only: bipolar knob value (-1..1) */
  value?: number
  /** SC FX only: section enabled */
  enabled?: boolean
  /** Beat FX Release FX: false stops feeding the input into the effect while the tail rings out. */
  feed?: boolean
}

/** Wrapper around one fx-processor AudioWorkletNode (Beat FX, Pad FX or SC FX). */
export class FxUnit {
  readonly node: AudioWorkletNode
  private config: FxConfig

  constructor(ctx: BaseAudioContext, initial?: Partial<FxConfig>) {
    this.node = new AudioWorkletNode(ctx, 'fx-processor', {
      numberOfInputs: 1,
      numberOfOutputs: 1,
      outputChannelCount: [2],
      channelCount: 2,
      channelCountMode: 'explicit',
    })
    this.config = {
      effect: 'none',
      active: false,
      beatSec: 0.5,
      level: 0.5,
      wet: 0.6,
      depth: 0.5,
      time: 0.5,
      feedback: 0.5,
      feed: true,
      ...initial,
    }
    this.node.port.postMessage({ type: 'set', ...this.config })
  }

  get current(): FxConfig {
    return this.config
  }

  set(partial: Partial<FxConfig>): void {
    let changed = false
    for (const key of Object.keys(partial) as Array<keyof FxConfig>) {
      if (partial[key] !== undefined && this.config[key] !== partial[key]) {
        ;(this.config as unknown as Record<string, unknown>)[key] = partial[key]
        changed = true
      }
    }
    if (changed) this.node.port.postMessage({ type: 'set', ...partial })
  }

  reset(): void {
    this.config.active = false
    this.node.port.postMessage({ type: 'reset' })
  }

  /** Clear delay/reverb/filter/roll buffers while keeping the configured active state. */
  resetState(): void {
    this.node.port.postMessage({ type: 'resetState' })
  }

  dispose(): void {
    this.node.disconnect()
  }
}
