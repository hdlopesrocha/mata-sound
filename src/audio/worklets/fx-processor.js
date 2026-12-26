/**
 * MATA Sound — multi-purpose FX AudioWorkletProcessor.
 *
 * One processor implementation is used for:
 *   - the Beat FX unit (19 effects, tempo synced via `beatSec`)
 *   - Pad FX units (one per deck, momentary presets)
 *   - Sound Color FX strips (7 effects, bipolar knob `value`)
 *
 * The processor always renders the routed signal: when `active` is false (or the
 * SC FX knob is centred) it passes the dry signal through unchanged.
 *
 * All effects are real sample-level DSP. No DOM / allocation in the inner loops
 * (buffers are allocated lazily when an effect needs them).
 */

const TWO_PI = 2 * Math.PI
const MAX_DELAY_SEC = 3.2

class FxProcessor extends AudioWorkletProcessor {
  constructor() {
    super()
    this.port.onmessage = (e) => this.onMessage(e.data)
    this.effect = 'none'
    this.active = false
    this.beatSec = 0.5
    this.level = 0.5
    this.wet = 0.6
    this.depth = 0.5
    this.time = 0.5
    this.feedback = 0.5
    this.value = 0 // SC FX bipolar
    this.enabled = true
    this.feed = true
    this.sc = false
    this.delayL = null
    this.delayR = null
    this.delayWrite = 0
    this.histL = null
    this.histR = null
    this.histAbs = 0
    this.histFilled = 0
    this.grainL = null
    this.grainR = null
    this.grainWrite = 0
    this.grains = [
      { pos: 0, age: 2048, active: false },
      { pos: 0, age: 2048, active: false },
    ]
    this.grainClock = 0
    this.prevShiftL = 0
    this.prevShiftR = 0
    // one-pole / svf states
    this.st = this.makeStates()
    // reverb
    this.rev = null
    // lfo
    this.lfoPhase = 0
    this.gatePhase = 0
    this.gateEnv = 0
    this.transEnv = 0
    this.wasActive = false
    this.wasProcessing = false
    this.rollLen = 0
    this.rollStart = 0
    this.rollPos = 0
    this.rollPriming = false
    this.brakePos = 0
    this.brakeDry = false
    this.brakeElapsed = 0
    this.brakeTotal = 1
    this.crushHoldL = 0
    this.crushHoldR = 0
    this.crushCounter = 0
    this.filterSmoothL = 20000
    this.filterSmoothR = 20000
    this.noiseState = 22222
    this.tmp = [0, 0]
  }

  makeStates() {
    return {
      lp1L: 0, lp1R: 0, lp2L: 0, lp2R: 0,
      svfLowL: 0, svfBandL: 0, svfLowR: 0, svfBandR: 0,
      hp1L: 0, hp1R: 0,
      flangerL: 0, flangerR: 0,
      phaserX: new Float32Array(12), phaserY: new Float32Array(12),
      // dedicated low-cut echo high-pass states (never shared with filter cutoff smoothing)
      hpEchoL: 0, hpEchoR: 0,
      // filter cutoff smoothers (per channel)
      filterSmoothL: 20000, filterSmoothR: 20000,
    }
  }

  onMessage(m) {
    if (!m || !m.type) return
    if (m.type === 'set') {
      const prevEffect = this.effect
      const prevActive = this.active
      const prevEnabled = this.enabled
      const effectChanged = m.effect !== undefined && m.effect !== this.effect
      if (m.effect !== undefined) this.effect = m.effect
      if (m.active !== undefined) this.active = !!m.active
      if (m.beatSec !== undefined) this.beatSec = Math.max(0.02, Math.min(4, m.beatSec))
      if (m.level !== undefined) this.level = Math.max(0, Math.min(1, m.level))
      if (m.wet !== undefined) this.wet = Math.max(0, Math.min(1, m.wet))
      if (m.depth !== undefined) this.depth = Math.max(0, Math.min(1, m.depth))
      if (m.time !== undefined) this.time = Math.max(0, Math.min(1, m.time))
      if (m.feedback !== undefined) this.feedback = Math.max(0, Math.min(1, m.feedback))
      if (m.value !== undefined) this.value = Math.max(-1, Math.min(1, m.value))
      if (m.enabled !== undefined) this.enabled = !!m.enabled
      if (m.feed !== undefined) this.feed = !!m.feed
      // Sound Color FX units are identified by the `sc:` effect prefix; derive the
      // processing mode from the central effect id so it can never drift out of sync.
      this.sc = typeof this.effect === 'string' && this.effect.startsWith('sc:')
      const switchedOffByActive = !this.sc && prevActive && !this.active
      const switchedOffByEnabled = this.sc && prevEnabled && !this.enabled
      if (effectChanged || switchedOffByActive || switchedOffByEnabled || prevEffect !== this.effect) {
        this.resetEffectState()
      }
    } else if (m.type === 'reset') {
      this.active = false
      this.resetEffectState()
    } else if (m.type === 'resetState') {
      // Clear tails/buffers while keeping the configured active state (used on route changes).
      this.resetEffectState()
    }
  }

