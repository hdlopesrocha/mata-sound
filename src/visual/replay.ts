import type { VisualParams } from './types'

/**
 * Deterministic visual loop / roll replay.
 *
 * Two bounded mechanisms:
 *  1. Per-deck loop timeline — live visual states are recorded as samples keyed by
 *     the real audio loop phase (from the deck worklet's loop-wrapped position).
 *     Once the first pass completes, every subsequent pass samples the recorded
 *     timeline at the audio loop phase: it returns to the exact recorded start and
 *     plays forward again, synchronized to the actual loop timestamps / beat grid.
 *     The timeline persists across loop exit, so RELOOP replays immediately; any
 *     loop length (1/32 .. 64 beats), auto/manual loops and slip loops (roll region
 *     from the worklet) use the same mechanism.
 *  2. Beat FX Roll / Pad FX Roll segment repeat — a bounded ring buffer of recent
 *     live visual frames is used to capture the real visual segment of length
 *     min(beatSec, 1.5 s) (the same cap as the audio roll history) just before the
 *     roll starts; the segment is then repeated at the roll phase, i.e. a genuine
 *     visual segment repeat, not a freeze or re-simulation.
 *
 * Exit from any replay cross-fades the last replayed state into the live state
 * over EXIT_FADE_SEC for a smooth resume. Changing the effect / palette / key
 * toggles (signature) clears timelines so the new selection becomes visible live.
 */

export const PACK_STRIDE = 128
export const TIMELINE_CAP = 2048
export const HISTORY_RING_CAP = 512
export const ROLL_MAX_SEC = 1.5
export const EXIT_FADE_SEC = 0.14

export type ReplayKind = 'none' | 'deck-loop' | 'deck-roll' | 'fx-roll' | 'pad-roll'

export interface ReplayTarget {
  active: boolean
  kind: ReplayKind
  /** Timeline identity, e.g. `deck:0` or `fx-roll`. */
  key: string
  deck: number
  startSec: number
  endSec: number
  beats: number
  /** Loop/division phase 0..1 synced to audio loop timestamps / beat grid. */
  phase: number
  slip: boolean
  auto: boolean
  durationSec: number
  /** Playback rate of the source deck (track seconds → wall seconds), used to bound the first pass. */
  rate: number
  /** Invalidates all timelines when effect/palette/toggle settings change. */
  signature: number
}

export function emptyReplayTarget(): ReplayTarget {
  return {
    active: false, kind: 'none', key: '', deck: -1, startSec: 0, endSec: 0, beats: 0,
    phase: 0, slip: false, auto: false, durationSec: 0, rate: 1, signature: 0,
  }
}

interface DeckTimeline {
  key: string
  kind: ReplayKind
  startSec: number
  endSec: number
  beats: number
  slip: boolean
  phases: Float32Array
  data: Float32Array
  count: number
  complete: boolean
  prevPhase: number
  cursor: number
  recordStartSec: number
  lastSampleSec: number
  rate: number
}

interface RollState {
  key: string
  kind: ReplayKind
  active: boolean
  segSec: number
  capturing: boolean
  captureStart: number
  capturingU: Float32Array
  capturingData: Float32Array
  capturingCount: number
  phases: Float32Array
  data: Float32Array
  count: number
  cursor: number
  lastPhase: number
}

export interface ReplayStats {
  mode: 'live' | 'recording' | 'replaying' | 'fading' | 'capturing'
  kind: ReplayKind
  key: string
  sampleCount: number
  timelineCount: number
  fade: number
}

