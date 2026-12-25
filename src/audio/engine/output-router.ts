import type { AudioRoutingSettings, HeadphoneMode } from '@/types'
import type { Emitter, EngineEventMap } from './engine-events'

export interface OutputSupport {
  contextSetSinkId: boolean
  mediaElementSetSinkId: boolean
  channelMerger: boolean
}

export function detectOutputSupport(ctx?: AudioContext | null): OutputSupport {
  const contextSetSinkId = !!(ctx && typeof ctx.setSinkId === 'function')
  let mediaElementSetSinkId = false
  try {
    mediaElementSetSinkId = typeof HTMLMediaElement !== 'undefined' && typeof HTMLMediaElement.prototype.setSinkId === 'function'
  } catch {
    mediaElementSetSinkId = false
  }
  return {
    contextSetSinkId,
    mediaElementSetSinkId,
    channelMerger: typeof ChannelMergerNode !== 'undefined',
  }
}

/**
 * Final output routing for master, headphones and booth.
 *
 * Master always goes to the AudioContext destination. Headphones can be:
 *  - "separate": cue stream bridged through an <audio> element with setSinkId()
 *    onto a second output device (requires HTMLMediaElement.setSinkId support)
 *  - "split": master on the left channel, cue on the right channel of the same stereo output
 *  - "off": headphone bus is not routed anywhere
 * Booth is routed to a third device through the same media-element bridge when configured.
 */
export class OutputRouter {
  readonly masterIn: GainNode
  readonly cueIn: GainNode
  readonly boothIn: GainNode
  private streamDest: MediaStreamAudioDestinationNode | null = null
  private boothDest: MediaStreamAudioDestinationNode | null = null
  private headphoneAudio: HTMLAudioElement | null = null
  private boothAudio: HTMLAudioElement | null = null
  private merger: ChannelMergerNode | null = null
  private routing: AudioRoutingSettings | null = null
  private splitActive = false
  private headphoneRouted = false
  private boothRouted = false
  /** Nodes this router connected to its public inputs, so reconfigure only removes its own edges
   *  (other consumers such as the master meter and recorder tap stay attached). */
  private masterEdges: AudioNode[] = []
  private cueEdges: AudioNode[] = []
  private boothEdges: AudioNode[] = []
  support: OutputSupport

  constructor(
    private readonly ctx: AudioContext,
    private readonly emitter: Emitter<EngineEventMap>,
  ) {
    this.masterIn = ctx.createGain()
    this.cueIn = ctx.createGain()
    this.boothIn = ctx.createGain()
    this.masterIn.gain.value = 1
    this.cueIn.gain.value = 1
    this.boothIn.gain.value = 1
    this.support = detectOutputSupport(ctx)
    this.masterIn.connect(ctx.destination)
    this.masterEdges.push(ctx.destination)
  }

  private clearEdges(input: GainNode, edges: AudioNode[]): void {
    for (const node of edges) {
      try {
        input.disconnect(node)
      } catch { /* already gone */ }
    }
    edges.length = 0
  }

  get headphoneMode(): HeadphoneMode {
    return this.routing?.headphoneMode ?? 'off'
  }

  get isHeadphoneRouted(): boolean {
    return this.headphoneRouted
  }

  get isBoothRouted(): boolean {
    return this.boothRouted
  }

  private ensureAudioElement(which: 'headphone' | 'booth'): HTMLAudioElement | null {
    if (typeof document === 'undefined') return null
    let el = which === 'headphone' ? this.headphoneAudio : this.boothAudio
    if (!el) {
      el = document.createElement('audio')
      el.autoplay = false
      el.controls = false
      el.style.display = 'none'
      el.dataset.mataOutput = which
      // Not appended to the DOM on purpose; media elements play without attachment.
      if (which === 'headphone') this.headphoneAudio = el
      else this.boothAudio = el
    }
    return el
  }

