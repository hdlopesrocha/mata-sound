import type { ChannelAssign, CrossfaderCurve, FxRoute, MeterLevels } from '@/types'
import {
  crossfaderGainForAssign,
  headphoneBlendGains,
  meterLevelFromTimeDomain,
  outputLevelToGain,
} from '@/audio/mixer/mixer-math'
import { dbToGain, eqPositionToGain, faderPositionToGain, smoothParam, trimPositionToDb } from '@/utils/audio-math'
import type { FxUnit } from './fx-engine'
import type { OutputRouter } from './output-router'

export interface ChannelMeter extends MeterLevels {
  holdAt: number
}

export interface MixerMeters {
  channels: ChannelMeter[]
  master: ChannelMeter
  headphones: ChannelMeter
  booth: ChannelMeter
}

const emptyMeter = (): ChannelMeter => ({ peak: 0, rms: 0, hold: 0, clip: false, holdAt: 0 })

/**
 * Web Audio mixer graph: 4 channel strips (trim → 3-band EQ → Sound Color FX →
 * channel filter → fader → crossfader), PFL cue bus, headphone blend, Beat FX
 * send/insert routing, master limiter, booth and metering taps.
 */
export class MixerGraph {
  readonly channelInputs: GainNode[] = []
  readonly samplerInput: GainNode
  readonly cueSum: GainNode
  readonly masterPre: GainNode

  private readonly trim: GainNode[] = []
  private readonly eqLow: BiquadFilterNode[] = []
  private readonly eqMid: BiquadFilterNode[] = []
  private readonly eqHigh: BiquadFilterNode[] = []
  private readonly filterHp: BiquadFilterNode[] = []
  private readonly filterLp: BiquadFilterNode[] = []
  private readonly fader: GainNode[] = []
  private readonly cueSend: GainNode[] = []
  private readonly chanToSum: GainNode[] = []
  private readonly chanToFx: GainNode[] = []
  private readonly chanAnalyser: AnalyserNode[] = []

  private readonly samplerToSum: GainNode
  private readonly samplerToFx: GainNode
  private readonly mixBus: GainNode
  private readonly masterDirect: GainNode
  private readonly masterToFx: GainNode
  private readonly fxInput: GainNode
  private readonly fxToMaster: GainNode
  private readonly limiterNode: AudioWorkletNode
  private readonly limiterOut: GainNode
  private readonly masterGain: GainNode
  private readonly boothGain: GainNode
  private readonly headCueGain: GainNode
  private readonly headMasterGain: GainNode
  private readonly headSum: GainNode
  private readonly headGain: GainNode
  private readonly masterAnalyser: AnalyserNode
  private readonly headAnalyser: AnalyserNode
  private readonly boothAnalyser: AnalyserNode
  /** 2048-point analyser frames: shared by level metering and visual band analysis. */
  static readonly ANALYSER_FFT_SIZE = 2048
  private readonly timeBuf = new Float32Array(MixerGraph.ANALYSER_FFT_SIZE)

  private crossfaderPos = 0.5
  private crossfaderCurve: CrossfaderCurve = 'smooth'
  private crossfaderReverse = false
  private assigns: ChannelAssign[] = ['A', 'B', 'A', 'B']

  readonly meters: MixerMeters = {
    channels: [emptyMeter(), emptyMeter(), emptyMeter(), emptyMeter()],
    master: emptyMeter(),
    headphones: emptyMeter(),
    booth: emptyMeter(),
  }

