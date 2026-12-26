/**
 * MATA Sound — Groove Circuit AudioWorkletProcessor (one per deck).
 *
 * IMPORTANT: this processor implements *Spectral DSP mode* — a real-time,
 * complementary four-layer heuristic separation. It is NOT AI source
 * separation and does not claim to produce true stems. The four layers
 * (drums, bass, melody, vocals) sum back to the input when all layers are
 * enabled at unity with no effects.
 *
 * Layers:
 *   bass   = mono low band  (< 160 Hz, centre) minus transient kick attacks
 *   drums  = stereo high band (> 3.5 kHz) + transient low-band kick attacks
 *   vocals = centre component of the remaining mid band (high-passed ~200 Hz)
 *   melody = everything else (side content + residual low differences)
 *
 * The low-band transient gate is still a lightweight heuristic (not AI stems):
 * it detects a fast rise in the < 160 Hz envelope and routes ~110 ms of that
 * low band to Drums, so captured loops include kick attacks while steady bass
 * lines stay in Bass. Layers remain complementary and sum back to the input.
 *
 * Per-layer controls: enable/level, effect (filter/gate/trans/echo/roll),
 * effect parameter, wet/dry, beat-synced rate.
 * Hardware extras on the drums layer: momentary roll, momentary trans,
 * momentary release (echo/reverb tail with dry drums muted), and CAPTURE
 * (grab the last bars of the deck output and loop them).
 */

const TWO_PI = 2 * Math.PI
const MAX_ROLL_SECONDS = 4
const MAX_CAPTURE_SECONDS = 16

class GrooveProcessor extends AudioWorkletProcessor {
  constructor() {
    super()
    this.port.onmessage = (e) => this.onMessage(e.data)
    this.beatSec = 0.5
    this.layers = [
      this.makeLayer('drums'),
      this.makeLayer('bass'),
      this.makeLayer('melody'),
      this.makeLayer('vocals'),
    ]
    // Complementary split filter states
    this.lpLow = 0
    this.lpL = 0
    this.lpR = 0
    this.lpCenter = 0
    this.cLow = Math.exp((-TWO_PI * 160) / sampleRate)
    this.cHigh = Math.exp((-TWO_PI * 3500) / sampleRate)
    this.cCenter = Math.exp((-TWO_PI * 200) / sampleRate)
    // Low-band transient gate (heuristic kick/percussion routing into Drums).
    this.kickFast = 0
    this.kickSlow = 0
    this.kickGate = 0
    this.kickHold = 0
    this.kickWarm = 0
    this.kickFastA = 1 - Math.exp(-1 / (0.006 * sampleRate))
    this.kickSlowA = 1 - Math.exp(-1 / (0.16 * sampleRate))
    this.kickRelC = Math.exp(-1 / (0.08 * sampleRate))
    this.kickHoldSamples = Math.round(0.11 * sampleRate)
    this.kickWarmupSamples = Math.round(0.25 * sampleRate)

    // Hardware momentary states
    this.hw = {
      // drums ring history
      bufL: null,
      bufR: null,
      abs: 0, // absolute samples written
      roll: { active: false, prev: false, lenSec: 0.125, base: 0, phase: 0, env: 0 },
      trans: { active: false, lenSec: 0.125, phase: 0, env: 1 },
      release: { active: false, prev: false, mode: 1, delaySec: 0.16, feedback: 0.6, write: 0, bufL: null, bufR: null, env: 0 },
    }

    // Capture (looper grab of the drums/percussion layer)
    this.rollout = null // { l, r, write, len } — drums-only history ring
    this.capturePlay = {
      active: false,
      l: null,
      r: null,
      len: 0,
      pos: 0,
      bars: 2,
      beats: 8,
      captureBeatSec: 0.5,
    }
    this.captureEnv = 0
    this.captureBars = 2
    this.captureState = { active: false, hasData: false, bars: 2, progress: 0 }

    // DRUM SWAP loop slots (loaded from the main thread's reusable captured-loop bank)
    this.drumSlots = [0, 1, 2, 3].map(() => ({
      bufL: null,
      bufR: null,
      len: 0,
      beats: 0,
      captureBeatSec: 0.5,
      pos: 0,
      env: 0,
    }))
    this.activeDrumSlot = -1
    this.transportPlaying = true
    // Smoothing coefficients per sample (short declick ramps, not time-step dependent).
    this.envCoef = Math.max(0.0001, 1 - Math.exp(-1 / (0.008 * sampleRate)))
    this.releaseEnvCoef = Math.max(0.0001, 1 - Math.exp(-1 / (0.005 * sampleRate)))

    // Metering
    this.meterAcc = [0, 0, 0, 0]
    this.meterFrames = 0
    this.outPeak = 0
  }

