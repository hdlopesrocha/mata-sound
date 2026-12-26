/**
 * MATA Sound — Deck transport AudioWorkletProcessor.
 *
 * One instance per deck. Receives decoded PCM (transferred Float32Arrays), and
 * renders the deck in real time with sample-accurate transport control:
 *  - play / pause / seek / hot cue jumps
 *  - varispeed pitch (tempoRate * keyShift) or key lock via WSOLA time-stretch
 *  - beat loops (crossing based wrap) and momentary slip loops (loop rolls)
 *  - slip mode: a virtual playhead keeps running under scratches, censor and slip jumps
 *  - vinyl scratch (touch + platter ticks), pitch bend (wheel/platter), fast search
 *  - reverse / censor while held (slip style)
 *
 * Messages are plain objects posted from the main thread. Status is posted back
 * periodically (position, playing, loop state, output peak, processing load).
 * No allocations happen in process() during normal playback.
 */

const REPORT_EVERY_BLOCKS = 8
// Loops shorter than this are rejected: they would repeat a few samples and trap the playhead.
const MIN_LOOP_SAMPLES = 64
// Short crossfade used to remove clicks at jumps / pause / start (~2 ms at 48 kHz).
const DECLICK_SAMPLES = 96

class DeckProcessor extends AudioWorkletProcessor {
  constructor() {
    super()
    this.loaded = false
    this.left = null
    this.right = null
    this.length = 0
    this.blockCounter = 0
    this.cpuAcc = 0
    this.cpuCount = 0
    this.peakSinceReport = 0
    // Sequence number of the last command received from the main thread (echoed in statuses).
    this.lastSeq = 0
    this.config = {
      ticksPerTurn: 720,
      scratchSecondsPerTurn: 1.8,
      bendRangePercent: 8,
      searchScale: 45,
    }
    this.resetAll()
    this.port.onmessage = (event) => this.onMessage(event.data)
  }

  resetAll() {
    this.pos = 0
    this.playing = false
    this.tempoRate = 1
    this.syncTrim = 1
    this.keyLock = false
    this.keyShiftRatio = 1
    this.slipMode = false
    this.vinylMode = true
    this.censorActive = false
    this.platterTouched = false
    this.touchShift = false
    this.scratchActive = false
    this.scratchAccum = 0
    this.scratchLevel = 0
    this.bendRate = 0
    this.loop = { enabled: false, start: 0, end: 0 }
    this.rollActive = false
    this.rollStart = 0
    this.rollEnd = 0
    this.rollPhase = 0
    this.slipVirtual = false
    this.virtualPos = 0
    this.slipHold = false
    this.wsolaActive = false
    this.wsolaGrainStart = 0
    this.wsolaPrevStart = 0
    this.wsolaAge = 0
    this.wsolaHasPrev = false
    this.sampleScratch = [0, 0]
    // De-click state: last rendered output sample and remaining crossfade length.
    this.lastOutL = 0
    this.lastOutR = 0
    this.fadeLeft = 0
    this.fadeFromL = 0
    this.fadeFromR = 0
  }

  /** Start a short crossfade from the last output sample to the next rendered audio. */
  markDiscontinuity() {
    this.fadeFromL = this.lastOutL
    this.fadeFromR = this.lastOutR
    this.fadeLeft = DECLICK_SAMPLES
  }

  resetCounters() {
    this.peakSinceReport = 0
    this.blockCounter = 0
    this.cpuAcc = 0
    this.cpuCount = 0
  }