  resetEffectState() {
    this.st = this.makeStates()
    this.wasProcessing = false
    if (this.delayL) {
      this.delayL.fill(0)
      this.delayR.fill(0)
    }
    this.delayWrite = 0
    if (this.histL) {
      this.histL.fill(0)
      this.histR.fill(0)
    }
    this.histAbs = 0
    this.histFilled = 0
    if (this.grainL) {
      this.grainL.fill(0)
      this.grainR.fill(0)
    }
    this.grainWrite = 0
    if (this.rev) {
      for (const c of this.rev.combL) { c.buf.fill(0); c.idx = 0; c.store = 0 }
      for (const c of this.rev.combR) { c.buf.fill(0); c.idx = 0; c.store = 0 }
      for (const a of this.rev.apL) { a.buf.fill(0); a.idx = 0 }
      for (const a of this.rev.apR) { a.buf.fill(0); a.idx = 0 }
    }
    this.grains[0].active = false
    this.grains[1].active = false
    this.grainClock = 0
    this.prevShiftL = 0
    this.prevShiftR = 0
    this.lfoPhase = 0
    this.gatePhase = 0
    this.gateEnv = 0
    this.transEnv = 0
    this.wasActive = false
    this.wasProcessing = false
    this.rollLen = 0
    this.rollStart = 0
    this.rollPos = 0
    this.rollPriming = false
    this.brakePos = 0
    this.brakeElapsed = 0
    this.brakeDry = false
    this.crushHoldL = 0
    this.crushHoldR = 0
    this.crushCounter = 0
    this.zeroBlock = null
  }

  ensureDelay() {
    if (!this.delayL) {
      const n = Math.ceil(MAX_DELAY_SEC * sampleRate) + 4
      this.delayL = new Float32Array(n)
      this.delayR = new Float32Array(n)
    }
  }

  ensureHistory() {
    if (!this.histL) {
      const n = Math.ceil(2.5 * sampleRate) + 4
      this.histL = new Float32Array(n)
      this.histR = new Float32Array(n)
    }
  }

  ensureGrain() {
    if (!this.grainL) {
      const n = 16384 // ~0.34 s at 48k
      this.grainL = new Float32Array(n)
      this.grainR = new Float32Array(n)
    }
  }

  ensureReverb() {
    if (this.rev) return this.rev
    const scale = sampleRate / 44100
    const combTuning = [1116, 1188, 1277, 1356, 1422, 1491]
    const apTuning = [556, 441, 341]
    const mk = (len) => ({ buf: new Float32Array(Math.max(8, Math.round(len * scale))), idx: 0, store: 0 })
    const rev = {
      combL: combTuning.map((l) => mk(l)),
      combR: combTuning.map((l) => mk(l + 23)),
      apL: apTuning.map((l) => mk(l)),
      apR: apTuning.map((l) => mk(l + 23)),
    }
    this.rev = rev
    return rev
  }

  nextNoise() {
    let x = this.noiseState
    x ^= x << 13
    x ^= x >>> 17
    x ^= x << 5
    this.noiseState = x | 0
    return ((x >>> 0) / 0xffffffff) * 2 - 1
  }