function copyBaseParams(src: VisualParams, dst: VisualParams): void {
  dst.effect = src.effect
  dst.palette = src.palette
  dst.paletteAuto = src.paletteAuto
  dst.autoPaletteCycle = src.autoPaletteCycle
  dst.paletteShift = src.paletteShift
  dst.simTime = src.simTime
  dst.timeScale = src.timeScale
  dst.intensity = src.intensity
  dst.audioBass = src.audioBass
  dst.audioMid = src.audioMid
  dst.audioHigh = src.audioHigh
  dst.audioLevel = src.audioLevel
  dst.audioBeat = src.audioBeat
  dst.audioActive = src.audioActive
  dst.beatPulse = src.beatPulse
  dst.beatPhase = src.beatPhase
  dst.beatPosition = src.beatPosition
  dst.signals.set(src.signals)
  dst.signals2.set(src.signals2)
  dst.energies.set(src.energies)
  dst.axes.detailGain = src.axes.detailGain
  dst.axes.structureGain = src.axes.structureGain
  dst.axes.massGain = src.axes.massGain
  dst.axes.detailMod = src.axes.detailMod
  dst.axes.structureMod = src.axes.structureMod
  dst.axes.massMod = src.axes.massMod
  dst.filterLP = src.filterLP
  dst.filterHP = src.filterHP
  dst.resonance = src.resonance
  dst.sc.effects.filter = src.sc.effects.filter
  dst.sc.effects.dubEcho = src.sc.effects.dubEcho
  dst.sc.effects.noise = src.sc.effects.noise
  dst.sc.effects.sweep = src.sc.effects.sweep
  dst.sc.effects.crush = src.sc.effects.crush
  dst.sc.effects.pitch = src.sc.effects.pitch
  dst.sc.effects.space = src.sc.effects.space
  dst.sc.resonance = src.sc.resonance
  // beatFx / padFx objects: copy by reference-free field copies
  copyFxResult(src.beatFx, dst.beatFx)
  copyFxResult(src.padFx, dst.padFx)
  dst.padFx.activeDeck = src.padFx.activeDeck
  dst.padFx.presetId = src.padFx.presetId
  const st = dst.transforms
  const ss = src.transforms
  st.echoMix = ss.echoMix
  st.echoTaps = ss.echoTaps
  st.echoOffset = ss.echoOffset
  st.echoLifetime = ss.echoLifetime
  st.echoPingPong = ss.echoPingPong
  st.echoLowCut = ss.echoLowCut
  st.reverbMix = ss.reverbMix
  st.spaceMix = ss.spaceMix
  st.spiral = ss.spiral
  st.helix = ss.helix
  st.flanger = ss.flanger
  st.phaser = ss.phaser
  st.filterLP = ss.filterLP
  st.filterHP = ss.filterHP
  st.resonance = ss.resonance
  st.transGate = ss.transGate
  st.pitchZoom = ss.pitchZoom
  st.pitchOsc = ss.pitchOsc
  st.mobiusSaw = ss.mobiusSaw
  st.mobiusTri = ss.mobiusTri
  st.brakeSpeed = ss.brakeSpeed
  st.crush = ss.crush
  st.posterize = ss.posterize
  st.distortion = ss.distortion
  st.noise = ss.noise
  st.sweep = ss.sweep
  st.fxBeatSec = ss.fxBeatSec
  st.fxPhase = ss.fxPhase
  st.fxDivisionParity = ss.fxDivisionParity
  copyPost(src.post, dst.post)
  dst.keyShiftSemitones = src.keyShiftSemitones
  dst.keyHueDeg = src.keyHueDeg
  dst.keyTwist = src.keyTwist
  dst.masterLevel = src.masterLevel
  dst.masterDrive = src.masterDrive
  dst.trimDrive = src.trimDrive
  dst.crossfaderBalance = src.crossfaderBalance
  dst.crossfaderLeft = src.crossfaderLeft
  dst.crossfaderRight = src.crossfaderRight
  dst.samplerEnergy = src.samplerEnergy
  dst.grooveEnergy = src.grooveEnergy
  dst.loopIndicator = src.loopIndicator
  dst.rollIndicator = src.rollIndicator
  dst.routeWeight = src.routeWeight
  dst.source = src.source
}

function copyFxResult(src: VisualParams['beatFx'], dst: VisualParams['beatFx']): void {
  dst.effect = src.effect
  dst.active = src.active
  dst.feeding = src.feeding
  dst.route = src.route
  dst.routeWeight = src.routeWeight
  dst.level = src.level
  dst.wet = src.wet
  dst.depth = src.depth
  dst.time = src.time
  dst.feedback = src.feedback
  dst.beats = src.beats
  dst.beatSec = src.beatSec
  dst.divisionPhase = src.divisionPhase
  for (const k of Object.keys(dst.transforms) as Array<keyof typeof dst.transforms>) {
    dst.transforms[k] = src.transforms[k]
  }
  dst.tail = src.tail
  dst.rollActive = src.rollActive
  dst.rollBeats = src.rollBeats
}

function copyPost(src: VisualParams['post'], dst: VisualParams['post']): void {
  dst.bloom = src.bloom
  dst.bloomThreshold = src.bloomThreshold
  dst.exposure = src.exposure
  dst.mirror = src.mirror
  dst.mirrorX = src.mirrorX
  dst.mirrorY = src.mirrorY
  dst.lut = src.lut
  dst.lutLook = src.lutLook
  dst.fader = src.fader
  dst.faderWhite = src.faderWhite
  dst.depth = src.depth
}

export { copyBaseParams as copyVisualParams }

