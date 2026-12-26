import type { AudioDiagnostics, AudioRoutingSettings, DeckTelemetry } from '@/types'
import { Emitter, type EngineEventMap } from './engine-events'
import { DeckEngine } from './deck-engine'
import { GrooveEngine } from './groove-engine'
import { FxUnit } from './fx-engine'
import { RecorderEngine } from './recorder-engine'
import { detectOutputSupport, OutputRouter, type OutputSupport } from './output-router'
import { SamplerEngine } from './sampler-engine'
import { PreviewPlayer } from './preview-player'
import { MixerGraph, type MixerMeters } from './mixer-graph'
import { VisualAnalysisMeter, type VisualAnalysisFrame } from '../analysis/visual-analysis'
import { WORKLET_URLS } from '../worklets/worklet-urls'

export interface EngineVisualAnalysis {
  channels: VisualAnalysisFrame[]
  master: VisualAnalysisFrame
}

const emptyVisualFrame = (): VisualAnalysisFrame => ({
  bass: 0, mid: 0, high: 0, level: 0, rms: 0, peak: 0, transient: 0, beatEnvelope: 0,
})

export interface EngineBuildOptions {
  latencyHint?: AudioContextLatencyCategory | number
  sampleRate?: number
}

export interface EngineMeterSnapshot {
  channels: MixerMeters['channels']
  master: MixerMeters['master']
  headphones: MixerMeters['headphones']
  booth: MixerMeters['booth']
  channelMidiPeaks: number[]
  deckPeaks: number[]
  grooveLayers: number[][]
  limiterReductionDb: number
}

const emptyTelemetry = (): DeckTelemetry => ({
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
})

/**
 * The audio engine owns the AudioContext, worklets and the full signal graph.
 * It is deliberately free of any Vue reactivity: the UI polls telemetry and
 * plain meter snapshots from its own render loop.
 */
export class AudioEngine {
  readonly events = new Emitter<EngineEventMap>()
  ctx: AudioContext | null = null
  initialized = false
  private building: Promise<void> | null = null

  decks: DeckEngine[] = []
  grooves: GrooveEngine[] = []
  padFx: FxUnit[] = []
  beatFx: FxUnit | null = null
  scFx: FxUnit[] = []
  sampler: SamplerEngine | null = null
  preview: PreviewPlayer | null = null
  recorder: RecorderEngine | null = null
  output: OutputRouter | null = null
  mixer: MixerGraph | null = null
  limiterNode: AudioWorkletNode | null = null

  private meterTimer: ReturnType<typeof setInterval> | null = null
  private buildOptions: EngineBuildOptions = {}
  readonly telemetry: DeckTelemetry[] = [emptyTelemetry(), emptyTelemetry(), emptyTelemetry(), emptyTelemetry()]

  /** Per-deck and master real audio analysis for the visual engine (read-only snapshots). */
  readonly visualAnalysis: EngineVisualAnalysis = {
    channels: [emptyVisualFrame(), emptyVisualFrame(), emptyVisualFrame(), emptyVisualFrame()],
    master: emptyVisualFrame(),
  }
  private visualMeters: VisualAnalysisMeter[] = []
  private visualMasterMeter: VisualAnalysisMeter | null = null
  private visualFreqBuf: Float32Array = new Float32Array(MixerGraph.ANALYSER_FFT_SIZE >> 1)
  private visualTimeBuf: Float32Array = new Float32Array(MixerGraph.ANALYSER_FFT_SIZE)
  private visualLastTickMs = 0

  readonly meters: EngineMeterSnapshot = {
    channels: [],
    master: { peak: 0, rms: 0, hold: 0, clip: false, holdAt: 0 },
    headphones: { peak: 0, rms: 0, hold: 0, clip: false, holdAt: 0 },
    booth: { peak: 0, rms: 0, hold: 0, clip: false, holdAt: 0 },
    channelMidiPeaks: [0, 0, 0, 0],
    deckPeaks: [0, 0, 0, 0],
    grooveLayers: [
      [0, 0, 0, 0],
      [0, 0, 0, 0],
      [0, 0, 0, 0],
      [0, 0, 0, 0],
    ],
    limiterReductionDb: 0,
  }

  renderLoad = { averageLoad: null as number | null, peakLoad: null as number | null, underrunRatio: null as number | null }
  lastLoadTimeMs: number | null = null
  outputSupport: OutputSupport = detectOutputSupport(null)
  onRestart: (() => void | Promise<void>) | null = null

  /* ------------------------------------------------------------ lifecycle */

  async initialize(options: EngineBuildOptions = {}): Promise<void> {
    this.buildOptions = { ...options }
    if (this.initialized) return
    if (this.building) return this.building
    this.building = this.build()
    try {
      await this.building
    } finally {
      this.building = null
    }
  }