  constructor(
    private readonly ctx: AudioContext,
    private readonly beatFx: FxUnit,
    limiterNode: AudioWorkletNode,
    scUnits: FxUnit[],
    recorderNode: AudioWorkletNode | null,
    private readonly output: OutputRouter,
  ) {
    const g = (value = 1) => {
      const n = ctx.createGain()
      n.gain.value = value
      return n
    }
    const mkAnalyser = () => {
      const a = ctx.createAnalyser()
      a.fftSize = MixerGraph.ANALYSER_FFT_SIZE
      a.smoothingTimeConstant = 0
      return a
    }
    const mkFilter = (type: BiquadFilterType, frequency: number, q: number, gain = 0) => {
      const f = ctx.createBiquadFilter()
      f.type = type
      f.frequency.value = frequency
      f.Q.value = q
      f.gain.value = gain
      return f
    }

    this.limiterNode = limiterNode
    this.limiterOut = g(1)
    this.masterGain = g(outputLevelToGain(0.8))
    this.boothGain = g(outputLevelToGain(0.8))
    this.masterPre = g(1)
    this.cueSum = g(1)
    this.samplerInput = g(1)
    this.samplerToSum = g(1)
    this.samplerToFx = g(0)
    this.mixBus = g(1)
    this.masterDirect = g(1)
    this.masterToFx = g(0)
    this.fxInput = g(1)
    this.fxToMaster = g(1)
    this.headCueGain = g(1)
    this.headMasterGain = g(0)
    this.headSum = g(1)
    this.headGain = g(outputLevelToGain(0.6))

    // --- Channel strips
    for (let i = 0; i < 4; i++) {
      const input = g(1)
      const trim = g(1)
      const eqLow = mkFilter('lowshelf', 220, 0.7)
      const eqMid = mkFilter('peaking', 1200, 0.8)
      const eqHigh = mkFilter('highshelf', 7500, 0.7)
      const scNode = scUnits[i].node
      const filterHp = mkFilter('highpass', 20, 0.9)
      const filterLp = mkFilter('lowpass', 22000, 0.9)
      const fader = g(faderPositionToGain(0.8))
      const cue = g(0)
      const toSum = g(1)
      const toFx = g(0)
      const analyser = mkAnalyser()
      input.connect(trim)
      trim.connect(eqLow)
      eqLow.connect(eqMid)
      eqMid.connect(eqHigh)
      eqHigh.connect(scNode)
      scNode.connect(filterHp)
      filterHp.connect(filterLp)
      filterLp.connect(cue)
      cue.connect(this.cueSum)
      filterLp.connect(fader)
      fader.connect(analyser)
      fader.connect(toSum)
      fader.connect(toFx)
      toSum.connect(this.mixBus)
      toFx.connect(this.fxInput)

      this.channelInputs.push(input)
      this.trim.push(trim)
      this.eqLow.push(eqLow)
      this.eqMid.push(eqMid)
      this.eqHigh.push(eqHigh)
      this.filterHp.push(filterHp)
      this.filterLp.push(filterLp)
      this.fader.push(fader)
      this.cueSend.push(cue)
      this.chanToSum.push(toSum)
      this.chanToFx.push(toFx)
      this.chanAnalyser.push(analyser)
    }

    // --- Sampler + FX routing
    this.samplerInput.connect(this.samplerToSum)
    this.samplerToSum.connect(this.mixBus)
    this.samplerInput.connect(this.samplerToFx)
    this.samplerToFx.connect(this.fxInput)
    this.mixBus.connect(this.masterDirect)
    this.masterDirect.connect(this.masterPre)
    this.mixBus.connect(this.masterToFx)
    this.masterToFx.connect(this.fxInput)
    this.fxInput.connect(beatFx.node)
    beatFx.node.connect(this.fxToMaster)
    this.fxToMaster.connect(this.masterPre)

    // --- Master → limiter → master level / booth
    this.masterPre.connect(this.limiterNode)
    this.limiterNode.connect(this.limiterOut)
    this.limiterOut.connect(this.masterGain)
    this.masterGain.connect(this.output.masterIn)
    this.limiterOut.connect(this.boothGain)
    this.boothGain.connect(this.output.boothIn)

    // --- Headphone bus
    this.cueSum.connect(this.headCueGain)
    this.headCueGain.connect(this.headSum)
    this.limiterOut.connect(this.headMasterGain)
    this.headMasterGain.connect(this.headSum)
    this.headSum.connect(this.headGain)
    this.headGain.connect(this.output.cueIn)

    // --- Metering
    this.masterAnalyser = mkAnalyser()
    this.output.masterIn.connect(this.masterAnalyser)
    this.headAnalyser = mkAnalyser()
    this.headGain.connect(this.headAnalyser)
    this.boothAnalyser = mkAnalyser()
    this.boothGain.connect(this.boothAnalyser)

    // --- Recording tap (actual master output: post mixer, FX, limiter and master level)
    if (recorderNode) {
      recorderNode.disconnect()
      this.output.masterIn.connect(recorderNode)
    }

    this.recomputeCrossfader()
  }