/** Pack all replay-relevant fields (post settings excluded) into `out` at `offset`. */
export function packParams(p: VisualParams, out: Float32Array, offset = 0): number {
  let i = offset
  out[i++] = p.effect
  out[i++] = p.palette
  out[i++] = p.paletteAuto ? 1 : 0
  out[i++] = p.autoPaletteCycle
  out[i++] = p.paletteShift
  out[i++] = p.simTime
  out[i++] = p.timeScale
  out[i++] = p.intensity
  out[i++] = p.audioBass
  out[i++] = p.audioMid
  out[i++] = p.audioHigh
  out[i++] = p.audioLevel
  out[i++] = p.audioBeat
  out[i++] = p.audioActive
  out[i++] = p.beatPulse
  out[i++] = p.beatPhase
  out[i++] = p.beatPosition
  out[i++] = p.axes.detailGain
  out[i++] = p.axes.structureGain
  out[i++] = p.axes.massGain
  out[i++] = p.axes.detailMod
  out[i++] = p.axes.structureMod
  out[i++] = p.axes.massMod
  out[i++] = p.filterLP
  out[i++] = p.filterHP
  out[i++] = p.resonance
  out[i++] = p.keyShiftSemitones
  out[i++] = p.keyHueDeg
  out[i++] = p.keyTwist
  for (let k = 0; k < 4; k++) out[i++] = p.signals[k]
  for (let k = 0; k < 4; k++) out[i++] = p.signals2[k]
  for (let k = 0; k < 4; k++) out[i++] = p.energies[k]
  const t = p.transforms
  out[i++] = t.echoMix
  out[i++] = t.echoTaps
  out[i++] = t.echoOffset
  out[i++] = t.echoLifetime
  out[i++] = t.echoPingPong
  out[i++] = t.echoLowCut
  out[i++] = t.reverbMix
  out[i++] = t.spaceMix
  out[i++] = t.spiral
  out[i++] = t.helix
  out[i++] = t.flanger
  out[i++] = t.phaser
  out[i++] = t.filterLP
  out[i++] = t.filterHP
  out[i++] = t.resonance
  out[i++] = t.transGate
  out[i++] = t.pitchZoom
  out[i++] = t.pitchOsc
  out[i++] = t.mobiusSaw
  out[i++] = t.mobiusTri
  out[i++] = t.brakeSpeed
  out[i++] = t.crush
  out[i++] = t.posterize
  out[i++] = t.distortion
  out[i++] = t.noise
  out[i++] = t.sweep
  out[i++] = t.fxBeatSec
  out[i++] = t.fxPhase
  out[i++] = t.fxDivisionParity
  // padFx roll flags + active deck / preset id hash for debug continuity
  out[i++] = p.padFx.rollActive ? 1 : 0
  out[i++] = p.beatFx.rollActive ? 1 : 0
  if (i - offset > PACK_STRIDE) throw new Error(`packParams overflow: ${i - offset} > ${PACK_STRIDE}`)
  return i - offset
}

/** Inverse of packParams. Post settings (bloom/exposure/look/fader...) remain live. */
export function unpackParams(src: Float32Array, offset: number, p: VisualParams): void {
  let i = offset
  p.effect = src[i++]
  p.palette = src[i++]
  p.paletteAuto = src[i++] > 0.5
  p.autoPaletteCycle = src[i++]
  p.paletteShift = src[i++]
  p.simTime = src[i++]
  p.timeScale = src[i++]
  p.intensity = src[i++]
  p.audioBass = src[i++]
  p.audioMid = src[i++]
  p.audioHigh = src[i++]
  p.audioLevel = src[i++]
  p.audioBeat = src[i++]
  p.audioActive = src[i++]
  p.beatPulse = src[i++]
  p.beatPhase = src[i++]
  p.beatPosition = src[i++]
  p.axes.detailGain = src[i++]
  p.axes.structureGain = src[i++]
  p.axes.massGain = src[i++]
  p.axes.detailMod = src[i++]
  p.axes.structureMod = src[i++]
  p.axes.massMod = src[i++]
  p.filterLP = src[i++]
  p.filterHP = src[i++]
  p.resonance = src[i++]
  p.keyShiftSemitones = src[i++]
  p.keyHueDeg = src[i++]
  p.keyTwist = src[i++]
  for (let k = 0; k < 4; k++) p.signals[k] = src[i++]
  for (let k = 0; k < 4; k++) p.signals2[k] = src[i++]
  for (let k = 0; k < 4; k++) p.energies[k] = src[i++]
  const t = p.transforms
  t.echoMix = src[i++]
  t.echoTaps = src[i++]
  t.echoOffset = src[i++]
  t.echoLifetime = src[i++]
  t.echoPingPong = src[i++]
  t.echoLowCut = src[i++]
  t.reverbMix = src[i++]
  t.spaceMix = src[i++]
  t.spiral = src[i++]
  t.helix = src[i++]
  t.flanger = src[i++]
  t.phaser = src[i++]
  t.filterLP = src[i++]
  t.filterHP = src[i++]
  t.resonance = src[i++]
  t.transGate = src[i++]
  t.pitchZoom = src[i++]
  t.pitchOsc = src[i++]
  t.mobiusSaw = src[i++]
  t.mobiusTri = src[i++]
  t.brakeSpeed = src[i++]
  t.crush = src[i++]
  t.posterize = src[i++]
  t.distortion = src[i++]
  t.noise = src[i++]
  t.sweep = src[i++]
  t.fxBeatSec = src[i++]
  t.fxPhase = src[i++]
  t.fxDivisionParity = src[i++]
  i++ // pad roll flag
  i++ // beat roll flag
  // Keep top-level filter fields consistent with transforms.
  p.filterLP = t.filterLP
  p.filterHP = t.filterHP
  p.resonance = t.resonance
}