  private async build(): Promise<void> {
    const Ctor: typeof AudioContext =
      (window as unknown as { AudioContext: typeof AudioContext }).AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext
    const ctx = new Ctor({
      latencyHint: this.buildOptions.latencyHint ?? 'interactive',
      ...(this.buildOptions.sampleRate ? { sampleRate: this.buildOptions.sampleRate } : {}),
    })
    this.ctx = ctx
    this.outputSupport = detectOutputSupport(ctx)
    ctx.onstatechange = () => {
      this.events.emit('context:state', { state: ctx.state })
      if (ctx.state === 'suspended' && this.initialized) {
        this.events.emit('context:interrupted', { reason: 'AudioContext suspended by browser or system' })
      }
    }

    await Promise.all([
      ctx.audioWorklet.addModule(WORKLET_URLS.deck),
      ctx.audioWorklet.addModule(WORKLET_URLS.groove),
      ctx.audioWorklet.addModule(WORKLET_URLS.fx),
      ctx.audioWorklet.addModule(WORKLET_URLS.limiter),
      ctx.audioWorklet.addModule(WORKLET_URLS.recorder),
    ])

    // Worklet nodes
    this.decks = [0, 1, 2, 3].map((i) => new DeckEngine(ctx, i, this.events))
    this.grooves = [0, 1, 2, 3].map((i) => new GrooveEngine(ctx, i, this.events))
    this.padFx = [0, 1, 2, 3].map(() => new FxUnit(ctx, { effect: 'none', active: false }))
    this.beatFx = new FxUnit(ctx, { effect: 'echo', active: false, wet: 0.6, level: 0.5 })
    this.scFx = [0, 1, 2, 3].map(() => new FxUnit(ctx, { effect: 'sc:filter', value: 0, enabled: true }))
    this.limiterNode = new AudioWorkletNode(ctx, 'limiter-processor', {
      numberOfInputs: 1,
      numberOfOutputs: 1,
      outputChannelCount: [2],
      channelCount: 2,
      channelCountMode: 'explicit',
    })
    this.limiterNode.port.onmessage = (event) => {
      const msg = event.data as { type?: string; reductionDb?: number }
      if (msg?.type === 'status') {
        const db = Number(msg.reductionDb) || 0
        this.meters.limiterReductionDb = db
        this.events.emit('limiter:status', { reductionDb: db })
      }
    }
    this.limiterNode.port.postMessage({ type: 'config', enabled: true, thresholdDb: -1, mono: false })

    this.recorder = new RecorderEngine(ctx, this.events)
    // AudioWorklet nodes only process while their output is part of the rendering graph:
    // route the recorder output to a zero-gain sink so capture runs without adding audio.
    const recorderSink = ctx.createGain()
    recorderSink.gain.value = 0
    this.recorder.node.connect(recorderSink)
    recorderSink.connect(ctx.destination)
    this.output = new OutputRouter(ctx, this.events)

    // Deck → Groove Circuit → Pad FX → mixer channel input
    for (let i = 0; i < 4; i++) {
      this.decks[i].node.connect(this.grooves[i].node)
      this.grooves[i].node.connect(this.padFx[i].node)
    }

    this.mixer = new MixerGraph(ctx, this.beatFx, this.limiterNode, this.scFx, this.recorder.node, this.output)
    for (let i = 0; i < 4; i++) this.padFx[i].node.connect(this.mixer.channelInputs[i])

    this.sampler = new SamplerEngine(ctx, this.mixer.samplerInput, 8)
    this.preview = new PreviewPlayer(ctx, this.mixer.cueSum)

    // Telemetry from deck worklets
    for (let i = 0; i < 4; i++) {
      this.telemetry[i] = this.decks[i].telemetry
    }
    this.events.on('groove:meters', (p) => {
      this.meters.grooveLayers[p.deck] = p.layers
    })
    this.events.on('deck:status', (p) => {
      this.meters.deckPeaks[p.deck] = p.status.peak
    })

    // Visual band analysis meters (main thread, read-only AnalyserNode polling).
    this.visualMeters = [0, 1, 2, 3].map(() => new VisualAnalysisMeter(ctx.sampleRate, MixerGraph.ANALYSER_FFT_SIZE))
    this.visualMasterMeter = new VisualAnalysisMeter(ctx.sampleRate, MixerGraph.ANALYSER_FFT_SIZE)
    this.visualFreqBuf = new Float32Array(MixerGraph.ANALYSER_FFT_SIZE >> 1)
    this.visualTimeBuf = new Float32Array(MixerGraph.ANALYSER_FFT_SIZE)
    this.visualLastTickMs = 0

    this.setupRenderCapacity(ctx)
    this.meterTimer = setInterval(() => this.tickMeters(), 33)
    this.initialized = true
    this.events.emit('context:state', { state: ctx.state })
  }