  /* ------------------------------------------------------------ channel controls */

  setTrim(index: number, position: number): void {
    const db = trimPositionToDb(position)
    smoothParam(this.trim[index].gain, dbToGain(db), this.ctx, 0.015)
  }

  setTrimDb(index: number, db: number): void {
    smoothParam(this.trim[index].gain, dbToGain(db), this.ctx, 0.015)
  }

  setEq(index: number, band: 'high' | 'mid' | 'low', position: number): void {
    const gain = eqPositionToGain(position)
    const node = band === 'high' ? this.eqHigh[index] : band === 'mid' ? this.eqMid[index] : this.eqLow[index]
    smoothParam(node.gain, gain, this.ctx, 0.015)
  }

  /**
   * Bipolar channel filter: negative = LPF sweeping down, positive = HPF sweeping up,
   * 0 = bypass (HPF at 20 Hz, LPF at 22 kHz). Uses real BiquadFilterNodes.
   */
  setChannelFilter(index: number, value: number): void {
    const v = Math.max(-1, Math.min(1, value))
    const now = this.ctx.currentTime
    if (v > 0.001) {
      const cutoff = 20 * Math.pow(9000 / 20, v)
      smoothParam(this.filterHp[index].frequency, cutoff, this.ctx, 0.012)
      smoothParam(this.filterLp[index].frequency, 22000, this.ctx, 0.012)
      smoothParam(this.filterHp[index].Q, 0.9 + v * 3.5, this.ctx, 0.02)
    } else if (v < -0.001) {
      const cutoff = 20000 * Math.pow(100 / 20000, -v)
      smoothParam(this.filterLp[index].frequency, cutoff, this.ctx, 0.012)
      smoothParam(this.filterHp[index].frequency, 20, this.ctx, 0.012)
      smoothParam(this.filterLp[index].Q, 0.9 + -v * 3.5, this.ctx, 0.02)
    } else {
      smoothParam(this.filterHp[index].frequency, 20, this.ctx, 0.012)
      smoothParam(this.filterLp[index].frequency, 22000, this.ctx, 0.012)
      smoothParam(this.filterHp[index].Q, 0.7, this.ctx, 0.02)
      smoothParam(this.filterLp[index].Q, 0.7, this.ctx, 0.02)
    }
    void now
  }

  setChannelFader(index: number, position: number): void {
    smoothParam(this.fader[index].gain, faderPositionToGain(position), this.ctx, 0.012)
  }

  setCue(index: number, on: boolean): void {
    smoothParam(this.cueSend[index].gain, on ? 1 : 0, this.ctx, 0.01)
  }

  setAssign(index: number, assign: ChannelAssign): void {
    this.assigns[index] = assign
    this.recomputeCrossfader()
  }

  /* ------------------------------------------------------------ crossfader */

  setCrossfader(position: number, curve: CrossfaderCurve, reverse: boolean, assigns?: ChannelAssign[]): void {
    this.crossfaderPos = Math.max(0, Math.min(1, position))
    this.crossfaderCurve = curve
    this.crossfaderReverse = reverse
    if (assigns) this.assigns = [...assigns]
    this.recomputeCrossfader()
  }

  recomputeCrossfader(): void {
    for (let i = 0; i < 4; i++) {
      this.crossGain[i] = crossfaderGainForAssign(this.crossfaderPos, this.crossfaderCurve, this.crossfaderReverse, this.assigns[i])
      // Route the post-crossfader gain either directly to the sum or into the Beat FX input.
      this.applyChannelRouting(i)
    }
  }

  private crossGain: number[] = [1, 1, 1, 1]

  /* ------------------------------------------------------------ FX routing */