function blendPacked(a: Float32Array, ao: number, b: Float32Array, bo: number, t: number, out: Float32Array, oo: number): void {
  const k = Math.max(0, Math.min(1, t))
  for (let i = 0; i < PACK_STRIDE; i++) out[oo + i] = a[ao + i] + (b[bo + i] - a[ao + i]) * k
}

/** Sample a sorted (phase, packed) sample list at phase p with seamless wrap interpolation. */
function sampleSorted(
  phases: Float32Array,
  data: Float32Array,
  count: number,
  stride: number,
  p: number,
  cursor: number,
  out: Float32Array,
  outOffset: number,
): { cursor: number; found: boolean } {
  if (count <= 0) return { cursor: 0, found: false }
  const phase = p - Math.floor(p)
  if (count === 1) {
    out.set(data.subarray(0, stride), outOffset)
    return { cursor: 0, found: true }
  }
  const first = phases[0]
  const last = phases[count - 1]
  // Wrap gaps (p before first or after last) blend last → first across the loop boundary.
  if (phase <= first) {
    const span = first + 1 - last
    const t = span > 1e-6 ? (phase + 1 - last) / span : 0
    blendPacked(data, (count - 1) * stride, data, 0, t, out, outOffset)
    return { cursor: 0, found: true }
  }
  if (phase >= last) {
    const span = first + 1 - last
    const t = span > 1e-6 ? (phase - last) / span : 0
    blendPacked(data, (count - 1) * stride, data, 0, t, out, outOffset)
    return { cursor: 0, found: true }
  }
  let c = cursor
  if (c < 0 || c >= count - 1) c = 0
  // If the cursor overshot (phase went backwards), restart.
  if (phases[c] > phase) c = 0
  while (c < count - 2 && phases[c + 1] < phase) c++
  // Defensive fallback if phases are slightly out of order (should never happen).
  while (c > 0 && phases[c] > phase) c--
  const p0 = phases[c]
  const p1 = phases[c + 1]
  const t = p1 > p0 ? (phase - p0) / (p1 - p0) : 0
  blendPacked(data, c * stride, data, (c + 1) * stride, t, out, outOffset)
  return { cursor: c, found: true }
}

export class VisualReplay {
  private readonly timelines = new Map<string, DeckTimeline>()
  private roll: RollState | null = null
  private signature = 0
  private signatureSet = false

  // History ring of recent rendered frames (for FX roll segment capture).
  private readonly ringTimes = new Float64Array(HISTORY_RING_CAP)
  private readonly ringData = new Float32Array(HISTORY_RING_CAP * PACK_STRIDE)
  private ringHead = 0
  private ringCount = 0

  // Per-frame scratch buffers (allocation-free).
  private readonly livePacked = new Float32Array(PACK_STRIDE)
  private readonly outPacked = new Float32Array(PACK_STRIDE)
  private readonly sampleA = new Float32Array(PACK_STRIDE)
  private readonly sampleB = new Float32Array(PACK_STRIDE)
  private readonly lastReplayPacked = new Float32Array(PACK_STRIDE)
  private readonly fadeFromPacked = new Float32Array(PACK_STRIDE)
  private readonly tmpPacked = new Float32Array(PACK_STRIDE)

  private wasReplaying = false
  private fadeActive = false
  private fadeT = 0

  readonly stats: ReplayStats = {
    mode: 'live',
    kind: 'none',
    key: '',
    sampleCount: 0,
    timelineCount: 0,
    fade: 0,
  }

  /** Current replay stats for UI/debug. */
  get isReplaying(): boolean {
    return this.wasReplaying
  }

  get rollingActive(): boolean {
    return !!this.roll?.active
  }