  postStatus(force) {
    if (!this.loaded) return
    const avgCpu = this.cpuCount > 0 ? this.cpuAcc / this.cpuCount : 0
    const blockDurationMs = (128 / sampleRate) * 1000
    const load = avgCpu > 0 ? Math.min(1, avgCpu / blockDurationMs) : 0
    this.port.postMessage({
      type: 'status',
      force: !!force,
      seq: this.lastSeq,
      posSec: this.pos / sampleRate,
      durationSec: this.length / sampleRate,
      playing: this.playing,
      tempoRate: this.tempoRate * this.syncTrim,
      direction: this.censorActive ? -1 : 1,
      loopActive: this.loop.enabled,
      loopStartSec: this.loop.start / sampleRate,
      loopEndSec: this.loop.end / sampleRate,
      rollActive: this.rollActive,
      rollStartSec: this.rollStart / sampleRate,
      rollEndSec: this.rollEnd / sampleRate,
      slipActive: this.slipVirtual || this.slipHold || this.rollActive || this.censorActive,
      scratchActive: this.scratchActive,
      platterTouched: this.platterTouched,
      peak: this.peakSinceReport,
      load,
      bendRate: this.bendRate,
      at: currentTime,
    })
    this.peakSinceReport = 0
    this.cpuAcc = 0
    this.cpuCount = 0
  }

  onMessage(m) {
    if (!m || !m.type) return
    if (typeof m.seq === 'number' && m.seq > this.lastSeq) this.lastSeq = m.seq
    switch (m.type) {
      case 'load': {
        this.left = m.left
        this.right = m.right || m.left
        this.length = this.left ? this.left.length : 0
        this.loaded = this.length > 0
        this.resetAll()
        this.resetCounters()
        this.postStatus(true)
        break
      }
      case 'unload': {
        this.loaded = false
        this.left = null
        this.right = null
        this.length = 0
        this.resetAll()
        break
      }
      case 'setTempo': {
        const wasKeyLock = this.keyLock
        this.tempoRate = 1 + (m.pitchPercent || 0) / 100
        this.syncTrim = 1 + (m.syncTrimPercent || 0) / 100
        this.keyLock = !!m.keyLock
        this.keyShiftRatio = Math.pow(2, (m.keyShift || 0) / 12)
        if (this.keyLock !== wasKeyLock) this.resetWsola()
        break
      }
      case 'setSlipMode': {
        this.slipMode = !!m.enabled
        if (!this.slipMode) this.maybeEndVirtual()
        break
      }
      case 'setVinylMode': {
        this.vinylMode = !!m.enabled
        if (!this.vinylMode && this.scratchActive) this.endScratch()
        break
      }
      case 'setScratchConfig': {
        if (m.ticksPerTurn) this.config.ticksPerTurn = m.ticksPerTurn
        if (m.scratchSecondsPerTurn) this.config.scratchSecondsPerTurn = m.scratchSecondsPerTurn
        if (m.bendRangePercent) this.config.bendRangePercent = m.bendRangePercent
        if (m.searchScale) this.config.searchScale = m.searchScale
        break
      }
      case 'play': {
        if (!this.loaded) break
        if (this.pos >= this.length - 1) this.pos = 0
        this.playing = true
        this.resetWsola()
        this.markDiscontinuity()
        this.postStatus(true)
        break
      }
      case 'pause': {
        this.playing = false
        this.bendRate = 0
        this.maybeEndVirtual()
        this.resetWsola()
        this.markDiscontinuity()
        this.postStatus(true)
        break
      }
      case 'seek':
      case 'jump': {
        if (!this.loaded) break
        this.pos = this.clampPos((m.posSec || 0) * sampleRate)
        if (this.slipHold) {
          this.slipHold = false
          this.maybeEndVirtual()
        }
        this.resetWsola()
        this.markDiscontinuity()
        this.postStatus(true)
        break
      }
      case 'slipJump': {
        if (!this.loaded) break
        const target = this.clampPos((m.posSec || 0) * sampleRate)
        if (this.slipMode && this.playing) {
          this.beginVirtual()
          this.slipHold = true
          this.pos = target
        } else {
          this.pos = target
        }
        this.resetWsola()
        this.markDiscontinuity()
        this.postStatus(true)
        break
      }
      case 'slipRelease': {
        if (this.slipHold) {
          this.slipHold = false
          this.maybeEndVirtual()
          this.markDiscontinuity()
        }
        this.postStatus(true)
        break
      }
      case 'setLoop': {
        const start = this.clampPos((m.startSec || 0) * sampleRate)
        const end = Math.min(this.length, Math.max(start, (m.endSec || 0) * sampleRate))
        const wasEnabled = this.loop.enabled
        const oldStart = this.loop.start
        const oldEnd = this.loop.end
        // Reject degenerate loops: a loop must be at least MIN_LOOP_SAMPLES long, otherwise
        // playback would be trapped repeating the same few samples ("stuck at cue").
        const enabled = !!m.enabled && end - start >= MIN_LOOP_SAMPLES
        this.loop = { enabled, start, end: Math.max(end, start + 1) }
        if (enabled && !this.rollActive) {
          const posOutsideNew = this.pos < start || this.pos >= end
          const boundsChanged = !wasEnabled || Math.abs(oldStart - start) > 1 || Math.abs(oldEnd - end) > 1
          if ((!wasEnabled && posOutsideNew) || (boundsChanged && posOutsideNew)) {
            this.pos = start
            this.markDiscontinuity()
          }
        }
        this.resetWsola()
        break
      }
      case 'slipLoopStart': {
        if (!this.loaded) break
        const start = this.clampPos((m.startSec || 0) * sampleRate)
        const end = Math.min(this.length, Math.max(start, (m.endSec || 0) * sampleRate))
        if (end - start < MIN_LOOP_SAMPLES) break
        this.rollStart = start
        this.rollEnd = end
        this.rollPhase = 0
        this.rollActive = true
        if (this.playing) this.beginVirtual()
        this.pos = start
        this.resetWsola()
        break
      }
      case 'slipLoopEnd': {
        if (this.rollActive) {
          this.rollActive = false
          this.maybeEndVirtual()
          this.resetWsola()
          this.markDiscontinuity()
        }
        break
      }
      case 'censor': {
        const active = !!m.active
        if (active && !this.censorActive) {
          this.censorActive = true
          if (this.playing) this.beginVirtual()
          this.resetWsola()
        } else if (!active && this.censorActive) {
          this.censorActive = false
          this.maybeEndVirtual()
          this.resetWsola()
        }
        break
      }
      case 'touch': {
        const active = !!m.active
        this.platterTouched = active
        this.touchShift = !!m.shift
        if (active && this.vinylMode && !this.touchShift) {
          if (!this.scratchActive) {
            this.scratchActive = true
            this.scratchAccum = 0
            if (this.playing) this.beginVirtual()
            this.resetWsola()
          }
        } else if (this.scratchActive && (!active || this.touchShift)) {
          this.endScratch()
        }
        break
      }
      case 'platterDelta':
      case 'wheelDelta': {
        this.handleDelta(m.delta || 0, m.mode || 'bend')
        break
      }
      case 'status': {
        this.postStatus(true)
        break
      }
      default:
        break
    }
  }