  postSlotState() {
    this.port.postMessage({
      type: 'slotState',
      active: this.activeDrumSlot,
      loaded: this.drumSlots.map((s) => s.len > 0),
      captureActive: !!this.capturePlay.active,
    })
  }

  makeLayer(id) {
    return {
      id,
      enabled: true,
      gain: 1,
      effect: 'none',
      param: 0.5,
      wet: 0,
      beats: 0.5,
      divSec: 0.25,
      fxLpL: 0,
      fxLpR: 0,
      gatePhase: 0,
      gateEnv: 0,
      echoL: null,
      echoR: null,
      echoWrite: 0,
      rollL: null,
      rollR: null,
      rollWrite: 0,
      rollLen: 0,
      rollPos: 0,
      rollActive: false,
    }
  }

  resetLayerFx(l, clearHistory = false) {
    l.fxLpL = 0
    l.fxLpR = 0
    l.gatePhase = 0
    l.gateEnv = 0
    l.rollActive = false
    l.rollLen = 0
    l.rollPos = 0
    if (l.echoL) {
      l.echoL.fill(0)
      l.echoR.fill(0)
    }
    l.echoWrite = 0
    if (clearHistory && l.rollL) {
      l.rollL.fill(0)
      l.rollR.fill(0)
      l.rollWrite = 0
    }
  }