  reset(): void {
    this.timelines.clear()
    this.roll = null
    this.ringHead = 0
    this.ringCount = 0
    this.signatureSet = false
    this.wasReplaying = false
    this.fadeActive = false
    this.fadeT = 0
    this.stats.mode = 'live'
    this.stats.kind = 'none'
    this.stats.key = ''
    this.stats.sampleCount = 0
    this.stats.timelineCount = 0
    this.stats.fade = 0
  }

  /** Invalidate recorded loops (effect / palette / toggle changes) while keeping stats clean. */
  clearTimelines(): void {
    this.timelines.clear()
    this.roll = null
    this.fadeActive = false
    this.wasReplaying = false
  }

  getMemoryBytes(): number {
    let bytes = this.ringData.byteLength + this.ringTimes.byteLength
    bytes += (this.livePacked.byteLength + this.outPacked.byteLength + this.sampleA.byteLength + this.sampleB.byteLength + this.lastReplayPacked.byteLength + this.fadeFromPacked.byteLength + this.tmpPacked.byteLength)
    for (const t of this.timelines.values()) bytes += t.data.byteLength + t.phases.byteLength
    if (this.roll) bytes += this.roll.data.byteLength + this.roll.phases.byteLength + this.roll.capturingData.byteLength + this.roll.capturingU.byteLength
    return bytes
  }

  /**
   * Advance replay for one rendered frame.
   *
   * @param target  resolved replay target (deck loop / slip roll / FX roll / none)
   * @param live    current live VisualParams (with simTime already advanced)
   * @param nowSec  monotonic visual/audio time for history-ring ordering
   * @param dt      frame delta in seconds
   * @param out     receives the params to render (may alias `live` when no replay/fade)
   * @returns true if the output came from a replay (not live)
   */
  update(target: ReplayTarget, live: VisualParams, nowSec: number, dt: number, out: VisualParams): boolean {
    const step = Math.max(0, Math.min(0.1, dt))
    if (!this.signatureSet) {
      this.signature = target.signature
      this.signatureSet = true
    } else if (target.signature !== this.signature) {
      this.signature = target.signature
      this.clearTimelines()
    }

    packParams(live, this.livePacked, 0)

    let replayingNow = false
    let producingReplay = false
    const kind = target.active ? target.kind : 'none'
    if (kind !== 'fx-roll' && kind !== 'pad-roll') this.roll = null

    if (kind === 'deck-loop' || kind === 'deck-roll') {
      const tl = this.ensureTimeline(target)
      if (!tl.complete) {
        // First pass: record live states keyed by audio loop phase.
        if (tl.count === 0) {
          tl.recordStartSec = nowSec
          tl.lastSampleSec = nowSec
        }
        tl.rate = target.rate > 0.05 ? target.rate : 1
        // Wrap detection is robust to skipped frames: any backward phase jump counts, and
        // as a safety net one full loop period of wall time also completes the pass even if
        // very slow frames jumped across the loop boundary without a visible decrease.
        const backward = tl.count > 1 && target.phase < tl.prevPhase - 1e-3
        const largeWrap = tl.count > 1 && tl.prevPhase - target.phase > 0.5 && tl.prevPhase > 0.25
        const expectedPeriod = target.durationSec > 1e-3 ? target.durationSec / Math.max(0.25, Math.min(4, tl.rate)) : 1
        const elapsedComplete = tl.count > 1 && nowSec - tl.recordStartSec >= expectedPeriod * 1.03
        if (backward || largeWrap || elapsedComplete) {
          tl.complete = true
          tl.cursor = 0
          replayingNow = true
        } else {
          this.recordTimelineSample(tl, target.phase)
          tl.prevPhase = target.phase
          tl.lastSampleSec = nowSec
          this.stats.mode = 'recording'
          this.stats.kind = kind
          this.stats.key = target.key
          this.stats.sampleCount = tl.count
        }
      }
      if (tl.complete) {
        const res = sampleSorted(tl.phases, tl.data, tl.count, PACK_STRIDE, target.phase, tl.cursor, this.sampleA, 0)
        tl.cursor = res.cursor
        tl.prevPhase = target.phase
        if (res.found) {
          replayingNow = true
          producingReplay = true
          this.sampleA.copyWithin(0, 0)
          this.outPacked.set(this.sampleA)
        }
      }
    } else if (kind === 'fx-roll' || kind === 'pad-roll') {
      const r = this.updateRoll(target, nowSec, step)
      if (r === 'replaying') {
        replayingNow = true
        producingReplay = true
        this.outPacked.set(this.sampleA)
      } else if (r === 'capturing') {
        this.stats.mode = 'capturing'
        this.stats.kind = kind
        this.stats.key = target.key
      }
    }

    // Transition handling: when replay stops (target gone or switched), cross-fade last replayed → live.
    if (this.wasReplaying && !replayingNow) {
      this.fadeActive = true
      this.fadeT = 0
      this.fadeFromPacked.set(this.lastReplayPacked)
    }
    if (replayingNow) {
      this.lastReplayPacked.set(this.outPacked)
    }

    if (replayingNow) {
      this.fadeActive = false
      unpackParams(this.outPacked, 0, out)
      copyFxFlagsFromLive(live, out)
      copyPost(live.post, out.post)
      this.wasReplaying = true
      this.stats.mode = 'replaying'
      this.stats.kind = kind
      this.stats.key = target.key
      this.stats.fade = 0
      this.stats.sampleCount = this.currentSampleCount(target, kind)
    } else if (this.fadeActive) {
      this.fadeT = Math.min(1, this.fadeT + step / EXIT_FADE_SEC)
      const f = this.fadeT * this.fadeT * (3 - 2 * this.fadeT)
      blendPacked(this.fadeFromPacked, 0, this.livePacked, 0, f, this.outPacked, 0)
      unpackParams(this.outPacked, 0, out)
      copyFxFlagsFromLive(live, out)
      copyPost(live.post, out.post)
      this.wasReplaying = false
      this.stats.mode = 'fading'
      this.stats.kind = kind
      this.stats.key = target.key
      this.stats.fade = this.fadeT
      this.stats.sampleCount = 0
      if (this.fadeT >= 1) {
        this.fadeActive = false
        copyBaseParams(live, out)
      }
    } else {
      copyBaseParams(live, out)
      this.wasReplaying = false
      if (this.stats.mode !== 'capturing' && this.stats.mode !== 'recording') {
        this.stats.mode = 'live'
        this.stats.kind = kind
        this.stats.key = target.key
        this.stats.sampleCount = 0
      }
      this.stats.fade = 0
    }
    this.stats.timelineCount = this.timelines.size
    this.stats.fade = this.fadeActive ? this.fadeT : 0

    // Record the actually rendered frame in the live history ring (used by FX/Pad rolls).
    packParams(out, this.outPacked, 0)
    this.pushRing(nowSec, this.outPacked)

    return replayingNow || this.fadeActive || producingReplay
  }

