import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import vm from 'node:vm'

const GROOVE_FILE = path.resolve(process.cwd(), 'src/audio/worklets/groove-processor.js')

interface PostedMessage { type?: string; [key: string]: unknown }
type GrooveInstance = {
  port: { onmessage: ((e: { data: unknown }) => void) | null; postMessage: (msg: PostedMessage) => void }
  process: (inputs: Float32Array[][], outputs: Float32Array[][]) => boolean
}

function loadGroove(sampleRate = 48000): { Ctor: new () => GrooveInstance; messages: PostedMessage[] } {
  let Ctor: any = null
  const messages: PostedMessage[] = []
  class FakeAudioWorkletProcessor {
    port: { onmessage: ((event: { data: unknown }) => void) | null; postMessage: (msg: PostedMessage) => void }
    constructor() {
      this.port = {
        onmessage: null,
        postMessage: (msg: PostedMessage) => { messages.push(msg) },
      }
    }
  }
  const sandbox = {
    AudioWorkletProcessor: FakeAudioWorkletProcessor,
    registerProcessor: (_name: string, ctor: any) => { Ctor = ctor },
    sampleRate,
    Math,
    Float32Array,
    console,
  }
  vm.createContext(sandbox)
  vm.runInContext(readFileSync(GROOVE_FILE, 'utf8'), sandbox)
  return { Ctor, messages }
}

const BLOCK = 128
const send = (inst: GrooveInstance, msg: Record<string, unknown>) => inst.port.onmessage?.({ data: msg })

function render(
  inst: GrooveInstance,
  blocks: number,
  signal: (i: number) => number,
  startIndex = 0,
): { outL: Float32Array; finite: boolean } {
  const outL = new Float32Array(blocks * BLOCK)
  let finite = true
  for (let b = 0; b < blocks; b++) {
    const inL = new Float32Array(BLOCK)
    const inR = new Float32Array(BLOCK)
    const oL = new Float32Array(BLOCK)
    const oR = new Float32Array(BLOCK)
    for (let i = 0; i < BLOCK; i++) {
      const s = signal(startIndex + b * BLOCK + i)
      inL[i] = s
      inR[i] = s
    }
    inst.process([[inL, inR]], [[oL, oR]])
    for (let i = 0; i < BLOCK; i++) {
      if (!Number.isFinite(oL[i]) || !Number.isFinite(oR[i])) finite = false
      outL[b * BLOCK + i] = oL[i]
    }
  }
  return { outL, finite }
}

const highTone = (i: number) => 0.4 * Math.sin(2 * Math.PI * 9000 * (i / 48000)) + 0.25 * Math.sin(2 * Math.PI * 6500 * (i / 48000))
const lowTone = (i: number) => 0.35 * Math.sin(2 * Math.PI * 80 * (i / 48000))
const silence = () => 0
const rms = (a: Float32Array, from = 0, to = a.length): number => {
  let sum = 0
  for (let i = from; i < to; i++) sum += a[i] * a[i]
  return Math.sqrt(sum / Math.max(1, to - from))
}
const peakAbs = (a: Float32Array, from = 0, to = a.length): number => {
  let peak = 0
  for (let i = from; i < to; i++) peak = Math.max(peak, Math.abs(a[i]))
  return peak
}