  process(inputs, outputs) {
    const input = inputs[0]
    const output = outputs[0]
    const outL = output[0]
    const outR = output[1] || output[0]
    const inL = input && input[0] ? input[0] : null
    const inR = input && input[1] ? input[1] : inL
    const n = outL.length
    if (!inL) {
      outL.fill(0)
      outR.fill(0)
      return true
    }

    // Compute effective wetness
    let wetMix = 0
    if (this.sc) {
      wetMix = this.enabled ? Math.min(1, Math.abs(this.value) * 2.5) : 0
      if (Math.abs(this.value) < 0.004) wetMix = 0
    } else {
      wetMix = this.active ? this.wet : 0
    }

    const fx = this.effect
    if (fx === 'none' || wetMix <= 0) {
      // When a previously-processing effect becomes bypassed (wet=0 / knob centred),
      // clear its internal buffers so no stale tail can re-emerge when re-enabled.
      if (this.wasProcessing) this.resetEffectState()
      outL.set(inL)
      outR.set(inR)
      // No effect is rendering this block: the next processing block starts fresh
      // (roll/brake must re-anchor at the current history position).
      this.wasActive = false
      // keep history recording for capture-type effects so activation is seamless
      if (fx === 'roll' || fx === 'vinylBrake' || fx === 'sc:pitch') this.recordHistory(inL, inR, n)
      return true
    }
    this.wasProcessing = true
    // Release FX cuts the input feed while the effect keeps running its tail on zero input.
    let feedL = inL
    let feedR = inR
    if (!this.feed) {
      if (!this.zeroBlock || this.zeroBlock.length !== n) this.zeroBlock = new Float32Array(n)
      else this.zeroBlock.fill(0)
      feedL = this.zeroBlock
      feedR = this.zeroBlock
    }

    switch (fx) {
      case 'delay':
      case 'echo':
      case 'lowCutEcho':
      case 'pingPong':
        this.renderEcho(feedL, feedR, outL, outR, n, wetMix, fx)
        break
      case 'reverb':
      case 'sc:space':
        this.renderReverb(feedL, feedR, outL, outR, n, wetMix)
        break
      case 'flanger':
        this.renderFlanger(feedL, feedR, outL, outR, n, wetMix, 1)
        break
      case 'sc:sweep':
        this.renderFlanger(feedL, feedR, outL, outR, n, wetMix, 2)
        break
      case 'phaser':
        this.renderPhaser(feedL, feedR, outL, outR, n, wetMix)
        break
      case 'filter':
      case 'sc:filter':
        this.renderFilter(feedL, feedR, outL, outR, n, wetMix)
        break
      case 'trans':
        this.renderTrans(feedL, feedR, outL, outR, n, wetMix)
        break
      case 'roll':
        this.renderRoll(feedL, feedR, outL, outR, n, wetMix)
        break
      case 'vinylBrake':
        this.renderBrake(feedL, feedR, outL, outR, n, wetMix)
        break
      case 'bitCrusher':
      case 'sc:crush':
        this.renderCrusher(feedL, feedR, outL, outR, n, wetMix, fx === 'sc:crush')
        break
      case 'distortion':
        this.renderDistortion(feedL, feedR, outL, outR, n, wetMix)
        break
      case 'noise':
      case 'sc:noise':
        if (!this.feed) {
          outL.fill(0)
          outR.fill(0)
        } else {
          this.renderNoise(feedL, feedR, outL, outR, n, wetMix)
        }
        break
      case 'pitch':
      case 'helix':
      case 'spiral':
      case 'sc:pitch':
        this.renderPitch(feedL, feedR, outL, outR, n, wetMix, fx)
        break
      case 'mobiusSaw':
      case 'mobiusTri':
        this.renderMobius(feedL, feedR, outL, outR, n, wetMix, fx === 'mobiusTri')
        break
      case 'sc:dubEcho':
        this.renderEcho(feedL, feedR, outL, outR, n, wetMix, 'lowCutEcho')
        break
      default:
        outL.set(feedL)
        outR.set(feedR)
        break
    }
    this.wasActive = this.active
    return true
  }

  recordHistory(inL, inR, n) {
    this.ensureHistory()
    const len = this.histL.length
    for (let i = 0; i < n; i++) {
      const idx = this.histAbs % len
      this.histL[idx] = inL[i]
      this.histR[idx] = inR[i]
      this.histAbs++
    }
    this.histFilled = Math.min(len, this.histFilled + n)
  }