  /* ------------------------------------------------------------------ */

  private currentSampleCount(target: ReplayTarget, kind: ReplayKind): number {
    if (kind === 'fx-roll' || kind === 'pad-roll') return this.roll?.count ?? 0
    const tl = this.timelines.get(target.key)
    return tl?.count ?? 0
  }

  private ensureTimeline(target: ReplayTarget): DeckTimeline {
    const existing = this.timelines.get(target.key)
    const boundsChanged =
      !existing ||
      existing.kind !== target.kind ||
      Math.abs(existing.startSec - target.startSec) > 1e-4 ||
      Math.abs(existing.endSec - target.endSec) > 1e-4 ||
      Math.abs(existing.beats - target.beats) > 1e-3 ||
      existing.slip !== target.slip
    if (existing && !boundsChanged) return existing
    const tl: DeckTimeline = {
      key: target.key,
      kind: target.kind,
      startSec: target.startSec,
      endSec: target.endSec,
      beats: target.beats,
      slip: target.slip,
      phases: new Float32Array(TIMELINE_CAP),
      data: new Float32Array(TIMELINE_CAP * PACK_STRIDE),
      count: 0,
      complete: false,
      prevPhase: -1,
      cursor: 0,
      recordStartSec: 0,
      lastSampleSec: 0,
      rate: 1,
    }
    // Bound remembered timelines: keep at most 8 keys (4 decks × loop/roll) plus overhead.
    if (this.timelines.size >= 8 && !existing) {
      const firstKey = this.timelines.keys().next().value
      if (firstKey !== undefined) this.timelines.delete(firstKey)
    }
    this.timelines.set(target.key, tl)
    return tl
  }

  private recordTimelineSample(tl: DeckTimeline, phase: number): void {
    const p = phase - Math.floor(phase)
    if (tl.count > 0 && p < tl.phases[tl.count - 1]) {
      // Non-wrap backward jump while recording (seek) → restart the recording pass.
      tl.count = 0
    }
    if (tl.count >= TIMELINE_CAP) {
      // Bounded memory: decimate every second sample (keeps order and full time coverage).
      const half = Math.floor(tl.count / 2)
      for (let i = 0; i < half; i++) {
        tl.phases[i] = tl.phases[i * 2]
        tl.data.copyWithin(i * PACK_STRIDE, i * 2 * PACK_STRIDE, (i * 2 + 1) * PACK_STRIDE)
      }
      tl.count = half
    }
    const idx = tl.count++
    tl.phases[idx] = p
    tl.data.set(this.livePacked, idx * PACK_STRIDE)
  }