  async configure(routing: AudioRoutingSettings): Promise<void> {
    this.routing = routing
    const ctx = this.ctx
    // --- tear down only the connections owned by the router
    this.clearEdges(this.masterIn, this.masterEdges)
    this.clearEdges(this.cueIn, this.cueEdges)
    this.clearEdges(this.boothIn, this.boothEdges)
    if (this.merger) {
      try {
        this.merger.disconnect()
      } catch { /* ignore */ }
      this.merger = null
    }
    this.splitActive = false
    this.headphoneRouted = false
    this.boothRouted = false

    // --- master sink selection (AudioContext.setSinkId where supported)
    if (this.support.contextSetSinkId && typeof ctx.setSinkId === 'function') {
      const sink = routing.masterSinkId && routing.masterSinkId !== 'default' ? routing.masterSinkId : ''
      try {
        if (ctx.sinkId !== sink) await ctx.setSinkId(sink)
      } catch (err) {
        this.emitter.emit('error', { source: 'output', message: `Unable to select master output device: ${String(err)}` })
      }
    }

    // --- master + headphone wiring
    if (routing.headphoneMode === 'split') {
      // Master → left channel, cue → right channel (both mono downmixed by the merger inputs)
      const merger = ctx.createChannelMerger(2)
      this.merger = merger
      this.masterIn.connect(merger, 0, 0)
      this.masterEdges.push(merger)
      this.cueIn.connect(merger, 0, 1)
      this.cueEdges.push(merger)
      merger.connect(ctx.destination)
      this.splitActive = true
      this.headphoneRouted = true
    } else {
      this.masterIn.connect(ctx.destination)
      this.masterEdges.push(ctx.destination)
      if (routing.headphoneMode === 'separate') {
        if (!routing.headphoneSinkId) {
          this.headphoneRouted = false
        } else if (!this.support.mediaElementSetSinkId) {
          this.emitter.emit('error', {
            source: 'output',
            message: 'Separate headphone output needs HTMLMediaElement.setSinkId (Chromium-based desktop browsers). Use split-cue mode or update the browser.',
          })
        } else {
          if (!this.streamDest) this.streamDest = ctx.createMediaStreamDestination()
          const el = this.ensureAudioElement('headphone')
          if (el) {
            if (el.srcObject !== this.streamDest.stream) el.srcObject = this.streamDest.stream
            this.cueIn.connect(this.streamDest)
            this.cueEdges.push(this.streamDest)
            try {
              if (routing.headphoneSinkId !== 'default' && typeof el.setSinkId === 'function') {
                await el.setSinkId(routing.headphoneSinkId)
              }
              this.headphoneRouted = true
            } catch (err) {
              this.emitter.emit('error', { source: 'output', message: `Unable to select headphone device: ${String(err)}` })
            }
          }
        }
      }
    }

    // --- booth output
    if (routing.boothSinkId) {
      if (!this.support.mediaElementSetSinkId) {
        this.emitter.emit('error', { source: 'output', message: 'Booth output requires HTMLMediaElement.setSinkId support.' })
      } else {
        if (!this.boothDest) this.boothDest = ctx.createMediaStreamDestination()
        const el = this.ensureAudioElement('booth')
        if (el) {
          if (el.srcObject !== this.boothDest.stream) el.srcObject = this.boothDest.stream
          this.boothIn.connect(this.boothDest)
          this.boothEdges.push(this.boothDest)
          try {
            if (routing.boothSinkId !== 'default' && typeof el.setSinkId === 'function') {
              await el.setSinkId(routing.boothSinkId)
            }
            this.boothRouted = true
          } catch (err) {
            this.emitter.emit('error', { source: 'output', message: `Unable to select booth device: ${String(err)}` })
          }
        }
      }
    }

    await this.resumeElements()
    this.emitter.emit('output:changed', {
      masterSinkId: routing.masterSinkId,
      headphoneMode: routing.headphoneMode,
      headphoneSinkId: routing.headphoneSinkId,
    })
  }

  /** Play the hidden audio elements (must be called from a user gesture at least once). */
  async resumeElements(): Promise<void> {
    for (const el of [this.headphoneAudio, this.boothAudio]) {
      if (!el || !el.srcObject) continue
      try {
        if (el.paused) await el.play()
      } catch (err) {
        this.emitter.emit('error', { source: 'output', message: `Output stream playback blocked: ${String(err)}` })
      }
    }
  }

  get headphoneElement(): HTMLAudioElement | null {
    return this.headphoneAudio
  }

  get boothElement(): HTMLAudioElement | null {
    return this.boothAudio
  }

  dispose(): void {
    this.clearEdges(this.masterIn, this.masterEdges)
    this.clearEdges(this.cueIn, this.cueEdges)
    this.clearEdges(this.boothIn, this.boothEdges)
    try {
      this.merger?.disconnect()
    } catch { /* ignore */ }
    if (this.headphoneAudio) {
      this.headphoneAudio.pause()
      this.headphoneAudio.srcObject = null
    }
    if (this.boothAudio) {
      this.boothAudio.pause()
      this.boothAudio.srcObject = null
    }
  }
}