  /* ------------------------------------------------------------ echo family */
  renderEcho(inL, inR, outL, outR, n, wet, kind) {
    this.ensureDelay()
    const bufL = this.delayL
    const bufR = this.delayR
    const len = bufL.length
    const noteSec = this.beatSec * (0.5 + this.time)
    const delaySamples = Math.max(8, Math.min(len - 4, Math.floor(noteSec * sampleRate)))
    const fb = Math.min(0.88, 0.12 + this.feedback * 0.78)
    const hpCoeff = Math.exp((-TWO_PI * (kind === 'lowCutEcho' || kind === 'sc:dubEcho' ? 320 : 20)) / sampleRate)
    let hpStateL = this.st.hpEchoL
    let hpStateR = this.st.hpEchoR
    // Ping-pong uses a single mono delay line mirrored with double delay.
    let w = this.delayWrite
    for (let i = 0; i < n; i++) {
      let l = inL[i]
      let r = inR[i]
      if (kind === 'lowCutEcho') {
        hpStateL = hpCoeff * hpStateL + (1 - hpCoeff) * l
        hpStateR = hpCoeff * hpStateR + (1 - hpCoeff) * r
        l = l - hpStateL
        r = r - hpStateR
      }
      let readIdx = w - delaySamples
      if (readIdx < 0) readIdx += len
      if (kind === 'pingPong') {
        const mono = (l + r) * 0.5
        const readMono = bufL[readIdx]
        let read2 = w - delaySamples * 2
        if (read2 < 0) read2 += len
        const readMono2 = bufL[read2]
        bufL[w] = mono + readMono2 * fb
        const wetL = readMono
        const wetR = readMono2
        bufR[w] = 0
        outL[i] = (inL[i] + wetL * wet * 1.0) * 0.92
        outR[i] = (inR[i] + wetR * wet * 1.0) * 0.92
      } else {
        const dl = bufL[readIdx]
        const dr = bufR[readIdx]
        if (kind === 'lowCutEcho') {
          bufL[w] = Math.tanh(l + dl * fb)
          bufR[w] = Math.tanh(r + dr * fb)
        } else {
          bufL[w] = l + dl * fb
          bufR[w] = r + dr * fb
        }
        outL[i] = inL[i] + dl * wet * 0.9
        outR[i] = inR[i] + dr * wet * 0.9
      }
      w++
      if (w >= len) w = 0
    }
    this.delayWrite = w
    this.st.hpEchoL = hpStateL
    this.st.hpEchoR = hpStateR
  }

  /* ------------------------------------------------------------ reverb */
  renderReverb(inL, inR, outL, outR, n, wet) {
    const rev = this.ensureReverb()
    const fb = 0.68 + this.feedback * 0.27
    const damp = 0.15 + this.depth * 0.5
    const isSc = this.sc
    for (let i = 0; i < n; i++) {
      const input = (inL[i] + inR[i]) * 0.25
      let accL = 0
      let accR = 0
      for (let c = 0; c < rev.combL.length; c++) {
        const cl = rev.combL[c]
        let y = cl.buf[cl.idx]
        cl.store = y * (1 - damp) + cl.store * damp
        cl.buf[cl.idx] = input + cl.store * fb
        cl.idx++
        if (cl.idx >= cl.buf.length) cl.idx = 0
        accL += y
        const cr = rev.combR[c]
        y = cr.buf[cr.idx]
        cr.store = y * (1 - damp) + cr.store * damp
        cr.buf[cr.idx] = input + cr.store * fb
        cr.idx++
        if (cr.idx >= cr.buf.length) cr.idx = 0
        accR += y
      }
      for (let a = 0; a < rev.apL.length; a++) {
        const al = rev.apL[a]
        const bufOut = al.buf[al.idx]
        const outv = -accL + bufOut
        al.buf[al.idx] = accL + bufOut * 0.5
        al.idx++
        if (al.idx >= al.buf.length) al.idx = 0
        accL = outv
        const ar = rev.apR[a]
        const bufOutR = ar.buf[ar.idx]
        const outR2 = -accR + bufOutR
        ar.buf[ar.idx] = accR + bufOutR * 0.5
        ar.idx++
        if (ar.idx >= ar.buf.length) ar.idx = 0
        accR = outR2
      }
      const levelScale = isSc ? 1.6 : 1.0
      outL[i] = inL[i] + accL * wet * levelScale * (0.4 + this.level * 0.8)
      outR[i] = inR[i] + accR * wet * levelScale * (0.4 + this.level * 0.8)
    }
  }