  private pushRing(timeSec: number, packed: Float32Array): void {
    if (this.ringCount > 0) {
      const lastIdx = (this.ringHead - 1 + HISTORY_RING_CAP) % HISTORY_RING_CAP
      if (timeSec < this.ringTimes[lastIdx] - 1e-6) {
        // Time went backwards (engine reset): start a fresh ring.
        this.ringHead = 0
        this.ringCount = 0
      }
    }
    const idx = this.ringHead
    this.ringTimes[idx] = timeSec
    this.ringData.set(packed, idx * PACK_STRIDE)
    this.ringHead = (this.ringHead + 1) % HISTORY_RING_CAP
    if (this.ringCount < HISTORY_RING_CAP) this.ringCount++
  }

  private ringEntry(k: number): number {
    // k = 0 oldest .. ringCount-1 newest
    const start = (this.ringHead - this.ringCount + HISTORY_RING_CAP) % HISTORY_RING_CAP
    return (start + k) % HISTORY_RING_CAP
  }

  private updateRoll(target: ReplayTarget, nowSec: number, step: number): 'live' | 'capturing' | 'replaying' {
    const segSec = Math.max(0.02, Math.min(ROLL_MAX_SEC, target.durationSec > 0 ? target.durationSec : ROLL_MAX_SEC))
    const key = target.key
    let r = this.roll
    const changed = !r || r.key !== key || r.kind !== target.kind || Math.abs(r.segSec - segSec) > 1e-4
    if (changed) {
      r = {
        key,
        kind: target.kind,
        active: true,
        segSec,
        capturing: false,
        captureStart: nowSec,
        capturingU: new Float32Array(TIMELINE_CAP),
        capturingData: new Float32Array(TIMELINE_CAP * PACK_STRIDE),
        capturingCount: 0,
        phases: new Float32Array(TIMELINE_CAP),
        data: new Float32Array(TIMELINE_CAP * PACK_STRIDE),
        count: 0,
        cursor: 0,
        lastPhase: -1,
      }
      this.roll = r
      // Try to capture the real visual segment from the recent output history.
      const t1 = nowSec
      const t0 = nowSec - segSec
      let oldest = Infinity
      if (this.ringCount > 0) oldest = this.ringTimes[this.ringEntry(0)]
      if (this.ringCount >= 2 && oldest <= t0 + Math.max(0.03, segSec * 0.12)) {
        // History covers the segment (even if slightly shorter than segSec, stretch it to fill u∈[0,1]).
        const effectiveStart = Math.max(t0, oldest)
        const span = Math.max(1e-4, t1 - effectiveStart)
        let n = 0
        for (let k = 0; k < this.ringCount; k++) {
          const idx = this.ringEntry(k)
          const tm = this.ringTimes[idx]
          if (tm < effectiveStart - 1e-4 || tm > t1 + 1e-4) continue
          if (n >= TIMELINE_CAP) break
          // Down-sample if the ring has more frames than our timeline capacity.
          r.phases[n] = Math.max(0, Math.min(1, (tm - effectiveStart) / span))
          r.data.set(this.ringData.subarray(idx * PACK_STRIDE, (idx + 1) * PACK_STRIDE), n * PACK_STRIDE)
          n++
        }
        if (n >= 2) {
          const capped = this.downsampleToCap(r.phases, r.data, n)
          r.count = capped
          r.capturing = false
        } else {
          r.capturing = true
          r.captureStart = nowSec
          r.capturingCount = 0
        }
      } else {
        // Cold activation: record one segment live, then repeat it.
        r.capturing = true
        r.captureStart = nowSec
        r.capturingCount = 0
      }
    }
    if (!r) return 'live'
    if (r.capturing) {
      const u = Math.min(0.9999, Math.max(0, (nowSec - r.captureStart) / r.segSec))
      // Record the live frame at normalized segment position u.
      if (r.capturingCount < TIMELINE_CAP) {
        const idx = r.capturingCount++
        r.capturingU[idx] = u
        r.capturingData.set(this.livePacked, idx * PACK_STRIDE)
      }
      if (nowSec - r.captureStart >= r.segSec) {
        // Segment complete → freeze it into the looping sample list and replay from phase.
        r.phases.set(r.capturingU.subarray(0, r.capturingCount))
        r.data.set(r.capturingData.subarray(0, r.capturingCount * PACK_STRIDE))
        r.count = r.capturingCount
        r.capturing = false
        r.capturingCount = 0
        r.cursor = 0
      } else {
        this.stats.mode = 'capturing'
        return 'capturing'
      }
    }
    if (r.count <= 0) return 'live'
    const phase = target.phase - Math.floor(target.phase)
    const res = sampleSorted(r.phases, r.data, r.count, PACK_STRIDE, phase, r.cursor, this.sampleA, 0)
    r.cursor = res.cursor
    r.lastPhase = phase
    return res.found ? 'replaying' : 'live'
  }