  onMessage(m) {
    if (!m || !m.type) return
    switch (m.type) {
      case 'tempo': {
        this.beatSec = Math.max(0.2, Math.min(2, m.beatSec || 0.5))
        for (const l of this.layers) l.divSec = Math.max(0.02, Math.min(4, l.beats * this.beatSec))
        break
      }
      case 'transport': {
        this.transportPlaying = !!m.playing
        break
      }
      case 'loadDrumLoop': {
        const idx = Math.max(0, Math.min(3, Math.round(m.index ?? 0)))
        const l = m.left
        const r = m.right || m.left
        if (!l || !r || !l.length) break
        const len = Math.min(l.length, r.length)
        const beats = Math.max(0.25, Number(m.beats) || 4)
        const captureBeatSec = Math.max(0.1, Math.min(3, Number(m.captureBeatSec) || this.beatSec))
        const slot = this.drumSlots[idx]
        const wasActive = this.activeDrumSlot === idx
        slot.bufL = l
        slot.bufR = r
        slot.len = len
        slot.beats = beats
        slot.captureBeatSec = captureBeatSec
        slot.pos = 0
        slot.env = wasActive ? slot.env : 0
        this.postSlotState()
        break
      }
      case 'clearDrumLoop': {
        const idx = Math.max(0, Math.min(3, Math.round(m.index ?? 0)))
        const slot = this.drumSlots[idx]
        slot.bufL = null
        slot.bufR = null
        slot.len = 0
        slot.pos = 0
        slot.env = 0
        if (this.activeDrumSlot === idx) this.activeDrumSlot = -1
        this.postSlotState()
        break
      }
      case 'drumSwap': {
        const active = !!m.active
        const idx = Math.max(0, Math.min(3, Math.round(m.index ?? 0)))
        if (!active) {
          this.activeDrumSlot = -1
        } else if (this.drumSlots[idx] && this.drumSlots[idx].len > 0) {
          const phase = Math.max(0, Math.min(1, Number(m.phase) || 0))
          this.activeDrumSlot = idx
          this.drumSlots[idx].pos = phase * this.drumSlots[idx].len
        } else {
          this.activeDrumSlot = -1
        }
        this.postSlotState()
        break
      }
      case 'syncDrumPhase': {
        const idx = this.activeDrumSlot
        if (idx < 0) break
        const slot = this.drumSlots[idx]
        if (!slot || slot.len <= 0) break
        const phase = ((Number(m.phase) || 0) % 1 + 1) % 1
        const cur = slot.pos / slot.len
        let diff = phase - cur
        if (diff > 0.5) diff -= 1
        if (diff < -0.5) diff += 1
        // Only nudge when genuinely out of phase (seek/loop wrap/tempo change); avoids jitter.
        if (Math.abs(diff) > 0.01) slot.pos = phase * slot.len
        break
      }
      case 'layer': {
        const l = this.layers[m.index]
        if (!l) break
        const effectChanged = m.effect !== undefined && m.effect !== l.effect
        const becameDisabled = m.enabled !== undefined && l.enabled && !m.enabled
        if (m.enabled !== undefined) l.enabled = !!m.enabled
        if (m.gain !== undefined) l.gain = Math.max(0, Math.min(2, m.gain))
        if (m.effect !== undefined) l.effect = m.effect
        if (m.param !== undefined) l.param = Math.max(0, Math.min(1, m.param))
        if (m.wet !== undefined) l.wet = Math.max(0, Math.min(1, m.wet))
        if (m.beats !== undefined) {
          l.beats = Math.max(0.02, Math.min(16, m.beats))
          l.divSec = Math.max(0.02, Math.min(4, l.beats * this.beatSec))
        }
        if (effectChanged || becameDisabled) this.resetLayerFx(l, becameDisabled)
        break
      }
      case 'hwRoll': {
        this.hw.roll.active = !!m.active
        this.hw.roll.lenSec = Math.max(0.02, m.lenSec || 0.125)
        break
      }
      case 'hwTrans': {
        this.hw.trans.active = !!m.active
        this.hw.trans.lenSec = Math.max(0.02, m.lenSec || 0.125)
        break
      }
      case 'hwRelease': {
        const r = this.hw.release
        const wasActive = r.active
        r.active = !!m.active
        r.mode = m.mode === 2 ? 2 : 1
        if (!wasActive && r.active) {
          r.delaySec = r.mode === 2 ? 0.07 : Math.max(0.05, Math.min(0.6, this.beatSec * 0.375))
          r.feedback = r.mode === 2 ? 0.8 : 0.6
        }
        break
      }
      case 'capture': {
        this.grabCapture(m.bars || this.captureBars, Number(m.offsetSec) || 0)
        break
      }
      case 'captureBars': {
        this.captureBars = Math.max(1, Math.min(8, Math.round(m.bars || 2)))
        break
      }
      case 'reset': {
        this.hw.roll.active = false
        this.hw.roll.prev = false
        this.hw.roll.env = 0
        this.hw.trans.active = false
        this.hw.release.active = false
        this.hw.release.prev = false
        this.hw.release.env = 0
        if (this.hw.bufL) {
          this.hw.bufL.fill(0)
          this.hw.bufR.fill(0)
        }
        this.hw.abs = 0
        if (this.hw.release.bufL) {
          this.hw.release.bufL.fill(0)
          this.hw.release.bufR.fill(0)
        }
        this.hw.release.write = 0
        this.capturePlay.active = false
        this.capturePlay.l = null
        this.capturePlay.r = null
        this.capturePlay.len = 0
        this.capturePlay.pos = 0
        this.captureEnv = 0
        this.captureState = { active: false, hasData: false, bars: this.captureBars, progress: 0 }
        this.kickFast = 0
        this.kickSlow = 0
        this.kickGate = 0
        this.kickHold = 0
        this.kickWarm = 0
        if (this.rollout) {
          this.rollout.write = 0
          this.rollout.len = 0
        }
        this.activeDrumSlot = -1
        for (const slot of this.drumSlots) {
          slot.bufL = null
          slot.bufR = null
          slot.len = 0
          slot.pos = 0
          slot.env = 0
        }
        for (const l of this.layers) this.resetLayerFx(l)
        this.postSlotState()
        break
      }
      default:
        break
    }
  }