  /* ------------------------------------------------------------ flanger / sweep */
  renderFlanger(inL, inR, outL, outR, n, wet, flavour) {
    this.ensureDelay()
    const bufL = this.delayL
    const bufR = this.delayR
    const len = bufL.length
    const rate = flavour === 2 ? 0.08 + Math.abs(this.value) * 0.8 : 0.1 + this.time * 1.6
    const depthMs = flavour === 2 ? 0.4 + Math.abs(this.value) * 5 : 0.3 + this.level * 5.5
    const fb = flavour === 2 ? 0.45 : this.feedback * 0.8
    const amount = flavour === 2 ? 1 : 1
    let w = this.delayWrite
    for (let i = 0; i < n; i++) {
      this.lfoPhase += rate / sampleRate
      if (this.lfoPhase >= 1) this.lfoPhase -= 1
      const lfoL = 0.5 - 0.5 * Math.cos(TWO_PI * this.lfoPhase)
      const lfoR = 0.5 - 0.5 * Math.cos(TWO_PI * (this.lfoPhase + 0.25))
      const dL = (0.3 + lfoL * depthMs) * 0.001 * sampleRate + 1
      const dR = (0.3 + lfoR * depthMs) * 0.001 * sampleRate + 1
      let rl = w - dL
      if (rl < 0) rl += len
      let rr = w - dR
      if (rr < 0) rr += len
      const i0l = Math.floor(rl)
      const fL = rl - i0l
      const i1l = (i0l + 1) % len
      const dl = bufL[i0l] * (1 - fL) + bufL[i1l] * fL
      const i0r = Math.floor(rr)
      const fR = rr - i0r
      const i1r = (i0r + 1) % len
      const dr = bufR[i0r] * (1 - fR) + bufR[i1r] * fR
      bufL[w] = inL[i] + dl * fb
      bufR[w] = inR[i] + dr * fb
      const procL = (inL[i] + dl * 0.9) * 0.8 * amount
      const procR = (inR[i] + dr * 0.9) * 0.8 * amount
      outL[i] = inL[i] + (procL - inL[i]) * (flavour === 2 ? wet : wet)
      outR[i] = inR[i] + (procR - inR[i]) * wet
      w++
      if (w >= len) w = 0
    }
    this.delayWrite = w
  }

  /* ------------------------------------------------------------ phaser */
  renderPhaser(inL, inR, outL, outR, n, wet) {
    const stages = 6
    const rate = 0.1 + this.time * 1.8
    const depth = 0.3 + this.level * 0.7
    const fb = this.feedback * 0.7
    const px = this.st.phaserX
    const py = this.st.phaserY
    let fbL = 0
    let fbR = 0
    for (let i = 0; i < n; i++) {
      this.lfoPhase += rate / sampleRate
      if (this.lfoPhase >= 1) this.lfoPhase -= 1
      const lfo = 0.5 - 0.5 * Math.cos(TWO_PI * this.lfoPhase)
      const fc = 180 * Math.pow(2, lfo * depth * 5)
      const t = Math.tan((Math.PI * fc) / sampleRate)
      const a = (t - 1) / (t + 1)
      let xl = inL[i] + fbL * fb
      let xr = inR[i] + fbR * fb
      for (let s = 0; s < stages; s++) {
        const yl = -a * xl + px[s] + a * py[s]
        px[s] = xl
        py[s] = yl
        xl = yl
        const yr = -a * xr + px[s + stages] + a * py[s + stages]
        px[s + stages] = xr
        py[s + stages] = yr
        xr = yr
      }
      fbL = xl
      fbR = xr
      const procL = inL[i] * 0.65 + xl * 0.75
      const procR = inR[i] * 0.65 + xr * 0.75
      outL[i] = inL[i] + (procL - inL[i]) * wet
      outR[i] = inR[i] + (procR - inR[i]) * wet
    }
  }