  private fxRoute: FxRoute = 'master'
  private fxEngaged = false
  private fxBypass = false
  /** Target gains mirrored for deterministic inspection/diagnostics (ramps happen on the AudioParams). */
  private fxTargetChannelDirect = [1, 1, 1, 1]
  private fxTargetChannelToFx = [0, 0, 0, 0]
  private fxTargetMasterDirect = 1
  private fxTargetMasterToFx = 0
  private fxTargetSamplerDirect = 1
  private fxTargetSamplerToFx = 0

  /**
   * Update Beat FX routing. When the FX unit is engaged, the selected bus is
   * routed through the FX processor (insert/send handled inside the worklet);
   * all other buses go straight to the master sum. `bypassInput` keeps the tail
   * ringing while restoring the direct dry path (Release FX).
   */
  setFxRouting(route: FxRoute, engaged: boolean, bypassInput = false): void {
    this.fxRoute = route
    this.fxEngaged = engaged
    this.fxBypass = bypassInput
    for (let i = 0; i < 4; i++) this.applyChannelRouting(i)
    this.applyMasterRouting()
  }

  /** Snapshot of the effective Beat FX routing targets (dry vs FX send per bus). */
  getFxRoutingState(): {
    route: FxRoute
    engaged: boolean
    bypassInput: boolean
    channelDirect: number[]
    channelToFx: number[]
    masterDirect: number
    masterToFx: number
    samplerDirect: number
    samplerToFx: number
  } {
    return {
      route: this.fxRoute,
      engaged: this.fxEngaged,
      bypassInput: this.fxEngaged && this.fxBypass,
      channelDirect: [...this.fxTargetChannelDirect],
      channelToFx: [...this.fxTargetChannelToFx],
      masterDirect: this.fxTargetMasterDirect,
      masterToFx: this.fxTargetMasterToFx,
      samplerDirect: this.fxTargetSamplerDirect,
      samplerToFx: this.fxTargetSamplerToFx,
    }
  }

  private applyChannelRouting(i: number): void {
    const now = this.ctx.currentTime
    // The selected destination is always routed through the Beat FX worklet. When the
    // unit is OFF the worklet passes the dry signal unchanged (and records roll/brake
    // history); when Release FX is held the input is bypassed direct so the tail rings out.
    const selected = this.fxRoute === (`ch${i + 1}` as FxRoute)
    const toFx = selected && !(this.fxEngaged && this.fxBypass)
    const dryGain = this.crossGain[i] ?? 1
    const direct = toFx ? 0 : dryGain
    this.fxTargetChannelDirect[i] = direct
    this.fxTargetChannelToFx[i] = toFx ? dryGain : 0
    this.chanToSum[i].gain.cancelScheduledValues(now)
    this.chanToSum[i].gain.setTargetAtTime(direct, now, 0.008)
    this.chanToFx[i].gain.cancelScheduledValues(now)
    this.chanToFx[i].gain.setTargetAtTime(toFx ? dryGain : 0, now, 0.008)
  }

  private applyMasterRouting(): void {
    const now = this.ctx.currentTime
    const bypass = this.fxEngaged && this.fxBypass
    const targetMaster = this.fxRoute === 'master' && !bypass
    this.fxTargetMasterDirect = targetMaster ? 0 : 1
    this.fxTargetMasterToFx = targetMaster ? 1 : 0
    this.masterDirect.gain.cancelScheduledValues(now)
    this.masterDirect.gain.setTargetAtTime(this.fxTargetMasterDirect, now, 0.008)
    this.masterToFx.gain.cancelScheduledValues(now)
    this.masterToFx.gain.setTargetAtTime(this.fxTargetMasterToFx, now, 0.008)
    const targetSampler = this.fxRoute === 'sampler' && !bypass
    this.fxTargetSamplerDirect = targetSampler ? 0 : 1
    this.fxTargetSamplerToFx = targetSampler ? 1 : 0
    this.samplerToSum.gain.cancelScheduledValues(now)
    this.samplerToSum.gain.setTargetAtTime(this.fxTargetSamplerDirect, now, 0.008)
    this.samplerToFx.gain.cancelScheduledValues(now)
    this.samplerToFx.gain.setTargetAtTime(this.fxTargetSamplerToFx, now, 0.008)
  }