  private setupRenderCapacity(ctx: AudioContext): void {
    try {
      const rc = ctx.renderCapacity
      if (rc && typeof rc.start === 'function') {
        rc.addEventListener('update', (event) => {
          this.renderLoad.averageLoad = event.averageLoad
          this.renderLoad.peakLoad = event.peakLoad
          this.renderLoad.underrunRatio = event.underrunRatio
        })
        rc.start({ updateInterval: 1 })
      }
    } catch {
      // renderCapacity is an optional diagnostics API
    }
  }

  /** Resume the AudioContext; must be triggered by a user gesture at least once. */
  async ensureStarted(): Promise<boolean> {
    if (!this.initialized) await this.initialize(this.buildOptions)
    const ctx = this.ctx
    if (!ctx) return false
    if (ctx.state !== 'running') {
      try {
        await ctx.resume()
      } catch {
        return false
      }
    }
    await this.output?.resumeElements()
    return ctx.state === 'running'
  }

  get isRunning(): boolean {
    return this.ctx?.state === 'running'
  }

  private tickMeters(): void {
    if (!this.mixer) return
    const m = this.mixer.updateMeters()
    this.meters.channels = m.channels
    this.meters.master = m.master
    this.meters.headphones = m.headphones
    this.meters.booth = m.booth
    this.mixer.readChannelPeaks(this.meters.channelMidiPeaks)
    this.tickVisualAnalysis()
  }

  private tickVisualAnalysis(): void {
    const mixer = this.mixer
    if (!mixer || !this.visualMasterMeter || this.visualMeters.length < 4) return
    const nowMs = typeof performance !== 'undefined' ? performance.now() : Date.now()
    const dt = this.visualLastTickMs > 0 ? Math.min(0.25, (nowMs - this.visualLastTickMs) / 1000) : 0.033
    this.visualLastTickMs = nowMs
    const nowSec = nowMs / 1000
    for (let i = 0; i < 4; i++) {
      mixer.readVisualAnalyser(i, this.visualFreqBuf, this.visualTimeBuf)
      this.visualMeters[i].process(this.visualFreqBuf, this.visualTimeBuf, dt, nowSec, this.visualAnalysis.channels[i])
    }
    mixer.readVisualAnalyser('master', this.visualFreqBuf, this.visualTimeBuf)
    this.visualMasterMeter.process(this.visualFreqBuf, this.visualTimeBuf, dt, nowSec, this.visualAnalysis.master)
  }

  /** Force a meter refresh (used by hardware LED feedback loop). */
  refreshMidiMeterPeaks(): number[] {
    if (this.mixer) this.mixer.readChannelPeaks(this.meters.channelMidiPeaks)
    return this.meters.channelMidiPeaks
  }

  /* ------------------------------------------------------------ decoding & deck loading */

  async decodeAudio(data: ArrayBuffer): Promise<AudioBuffer> {
    const ctx = this.ctx
    if (!ctx) throw new Error('Audio engine not initialized')
    return ctx.decodeAudioData(data.slice(0))
  }

  /** Copy decoded AudioBuffer PCM into the deck worklet (buffers are transferred). */
  async loadDeckBuffer(deckId: number, buffer: AudioBuffer): Promise<void> {
    const deck = this.decks[deckId]
    if (!deck) return
    const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now()
    const length = buffer.length
    const left = new Float32Array(length)
    left.set(buffer.getChannelData(0))
    let right: Float32Array
    if (buffer.numberOfChannels > 1) {
      right = new Float32Array(length)
      right.set(buffer.getChannelData(1))
    } else {
      right = new Float32Array(left)
    }
    await deck.loadPcm(left, right, buffer.duration)
    deck.markLoaded()
    const t1 = typeof performance !== 'undefined' ? performance.now() : Date.now()
    this.lastLoadTimeMs = t1 - t0
  }

  /* ------------------------------------------------------------ microphone input */

  private micSource: MediaStreamAudioSourceNode | null = null
  private micGain: GainNode | null = null

  /** Attach/detach a microphone stream. Routed to the master sum (and thus recording). */
  attachMicStream(stream: MediaStream | null, level = 0.5): void {
    const ctx = this.ctx
    if (this.micSource) {
      try {
        this.micSource.disconnect()
      } catch { /* ignore */ }
      this.micSource = null
    }
    if (!ctx || !this.mixer) return
    if (!stream) {
      if (this.micGain) this.micGain.gain.setTargetAtTime(0, ctx.currentTime, 0.02)
      return
    }
    if (!this.micGain) {
      this.micGain = ctx.createGain()
      this.micGain.gain.value = 0
      this.micGain.connect(this.mixer.masterPre)
    }
    this.micSource = ctx.createMediaStreamSource(stream)
    this.micSource.connect(this.micGain)
    this.micGain.gain.setTargetAtTime(Math.pow(level, 1.3) * 0.9, ctx.currentTime, 0.02)
  }

