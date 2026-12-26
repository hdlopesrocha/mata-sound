/** Minimal typed event emitter used to decouple the audio engine from Pinia stores. */
export class Emitter<Events extends object> {
  private listeners = new Map<keyof Events, Set<(payload: never) => void>>()

  on<K extends keyof Events>(event: K, listener: (payload: Events[K]) => void): () => void {
    let set = this.listeners.get(event)
    if (!set) {
      set = new Set()
      this.listeners.set(event, set)
    }
    set.add(listener as (payload: never) => void)
    return () => this.off(event, listener)
  }

  off<K extends keyof Events>(event: K, listener: (payload: Events[K]) => void): void {
    this.listeners.get(event)?.delete(listener as (payload: never) => void)
  }

  emit<K extends keyof Events>(event: K, payload: Events[K]): void {
    const set = this.listeners.get(event)
    if (!set) return
    for (const listener of set) {
      try {
        ;(listener as (p: Events[K]) => void)(payload)
      } catch (err) {
        console.error('[engine] listener error', event, err)
      }
    }
  }

  clear(): void {
    this.listeners.clear()
  }
}

export interface DeckStatusPayload {
  posSec: number
  durationSec: number
  playing: boolean
  force: boolean
  /** Sequence number of the last worklet command reflected in this status. */
  seq: number
  tempoRate: number
  direction: 1 | -1
  loopActive: boolean
  loopStartSec: number
  loopEndSec: number
  rollActive: boolean
  rollStartSec?: number
  rollEndSec?: number
  slipActive: boolean
  scratchActive: boolean
  platterTouched: boolean
  peak: number
  load: number
  bendRate: number
  at: number
}

export interface EngineEventMap {
  'deck:status': { deck: number; status: DeckStatusPayload }
  'deck:ended': { deck: number }
  'groove:meters': { deck: number; layers: number[]; outPeak: number }
  'groove:capture': { deck: number; state: { active: boolean; hasData: boolean; bars: number; progress: number; error?: string } }
  'groove:capture-buffer': {
    deck: number
    left: Float32Array
    right: Float32Array
    sampleRate: number
    bars: number
    beats: number
    captureBeatSec: number
  }
  'recorder:started': { sampleRate: number }
  'recorder:paused': Record<string, never>
  'recorder:resumed': Record<string, never>
  'recorder:chunk': { frames: number; durationSec: number }
  'recorder:stopped': { durationSec: number; blob: Blob; fileName: string }
  'limiter:status': { reductionDb: number }
  'context:state': { state: AudioContextState }
  'context:interrupted': { reason: string }
  'output:changed': { masterSinkId: string; headphoneMode: string; headphoneSinkId: string }
  'error': { source: string; message: string }
}