  samplesPerTick() {
    return (sampleRate * this.config.scratchSecondsPerTurn) / this.config.ticksPerTurn
  }

  handleDelta(delta, mode) {
    if (!this.loaded || !delta) return
    const spt = this.samplesPerTick()
    if (mode === 'scratch') {
      this.scratchAccum += delta * spt
    } else if (mode === 'search') {
      this.searchMove(delta * spt * this.config.searchScale)
    } else if (this.playing && !this.scratchActive) {
      this.bendRate = Math.max(-1, Math.min(1, this.bendRate + delta * 0.035))
    } else if (!this.playing && !this.scratchActive) {
      this.searchMove(delta * spt * Math.max(4, this.config.searchScale * 0.15))
    }
  }

  searchMove(samples) {
    let p = this.pos + samples
    if (this.rollActive) {
      const len = this.rollEnd - this.rollStart
      if (len > 0) p = this.rollStart + (((p - this.rollStart) % len) + len) % len
    } else if (this.loopUsable()) {
      const len = this.loop.end - this.loop.start
      if (len > 0) p = this.loop.start + (((p - this.loop.start) % len) + len) % len
    } else {
      p = Math.max(0, Math.min(this.length - 1, p))
    }
    this.pos = p
    this.resetWsola()
  }

  clampPos(p) {
    return Math.max(0, Math.min(Math.max(0, this.length - 1), p))
  }

