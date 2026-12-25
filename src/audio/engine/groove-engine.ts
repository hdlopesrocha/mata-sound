import type { Emitter, EngineEventMap } from './engine-events'

export interface GrooveLayerParams {
  enabled?: boolean
  gain?: number
  effect?: string
  param?: number
  wet?: number
  beats?: number
}

/** Wrapper around the per-deck groove-processor AudioWorkletNode. */
export class GrooveEngine {
  readonly node: AudioWorkletNode

  constructor(
    ctx: BaseAudioContext,
    private readonly deck: number,
    private readonly emitter: Emitter<EngineEventMap>,
  ) {
    this.node = new AudioWorkletNode(ctx, 'groove-processor', {
      numberOfInputs: 1,
      numberOfOutputs: 1,
      outputChannelCount: [2],
      channelCount: 2,
      channelCountMode: 'explicit',
    })
    this.node.port.onmessage = (event) => {
      const msg = event.data as Record<string, unknown>
      if (!msg) return
      if (msg.type === 'meters') {
        this.emitter.emit('groove:meters', {
          deck: this.deck,
          layers: (msg.layers as number[]) ?? [0, 0, 0, 0],
          outPeak: Number(msg.outPeak) || 0,
        })
      } else if (msg.type === 'capture') {
        this.emitter.emit('groove:capture', {
          deck: this.deck,
          state: {
            active: !!msg.active,
            hasData: !!msg.hasData,
            bars: Number(msg.bars) || 2,
            progress: Number(msg.progress) || 0,
            error: typeof msg.error === 'string' ? msg.error : undefined,
          },
        })
      }
    }
  }

  setTempo(beatSec: number): void {
    this.node.port.postMessage({ type: 'tempo', beatSec })
  }

  setLayer(index: number, params: GrooveLayerParams): void {
    this.node.port.postMessage({ type: 'layer', index, ...params })
  }

  hwRoll(active: boolean, lenSec: number): void {
    this.node.port.postMessage({ type: 'hwRoll', active, lenSec })
  }

  hwTrans(active: boolean, lenSec: number): void {
    this.node.port.postMessage({ type: 'hwTrans', active, lenSec })
  }

  hwRelease(active: boolean, mode: number): void {
    this.node.port.postMessage({ type: 'hwRelease', active, mode })
  }

  capture(bars: number): void {
    this.node.port.postMessage({ type: 'capture', bars })
  }

  captureBars(bars: number): void {
    this.node.port.postMessage({ type: 'captureBars', bars })
  }

  reset(): void {
    this.node.port.postMessage({ type: 'reset' })
  }

  dispose(): void {
    this.node.port.onmessage = null
    this.node.disconnect()
  }
}