  /* ------------------------------------------------------------ filter (SVF) */
  renderFilter(inL, inR, outL, outR, n, wet) {
    const isSc = this.sc
    const st = this.st
    let lowL = st.svfLowL
    let bandL = st.svfBandL
    let lowR = st.svfLowR
    let bandR = st.svfBandR
    let cutoff
    let mode // 0 lowpass, 1 highpass
    if (isSc) {
      const v = this.value
      if (v >= 0) {
        cutoff = 20 * Math.pow(8000 / 20, v)
        mode = 1
      } else {
        cutoff = 20000 * Math.pow(120 / 20000, -v)
        mode = 0
      }
    } else {
      const lv = this.level
      if (lv < 0.5) {
        cutoff = 20000 * Math.pow(120 / 20000, (0.5 - lv) * 2)
        mode = 0
      } else {
        cutoff = 20 * Math.pow(8000 / 20, (lv - 0.5) * 2)
        mode = 1
      }
    }
    cutoff = Math.max(30, Math.min(sampleRate / 6.5, cutoff))
    // smooth cutoff per block (parameter zipper protection) — dedicated filter state
    const smoothL = st.filterSmoothL + (cutoff - st.filterSmoothL) * 0.25
    st.filterSmoothL = smoothL
    st.filterSmoothR = smoothL
    const f = 2 * Math.sin((Math.PI * Math.min(smoothL, sampleRate / 6.5)) / sampleRate)
    const q = 0.55 // damping (resonance ~ Q 1.8)
    for (let i = 0; i < n; i++) {
      lowL += f * bandL
      const highL = inL[i] - lowL - q * bandL
      bandL += f * highL
      lowR += f * bandR
      const highR = inR[i] - lowR - q * bandR
      bandR += f * highR
      const procL = mode === 0 ? lowL : highL
      const procR = mode === 0 ? lowR : highR
      outL[i] = inL[i] + (procL - inL[i]) * wet
      outR[i] = inR[i] + (procR - inR[i]) * wet
    }
    st.svfLowL = lowL
    st.svfBandL = bandL
    st.svfLowR = lowR
    st.svfBandR = bandR
  }

  /* ------------------------------------------------------------ trans (gate) */
  renderTrans(inL, inR, outL, outR, n, wet) {
    const period = this.beatSec
    const step = 1 / (period * sampleRate)
    const smooth = 0.0015 + (1 - this.depth) * 0.03
    let phase = this.gatePhase
    let env = this.gateEnv
    for (let i = 0; i < n; i++) {
      phase += step
      if (phase >= 1) phase -= 1
      const target = phase < 0.5 ? 1 : 0
      env += (target - env) * smooth
      const g = 1 - wet * (1 - env)
      outL[i] = inL[i] * g
      outR[i] = inR[i] * g
    }
    this.gatePhase = phase
    this.gateEnv = env
  }

  /* ------------------------------------------------------------ roll / brake (history) */
  renderRoll(inL, inR, outL, outR, n, wet) {
    this.ensureHistory()
    const len = this.histL.length
    if (!this.wasActive) {
      this.rollLen = Math.max(64, Math.min(len - 8, Math.floor(Math.min(1.5, this.beatSec) * sampleRate)))
      this.rollPos = 0
      if (this.histFilled >= this.rollLen) {
        this.rollStart = ((this.histAbs - this.rollLen) % len + len) % len
        this.rollPriming = false
      } else {
        // Not enough captured history yet (e.g. cold activation): pass dry audio while
        // filling the roll window instead of attenuating/silencing the bus.
        this.rollStart = 0
        this.rollPriming = true
      }
    }
    for (let i = 0; i < n; i++) {
      // record input (for future rolls)
      const widx = this.histAbs % len
      this.histL[widx] = inL[i]
      this.histR[widx] = inR[i]
      this.histAbs++
      if (this.histFilled < len) this.histFilled++
      if (this.rollPriming) {
        outL[i] = inL[i]
        outR[i] = inR[i]
        if (this.histFilled >= this.rollLen) {
          this.rollStart = ((this.histAbs - this.rollLen) % len + len) % len
          this.rollPos = 0
          this.rollPriming = false
        }
        continue
      }
      let ridx = this.rollStart + this.rollPos
      if (ridx >= len) ridx -= len
      const rl = this.histL[ridx]
      const rr = this.histR[ridx]
      this.rollPos++
      if (this.rollPos >= this.rollLen) this.rollPos = 0
      outL[i] = inL[i] + (rl - inL[i]) * wet
      outR[i] = inR[i] + (rr - inR[i]) * wet
    }
  }