  /** True only when a loop is enabled AND has a usable length. */
  loopUsable() {
    return this.loop.enabled && this.loop.end - this.loop.start >= MIN_LOOP_SAMPLES
  }

  beginVirtual() {
    if (this.slipMode && this.playing && !this.slipVirtual) {
      this.slipVirtual = true
      this.virtualPos = this.pos
    }
  }

  maybeEndVirtual() {
    const actionActive = this.scratchActive || this.censorActive || this.rollActive || this.slipHold
    if (!this.slipVirtual) return
    if (actionActive && this.playing) return
    if (!this.playing && !this.scratchActive) {
      this.slipVirtual = false
      this.resetWsola()
      return
    }
    // Return to the virtual playhead position.
    let v = this.virtualPos
    if (this.loopUsable()) {
      const len = this.loop.end - this.loop.start
      if (len > 0 && v >= this.loop.end) v = this.loop.start + ((v - this.loop.end) % len)
    }
    if (v >= this.length - 1) {
      this.pos = this.length - 1
      this.playing = false
    } else {
      this.pos = v
    }
    this.slipVirtual = false
    this.resetWsola()
  }

  endScratch() {
    this.scratchActive = false
    this.scratchAccum = 0
    this.scratchLevel = 0
    this.maybeEndVirtual()
    this.resetWsola()
  }

  resetWsola() {
    this.wsolaActive = false
    this.wsolaAge = 0
    this.wsolaHasPrev = false
    this.wsolaGrainStart = this.pos
    this.wsolaPrevStart = this.pos
  }

  /** Wrap a read position for grain readers (inside loop / roll region when active). */
  wrapRead(p) {
    if (this.rollActive) {
      const len = this.rollEnd - this.rollStart
      if (len > 0) return this.rollStart + (((p - this.rollStart) % len) + len) % len
    }
    if (this.loopUsable()) {
      const len = this.loop.end - this.loop.start
      if (len > 0) return this.loop.start + (((p - this.loop.start) % len) + len) % len
    }
    if (p < 0) return 0
    if (p > this.length - 1) return this.length - 1
    return p
  }

  readMono(p) {
    const q = this.wrapRead(p)
    const i = Math.floor(q)
    const f = q - i
    const i1 = i + 1 < this.length ? i + 1 : i
    return (this.left[i] * (1 - f) + this.left[i1] * f) * 0.5 + (this.right[i] * (1 - f) + this.right[i1] * f) * 0.5
  }

  readStereo(p, out) {
    const q = this.wrapRead(p)
    const i = Math.floor(q)
    const f = q - i
    const i1 = i + 1 < this.length ? i + 1 : i
    const a = this.left
    const b = this.right
    out[0] = a[i] + (a[i1] - a[i]) * f
    out[1] = b[i] + (b[i1] - b[i]) * f
  }

  /** WSOLA alignment: pick the grain start near `nominal` that best matches `target`. */
  alignGrain(target, nominal, pitchRatio, dir) {
    const S = 256
    const W = 192
    let bestD = 0
    let bestScore = -Infinity
    for (let d = -S; d <= S; d += 4) {
      const cand = nominal + d
      let dot = 0
      let e1 = 0
      let e2 = 0
      for (let i = 0; i < W; i += 3) {
        const a = this.readMono(target + i * pitchRatio * dir)
        const b = this.readMono(cand + i * pitchRatio * dir)
        dot += a * b
        e1 += a * a
        e2 += b * b
      }
      const score = dot / (Math.sqrt(e1 * e2) + 1e-9)
      if (score > bestScore) {
        bestScore = score
        bestD = d
      }
      if (bestScore > 0.995) break
    }
    let refined = bestD
    let refinedScore = bestScore
    for (let d = bestD - 3; d <= bestD + 3; d++) {
      const cand = nominal + d
      let dot = 0
      let e1 = 0
      let e2 = 0
      for (let i = 0; i < W; i += 2) {
        const a = this.readMono(target + i * pitchRatio * dir)
        const b = this.readMono(cand + i * pitchRatio * dir)
        dot += a * b
        e1 += a * a
        e2 += b * b
      }
      const score = dot / (Math.sqrt(e1 * e2) + 1e-9)
      if (score > refinedScore) {
        refinedScore = score
        refined = d
      }
    }
    return nominal + refined
  }