  setMicGain(level: number): void {
    if (this.micGain && this.ctx) {
      this.micGain.gain.setTargetAtTime(Math.pow(Math.max(0, Math.min(1, level)), 1.3) * 0.9, this.ctx.currentTime, 0.02)
    }
  }

  /* ------------------------------------------------------------ routing & diagnostics */

  async applyRouting(routing: AudioRoutingSettings): Promise<void> {
    if (!this.output) return
    this.outputSupport = detectOutputSupport(this.ctx)
    await this.output.configure(routing)
  }

  getRoutingSupport(): OutputSupport {
    return this.outputSupport
  }

  diagnostics(): AudioDiagnostics {
    const ctx = this.ctx
    let deckLoad = 0
    for (const d of this.telemetry) if (d.load > deckLoad) deckLoad = d.load
    const avgLoad = this.renderLoad.averageLoad ?? (deckLoad > 0 ? deckLoad : null)
    return {
      contextState: ctx?.state ?? 'uninitialized',
      sampleRate: ctx?.sampleRate ?? 0,
      baseLatencyMs: ctx ? ctx.baseLatency * 1000 : 0,
      outputLatencyMs: ctx && 'outputLatency' in ctx ? (ctx.outputLatency || 0) * 1000 : 0,
      renderLoadAvg: avgLoad,
      renderLoadPeak: this.renderLoad.peakLoad,
      underrunRatio: this.renderLoad.underrunRatio,
      limiterReductionDb: this.meters.limiterReductionDb,
      setSinkIdSupported: this.outputSupport.contextSetSinkId,
      mediaElementSinkSupported: this.outputSupport.mediaElementSetSinkId,
      crossOriginIsolated: typeof crossOriginIsolated !== 'undefined' ? crossOriginIsolated : false,
      sharedArrayBuffer: typeof SharedArrayBuffer !== 'undefined',
      lastLoadTimeMs: this.lastLoadTimeMs,
      lastMidiLatencyMs: null,
      avgMidiLatencyMs: null,
      maxMidiLatencyMs: null,
    }
  }

  /* ------------------------------------------------------------ restart */

  /**
   * Rebuild the AudioContext with a new sample rate / latency hint. Loaded decks
   * are cleared; the dj layer reloads them through `onRestart`.
   */
  async restart(options: EngineBuildOptions): Promise<void> {
    await this.teardown()
    this.buildOptions = { ...this.buildOptions, ...options }
    this.initialized = false
    await this.initialize(this.buildOptions)
    await this.onRestart?.()
  }

  async teardown(): Promise<void> {
    if (this.meterTimer) clearInterval(this.meterTimer)
    this.meterTimer = null
    if (this.preview) this.preview.dispose()
    if (this.sampler) this.sampler.dispose()
    if (this.recorder) this.recorder.dispose()
    if (this.mixer) this.mixer.dispose()
    if (this.output) this.output.dispose()
    for (const d of this.decks) d.dispose()
    for (const g of this.grooves) g.dispose()
    for (const f of this.padFx) f.dispose()
    if (this.beatFx) this.beatFx.dispose()
    for (const s of this.scFx) s.dispose()
    try {
      this.limiterNode?.disconnect()
    } catch { /* ignore */ }
    const ctx = this.ctx
    this.ctx = null
    this.initialized = false
    this.decks = []
    this.grooves = []
    this.padFx = []
    this.scFx = []
    this.beatFx = null
    this.mixer = null
    this.sampler = null
    this.preview = null
    this.recorder = null
    this.output = null
    this.limiterNode = null
    if (ctx) {
      try {
        ctx.onstatechange = null
        await ctx.close()
      } catch { /* ignore */ }
    }
    this.telemetry[0] = emptyTelemetry()
    this.telemetry[1] = emptyTelemetry()
    this.telemetry[2] = emptyTelemetry()
    this.telemetry[3] = emptyTelemetry()
    this.visualMeters = []
    this.visualMasterMeter = null
    this.visualLastTickMs = 0
    for (let i = 0; i < 4; i++) {
      this.visualAnalysis.channels[i] = emptyVisualFrame()
    }
    this.visualAnalysis.master = emptyVisualFrame()
  }
}

let engineSingleton: AudioEngine | null = null

export function getAudioEngine(): AudioEngine {
  if (!engineSingleton) engineSingleton = new AudioEngine()
  return engineSingleton
}
