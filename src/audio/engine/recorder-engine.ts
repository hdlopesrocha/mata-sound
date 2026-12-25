import { encodeWavFromPcm16 } from '@/audio/recording/wav'
import type { Emitter, EngineEventMap } from './engine-events'

/**
 * Master-output recorder. The worklet captures the real master signal into
 * 16-bit PCM chunks; chunks are accumulated here and exported as WAV on stop.
 */
export class RecorderEngine {
  readonly node: AudioWorkletNode
  private chunks: Int16Array[] = []
  private totalFrames = 0
  private state: 'idle' | 'recording' | 'paused' = 'idle'
  private sampleRate = 48000
  lastBlob: Blob | null = null
  lastFileName: string | null = null

  constructor(
    private readonly ctx: BaseAudioContext,
    private readonly emitter: Emitter<EngineEventMap>,
  ) {
    this.node = new AudioWorkletNode(ctx, 'recorder-processor', {
      numberOfInputs: 1,
      numberOfOutputs: 1,
      outputChannelCount: [2],
      channelCount: 2,
      channelCountMode: 'explicit',
    })
    this.node.port.onmessage = (event) => this.onMessage(event.data)
  }

  get status(): 'idle' | 'recording' | 'paused' {
    return this.state
  }

  get durationSec(): number {
    return this.totalFrames / this.sampleRate
  }

  get recordedFrames(): number {
    return this.totalFrames
  }

  get hasRecording(): boolean {
    return this.chunks.length > 0 && this.totalFrames > 0
  }

  private onMessage(msg: Record<string, unknown>): void {
    if (!msg) return
    if (msg.type === 'started') {
      this.sampleRate = Number(msg.sampleRate) || this.ctx.sampleRate
      this.emitter.emit('recorder:started', { sampleRate: this.sampleRate })
    } else if (msg.type === 'paused') {
      this.emitter.emit('recorder:paused', {})
    } else if (msg.type === 'resumed') {
      this.emitter.emit('recorder:resumed', {})
    } else if (msg.type === 'chunk') {
      const pcm = new Int16Array(msg.pcm as ArrayBuffer)
      this.chunks.push(pcm)
      this.totalFrames += Number(msg.frames) || 0
      this.emitter.emit('recorder:chunk', { frames: Number(msg.frames) || 0, durationSec: this.durationSec })
    } else if (msg.type === 'stopped') {
      const wav = encodeWavFromPcm16(this.chunks, this.sampleRate, 2)
      const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)
      const fileName = `mata-sound-recording-${stamp}.wav`
      this.lastBlob = new Blob([wav], { type: 'audio/wav' })
      this.lastFileName = fileName
      this.state = 'idle'
      this.emitter.emit('recorder:stopped', { durationSec: this.durationSec, blob: this.lastBlob, fileName })
      this.chunks = []
    }
  }

  start(): void {
    this.chunks = []
    this.totalFrames = 0
    this.sampleRate = this.ctx.sampleRate
    this.state = 'recording'
    this.node.port.postMessage({ type: 'start' })
  }

  pause(): void {
    if (this.state !== 'recording') return
    this.state = 'paused'
    this.node.port.postMessage({ type: 'pause' })
  }

  resume(): void {
    if (this.state !== 'paused') return
    this.state = 'recording'
    this.node.port.postMessage({ type: 'resume' })
  }

  stop(): void {
    if (this.state === 'idle') return
    this.node.port.postMessage({ type: 'stop' })
  }

  dispose(): void {
    this.node.port.onmessage = null
    this.node.disconnect()
  }
}