  process(_inputs, outputs) {
    const out = outputs[0]
    const outL = out[0]
    const outR = out[1] || out[0]
    const n = outL.length
    if (!this.loaded) {
      outL.fill(0)
      outR.fill(0)
      return true
    }
    const t0 = typeof performance !== 'undefined' && performance.now ? performance.now() : 0

    // Spring back pitch bend (~2.7 ms per block decay).
    this.bendRate *= 0.86
    if (Math.abs(this.bendRate) < 0.0005) this.bendRate = 0

    if (this.scratchActive && !this.censorActive) {
      this.renderScratch(outL, outR, n)
    } else if (this.playing) {
      this.renderPlayback(outL, outR, n)
    } else {
      outL.fill(0)
      outR.fill(0)
      this.scratchLevel = 0
    }

    // De-click crossfade: blend from the previously rendered sample into the new audio.
    if (this.fadeLeft > 0) {
      let remaining = this.fadeLeft
      for (let i = 0; i < n && remaining > 0; i++, remaining--) {
        const w = remaining / DECLICK_SAMPLES
        outL[i] = this.fadeFromL * w + outL[i] * (1 - w)
        outR[i] = this.fadeFromR * w + outR[i] * (1 - w)
      }
      this.fadeLeft = remaining
      if (remaining === 0) {
        this.fadeFromL = 0
        this.fadeFromR = 0
      }
    }
    if (n > 0) {
      this.lastOutL = outL[n - 1]
      this.lastOutR = outR[n - 1]
    }

    let peak = 0
    for (let i = 0; i < n; i++) {
      const a = outL[i] < 0 ? -outL[i] : outL[i]
      const b = outR[i] < 0 ? -outR[i] : outR[i]
      if (a > peak) peak = a
      if (b > peak) peak = b
    }
    if (peak > this.peakSinceReport) this.peakSinceReport = peak

    if (t0) {
      this.cpuAcc += performance.now() - t0
      this.cpuCount++
    }
    this.blockCounter++
    if (this.blockCounter >= REPORT_EVERY_BLOCKS) {
      this.blockCounter = 0
      this.postStatus(false)
    }
    return true
  }

  competentRate() {
    return this.tempoRate * this.syncTrim * (1 + this.bendRate * (this.config.bendRangePercent / 100))
  }

  renderScratch(outL, outR, n) {
    const step = this.scratchAccum / n
    this.scratchAccum = 0
    const moving = Math.abs(step) > 0.005
    const sample = this.sampleScratch
    const virtualStep = this.competentRate()
    for (let i = 0; i < n; i++) {
      if (moving) {
        let p = this.pos + step
        if (this.rollActive) {
          const len = this.rollEnd - this.rollStart
          if (len > 0) p = this.rollStart + (((p - this.rollStart) % len) + len) % len
        } else if (this.loopUsable()) {
          const len = this.loop.end - this.loop.start
          if (len > 0) p = this.loop.start + (((p - this.loop.start) % len) + len) % len
        } else {
          p = Math.max(0, Math.min(this.length - 1, p))
        }
        this.pos = p
      }
      const target = moving ? 1 : 0
      this.scratchLevel += (target - this.scratchLevel) * 0.006
      if (this.scratchLevel < 0.0005 && !moving) this.scratchLevel = 0
      this.readStereo(this.pos, sample)
      outL[i] = sample[0] * this.scratchLevel
      outR[i] = sample[1] * this.scratchLevel
      if (this.slipVirtual) this.advanceVirtual(virtualStep)
    }
  }

  advanceVirtual(step) {
    let v = this.virtualPos + step
    if (this.loopUsable() && !this.rollActive) {
      const len = this.loop.end - this.loop.start
      if (len > 0 && v >= this.loop.end) v = this.loop.start + ((v - this.loop.end) % len)
    }
    if (v >= this.length - 1) {
      // Virtual playhead reached the end; keep it clamped. If an action ends later,
      // playback stops at the end.
      v = this.length - 1
    }
    this.virtualPos = v
  }

