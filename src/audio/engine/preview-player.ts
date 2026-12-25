/**
 * Library preview player. Routes the pre-listen signal into the cue (headphone)
 * bus only — it never reaches the master output.
 */
export class PreviewPlayer {
  readonly output: GainNode
  private source: AudioBufferSourceNode | null = null
  private token = 0
  private state = false
  onchange: ((playing: boolean) => void) | null = null

  constructor(
    private readonly ctx: BaseAudioContext,
    destination: AudioNode,
  ) {
    this.output = ctx.createGain()
    this.output.gain.value = 0.8
    this.output.connect(destination)
  }

  get playing(): boolean {
    return this.state
  }

  private setPlaying(v: boolean): void {
    if (this.state !== v) {
      this.state = v
      this.onchange?.(v)
    }
  }

  /** Decode and start previewing from `startSec`; resolves false when decoding fails. */
  async play(data: ArrayBuffer, startSec = 0): Promise<boolean> {
    this.stop()
    const myToken = ++this.token
    try {
      const buffer = await this.ctx.decodeAudioData(data.slice(0))
      if (myToken !== this.token) return false
      const src = this.ctx.createBufferSource()
      src.buffer = buffer
      src.connect(this.output)
      src.onended = () => {
        if (this.source === src) {
          this.source = null
          this.setPlaying(false)
        }
      }
      src.start(0, Math.max(0, Math.min(buffer.duration - 0.01, startSec)))
      this.source = src
      this.setPlaying(true)
      return true
    } catch {
      return false
    }
  }

  stop(): void {
    this.token++
    if (this.source) {
      try {
        this.source.onended = null
        this.source.stop()
      } catch { /* ignore */ }
      this.source.disconnect()
      this.source = null
    }
    this.setPlaying(false)
  }

  dispose(): void {
    this.stop()
    this.output.disconnect()
  }
}
