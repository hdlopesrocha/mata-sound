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
  /** Read-only mirror of the worklet's DRUM SWAP loop-slot state (for UI/debug tests). */
  readonly drumSwapState = {
    active: -1,
    loaded: [false, false, false, false],
    captureActive: false,
  }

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
      if (msg.type === 'slotState') {
        const active = Number(msg.active)
        this.drumSwapState.active = Number.isFinite(active) ? active : -1
        this.drumSwapState.loaded = ((msg.loaded as boolean[]) ?? []).slice(0, 4)
        this.drumSwapState.captureActive = !!msg.captureActive
        return
      }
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
      } else if (msg.type === 'captureBuffer') {
        const left = msg.left as Float32Array
        const right = msg.right as Float32Array
        if (left && right && left.length > 0) {
          this.emitter.emit('groove:capture-buffer', {
            deck: this.deck,
            left,
            right,
            sampleRate: Number(msg.sampleRate) || 48000,
            bars: Number(msg.bars) || 2,
            beats: Number(msg.beats) || 8,
            captureBeatSec: Number(msg.captureBeatSec) || 0.5,
          })
        }
      }
    }
  }

  setTempo(beatSec: number): void {
    this.node.port.postMessage({ type: 'tempo', beatSec })
  }

  setTransport(playing: boolean): void {
    this.node.port.postMessage({ type: 'transport', playing })
  }

  /** Load a reusable captured drum loop into one of the four DRUM SWAP slots. */
  loadDrumLoop(
    index: number,
    data: { left: Float32Array; right: Float32Array; beats: number; captureBeatSec: number },
  ): void {
    this.node.port.postMessage({
      type: 'loadDrumLoop',
      index,
      left: data.left,
      right: data.right,
      beats: data.beats,
      captureBeatSec: data.captureBeatSec,
    })
  }

  clearDrumLoop(index: number): void {
    this.node.port.postMessage({ type: 'clearDrumLoop', index })
  }

  /** Engage / disengage a replacement loop slot; `phase` (0..1) aligns playback to the deck beat grid. */
  setDrumSwap(index: number, active: boolean, phase = 0): void {
    this.node.port.postMessage({ type: 'drumSwap', index, active, phase })
  }

  syncDrumPhase(phase: number): void {
    this.node.port.postMessage({ type: 'syncDrumPhase', phase })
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

  capture(bars: number, offsetSec = 0): void {
    this.node.port.postMessage({ type: 'capture', bars, offsetSec })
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