  renderBrake(inL, inR, outL, outR, n, wet) {
    this.ensureHistory()
    const len = this.histL.length
    if (!this.wasActive) {
      this.brakePos = Math.max(0, this.histAbs - 2)
      this.brakeElapsed = 0
      this.brakeTotal = Math.max(0.25, Math.min(2.2, this.beatSec * 2))
      this.brakeDry = this.histFilled < 64
    }
    const totalSamples = this.brakeTotal * sampleRate
    for (let i = 0; i < n; i++) {
      const widx = this.histAbs % len
      this.histL[widx] = inL[i]
      this.histR[widx] = inR[i]
      this.histAbs++
      if (this.histFilled < len) this.histFilled++
      if (this.brakeDry) {
        outL[i] = inL[i]
        outR[i] = inR[i]
        continue
      }
      const t = this.brakeElapsed / totalSamples
      const speed = t >= 1 ? 0 : Math.pow(1 - t, 1.7)
      this.brakeElapsed++
      // read interpolated from history at brakePos
      let p = this.brakePos
      if (p > this.histAbs - 1) p = this.histAbs - 1
      const p0 = Math.floor(p)
      const fr = p - p0
      const i0 = ((p0 % len) + len) % len
      const i1 = (i0 + 1) % len
      const l = this.histL[i0] * (1 - fr) + this.histL[i1] * fr
      const r = this.histR[i0] * (1 - fr) + this.histR[i1] * fr
      this.brakePos += speed
      const procL = speed > 0 ? l : 0
      const procR = speed > 0 ? r : 0
      outL[i] = inL[i] + (procL - inL[i]) * wet
      outR[i] = inR[i] + (procR - inR[i]) * wet
    }
  }

  /* ------------------------------------------------------------ bit crusher */
  renderCrusher(inL, inR, outL, outR, n, wet, isSc) {
    const amount = isSc ? Math.abs(this.value) : this.level
    const bits = Math.max(1.2, 16 - amount * 14)
    const steps = Math.pow(2, bits - 1)
    const reduce = 1 + amount * (isSc ? 35 : 28)
    let holdL = this.crushHoldL
    let holdR = this.crushHoldR
    let counter = this.crushCounter
    for (let i = 0; i < n; i++) {
      if (counter <= 0) {
        counter += reduce
        holdL = Math.round(inL[i] * steps) / steps
        holdR = Math.round(inR[i] * steps) / steps
      }
      counter -= 1
      outL[i] = inL[i] + (holdL - inL[i]) * wet
      outR[i] = inR[i] + (holdR - inR[i]) * wet
    }
    this.crushHoldL = holdL
    this.crushHoldR = holdR
    this.crushCounter = Math.max(0, counter)
  }

  /* ------------------------------------------------------------ distortion / noise */
  renderDistortion(inL, inR, outL, outR, n, wet) {
    const drive = 1 + this.level * 30
    const norm = Math.tanh(drive)
    for (let i = 0; i < n; i++) {
      const l = Math.tanh(inL[i] * drive) / norm
      const r = Math.tanh(inR[i] * drive) / norm
      outL[i] = inL[i] + (l - inL[i]) * wet
      outR[i] = inR[i] + (r - inR[i]) * wet
    }
  }

  renderNoise(inL, inR, outL, outR, n, wet) {
    const amount = this.sc ? Math.abs(this.value) : this.level
    const gain = 0.55 * wet
    for (let i = 0; i < n; i++) {
      const nz = this.nextNoise() * gain
      outL[i] = inL[i] + nz * (0.8 + 0.2 * amount)
      outR[i] = inR[i] + nz * (0.8 - 0.2 * amount) * 0.9 + this.nextNoise() * gain * 0.1
    }
  }

