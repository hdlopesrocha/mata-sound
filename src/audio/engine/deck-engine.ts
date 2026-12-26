import type { DeckTelemetry } from '@/types'
import type { Emitter, EngineEventMap, DeckStatusPayload } from './engine-events'

export type JogMode = 'scratch' | 'search' | 'bend'

/**
 * Wrapper around one deck-processor AudioWorkletNode.
 *
 * Thread-safety: every command posted to the audio thread carries a strictly
 * increasing sequence number (`intentSeq`). The worklet stamps each status
 * message with the sequence number of the last command it has processed, so the
 * main thread can tell whether a status reflects the latest transport intent
 * or is a stale reply from before a newer command. Message ordering itself is
 * guaranteed by the AudioWorklet port queue; the sequence only protects the
 * main-thread state mirroring from out-of-date replies.
 */
export class DeckEngine {
  readonly node: AudioWorkletNode
  readonly telemetry: DeckTelemetry
  /** Sequence number of the last command posted to the worklet. */
  intentSeq = 0
  private loadedOnce = false
  private pendingLoad: (() => void) | null = null
  private loadSeq = 0
  private loadTimer: ReturnType<typeof setTimeout> | null = null
  private wasPlaying = false
  /** Target of the most recent seek until the worklet confirms it in a status reply. */
  private pendingSeek: { positionSec: number; seq: number } | null = null

  constructor(
    private readonly ctx: BaseAudioContext,
    readonly id: number,
    private readonly emitter: Emitter<EngineEventMap>,
  ) {
    this.node = new AudioWorkletNode(ctx, 'deck-processor', {
      numberOfInputs: 0,
      numberOfOutputs: 1,
      outputChannelCount: [2],
    })
    this.telemetry = {
      loaded: false,
      positionSec: 0,
      durationSec: 0,
      playing: false,
      tempoRate: 1,
      syncTrimPercent: 0,
      direction: 1,
      loopActive: false,
      loopStartSec: 0,
      loopEndSec: 0,
      rollActive: false,
      rollStartSec: 0,
      rollEndSec: 0,
      slipActive: false,
      scratchActive: false,
      searching: false,
      load: 0,
      statusAtMs: 0,
      peak: 0,
    }
    this.node.port.onmessage = (event) => this.onMessage(event.data)
  }

  /** Post a command with a fresh sequence number. Never blocks. */
  private post(msg: Record<string, unknown>, transfer?: Transferable[]): number {
    const seq = ++this.intentSeq
    const payload = { ...msg, seq }
    if (transfer && transfer.length > 0) this.node.port.postMessage(payload, transfer)
    else this.node.port.postMessage(payload)
    return seq
  }

  private onMessage(msg: Record<string, unknown>): void {
    if (!msg || msg.type !== 'status') return
    const s = msg as unknown as DeckStatusPayload
    const seq = typeof s.seq === 'number' ? s.seq : 0
    const t = this.telemetry
    const prevPlaying = this.wasPlaying

    // Telemetry mirrors the audio thread's actual state. A status that predates a
    // pending seek is stale for position purposes, so keep the seek target until
    // the worklet confirms it.
    if (this.pendingSeek) {
      if (seq >= this.pendingSeek.seq) this.pendingSeek = null
      else {
        t.loaded = true
        t.durationSec = s.durationSec
        t.statusAtMs = typeof performance !== 'undefined' ? performance.now() : Date.now()
        this.emitter.emit('deck:status', { deck: this.id, status: s })
        return
      }
    }

    t.loaded = true
    t.positionSec = s.posSec
    t.durationSec = s.durationSec
    t.playing = s.playing
    t.tempoRate = s.tempoRate
    t.direction = s.direction
    t.loopActive = s.loopActive
    t.loopStartSec = s.loopStartSec
    t.loopEndSec = s.loopEndSec
    t.rollActive = !!s.rollActive
    t.rollStartSec = typeof s.rollStartSec === 'number' ? s.rollStartSec : 0
    t.rollEndSec = typeof s.rollEndSec === 'number' ? s.rollEndSec : 0
    t.slipActive = s.slipActive
    t.scratchActive = s.scratchActive
    t.load = s.load
    t.peak = s.peak
    t.statusAtMs = typeof performance !== 'undefined' ? performance.now() : Date.now()
    this.wasPlaying = s.playing

    if (this.pendingLoad && s.force && seq >= this.loadSeq) {
      const resolve = this.pendingLoad
      this.pendingLoad = null
      if (this.loadTimer) clearTimeout(this.loadTimer)
      this.loadTimer = null
      resolve()
    }

    // Worklet-initiated stop at the end of the track. Only trust it when the
    // status reflects the latest transport command (not a stale pre-pause reply).
    const fresh = seq >= this.intentSeq
    if (prevPlaying && !s.playing && fresh && s.durationSec > 0 && s.posSec >= s.durationSec - 0.03) {
      this.emitter.emit('deck:ended', { deck: this.id })
    }
    this.emitter.emit('deck:status', { deck: this.id, status: s })
  }