describe('Groove Circuit top-section DSP — drums-only CAPTURE, DRUM SWAP loops, smoothing', () => {
  it('CAPTURE extracts a bar-grid-aligned drums loop, posts a reusable PCM buffer, and toggles preview off on second press', () => {
    const { Ctor, messages } = loadGroove()
    const inst = new Ctor()
    send(inst, { type: 'tempo', beatSec: 0.5 })
    // 2 bars = 8 beats = 4 s at 120 BPM; render > 4 s of high-band percussion.
    render(inst, 1700, highTone)
    messages.length = 0
    send(inst, { type: 'capture', bars: 2, offsetSec: 0.125 })
    const state = messages.find((m) => m.type === 'capture')!
    const buffer = messages.find((m) => m.type === 'captureBuffer')!
    expect(state).toBeTruthy()
    expect(state.active).toBe(true)
    expect(state.hasData).toBe(true)
    expect(state.bars).toBe(2)
    expect(buffer).toBeTruthy()
    const left = buffer.left as Float32Array
    const right = buffer.right as Float32Array
    expect(left.length).toBe(Math.floor(2 * 4 * 0.5 * 48000))
    expect(right.length).toBe(left.length)
    expect(buffer.beats).toBe(8)
    expect(buffer.captureBeatSec).toBe(0.5)
    expect(rms(left)).toBeGreaterThan(0.02)
    expect(peakAbs(left)).toBeGreaterThan(0.05)
    // Short edge fades make the loop boundary click-free.
    expect(Math.abs(left[0])).toBeLessThan(0.001)
    expect(Math.abs(left[left.length - 1])).toBeLessThan(0.001)

    // Preview loop replaces the drums path while active (finite, audible even with dry drums removed).
    const preview = render(inst, 6, highTone, 1700 * BLOCK)
    expect(preview.finite).toBe(true)
    expect(rms(preview.outL)).toBeGreaterThan(0.01)

    // Second CAPTURE stops the preview loop.
    messages.length = 0
    send(inst, { type: 'capture' })
    const stopped = messages.find((m) => m.type === 'capture')!
    expect(stopped.active).toBe(false)
  })

  it('CAPTURE reports a clear error (no buffer) when there is not enough drum history', () => {
    const { Ctor, messages } = loadGroove()
    const inst = new Ctor()
    send(inst, { type: 'tempo', beatSec: 0.5 })
    render(inst, 10, highTone)
    messages.length = 0
    send(inst, { type: 'capture', bars: 4 })
    const state = messages.find((m) => m.type === 'capture')!
    expect(state.active).toBe(false)
    expect(state.hasData).toBe(false)
    expect(String(state.error)).toMatch(/Not enough drum audio history/i)
    expect(messages.some((m) => m.type === 'captureBuffer')).toBe(false)
  })

  it('DRUM SWAP replaces the drums layer with the assigned loop (tempo-resampled), crossfades off, and leaves bass untouched', () => {
    const { Ctor } = loadGroove()
    const inst = new Ctor()
    send(inst, { type: 'tempo', beatSec: 0.5 })
    const len = 4800
    const left = new Float32Array(len)
    const right = new Float32Array(len)
    for (let i = 0; i < len; i++) {
      const s = 0.3 * Math.sin((2 * Math.PI * 300 * i) / len)
      left[i] = s
      right[i] = s
    }
    send(inst, { type: 'loadDrumLoop', index: 1, left, right, beats: 4, captureBeatSec: 0.5 })
    // Silent track input: any output while engaged is the replacement drum loop.
    send(inst, { type: 'drumSwap', index: 1, active: true, phase: 0 })
    const on = render(inst, 12, silence)
    expect(on.finite).toBe(true)
    expect(rms(on.outL, BLOCK, 12 * BLOCK)).toBeGreaterThan(0.05)
    // Disengage: short crossfade then silence again.
    send(inst, { type: 'drumSwap', index: 1, active: false, phase: 0 })
    const off = render(inst, 30, silence)
    expect(off.finite).toBe(true)
    expect(peakAbs(off.outL, 20 * BLOCK)).toBeLessThan(0.001)

    // Bass layer is untouched by the drum replacement: subtracting the loop-only output from the
    // low-tone output leaves the dry bass path (identical to a reference deck with the loop off).
    const bassRef = new Ctor()
    send(bassRef, { type: 'tempo', beatSec: 0.5 })
    const prepWithLow = new Ctor()
    send(prepWithLow, { type: 'tempo', beatSec: 0.5 })
    send(prepWithLow, { type: 'loadDrumLoop', index: 1, left, right, beats: 4, captureBeatSec: 0.5 })
    send(prepWithLow, { type: 'drumSwap', index: 1, active: true, phase: 0 })
    const loopOnlyInst = new Ctor()
    send(loopOnlyInst, { type: 'tempo', beatSec: 0.5 })
    send(loopOnlyInst, { type: 'loadDrumLoop', index: 1, left, right, beats: 4, captureBeatSec: 0.5 })
    send(loopOnlyInst, { type: 'drumSwap', index: 1, active: true, phase: 0 })
    const withLow = render(prepWithLow, 12, lowTone)
    const loopOnly = render(loopOnlyInst, 12, silence)
    const ref = render(bassRef, 12, lowTone)
    expect(withLow.finite).toBe(true)
    expect(rms(ref.outL, 2 * BLOCK)).toBeGreaterThan(0.05)
    let bassDiff = 0
    for (let i = 4 * BLOCK; i < withLow.outL.length; i++) {
      bassDiff = Math.max(bassDiff, Math.abs((withLow.outL[i] - loopOnly.outL[i]) - ref.outL[i]))
    }
    expect(bassDiff).toBeLessThan(0.01)

    // Tempo change resamples the loop (still finite and audible, bounded).
    send(inst, { type: 'tempo', beatSec: 0.25 })
    const fast = render(inst, 10, lowTone, 10 * BLOCK)
    expect(fast.finite).toBe(true)
    expect(rms(fast.outL, BLOCK)).toBeGreaterThan(0.01)

    // Clearing the slot disengages safely.
    send(inst, { type: 'clearDrumLoop', index: 1 })
    const cleared = render(inst, 20, lowTone, 20 * BLOCK)
    expect(cleared.finite).toBe(true)
  })

  it('heuristic Drums layer routes low-band kick transients to Drums while steady bass stays in Bass; all layers still sum to the input', () => {
    const { Ctor } = loadGroove()
    const sr = 48000
    const disableNonDrums = (inst: GrooveInstance) => {
      send(inst, { type: 'tempo', beatSec: 0.5 })
      send(inst, { type: 'layer', index: 1, enabled: false })
      send(inst, { type: 'layer', index: 2, enabled: false })
      send(inst, { type: 'layer', index: 3, enabled: false })
    }
    const kickStart = Math.floor(0.3 * sr)
    const kickSig = (i: number) => {
      if (i < kickStart) return 0
      const t = (i - kickStart) / sr
      if (t > 0.18) return 0
      const attack = Math.min(1, t / 0.002)
      const decay = Math.exp(-t / 0.055)
      return 0.5 * attack * decay * Math.sin(2 * Math.PI * 62 * t)
    }
    const drumsOnly = new Ctor()
    disableNonDrums(drumsOnly)
    const kickRender = render(drumsOnly, Math.ceil((0.75 * sr) / BLOCK), kickSig)
    expect(kickRender.finite).toBe(true)
    const beforeKick = rms(kickRender.outL, kickStart - 0.1 * sr, kickStart)
    const duringKick = rms(kickRender.outL, kickStart + 0.01 * sr, kickStart + 0.09 * sr)
    expect(duringKick).toBeGreaterThan(0.02)
    expect(duringKick).toBeGreaterThan(beforeKick * 5 + 0.005)

    // A steady low bass tone after detector warm-up must not be pulled into Drums.
    const steadyBass = new Ctor()
    disableNonDrums(steadyBass)
    const bassRender = render(steadyBass, Math.ceil((0.65 * sr) / BLOCK), lowTone)
    expect(bassRender.finite).toBe(true)
    const steadyDrums = rms(bassRender.outL, 0.4 * sr, 0.65 * sr)
    expect(steadyDrums).toBeLessThan(0.015)

    // Complementary split still reconstructs the input exactly with all layers at unity.
    const allLayers = new Ctor()
    send(allLayers, { type: 'tempo', beatSec: 0.5 })
    const mixed = (i: number) => {
      const t = i / sr
      return (
        kickSig(i) * 0.7 +
        0.2 * Math.sin(2 * Math.PI * 80 * t) +
        0.18 * Math.sin(2 * Math.PI * 6500 * t) +
        0.06 * Math.sin(2 * Math.PI * 1200 * t)
      )
    }
    const mixRender = render(allLayers, Math.ceil((0.5 * sr) / BLOCK), mixed)
    let maxErr = 0
    for (let i = 0; i < mixRender.outL.length; i++) {
      maxErr = Math.max(maxErr, Math.abs(mixRender.outL[i] - mixed(i)))
    }
    expect(maxErr).toBeLessThan(1e-4)
  })

  it('DRUM ROLL repeats drums with a smooth fade-out and returns exactly to dry; DRUM RELEASE fade is click-free', () => {
    const { Ctor } = loadGroove()
    const inst = new Ctor()
    const ref = new Ctor()
    send(inst, { type: 'tempo', beatSec: 0.5 })
    send(ref, { type: 'tempo', beatSec: 0.5 })
    render(inst, 60, highTone)
    render(ref, 60, highTone)
    send(inst, { type: 'hwRoll', active: true, lenSec: 0.125 })
    const rolled = render(inst, 10, highTone, 60 * BLOCK)
    const dry = render(ref, 10, highTone, 60 * BLOCK)
    expect(rolled.finite).toBe(true)
    expect(rms(rolled.outL)).toBeGreaterThan(0.01)
    let rollDiff = 0
    for (let i = 2 * BLOCK; i < rolled.outL.length; i++) rollDiff = Math.max(rollDiff, Math.abs(rolled.outL[i] - dry.outL[i]))
    expect(rollDiff).toBeGreaterThan(0.02)
    // Release: fade back over ~8 ms and match dry audio exactly afterwards.
    send(inst, { type: 'hwRoll', active: false, lenSec: 0.125 })
    const released = render(inst, 40, highTone, 70 * BLOCK)
    const dryAfter = render(ref, 40, highTone, 70 * BLOCK)
    expect(released.finite).toBe(true)
    expect(rms(released.outL, 0, BLOCK)).toBeGreaterThan(0.01)
    let maxDiff = 0
    for (let i = 30 * BLOCK; i < released.outL.length; i++) {
      maxDiff = Math.max(maxDiff, Math.abs(released.outL[i] - dryAfter.outL[i]))
    }
    expect(maxDiff).toBeLessThan(1e-4)

    // Release effect: immediate tail from warm history, then smooth return to dry after release.
    send(inst, { type: 'hwRelease', active: true, mode: 1 })
    const rel = render(inst, 8, highTone, 110 * BLOCK)
    expect(rel.finite).toBe(true)
    expect(peakAbs(rel.outL)).toBeLessThan(10)
    expect(rms(rel.outL)).toBeGreaterThan(0.005)
    send(inst, { type: 'hwRelease', active: false, mode: 1 })
    const backRef = new Ctor()
    send(backRef, { type: 'tempo', beatSec: 0.5 })
    render(backRef, 118, highTone)
    const back = render(inst, 40, highTone, 118 * BLOCK)
    const refBack = render(backRef, 40, highTone, 118 * BLOCK)
    expect(back.finite).toBe(true)
    let tailDiff = 0
    for (let i = 20 * BLOCK; i < back.outL.length; i++) tailDiff = Math.max(tailDiff, Math.abs(back.outL[i] - refBack.outL[i]))
    expect(tailDiff).toBeLessThan(1e-4)
  })
})