  /* ------------------------------------------------------------ master / monitoring */

  setMasterLevel(position: number): void {
    smoothParam(this.masterGain.gain, outputLevelToGain(position), this.ctx, 0.015)
  }

  setBoothLevel(position: number): void {
    smoothParam(this.boothGain.gain, outputLevelToGain(position), this.ctx, 0.015)
  }

  setHeadphoneLevel(position: number): void {
    smoothParam(this.headGain.gain, outputLevelToGain(position), this.ctx, 0.015)
  }

  setHeadphoneMix(mix: number, masterCue: boolean): void {
    const [cue, master] = headphoneBlendGains(mix, masterCue)
    smoothParam(this.headCueGain.gain, cue, this.ctx, 0.02)
    smoothParam(this.headMasterGain.gain, master, this.ctx, 0.02)
  }

  setLimiter(options: { enabled?: boolean; thresholdDb?: number; mono?: boolean }): void {
    this.limiterNode.port.postMessage({ type: 'config', ...options })
  }

  /* ------------------------------------------------------------ metering */

  private readAnalyser(analyser: AnalyserNode, target: ChannelMeter, nowMs: number): void {
    const buf = this.timeBuf.subarray(0, analyser.fftSize)
    analyser.getFloatTimeDomainData(buf)
    const { peak, rms } = meterLevelFromTimeDomain(buf)
    target.peak = peak
    target.rms = rms
    const holdThreshold = 0.985
    if (peak >= holdThreshold) {
      target.clip = true
      target.holdAt = nowMs
      target.hold = Math.max(target.hold, peak)
    } else if (peak >= target.hold || nowMs - target.holdAt > 1200) {
      target.hold = peak
      target.holdAt = nowMs
    }
    if (target.hold < peak) target.hold = peak
    // decay hold
    target.hold *= 0.985
    if (nowMs - target.holdAt > 1600) target.clip = false
  }

  updateMeters(nowMs = typeof performance !== 'undefined' ? performance.now() : Date.now()): MixerMeters {
    for (let i = 0; i < 4; i++) this.readAnalyser(this.chanAnalyser[i], this.meters.channels[i], nowMs)
    this.readAnalyser(this.masterAnalyser, this.meters.master, nowMs)
    this.readAnalyser(this.headAnalyser, this.meters.headphones, nowMs)
    this.readAnalyser(this.boothAnalyser, this.meters.booth, nowMs)
    return this.meters
  }

  /**
   * Read-only snapshot of one analyser tap for the visual engine (never touches the
   * audio rendering thread; AnalyserNode exposes the latest rendered block on the main thread).
   * @param bus channel index 0..3, or 'master' for the post-master-level output
   */
  readVisualAnalyser(bus: number | 'master', freqDbOut: Float32Array, timeOut: Float32Array): void {
    const analyser =
      bus === 'master'
        ? this.masterAnalyser
        : this.chanAnalyser[Math.max(0, Math.min(3, bus | 0))]
    if (!analyser) return
    analyser.getFloatFrequencyData(freqDbOut)
    const view = timeOut.subarray(0, Math.min(timeOut.length, analyser.fftSize))
    analyser.getFloatTimeDomainData(view)
    if (view.length < analyser.fftSize) view.fill(0, view.length)
  }

  /**
   * Read the raw channel analyser peaks fast (for MIDI hardware level meters) without
   * applying hold decay twice.
   */
  readChannelPeaks(out: number[]): void {
    const buf = this.timeBuf
    for (let i = 0; i < 4; i++) {
      const a = this.chanAnalyser[i]
      const view = buf.subarray(0, a.fftSize)
      a.getFloatTimeDomainData(view)
      let peak = 0
      for (let j = 0; j < view.length; j++) {
        const v = view[j] < 0 ? -view[j] : view[j]
        if (v > peak) peak = v
      }
      out[i] = peak
    }
  }

  dispose(): void {
    try {
      this.output.masterIn.disconnect()
      this.masterGain.disconnect()
      this.limiterNode.disconnect()
    } catch { /* ignore */ }
  }
}