  grabCapture(barsIn, offsetSec = 0) {
    if (this.capturePlay.active) {
      this.capturePlay.active = false
      this.captureState.active = false
      this.port.postMessage({ type: 'capture', ...this.captureState })
      this.postSlotState()
      return
    }
    const bars = Math.max(1, Math.min(8, Math.round(barsIn)))
    this.captureBars = bars
    const beats = bars * 4
    const lenSec = Math.min(MAX_CAPTURE_SECONDS, beats * this.beatSec)
    const len = Math.floor(lenSec * sampleRate)
    const ro = this.rollout
    let offsetSamples = Math.max(0, Math.floor(offsetSec * sampleRate))
    if (ro && offsetSamples + len > ro.cap) offsetSamples = 0
    if (!ro || len < 64 || ro.len < len + offsetSamples) {
      this.captureState = { active: false, hasData: false, bars, progress: 0 }
      this.port.postMessage({
        type: 'capture',
        active: false,
        hasData: false,
        bars,
        progress: 0,
        error: 'Not enough drum audio history yet — let the deck play a little longer',
      })
      return
    }
    const L = new Float32Array(len)
    const R = new Float32Array(len)
    let read = ro.write - offsetSamples - len
    read %= ro.cap
    if (read < 0) read += ro.cap
    for (let i = 0; i < len; i++) {
      L[i] = ro.l[read]
      R[i] = ro.r[read]
      read++
      if (read >= ro.cap) read = 0
    }
    // Short edge fades make the loop boundary click-free.
    const fade = Math.min(256, len >> 4)
    for (let i = 0; i < fade; i++) {
      const g = i / fade
      L[i] *= g
      R[i] *= g
      L[len - 1 - i] *= g
      R[len - 1 - i] *= g
    }
    const captureBeatSec = this.beatSec
    this.capturePlay = {
      active: true,
      l: L,
      r: R,
      len,
      pos: offsetSamples % len,
      bars,
      beats,
      captureBeatSec,
    }
    this.captureState = { active: true, hasData: true, bars, progress: 1 }
    this.port.postMessage({ type: 'capture', ...this.captureState })
    this.postSlotState()
    // Send a reusable copy to the main-thread groove loop bank.
    this.port.postMessage({
      type: 'captureBuffer',
      bars,
      beats,
      captureBeatSec,
      sampleRate,
      left: L,
      right: R,
    })
  }

  ensureEcho(l) {
    if (!l.echoL) {
      const n = Math.ceil(MAX_ROLL_SECONDS * sampleRate) + 2
      l.echoL = new Float32Array(n)
      l.echoR = new Float32Array(n)
    }
  }

  ensureLayerRoll(l) {
    if (!l.rollL) {
      const n = Math.ceil(MAX_ROLL_SECONDS * sampleRate) + 2
      l.rollL = new Float32Array(n)
      l.rollR = new Float32Array(n)
    }
  }

  ensureHwBuffers() {
    const hw = this.hw
    if (!hw.bufL) {
      const n = Math.ceil(MAX_ROLL_SECONDS * sampleRate) + 2
      hw.bufL = new Float32Array(n)
      hw.bufR = new Float32Array(n)
      hw.abs = 0
    }
    const r = hw.release
    if (!r.bufL) {
      const size = Math.ceil(2 * sampleRate) + 2
      r.bufL = new Float32Array(size)
      r.bufR = new Float32Array(size)
    }
  }

