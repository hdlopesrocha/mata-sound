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
 *   bass   = mono low band  (< 160 Hz, centre)
 *   drums  = stereo high band (> 3.5 kHz)
 *   vocals = centre component of the remaining mid band (high-passed ~200 Hz)
 *   melody = everything else (side content + residual low differences)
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

    // Hardware momentary states
    this.hw = {
      // drums ring history
      bufL: null,
      bufR: null,
      abs: 0, // absolute samples written
      roll: { active: false, prev: false, lenSec: 0.125, base: 0, phase: 0 },
      trans: { active: false, lenSec: 0.125, phase: 0, env: 1 },
      release: { active: false, prev: false, mode: 1, delaySec: 0.16, feedback: 0.6, write: 0, bufL: null, bufR: null },
    }

    // Capture (looper grab)
    this.rollout = null // { l, r, write, len }
    this.capturePlay = { active: false, l: null, r: null, len: 0, pos: 0, bars: 2 }
    this.captureBars = 2
    this.captureState = { active: false, hasData: false, bars: 2, progress: 0 }

    // Metering
    this.meterAcc = [0, 0, 0, 0]
    this.meterFrames = 0
    this.outPeak = 0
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

  onMessage(m) {
    if (!m || !m.type) return
    switch (m.type) {
      case 'tempo': {
        this.beatSec = Math.max(0.2, Math.min(2, m.beatSec || 0.5))
        for (const l of this.layers) l.divSec = Math.max(0.02, Math.min(4, l.beats * this.beatSec))
        break
      }
      case 'layer': {
        const l = this.layers[m.index]
        if (!l) break
        if (m.enabled !== undefined) l.enabled = !!m.enabled
        if (m.gain !== undefined) l.gain = Math.max(0, Math.min(2, m.gain))
        if (m.effect !== undefined) {
          if (l.effect === 'roll' && m.effect !== 'roll') l.rollActive = false
          l.effect = m.effect
        }
        if (m.param !== undefined) l.param = Math.max(0, Math.min(1, m.param))
        if (m.wet !== undefined) l.wet = Math.max(0, Math.min(1, m.wet))
        if (m.beats !== undefined) {
          l.beats = Math.max(0.02, Math.min(16, m.beats))
          l.divSec = Math.max(0.02, Math.min(4, l.beats * this.beatSec))
        }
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
        r.active = !!m.active
        r.mode = m.mode === 2 ? 2 : 1
        r.delaySec = r.mode === 2 ? 0.07 : Math.max(0.05, Math.min(0.6, this.beatSec * 0.375))
        r.feedback = r.mode === 2 ? 0.8 : 0.6
        break
      }
      case 'capture': {
        this.grabCapture(m.bars || this.captureBars)
        break
      }
      case 'captureBars': {
        this.captureBars = Math.max(1, Math.min(8, Math.round(m.bars || 2)))
        break
      }
      case 'reset': {
        this.hw.roll.active = false
        this.hw.trans.active = false
        this.hw.release.active = false
        this.capturePlay.active = false
        this.captureState.active = false
        break
      }
      default:
        break
    }
  }

  grabCapture(barsIn) {
    if (this.capturePlay.active) {
      this.capturePlay.active = false
      this.captureState.active = false
      this.port.postMessage({ type: 'capture', ...this.captureState })
      return
    }
    const bars = Math.max(1, Math.min(8, Math.round(barsIn)))
    this.captureBars = bars
    const lenSec = Math.min(MAX_CAPTURE_SECONDS, bars * 4 * this.beatSec)
    const len = Math.floor(lenSec * sampleRate)
    const ro = this.rollout
    if (!ro || len < 64 || ro.len < len) {
      this.port.postMessage({ type: 'capture', active: false, hasData: false, bars, progress: 0, error: 'Not enough audio history yet' })
      return
    }
    const L = new Float32Array(len)
    const R = new Float32Array(len)
    let read = ro.write - len
    if (read < 0) read += ro.l.length
    for (let i = 0; i < len; i++) {
      L[i] = ro.l[read]
      R[i] = ro.r[read]
      read++
      if (read >= ro.l.length) read = 0
    }
    const fade = Math.min(256, len >> 4)
    for (let i = 0; i < fade; i++) {
      const g = i / fade
      L[i] *= g
      R[i] *= g
      L[len - 1 - i] *= g
      R[len - 1 - i] *= g
    }
    this.capturePlay = { active: true, l: L, r: R, len, pos: 0, bars }
    this.captureState = { active: true, hasData: true, bars, progress: 1 }
    this.port.postMessage({ type: 'capture', ...this.captureState })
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
      this.rollout = { l: new Float32Array(len), r: new Float32Array(len), write: 0, len: 0 }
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
      if (this.capturePlay.active) {
        this.renderCapture(outL, outR, n)
      } else {
        outL.fill(0)
        outR.fill(0)
      }
      return true
    }

    const capturePlaying = this.capturePlay.active
    const layers = this.layers
    const hw = this.hw
    const drumsLayer = layers[0]
    const hwNeeded = hw.roll.active || hw.trans.active || hw.release.active
    if (hwNeeded || hw.bufL) this.ensureHwBuffers()
    const hwLen = hw.bufL ? hw.bufL.length : 0
    const rollLenHw = Math.max(1, Math.floor(hw.roll.lenSec * sampleRate))
    const relDelay = Math.max(1, Math.floor(hw.release.delaySec * sampleRate))
    const relLen = hw.release.bufL ? hw.release.bufL.length : 0

    for (let i = 0; i < n; i++) {
      const L = inL[i]
      const R = inR[i]

      // --- Complementary heuristic separation
      const mid = (L + R) * 0.5
      this.lpLow = this.cLow * this.lpLow + (1 - this.cLow) * mid
      const bass = this.lpLow
      this.lpL = this.cHigh * this.lpL + (1 - this.cHigh) * L
      this.lpR = this.cHigh * this.lpR + (1 - this.cHigh) * R
      const drumsSrcL = L - this.lpL
      const drumsSrcR = R - this.lpR
      const remL = L - bass - drumsSrcL
      const remR = R - bass - drumsSrcR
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
        if (ly.effect === 'roll' || ly.effect === 'echo') {
          if (ly.effect === 'roll') this.ensureLayerRoll(ly)
          else this.ensureEcho(ly)
        }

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
        if (ly.rollL) {
          ly.rollL[ly.rollWrite] = xL
          ly.rollR[ly.rollWrite] = xR
          ly.rollWrite++
          if (ly.rollWrite >= ly.rollL.length) ly.rollWrite = 0
        }

        // --- Hardware drums-layer extras
        if (li === 0) {
          if (hw.bufL) {
            hw.bufL[hw.abs % hwLen] = drumsSrcL
            hw.bufR[hw.abs % hwLen] = drumsSrcR
          }
          // Digital drums (processed layer output) are the source of rolls/release.
          let dL = yL
          let dR = yR
          if (hw.roll.active) {
            const r = hw.roll
            if (!r.prev) {
              r.prev = true
              r.base = hw.abs - rollLenHw
              r.phase = 0
            }
            const readAbs = r.base + (r.phase % rollLenHw)
            const idx = ((readAbs % hwLen) + hwLen) % hwLen
            const g = drumsLayer.enabled ? drumsLayer.gain : 0
            dL = hw.bufL[idx] * g
            dR = hw.bufR[idx] * g
            r.phase += 1
          } else if (hw.roll.prev) {
            hw.roll.prev = false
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
          if (hw.release.active) {
            const r = hw.release
            if (!r.prev) {
              r.prev = true
              r.bufL.fill(0)
              r.bufR.fill(0)
              r.write = 0
            }
            const len = relLen
            let readIdx = r.write - relDelay
            if (readIdx < 0) readIdx += len
            const tailL = r.bufL[readIdx]
            const tailR = r.bufR[readIdx]
            // Feed processed drums into the tail line
            r.bufL[r.write] = Math.tanh(dL + tailL * r.feedback)
            r.bufR[r.write] = Math.tanh(dR + tailR * r.feedback)
            r.write++
            if (r.write >= len) r.write = 0
            // Dry drums muted while held; only the tail rings out
            dL = tailL
            dR = tailR
          } else if (hw.release.prev) {
            hw.release.prev = false
          }
          yL = dL
          yR = dR
          // advance absolute write counter once per sample (drums iteration)
          hw.abs++
        }

        sumL += yL
        sumR += yR
        this.meterAcc[li] += (yL * yL + yR * yR) * 0.5
      }

      outL[i] = sumL
      outR[i] = sumR
    }

    // Capture rolling history (post-groove, pre capture-loop replacement)
    this.ensureRollout()
    const ro = this.rollout
    for (let i = 0; i < n; i++) {
      ro.l[ro.write] = outL[i]
      ro.r[ro.write] = outR[i]
      ro.write++
      if (ro.write >= ro.l.length) ro.write = 0
    }
    if (ro.len < ro.l.length) ro.len = Math.min(ro.l.length, ro.len + n)

    if (capturePlaying) this.renderCapture(outL, outR, n)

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
      const layers = this.meterAcc.map((v) => Math.sqrt(v * inv))
      this.meterAcc = [0, 0, 0, 0]
      this.meterFrames = 0
      this.port.postMessage({ type: 'meters', layers, outPeak: this.outPeak })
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