  renderPlayback(outL, outR, n) {
    const tempo = this.competentRate()
    const dir = this.censorActive ? -1 : 1
    const pitchRatio = this.keyShiftRatio
    const sample = this.sampleScratch
    const H = 1024
    const G = 2048

    if (this.keyLock) {
      if (!this.wsolaActive) {
        this.wsolaActive = true
        this.wsolaGrainStart = this.pos
        this.wsolaPrevStart = this.pos
        this.wsolaAge = 0
        this.wsolaHasPrev = false
      }
      for (let i = 0; i < n; i++) {
        if (this.wsolaAge >= H) {
          const prevStart = this.wsolaGrainStart
          // Natural continuation of the previous grain after H more output samples:
          const target = prevStart + H * pitchRatio * dir
          const nominal = prevStart + H * tempo * dir * pitchRatio
          const aligned = this.alignGrain(target, nominal, pitchRatio, dir)
          this.wsolaPrevStart = prevStart
          this.wsolaGrainStart = aligned
          this.wsolaHasPrev = true
          this.wsolaAge = 0
        }
        const age = this.wsolaAge
        const w = 0.5 - 0.5 * Math.cos((2 * Math.PI * age) / G)
        this.readStereo(this.wsolaGrainStart + age * pitchRatio * dir, sample)
        let l = sample[0] * w
        let r = sample[1] * w
        if (this.wsolaHasPrev) {
          const prevAge = age + H
          const wp = 0.5 - 0.5 * Math.cos((2 * Math.PI * prevAge) / G)
          this.readStereo(this.wsolaPrevStart + prevAge * pitchRatio * dir, sample)
          l += sample[0] * wp
          r += sample[1] * wp
        }
        outL[i] = l
        outR[i] = r
        this.wsolaAge++
        this.advanceLogical(tempo * dir)
        if (this.slipVirtual) this.advanceVirtual(tempo)
        if (!this.playing) {
          for (let j = i + 1; j < n; j++) {
            outL[j] = 0
            outR[j] = 0
          }
          break
        }
      }
      return
    }

    const step = tempo * dir * pitchRatio
    for (let i = 0; i < n; i++) {
      this.readStereo(this.pos, sample)
      outL[i] = sample[0]
      outR[i] = sample[1]
      this.advanceLogical(step)
      if (this.slipVirtual) this.advanceVirtual(tempo)
      if (!this.playing) {
        for (let j = i + 1; j < n; j++) {
          outL[j] = 0
          outR[j] = 0
        }
        break
      }
    }
  }

  /** Advance the logical playhead with loop wrapping, loop-roll phase and end-of-track handling. */
  advanceLogical(step) {
    if (this.rollActive) {
      const len = this.rollEnd - this.rollStart
      if (len > 0) {
        this.rollPhase += Math.abs(step)
        if (this.rollPhase >= len) this.rollPhase %= len
        this.pos = this.rollStart + this.rollPhase
      }
      return
    }
    const prev = this.pos
    let p = prev + step
    const loopActive = this.loopUsable()
    if (loopActive) {
      const { start, end } = this.loop
      const len = end - start
      if (len > 0) {
        if (step > 0) {
          // Wrap only when the playhead crosses the loop end from inside (or lands at/after it from before).
          if (prev < end && p >= end) p = start + ((p - end) % len)
        } else if (step < 0) {
          if (prev >= start && p < start) {
            const over = start - p
            p = end - over
            if (p < start) p = start + (((p - start) % len) + len) % len
          }
        }
      }
    }
    if (p >= this.length - 1) {
      if (!loopActive) {
        this.pos = this.length - 1
        this.playing = false
        this.bendRate = 0
        this.postStatus(true)
        return
      }
      p = this.length - 1
    }
    if (p < 0) {
      p = 0
      if (this.censorActive) this.playing = false
    }
    this.pos = p
  }
}

registerProcessor('deck-processor', DeckProcessor)
