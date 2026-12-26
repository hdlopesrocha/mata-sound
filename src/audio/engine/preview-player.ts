/**
 * Library preview player. Routes the pre-listen signal into the cue (headphone)
 * bus only — it never reaches the master output.
 *
 * Supports play/switch, pause, resume, stop and read-only progress telemetry
 * (polled by the UI); no audio-thread allocations or reactivity are involved.
 */
export class PreviewPlayer {
  readonly output: GainNode
  private source: AudioBufferSourceNode | null = null
  private buffer: AudioBuffer | null = null
  private token = 0
  private activeState = false
  private playingState = false
  private offsetSec = 0
  private startedAtCtxTime = 0
  /** Called when the active (loaded preview) state changes — true on start, false on stop/end. */
  onchange: ((active: boolean) => void) | null = null

  constructor(
    private readonly ctx: BaseAudioContext,
    destination: AudioNode,
  ) {
    this.output = ctx.createGain()
    this.output.gain.value = 0.8
    this.output.connect(destination)
  }

  /** True while a preview track is loaded (playing or paused). */
  get active(): boolean {
    return this.activeState
  }

  /** True while audio is actually advancing. */
  get playing(): boolean {
    return this.playingState
  }

  get paused(): boolean {
    return this.activeState && !this.playingState
  }

  get duration(): number {
    return this.buffer?.duration ?? 0
  }

  /** Current playback position in seconds (0 when inactive). */
  get currentTime(): number {
    if (!this.activeState || !this.buffer) return 0
    const dur = this.buffer.duration
    if (!this.playingState) return Math.min(dur, Math.max(0, this.offsetSec))
    const t = this.offsetSec + Math.max(0, this.ctx.currentTime - this.startedAtCtxTime)
    return Math.min(dur, Math.max(0, t))
  }

  get progress(): number {
    const dur = this.duration
    return dur > 0 ? Math.max(0, Math.min(1, this.currentTime / dur)) : 0
  }

  private stopSource(): void {
    if (!this.source) return
    const src = this.source
    this.source = null
    src.onended = null
    try {
      src.stop()
    } catch { /* already ended */ }
    try {
      src.disconnect()
    } catch { /* ignore */ }
  }

  private startSource(offset: number): void {
    if (!this.buffer) return
    const dur = this.buffer.duration
    const startAt = Math.max(0, Math.min(Math.max(0, dur - 0.01), offset))
    const src = this.ctx.createBufferSource()
    src.buffer = this.buffer
    src.connect(this.output)
    src.onended = () => {
      if (this.source !== src) return
      this.source = null
      this.playingState = false
      this.activeState = false
      this.offsetSec = 0
      this.startedAtCtxTime = 0
      this.onchange?.(false)
    }
    src.start(0, startAt)
    this.source = src
    this.offsetSec = startAt
    this.startedAtCtxTime = this.ctx.currentTime
    this.playingState = true
  }

  /** Decode and start previewing from `startSec`; resolves false when decoding fails. */
  async play(data: ArrayBuffer, startSec = 0): Promise<boolean> {
    const myToken = ++this.token
    const wasActive = this.activeState
    this.stopSource()
    this.activeState = false
    this.playingState = false
    this.buffer = null
    this.offsetSec = 0
    if (wasActive) this.onchange?.(false)
    try {
      const buffer = await this.ctx.decodeAudioData(data.slice(0))
      if (myToken !== this.token) return false
      this.buffer = buffer
      this.activeState = true
      this.startSource(startSec)
      this.onchange?.(true)
      return true
    } catch {
      return false
    }
  }

  /** Pause playback keeping the decoded preview and position for resume. */
  pause(): boolean {
    if (!this.activeState || !this.playingState || !this.buffer) return false
    this.offsetSec = this.currentTime
    this.stopSource()
    this.playingState = false
    return true
  }

  /** Resume a paused preview from its stored position. */
  resume(): boolean {
    if (!this.activeState || this.playingState || !this.buffer) return false
    if (this.offsetSec >= this.duration - 0.01) this.offsetSec = 0
    this.startSource(this.offsetSec)
    return true
  }

  stop(): void {
    this.token++
    const wasActive = this.activeState
    this.stopSource()
    this.buffer = null
    this.activeState = false
    this.playingState = false
    this.offsetSec = 0
    this.startedAtCtxTime = 0
    if (wasActive) this.onchange?.(false)
  }

  dispose(): void {
    this.stop()
    this.output.disconnect()
  }
}
