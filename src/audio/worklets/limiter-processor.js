/**
 * MATA Sound — Master limiter (peak limiter with instant attack and smooth release).
 * Prevents accidental clipping on the master bus and reports gain reduction.
 */
class LimiterProcessor extends AudioWorkletProcessor {
  constructor() {
    super()
    this.enabled = true
    this.mono = false
    this.threshold = 0.891 // -1 dBFS
    this.ceiling = 0.985
    this.gain = 1
    this.releaseCoef = 1 - Math.exp(-1 / (0.18 * sampleRate))
    this.maxReduction = 0
    this.frames = 0
    this.port.onmessage = (e) => {
      const m = e.data
      if (!m) return
      if (m.type === 'config') {
        if (m.enabled !== undefined) this.enabled = !!m.enabled
        if (m.mono !== undefined) this.mono = !!m.mono
        if (m.thresholdDb !== undefined) this.threshold = Math.pow(10, m.thresholdDb / 20)
        if (m.threshold !== undefined) this.threshold = m.threshold
      }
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
    if (!this.enabled) {
      if (this.mono) {
        for (let i = 0; i < n; i++) {
          const m = (inL[i] + inR[i]) * 0.5
          outL[i] = m
          outR[i] = m
        }
      } else {
        outL.set(inL)
        outR.set(inR)
      }
      return true
    }
    let gain = this.gain
    let minGain = 1
    for (let i = 0; i < n; i++) {
      const l = inL[i]
      const r = inR[i]
      const a = l < 0 ? -l : l
      const b = r < 0 ? -r : r
      const peak = a > b ? a : b
      const desired = peak > this.threshold ? this.threshold / peak : 1
      if (desired < gain) gain = desired
      else gain += (desired - gain) * this.releaseCoef
      if (gain < minGain) minGain = gain
      let ol = l * gain
      let or = r * gain
      if (ol > this.ceiling) ol = this.ceiling
      else if (ol < -this.ceiling) ol = -this.ceiling
      if (or > this.ceiling) or = this.ceiling
      else if (or < -this.ceiling) or = -this.ceiling
      if (this.mono) {
        const m = (ol + or) * 0.5
        outL[i] = m
        outR[i] = m
      } else {
        outL[i] = ol
        outR[i] = or
      }
    }
    this.gain = gain
    if (minGain < this.maxReduction) this.maxReduction = minGain
    this.frames += n
    if (this.frames >= 1024) {
      this.frames = 0
      const reductionDb = this.maxReduction < 0.9999 ? 20 * Math.log10(this.maxReduction) : 0
      this.port.postMessage({ type: 'status', reductionDb, gain: this.gain })
      this.maxReduction = 1
    }
    return true
  }
}

registerProcessor('limiter-processor', LimiterProcessor)