  ensureRollout() {
    const len = Math.ceil(MAX_CAPTURE_SECONDS * sampleRate)
    if (!this.rollout) {
      this.rollout = { l: new Float32Array(len), r: new Float32Array(len), write: 0, len: 0, cap: len }
    }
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

    const layers = this.layers
    const hw = this.hw
    const slots = this.drumSlots
    const cp = this.capturePlay
    // Keep the drums history / release delay line warm continuously so activating
    // DRUM ROLL, DRUM RELEASE or DRUM TRANS never starts with an empty buffer gap.
    if (!hw.bufL) this.ensureHwBuffers()
    this.ensureRollout()
    const ro = this.rollout
    const hwLen = hw.bufL ? hw.bufL.length : 0
    const rollLenHw = Math.max(1, Math.floor(hw.roll.lenSec * sampleRate))
    const relDelay = Math.max(1, Math.floor(hw.release.delaySec * sampleRate))
    const relLen = hw.release.bufL ? hw.release.bufL.length : 0
    const beatSec = Math.max(0.05, this.beatSec)
    const envCoef = this.envCoef
    const relEnvCoef = this.releaseEnvCoef
    const playing = this.transportPlaying

    for (let i = 0; i < n; i++) {
      const L = inL[i]
      const R = inR[i]

      // --- Complementary heuristic separation
      const mid = (L + R) * 0.5
      this.lpLow = this.cLow * this.lpLow + (1 - this.cLow) * mid
      const lowBand = this.lpLow
      // Route fast low-band transients (kick attacks) into the heuristic Drums layer.
      const lowAbs = lowBand < 0 ? -lowBand : lowBand
      this.kickFast += (lowAbs - this.kickFast) * this.kickFastA
      this.kickSlow += (lowAbs - this.kickSlow) * this.kickSlowA
      if (this.kickWarm < this.kickWarmupSamples) {
        this.kickWarm++
      } else if (this.kickHold <= 0 && this.kickFast > this.kickSlow * 1.7 + 0.01) {
        this.kickHold = this.kickHoldSamples
      }
      if (this.kickHold > 0) {
        this.kickHold--
        this.kickGate = 1
      } else if (this.kickGate > 0.0005) {
        this.kickGate *= this.kickRelC
        if (this.kickGate < 0.0005) this.kickGate = 0
      }
      const kick = lowBand * this.kickGate
      const bass = lowBand - kick
      this.lpL = this.cHigh * this.lpL + (1 - this.cHigh) * L
      this.lpR = this.cHigh * this.lpR + (1 - this.cHigh) * R
      const highL = L - this.lpL
      const highR = R - this.lpR
      const drumsSrcL = highL + kick
      const drumsSrcR = highR + kick
      const remL = L - lowBand - highL
      const remR = R - lowBand - highR
      const center = (remL + remR) * 0.5
      this.lpCenter = this.cCenter * this.lpCenter + (1 - this.cCenter) * center
      const vocal = center - this.lpCenter
      const melL = remL - vocal
      const melR = remR - vocal

      let sumL = 0
      let sumR = 0

      for (let li = 0; li < 4; li++) {
        const ly = layers[li]
        let xL, xR
        if (li === 0) {
          xL = drumsSrcL
          xR = drumsSrcR
        } else if (li === 1) {
          xL = bass
          xR = bass
        } else if (li === 2) {
          xL = melL
          xR = melR
        } else {
          xL = vocal
          xR = vocal
        }
        // Roll history is recorded continuously so selecting Beat Roll can replay the
        // recent layer signal immediately instead of starting from an empty buffer.
        this.ensureLayerRoll(ly)
        if (ly.effect === 'echo') this.ensureEcho(ly)

        const active = ly.enabled
        const gain = ly.gain
        const fxActive = active && ly.effect !== 'none' && ly.wet > 0.0001
        let yL = 0
        let yR = 0

        if (active) {
          const dryL = xL * gain
          const dryR = xR * gain
          switch (ly.effect) {
            case 'filter': {
              if (fxActive) {
                const fc = 180 + Math.pow(1 - ly.param, 2) * 18000
                const coeff = Math.exp((-TWO_PI * fc) / sampleRate)
                ly.fxLpL = coeff * ly.fxLpL + (1 - coeff) * dryL
                ly.fxLpR = coeff * ly.fxLpR + (1 - coeff) * dryR
                yL = dryL * (1 - ly.wet) + ly.fxLpL * ly.wet
                yR = dryR * (1 - ly.wet) + ly.fxLpR * ly.wet
              } else {
                ly.fxLpL = dryL
                ly.fxLpR = dryR
                yL = dryL
                yR = dryR
              }
              break
            }
            case 'gate': {
              const div = Math.max(0.02, ly.divSec)
              ly.gatePhase += 1 / (div * sampleRate)
              if (ly.gatePhase >= 1) ly.gatePhase -= 1
              const duty = 0.25 + ly.param * 0.5
              const target = ly.gatePhase < duty ? 1 : 0
              ly.gateEnv += (target - ly.gateEnv) * 0.004
              const g = fxActive ? 1 - ly.wet * (1 - ly.gateEnv) : 1
              yL = dryL * g
              yR = dryR * g
              break
            }
            case 'trans': {
              const div = Math.max(0.02, ly.divSec * 0.5)
              ly.gatePhase += 1 / (div * sampleRate)
              if (ly.gatePhase >= 1) ly.gatePhase -= 1
              const step = Math.floor(ly.gatePhase * 8)
              const pattern = [1, 1, 0, 1, 0, 1, 0, 0]
              const density = 0.35 + ly.param * 0.65
              const on = pattern[step] && step / 8 < density + 0.25 ? 1 : 0
              ly.gateEnv += ((on ? 1 : 0) - ly.gateEnv) * 0.02
              const g = fxActive ? 1 - ly.wet * (1 - ly.gateEnv) : 1
              yL = dryL * g
              yR = dryR * g
              break
            }
            case 'echo': {
              if (fxActive) {
                const len = ly.echoL.length
                const delaySamples = Math.max(1, Math.min(len - 2, Math.floor(ly.divSec * sampleRate)))
                let readIdx = ly.echoWrite - delaySamples
                if (readIdx < 0) readIdx += len
                const eL = ly.echoL[readIdx]
                const eR = ly.echoR[readIdx]
                const fb = 0.15 + ly.param * 0.7
                ly.echoL[ly.echoWrite] = Math.tanh(xL + eL * fb)
                ly.echoR[ly.echoWrite] = Math.tanh(xR + eR * fb)
                ly.echoWrite++
                if (ly.echoWrite >= len) ly.echoWrite = 0
                yL = dryL + eL * ly.wet
                yR = dryR + eR * ly.wet
              } else {
                yL = dryL
                yR = dryR
              }
              break
            }
            case 'roll': {
              if (fxActive) {
                const len = ly.rollL.length
                const rollLen = Math.max(1, Math.min(len - 2, Math.floor(ly.divSec * sampleRate)))
                if (!ly.rollActive || ly.rollLen !== rollLen) {
                  ly.rollActive = true
                  ly.rollLen = rollLen
                  ly.rollPos = ly.rollWrite - rollLen
                  if (ly.rollPos < 0) ly.rollPos += len
                }
                const rL = ly.rollL[ly.rollPos]
                const rR = ly.rollR[ly.rollPos]
                ly.rollPos++
                if (ly.rollPos >= len) ly.rollPos = 0
                yL = dryL * (1 - ly.wet) + rL * gain * ly.wet
                yR = dryR * (1 - ly.wet) + rR * gain * ly.wet
              } else {
                ly.rollActive = false
                yL = dryL
                yR = dryR
              }
              break
            }
            default: {
              yL = dryL
              yR = dryR
            }
          }
        }

        // Layer roll history records the pre-gain layer source so a roll started later
        // replays recent material.
        if (ly.rollL && ly.enabled) {
          ly.rollL[ly.rollWrite] = xL
          ly.rollR[ly.rollWrite] = xR
          ly.rollWrite++
          if (ly.rollWrite >= ly.rollL.length) ly.rollWrite = 0
        }

        // --- Drums layer: capture history, drum replacement loops, hardware extras
        if (li === 0) {
          const baseL = yL
          const baseR = yR

          // Drums-only history for CAPTURE (pre-replacement so captured loops come from the track).
          ro.l[ro.write] = baseL
          ro.r[ro.write] = baseR
          ro.write++
          if (ro.write >= ro.cap) ro.write = 0

          // DRUM SWAP loop replacement crossfades (slot loops were captured on the same beat grid).
          let repL = 0
          let repR = 0
          let mix = 0
          for (let si = 0; si < 4; si++) {
            const s = slots[si]
            const want = this.activeDrumSlot === si && s.len > 0 && playing ? 1 : 0
            s.env += (want - s.env) * envCoef
            if (!playing && s.env < 0.0005) s.env = 0
            if (s.len > 0 && s.env > 0.00001) {
              const step = Math.min(4, Math.max(0.25, s.captureBeatSec / beatSec))
              const p = s.pos
              const i0 = Math.floor(p) % s.len
              const i1 = (i0 + 1) % s.len
              const fr = p - Math.floor(p)
              repL += (s.bufL[i0] * (1 - fr) + s.bufL[i1] * fr) * s.env * gain
              repR += (s.bufR[i0] * (1 - fr) + s.bufR[i1] * fr) * s.env * gain
              mix += s.env
              if (playing) {
                let np = p + step
                if (np >= s.len) np %= s.len
                s.pos = np
              }
            }
          }

          // CAPTURE loop preview (replaces only the drums layer while active).
          const capWant = cp.active && cp.l && playing ? 1 : 0
          this.captureEnv += (capWant - this.captureEnv) * envCoef
          if (!playing && this.captureEnv < 0.0005) this.captureEnv = 0
          if (cp.l && cp.len > 0 && this.captureEnv > 0.00001) {
            const step = Math.min(4, Math.max(0.25, cp.captureBeatSec / beatSec))
            const p = cp.pos
            const i0 = Math.floor(p) % cp.len
            const i1 = (i0 + 1) % cp.len
            const fr = p - Math.floor(p)
            repL += (cp.l[i0] * (1 - fr) + cp.l[i1] * fr) * this.captureEnv * gain
            repR += (cp.r[i0] * (1 - fr) + cp.r[i1] * fr) * this.captureEnv * gain
            mix += this.captureEnv
            if (playing && cp.active) {
              let np = p + step
              if (np >= cp.len) np %= cp.len
              cp.pos = np
            }
          }

          let dL = baseL
          let dR = baseR
          if (mix > 0.00001) {
            const total = Math.min(1, mix)
            const norm = mix > 1 ? 1 / mix : 1
            dL = baseL * (1 - total) + repL * norm
            dR = baseR * (1 - total) + repR * norm
          }

          // Keep the hardware-roll history and release delay warm with the final drum signal.
          if (hw.bufL) {
            const widx = hw.abs % hwLen
            hw.bufL[widx] = dL
            hw.bufR[widx] = dR
          }

          // Hardware DRUM ROLL with a short crossfade envelope (click-free start/stop).
          {
            const r = hw.roll
            if (r.active && !r.prev) {
              r.prev = true
              r.base = Math.max(0, hw.abs - rollLenHw)
              r.phase = 0
            } else if (!r.active && r.prev) {
              r.prev = false
            }
            r.env += ((r.active ? 1 : 0) - r.env) * envCoef
            if (r.env > 0.00001) {
              const readAbs = r.base + (r.phase % rollLenHw)
              const idx = ((readAbs % hwLen) + hwLen) % hwLen
              const e = Math.min(1, r.env)
              dL = dL * (1 - e) + hw.bufL[idx] * e
              dR = dR * (1 - e) + hw.bufR[idx] * e
              if (r.active || r.env > 0.0005) r.phase += 1
            } else {
              r.env = 0
            }
          }

          if (hw.trans.active) {
            const t = hw.trans
            t.phase += 1 / Math.max(1, t.lenSec * sampleRate)
            if (t.phase >= 1) t.phase -= 1
            const target = t.phase < 0.5 ? 1 : 0
            t.env += (target - t.env) * 0.01
            dL *= t.env
            dR *= t.env
          }

          // Hardware DRUM RELEASE (smooth crossfade into the already-warm delay line).
          {
            const r = hw.release
            const len = relLen
            if (len > 0) {
              const delay = Math.max(1, Math.min(len - 1, Math.floor(r.delaySec * sampleRate)))
              let readIdx = r.write - delay
              if (readIdx < 0) readIdx += len
              const tailL = r.bufL[readIdx]
              const tailR = r.bufR[readIdx]
              r.env += ((r.active ? 1 : 0) - r.env) * relEnvCoef
              if (r.active || r.env > 0.0005) {
                r.bufL[r.write] = Math.tanh(dL + tailL * r.feedback)
                r.bufR[r.write] = Math.tanh(dR + tailR * r.feedback)
                const e = Math.min(1, r.env)
                dL = dL * (1 - e) + tailL * e
                dR = dR * (1 - e) + tailR * e
              } else {
                r.env = 0
                r.bufL[r.write] = dL
                r.bufR[r.write] = dR
              }
              r.write++
              if (r.write >= len) r.write = 0
            }
          }

          yL = dL
          yR = dR
          hw.abs++
        }

        sumL += yL
        sumR += yR
        this.meterAcc[li] += (yL * yL + yR * yR) * 0.5
      }

      outL[i] = sumL
      outR[i] = sumR
    }

    // Drums history is now valid for capture.
    ro.len = Math.min(ro.cap, ro.len + n)

    // Output peak + meters
    let peakOut = 0
    for (let i = 0; i < n; i++) {
      const a = outL[i] < 0 ? -outL[i] : outL[i]
      const b = outR[i] < 0 ? -outR[i] : outR[i]
      if (a > peakOut) peakOut = a
      if (b > peakOut) peakOut = b
    }
    if (peakOut > this.outPeak) this.outPeak = peakOut
    this.meterFrames += n
    if (this.meterFrames >= 512) {
      const inv = 1 / (this.meterFrames * 2 || 1)
      const metrics = this.meterAcc.map((v) => Math.sqrt(v * inv))
      this.meterAcc = [0, 0, 0, 0]
      this.meterFrames = 0
      this.port.postMessage({ type: 'meters', layers: metrics, outPeak: this.outPeak })
      this.outPeak = 0
    }
    return true
  }

  renderCapture(outL, outR, n) {
    const cp = this.capturePlay
    if (!cp.active || !cp.l) return
    for (let i = 0; i < n; i++) {
      outL[i] = cp.l[cp.pos]
      outR[i] = cp.r[cp.pos]
      cp.pos++
      if (cp.pos >= cp.len) cp.pos = 0
    }
  }
}

registerProcessor('groove-processor', GrooveProcessor)