  /* ------------------------------------------------------------ pitch family (granular) */
  renderPitch(inL, inR, outL, outR, n, wet, kind) {
    this.ensureGrain()
    const bufL = this.grainL
    const bufR = this.grainR
    const len = bufL.length
    const G = 2048
    const H = 1024
    let ratio = 1
    let fb = 0
    let solo = false
    if (kind === 'pitch') {
      ratio = Math.pow(2, ((this.level - 0.5) * 24) / 12)
    } else if (kind === 'helix') {
      ratio = Math.pow(2, (5 + this.level * 7) / 12)
      fb = 0.15 + this.feedback * 0.4
      solo = false
    } else if (kind === 'spiral') {
      ratio = Math.pow(2, (7 + this.level * 5) / 12)
      fb = 0.25 + this.feedback * 0.45
    } else {
      // sc:pitch — pitch down up to 7 semitones
      ratio = Math.pow(2, (-Math.abs(this.value) * 7) / 12)
      fb = 0
    }
    ratio = Math.max(0.55, Math.min(1.9, ratio))
    for (let i = 0; i < n; i++) {
      const writePos = this.grainWrite % len
      const wetInL = inL[i] + this.prevShiftL * fb
      const wetInR = inR[i] + this.prevShiftR * fb
      bufL[writePos] = wetInL
      bufR[writePos] = wetInR
      // start a new grain every H samples
      if (this.grainClock % H === 0) {
        const gi = (this.grainClock / H) & 1
        const g = this.grains[gi]
        g.pos = this.grainWrite - G
        g.age = 0
        g.active = true
      }
      let accL = 0
      let accR = 0
      for (let gi = 0; gi < 2; gi++) {
        const g = this.grains[gi]
        if (!g.active) continue
        if (g.age >= G) {
          g.active = false
          continue
        }
        const rp = g.pos
        const i0 = ((Math.floor(rp) % len) + len) % len
        const i1 = (i0 + 1) % len
        const fr = rp - Math.floor(rp)
        const w = 0.5 - 0.5 * Math.cos((TWO_PI * g.age) / G)
        accL += (bufL[i0] * (1 - fr) + bufL[i1] * fr) * w
        accR += (bufR[i0] * (1 - fr) + bufR[i1] * fr) * w
        g.pos += ratio
        g.age++
      }
      this.grainWrite++
      this.grainClock++
      this.prevShiftL = accL
      this.prevShiftR = accR
      if (solo) {
        outL[i] = accL
        outR[i] = accR
      } else if (kind === 'sc:pitch') {
        outL[i] = inL[i] + (accL - inL[i]) * wet
        outR[i] = inR[i] + (accR - inR[i]) * wet
      } else if (kind === 'helix' || kind === 'spiral') {
        // send style shimmer: dry + shifted (feedback already inside the shifter)
        outL[i] = inL[i] + accL * wet * 1.1
        outR[i] = inR[i] + accR * wet * 1.1
      } else {
        outL[i] = inL[i] + (accL - inL[i]) * wet
        outR[i] = inR[i] + (accR - inR[i]) * wet
      }
    }
  }

  /* ------------------------------------------------------------ mobius (LFO bandpass) */
  renderMobius(inL, inR, outL, outR, n, wet, triangle) {
    const st = this.st
    let lowL = st.svfLowL
    let bandL = st.svfBandL
    let lowR = st.svfLowR
    let bandR = st.svfBandR
    const cycle = Math.max(0.25, this.beatSec * 4)
    const amount = 0.25 + this.level * 0.75
    for (let i = 0; i < n; i++) {
      this.lfoPhase += 1 / (cycle * sampleRate)
      if (this.lfoPhase >= 1) this.lfoPhase -= 1
      const p = this.lfoPhase
      // Mobius Saw = rising linear ramp; Mobius Tri = symmetric triangle (distinct DSP).
      const lfo = triangle ? 1 - 4 * Math.abs(p - 0.5) : 2 * p - 1
      const fc = Math.max(60, Math.min(sampleRate / 7, 320 * Math.pow(2, lfo * 3 * amount)))
      const f = 2 * Math.sin((Math.PI * fc) / sampleRate)
      const q = 0.35
      lowL += f * bandL
      const highL = inL[i] - lowL - q * bandL
      bandL += f * highL
      lowR += f * bandR
      const highR = inR[i] - lowR - q * bandR
      bandR += f * highR
      const procL = inL[i] * 0.45 + bandL * 1.1
      const procR = inR[i] * 0.45 + bandR * 1.1
      outL[i] = inL[i] + (procL - inL[i]) * wet
      outR[i] = inR[i] + (procR - inR[i]) * wet
    }
    st.svfLowL = lowL
    st.svfBandL = bandL
    st.svfLowR = lowR
    st.svfBandR = bandR
  }
}

registerProcessor('fx-processor', FxProcessor)