  private downsampleToCap(phases: Float32Array, data: Float32Array, count: number): number {
    if (count <= TIMELINE_CAP) return count
    const stepF = count / TIMELINE_CAP
    for (let i = 0; i < TIMELINE_CAP; i++) {
      const src = Math.min(count - 1, Math.floor(i * stepF))
      if (src !== i) {
        phases[i] = phases[src]
        data.copyWithin(i * PACK_STRIDE, src * PACK_STRIDE, (src + 1) * PACK_STRIDE)
      }
    }
    return TIMELINE_CAP
  }
}

function copyFxFlagsFromLive(live: VisualParams, out: VisualParams): void {
  // Metadata reflects the current live controller state; the rendered transforms stay replayed.
  const lb = live.beatFx
  const ob = out.beatFx
  ob.effect = lb.effect
  ob.active = lb.active
  ob.feeding = lb.feeding
  ob.route = lb.route
  ob.routeWeight = lb.routeWeight
  ob.level = lb.level
  ob.wet = lb.wet
  ob.depth = lb.depth
  ob.time = lb.time
  ob.feedback = lb.feedback
  ob.beats = lb.beats
  ob.beatSec = lb.beatSec
  ob.divisionPhase = lb.divisionPhase
  ob.tail = lb.tail
  ob.rollActive = lb.rollActive
  ob.rollBeats = lb.rollBeats
  const lp = live.padFx
  const op = out.padFx
  op.effect = lp.effect
  op.active = lp.active
  op.feeding = lp.feeding
  op.route = lp.route
  op.routeWeight = lp.routeWeight
  op.level = lp.level
  op.wet = lp.wet
  op.depth = lp.depth
  op.time = lp.time
  op.feedback = lp.feedback
  op.beats = lp.beats
  op.beatSec = lp.beatSec
  op.divisionPhase = lp.divisionPhase
  op.tail = lp.tail
  op.rollActive = lp.rollActive
  op.rollBeats = lp.rollBeats
  op.activeDeck = lp.activeDeck
  op.presetId = lp.presetId
  out.source = live.source
  out.loopIndicator = live.loopIndicator
  out.rollIndicator = live.rollIndicator
  out.masterLevel = live.masterLevel
  out.masterDrive = live.masterDrive
  out.trimDrive = live.trimDrive
  out.crossfaderBalance = live.crossfaderBalance
  out.crossfaderLeft = live.crossfaderLeft
  out.crossfaderRight = live.crossfaderRight
  out.samplerEnergy = live.samplerEnergy
  out.grooveEnergy = live.grooveEnergy
  out.routeWeight = live.routeWeight
}

/** Resolve target signature: changes when the live look/effect/toggles change (invalidates replay). */
export function replaySignature(settings: {
  effect: number
  palette: number
  autoPalette: boolean
  audioReact: boolean
  controllerReact: boolean
  source: string | number
  post: { mirror: boolean; mirrorX: number; mirrorY: number; lut: boolean; lutLook: number; depth: boolean }
}): number {
  // FNV-1a style mixed hash → positive 31-bit int.
  let h = 2166136261
  const mix = (v: number) => {
    h ^= Math.round(v * 1000) | 0
    h = Math.imul(h, 16777619)
  }
  mix(settings.effect)
  mix(settings.palette)
  mix(settings.autoPalette ? 1 : 0)
  mix(settings.audioReact ? 1 : 0)
  mix(settings.controllerReact ? 1 : 0)
  mix(typeof settings.source === 'number' ? settings.source + 1 : 0)
  mix(settings.post.mirror ? 1 : 0)
  mix(settings.post.mirrorX)
  mix(settings.post.mirrorY)
  mix(settings.post.lut ? 1 : 0)
  mix(settings.post.lutLook)
  mix(settings.post.depth ? 1 : 0)
  return h >>> 0
}

/** Pure helper: compute loop phase (0..1) from a loop-wrapped track position. */
export function loopPhase(positionSec: number, startSec: number, endSec: number): number {
  const len = endSec - startSec
  if (!(len > 1e-6)) return 0
  const x = (positionSec - startSec) / len
  return x - Math.floor(x)
}

/** Clamp visual loop / roll length in beats to the supported 1/32 .. 64 range. */
export function clampLoopBeats(beats: number): number {
  return Math.max(1 / 32, Math.min(64, Number.isFinite(beats) ? beats : 4))
}