  /** Load decoded PCM into the worklet. Ownership of the arrays is transferred. */
  loadPcm(left: Float32Array, right: Float32Array, durationSec: number): Promise<void> {
    return new Promise((resolve) => {
      this.pendingLoad = resolve
      this.pendingSeek = null
      this.loadSeq = this.post({ type: 'load', left, right, durationSec }, [left.buffer, right.buffer])
      this.loadTimer = setTimeout(() => {
        if (this.pendingLoad) {
          this.pendingLoad = null
          resolve()
        }
      }, 1500)
    })
  }

  unload(): void {
    this.post({ type: 'unload' })
    this.pendingSeek = null
    this.telemetry.loaded = false
    this.telemetry.playing = false
    this.telemetry.positionSec = 0
    this.telemetry.durationSec = 0
  }

  setTempo(pitchPercent: number, syncTrimPercent: number, keyLock: boolean, keyShiftSemitones: number): void {
    this.telemetry.syncTrimPercent = syncTrimPercent
    this.post({ type: 'setTempo', pitchPercent, syncTrimPercent, keyLock, keyShift: keyShiftSemitones })
  }

  setSlipMode(enabled: boolean): void {
    this.post({ type: 'setSlipMode', enabled })
  }

  setVinylMode(enabled: boolean): void {
    this.post({ type: 'setVinylMode', enabled })
  }

  setScratchConfig(config: { ticksPerTurn: number; scratchSecondsPerTurn: number; bendRangePercent: number; searchScale: number }): void {
    this.post({ type: 'setScratchConfig', ...config })
  }

  play(): void {
    this.post({ type: 'play' })
  }

  pause(): void {
    this.post({ type: 'pause' })
  }

  seek(posSec: number): void {
    const position = Math.max(0, posSec)
    const seq = this.post({ type: 'jump', posSec: position })
    this.pendingSeek = { positionSec: position, seq }
  }

  slipJump(posSec: number): void {
    this.post({ type: 'slipJump', posSec })
  }

  slipRelease(): void {
    this.post({ type: 'slipRelease' })
  }

  setLoop(enabled: boolean, startSec: number, endSec: number): void {
    this.post({ type: 'setLoop', enabled, startSec, endSec })
  }

  slipLoopStart(startSec: number, endSec: number): void {
    this.post({ type: 'slipLoopStart', startSec, endSec })
  }

  slipLoopEnd(): void {
    this.post({ type: 'slipLoopEnd' })
  }

  setCensor(active: boolean): void {
    this.post({ type: 'censor', active })
  }

  touch(active: boolean, shift: boolean): void {
    this.post({ type: 'touch', active, shift })
  }

  platterDelta(delta: number, mode: JogMode): void {
    if (delta !== 0) this.post({ type: 'platterDelta', delta, mode })
  }

  wheelDelta(delta: number, mode: JogMode): void {
    if (delta !== 0) this.post({ type: 'wheelDelta', delta, mode })
  }

  requestStatus(): void {
    this.post({ type: 'status' })
  }

  /**
   * Interpolated playhead position for smooth rendering and for reading the
   * exact logical position when storing cue points. Right after a seek command
   * the seek target is returned until the worklet confirms it.
   */
  currentPositionSec(): number {
    const t = this.telemetry
    if (!t.loaded) return 0
    if (this.pendingSeek) {
      return Math.max(0, Math.min(t.durationSec || Number.MAX_SAFE_INTEGER, this.pendingSeek.positionSec))
    }
    if (!t.playing || t.scratchActive) return t.positionSec
    const now = typeof performance !== 'undefined' ? performance.now() : Date.now()
    const dt = Math.min(0.25, Math.max(0, (now - t.statusAtMs) / 1000))
    let pos = t.positionSec + dt * t.tempoRate * t.direction
    if (t.rollActive && t.rollEndSec - t.rollStartSec >= 0.001) {
      const len = t.rollEndSec - t.rollStartSec
      const x = pos - t.rollStartSec
      pos = t.rollStartSec + ((x % len) + len) % len
    } else if (t.loopActive && t.loopEndSec - t.loopStartSec >= 0.001) {
      const len = t.loopEndSec - t.loopStartSec
      if (pos >= t.loopEndSec && t.positionSec < t.loopEndSec) {
        pos = t.loopStartSec + ((pos - t.loopEndSec) % len)
      }
    }
    return Math.max(0, Math.min(t.durationSec, pos))
  }

  get isLoaded(): boolean {
    return this.loadedOnce && this.telemetry.loaded
  }

  markLoaded(): void {
    this.loadedOnce = true
  }

  dispose(): void {
    if (this.loadTimer) clearTimeout(this.loadTimer)
    this.node.port.onmessage = null
    this.node.disconnect()
  }

  get context(): BaseAudioContext {
    return this.ctx
  }
}
