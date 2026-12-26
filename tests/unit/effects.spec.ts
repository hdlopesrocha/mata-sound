import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import vm from 'node:vm'
import {
  LED_BLINK_HALF_PERIOD_TICKS,
  isBeatFxActive,
  isBeatFxEffectActive,
  isBeatFxReleaseActive,
  isBeatFxRouteActive,
  isGrooveLayerAudible,
  isGrooveLayerEffectActive,
  isLoopLedActive,
  isPadFxPadActive,
  isScFxChannelActive,
  isScFxGlobalActive,
  ledBlinkOn,
} from '@/audio/fx/fx-state'

const FX_FILE = path.resolve(process.cwd(), 'src/audio/worklets/fx-processor.js')
const GROOVE_FILE = path.resolve(process.cwd(), 'src/audio/worklets/groove-processor.js')

function loadProcessor(file: string, sampleRate = 48000) {
  let Ctor: any = null
  class FakeAudioWorkletProcessor {
    port: { onmessage: ((event: { data: unknown }) => void) | null; postMessage: (msg: unknown) => void }
    constructor() {
      this.port = { onmessage: null, postMessage: () => undefined }
    }
  }
  const sandbox = {
    AudioWorkletProcessor: FakeAudioWorkletProcessor,
    registerProcessor: (_name: string, ctor: any) => {
      Ctor = ctor
    },
    sampleRate,
    Math,
    Float32Array,
    console,
  }
  vm.createContext(sandbox)
  vm.runInContext(readFileSync(file, 'utf8'), sandbox)
  return Ctor
}

const FX = loadProcessor(FX_FILE)
const GROOVE = loadProcessor(GROOVE_FILE)

const BLOCK = 128
type Signal = (sampleIndex: number) => number

const testTone: Signal = (i) => {
  const t = i / 48000
  return 0.4 * Math.sin(2 * Math.PI * 220 * t) + 0.2 * Math.sin(2 * Math.PI * 1310 * t)
}
const highTone: Signal = (i) => 0.4 * Math.sin(2 * Math.PI * 9000 * (i / 48000)) + 0.25 * Math.sin(2 * Math.PI * 6500 * (i / 48000))
const silence: Signal = () => 0
const makeNoise = (seed = 12345, amp = 0.4): Signal => (i) => {
  // Deterministic hash of the sample index: the same sample position always yields the
  // same value, so two worklet instances can be compared sample-for-sample.
  let x = (Math.imul(i | 0, 374761393) + Math.imul(seed | 0, 668265263)) | 0
  x = Math.imul(x ^ (x >>> 13), 1274126177)
  x = (x ^ (x >>> 16)) >>> 0
  return (x / 0xffffffff) * 2 * amp - amp
}

interface RenderResult {
  input: Float32Array
  outputL: Float32Array
  outputR: Float32Array
  finite: boolean
}

function render(
  inst: any,
  blocks: number,
  signal: Signal,
  opts: { startIndex?: number; inputScale?: number } = {},
): RenderResult {
  const total = blocks * BLOCK
  const input = new Float32Array(total)
  const outputL = new Float32Array(total)
  const outputR = new Float32Array(total)
  let finite = true
  for (let b = 0; b < blocks; b++) {
    const inL = new Float32Array(BLOCK)
    const inR = new Float32Array(BLOCK)
    const outL = new Float32Array(BLOCK)
    const outR = new Float32Array(BLOCK)
    for (let i = 0; i < BLOCK; i++) {
      const s = signal((opts.startIndex ?? 0) + b * BLOCK + i) * (opts.inputScale ?? 1)
      inL[i] = s
      inR[i] = s * 0.9
      input[b * BLOCK + i] = s
    }
    inst.process([[inL, inR]], [[outL, outR]])
    for (let i = 0; i < BLOCK; i++) {
      const l = outL[i]
      const r = outR[i]
      if (!Number.isFinite(l) || !Number.isFinite(r)) finite = false
      outputL[b * BLOCK + i] = l
      outputR[b * BLOCK + i] = r
    }
  }
  return { input, outputL, outputR, finite }
}

const meanAbsDiff = (a: Float32Array, b: Float32Array): number => {
  let sum = 0
  for (let i = 0; i < a.length; i++) sum += Math.abs(a[i] - b[i])
  return sum / Math.max(1, a.length)
}
const peakAbs = (a: Float32Array): number => {
  let peak = 0
  for (let i = 0; i < a.length; i++) peak = Math.max(peak, Math.abs(a[i]))
  return peak
}
const rms = (a: Float32Array, from = 0, to = a.length): number => {
  let sum = 0
  const n = Math.max(1, to - from)
  for (let i = from; i < to; i++) sum += a[i] * a[i]
  return Math.sqrt(sum / n)
}

function send(inst: any, msg: Record<string, unknown>) {
  inst.port.onmessage?.({ data: { type: 'set', ...msg } })
}

const BEAT_EFFECTS = [
  'delay',
  'echo',
  'lowCutEcho',
  'spiral',
  'helix',
  'reverb',
  'flanger',
  'phaser',
  'filter',
  'trans',
  'pitch',
  'roll',
  'mobiusSaw',
  'mobiusTri',
  'pingPong',
  'vinylBrake',
  'bitCrusher',
  'distortion',
  'noise',
] as const

const SC_EFFECTS = ['filter', 'dubEcho', 'noise', 'sweep', 'crush', 'pitch', 'space'] as const

/* ------------------------------------------------------------------ */
/* Central effect / LED state rules                                    */
/* ------------------------------------------------------------------ */

describe('central effect state and global LED convention (blinking = ON)', () => {
  it('blinks only while active and has a deterministic shared phase for hardware LEDs', () => {
    expect(ledBlinkOn(false, 0)).toBe(false)
    expect(ledBlinkOn(false, 4)).toBe(false)
    for (let tick = 0; tick < LED_BLINK_HALF_PERIOD_TICKS; tick++) expect(ledBlinkOn(true, tick)).toBe(true)
    for (let tick = LED_BLINK_HALF_PERIOD_TICKS; tick < LED_BLINK_HALF_PERIOD_TICKS * 2; tick++) {
      expect(ledBlinkOn(true, tick)).toBe(false)
    }
    expect(ledBlinkOn(true, LED_BLINK_HALF_PERIOD_TICKS * 2)).toBe(true)
    // Multiple controls using the same tick are synchronized (IN/OUT loops, effect + release).
    expect(ledBlinkOn(true, 5)).toBe(ledBlinkOn(true, 5))
  })

  it('Beat FX active/effect/route/release LEDs derive from the actual controller state', () => {
    const fx = { active: true, effect: 'reverb', route: 'master' as const }
    expect(isBeatFxActive(fx)).toBe(true)
    expect(isBeatFxEffectActive(fx, 'reverb')).toBe(true)
    expect(isBeatFxEffectActive(fx, 'echo')).toBe(false)
    expect(isBeatFxRouteActive(fx, 'master')).toBe(true)
    expect(isBeatFxRouteActive(fx, 'ch2')).toBe(false)
    expect(isBeatFxReleaseActive(fx, true)).toBe(true)
    expect(isBeatFxReleaseActive(fx, false)).toBe(false)
    // Release cannot be "on" while the effect itself is off.
    const off = { active: false, effect: 'reverb', route: 'master' as const }
    expect(isBeatFxActive(off)).toBe(false)
    expect(isBeatFxReleaseActive(off, true)).toBe(false)
    expect(isBeatFxEffectActive(off, 'reverb')).toBe(false)
    expect(isBeatFxRouteActive(off, 'master')).toBe(false)
  })

  it('Sound Color FX channel state requires global ON, channel enabled and knob away from centre', () => {
    expect(isScFxGlobalActive(true)).toBe(true)
    expect(isScFxGlobalActive(false)).toBe(false)
    const armed = { colorFxEnabled: true, colorFx: 0.8 }
    expect(isScFxChannelActive(true, armed)).toBe(true)
    expect(isScFxChannelActive(false, armed)).toBe(false)
    expect(isScFxChannelActive(true, { colorFxEnabled: false, colorFx: 0.8 })).toBe(false)
    expect(isScFxChannelActive(true, { colorFxEnabled: true, colorFx: 0.5 })).toBe(false)
    expect(isScFxChannelActive(true, { colorFxEnabled: true, colorFx: 0.501 })).toBe(false)
    expect(isScFxChannelActive(true, { colorFxEnabled: true, colorFx: 0.52 })).toBe(true)
  })

  it('Pad FX, Groove layer and loop LEDs derive from actual state', () => {
    expect(isPadFxPadActive([-1, 2, -1, -1], 1, 2)).toBe(true)
    expect(isPadFxPadActive([-1, 2, -1, -1], 0, 2)).toBe(false)
    expect(isPadFxPadActive([-1, 2, -1, -1], 1, 1)).toBe(false)
    const layer = { enabled: true, effect: 'echo', wet: 0.5 }
    expect(isGrooveLayerAudible(layer, false)).toBe(true)
    expect(isGrooveLayerAudible(layer, true)).toBe(false)
    expect(isGrooveLayerEffectActive(layer, false)).toBe(true)
    expect(isGrooveLayerEffectActive(layer, true)).toBe(false)
    expect(isGrooveLayerEffectActive({ enabled: true, effect: 'none', wet: 0.5 }, false)).toBe(false)
    expect(isGrooveLayerEffectActive({ enabled: true, effect: 'echo', wet: 0 }, false)).toBe(false)
    expect(isGrooveLayerEffectActive({ enabled: false, effect: 'echo', wet: 0.5 }, false)).toBe(false)
    expect(isLoopLedActive({ active: true })).toBe(true)
    expect(isLoopLedActive({ active: false })).toBe(false)
  })
})

/* ------------------------------------------------------------------ */
/* Beat FX worklet — real sample-level DSP                             */
/* ------------------------------------------------------------------ */

describe('Beat FX worklet DSP — every effect processes real audio', () => {
  for (const effect of BEAT_EFFECTS) {
    it(`${effect}: activates, processes audio without NaNs and deactivates cleanly`, () => {
      const inst = new FX()
      const base = {
        effect,
        beatSec: 0.08,
        wet: 0.8,
        level: effect === 'filter' ? 0.15 : effect === 'pitch' ? 0.8 : 0.35,
        depth: 0.5,
        time: 0.5,
        feedback: 0.6,
      }
      // Capture pre-roll history while inactive for history-based effects (roll/brake).
      send(inst, { ...base, active: false })
      if (effect === 'roll' || effect === 'vinylBrake') {
        render(inst, 30, testTone)
      }
      send(inst, { ...base, active: true })
      const active = render(inst, 140, testTone)
      expect(active.finite).toBe(true)
      expect(peakAbs(active.outputL)).toBeGreaterThan(0.005)
      expect(meanAbsDiff(active.input, active.outputL)).toBeGreaterThan(0.002)

      // Deactivate: exact dry passthrough and no lingering processed tail.
      send(inst, { active: false })
      const dry = render(inst, 10, testTone, { startIndex: 140 * BLOCK })
      expect(dry.finite).toBe(true)
      expect(meanAbsDiff(dry.input, dry.outputL)).toBeLessThan(1e-6)
    })
  }

  it('inactive units pass audio through unchanged and active units reset cleanly on deactivation', () => {
    const inst = new FX()
    send(inst, { effect: 'echo', active: false, wet: 0.8, beatSec: 0.05, feedback: 0.8 })
    const idle = render(inst, 20, testTone)
    expect(meanAbsDiff(idle.input, idle.outputL)).toBeLessThan(1e-7)

    send(inst, { active: true })
    const wet = render(inst, 60, testTone)
    expect(meanAbsDiff(wet.input, wet.outputL)).toBeGreaterThan(0.02)

    // Turn off: dry passthrough immediately, and re-activating with silent input must not
    // replay stale delay-line content from before it was disabled.
    send(inst, { active: false })
    const off = render(inst, 30, silence)
    expect(peakAbs(off.outputL)).toBe(0)
    send(inst, { active: true })
    const stale = render(inst, 30, silence)
    expect(peakAbs(stale.outputL)).toBe(0)
  })

  it('resetState clears a tail while keeping the effect active (route change / flush)', () => {
    const inst = new FX()
    send(inst, { effect: 'echo', active: true, wet: 0.8, beatSec: 0.05, feedback: 0.85 })
    const wet = render(inst, 60, testTone)
    expect(peakAbs(wet.outputL)).toBeGreaterThan(0.02)
    inst.port.onmessage?.({ data: { type: 'resetState' } })
    const cleared = render(inst, 40, silence)
    expect(cleared.finite).toBe(true)
    expect(peakAbs(cleared.outputL)).toBe(0)
  })

  it('Release FX tail: silent input while active still rings out via feedback, then decays with feedback', () => {
    const inst = new FX()
    send(inst, { effect: 'echo', active: true, wet: 0.8, beatSec: 0.05, feedback: 0.75 })
    render(inst, 40, testTone) // fill delay line
    // Simulate mixer bypass: the worklet stays active but receives silence (dry path passes elsewhere).
    const tail = render(inst, 80, silence)
    expect(tail.finite).toBe(true)
    expect(peakAbs(tail.outputL)).toBeGreaterThan(0.005)
    const early = rms(tail.outputL, 0, tail.outputL.length >> 2)
    const late = rms(tail.outputL, (tail.outputL.length * 3) >> 2)
    expect(late).toBeLessThan(early)
  })

  it('Release FX feed:false cuts the input while tails ring out, and generator effects (Noise) stop feeding', () => {
    const echo = new FX()
    send(echo, { effect: 'echo', active: true, feed: true, wet: 0.8, beatSec: 0.05, feedback: 0.75 })
    render(echo, 40, testTone) // fill delay line
    send(echo, { feed: false }) // Release FX pressed: input feed cut while active stays true
    const tail = render(echo, 60, testTone) // live input still present at worklet, but must not be fed
    expect(tail.finite).toBe(true)
    expect(peakAbs(tail.outputL)).toBeGreaterThan(0.005)
    // Output must not contain the dry input passthrough while Release FX is held.
    expect(meanAbsDiff(tail.input, tail.outputL)).toBeGreaterThan(0.02)

    const noise = new FX()
    send(noise, { effect: 'noise', active: true, feed: true, wet: 0.8, level: 0.6, beatSec: 0.08 })
    const noisy = render(noise, 20, testTone)
    expect(meanAbsDiff(noisy.input, noisy.outputL)).toBeGreaterThan(0.02)
    send(noise, { feed: false })
    const silentRelease = render(noise, 10, testTone)
    expect(peakAbs(silentRelease.outputL)).toBe(0)
  })

  it('Mobius Saw and Mobius Tri are distinct DSP effects (saw ramp vs triangle LFO)', () => {
    const saw = new FX()
    const tri = new FX()
    const cfg = { active: true, wet: 0.8, level: 0.5, beatSec: 0.08 }
    send(saw, { ...cfg, effect: 'mobiusSaw' })
    send(tri, { ...cfg, effect: 'mobiusTri' })
    const a = render(saw, 120, testTone)
    const b = render(tri, 120, testTone)
    expect(a.finite && b.finite).toBe(true)
    expect(meanAbsDiff(a.outputL, b.outputL)).toBeGreaterThan(0.01)
  })

  it('switching effect clears previous DSP state (filter → low-cut echo matches a fresh unit)', () => {
    const reused = new FX()
    send(reused, { effect: 'filter', active: true, wet: 1, level: 0.1, beatSec: 0.08 })
    render(reused, 40, testTone)
    send(reused, { effect: 'lowCutEcho', active: true, wet: 0.8, level: 0.35, beatSec: 0.08, feedback: 0.6 })
    const afterSwitch = render(reused, 80, testTone, { startIndex: 40 * BLOCK })

    const fresh = new FX()
    send(fresh, { effect: 'lowCutEcho', active: true, wet: 0.8, level: 0.35, beatSec: 0.08, feedback: 0.6 })
    const freshOut = render(fresh, 80, testTone, { startIndex: 40 * BLOCK })
    expect(afterSwitch.finite).toBe(true)
    expect(meanAbsDiff(afterSwitch.outputL, freshOut.outputL)).toBeLessThan(1e-6)
  })

  it('filter cutoff smoothing is independent of echo high-pass state (finite, bounded output)', () => {
    const inst = new FX()
    send(inst, { effect: 'filter', active: true, wet: 1, level: 0.05, beatSec: 0.08 })
    const high = render(inst, 80, highTone)
    expect(high.finite).toBe(true)
    expect(peakAbs(high.outputL)).toBeLessThan(2)
    // Low-pass filter at a low cutoff attenuates a high-frequency tone heavily vs input.
    expect(rms(high.outputL, 40 * BLOCK)).toBeLessThan(rms(high.input, 40 * BLOCK) * 0.5)
  })
})

/* ------------------------------------------------------------------ */
/* Sound Color FX worklet (previously completely bypassed)             */
/* ------------------------------------------------------------------ */

describe('Sound Color FX worklet DSP — all 7 effects process on independent per-channel units', () => {
  for (const sc of SC_EFFECTS) {
    it(`sc:${sc}: enabled + off-centre knob processes audio; disabled/centred bypasses exactly`, () => {
      const inst = new FX()
      send(inst, { effect: `sc:${sc}`, enabled: true, value: 0.8, wet: 0.6, beatSec: 0.08, active: false })
      const wet = render(inst, 260, testTone)
      expect(wet.finite).toBe(true)
      expect(peakAbs(wet.outputL)).toBeGreaterThan(0.005)
      expect(meanAbsDiff(wet.input, wet.outputL)).toBeGreaterThan(0.002)

      // Knob centred → exact bypass.
      send(inst, { value: 0 })
      const centred = render(inst, 20, testTone, { startIndex: 260 * BLOCK })
      expect(meanAbsDiff(centred.input, centred.outputL)).toBeLessThan(1e-6)

      // Knob active again, then channel/global disable → exact bypass (no stale tail).
      send(inst, { value: 0.8 })
      render(inst, 40, testTone, { startIndex: 280 * BLOCK })
      send(inst, { enabled: false })
      const disabled = render(inst, 20, testTone, { startIndex: 320 * BLOCK })
      expect(meanAbsDiff(disabled.input, disabled.outputL)).toBeLessThan(1e-6)
    })
  }

  it('SC channels are independent worklet instances and never share processing state', () => {
    const ch1 = new FX()
    const ch2 = new FX()
    send(ch1, { effect: 'sc:filter', enabled: true, value: -0.8, wet: 0.6, beatSec: 0.2 })
    send(ch2, { effect: 'sc:filter', enabled: false, value: -0.8, wet: 0.6, beatSec: 0.2 })
    const a = render(ch1, 40, testTone)
    const b = render(ch2, 40, testTone)
    expect(meanAbsDiff(a.input, a.outputL)).toBeGreaterThan(0.005)
    expect(meanAbsDiff(b.input, b.outputL)).toBeLessThan(1e-7)
  })
})

/* ------------------------------------------------------------------ */
/* Groove Circuit worklet — drum release and layer effects             */
/* ------------------------------------------------------------------ */

describe('Groove Circuit worklet DSP — drum release and layer effects', () => {
  function sendGroove(inst: any, msg: Record<string, unknown>) {
    inst.port.onmessage?.({ data: msg })
  }

  it('DRUM RELEASE starts immediately from pre-release drums history (no silence gap) and returns to dry when released', () => {
    const inst = new GROOVE()
    sendGroove(inst, { type: 'tempo', beatSec: 0.5 })
    // High-frequency drum band signal so the drums layer dominates the mix.
    const warm = render(inst, 100, highTone)
    expect(warm.finite).toBe(true)
    expect(rms(warm.outputL)).toBeGreaterThan(0.05)

    sendGroove(inst, { type: 'hwRelease', active: true, mode: 1 })
    const released = render(inst, 12, highTone, { startIndex: 100 * BLOCK })
    expect(released.finite).toBe(true)
    // First blocks of the echo tail contain the pre-release delayed drums — not silence.
    expect(rms(released.outputL, 0, 4 * BLOCK)).toBeGreaterThan(0.01)

    sendGroove(inst, { type: 'hwRelease', active: false, mode: 1 })
    const back = render(inst, 10, highTone, { startIndex: 112 * BLOCK })
    expect(back.finite).toBe(true)
    expect(rms(back.outputL)).toBeGreaterThan(0.05)
  })

  it('DRUM RELEASE is independent per deck (separate groove processors)', () => {
    const deckA = new GROOVE()
    const deckB = new GROOVE()
    const referenceB = new GROOVE()
    sendGroove(deckA, { type: 'tempo', beatSec: 0.5 })
    sendGroove(deckB, { type: 'tempo', beatSec: 0.5 })
    sendGroove(referenceB, { type: 'tempo', beatSec: 0.5 })
    render(deckB, 100, highTone)
    render(referenceB, 100, highTone)
    // Activate release on deck A only.
    sendGroove(deckA, { type: 'tempo', beatSec: 0.5 })
    render(deckA, 100, highTone)
    sendGroove(deckA, { type: 'hwRelease', active: true, mode: 2 })
    render(deckA, 10, highTone, { startIndex: 100 * BLOCK })
    const aRel = render(deckA, 10, highTone, { startIndex: 110 * BLOCK })
    expect(aRel.finite).toBe(true)
    // Deck B is unaffected by deck A's release: identical to an untouched reference deck.
    const bAfter = render(deckB, 10, highTone, { startIndex: 100 * BLOCK })
    const refAfter = render(referenceB, 10, highTone, { startIndex: 100 * BLOCK })
    expect(meanAbsDiff(bAfter.outputL, refAfter.outputL)).toBeLessThan(1e-7)
  })

  for (const effect of ['filter', 'gate', 'trans', 'echo', 'roll'] as const) {
    it(`layer effect ${effect}: processes the drums layer and resets when disabled`, () => {
      const inst = new GROOVE()
      const reference = new GROOVE()
      const noise = makeNoise(4242 + effect.length)
      const layerMsg = { type: 'layer', index: 0, gain: 1, param: 0.5, wet: 0.85, beats: 0.5 }
      sendGroove(inst, { type: 'tempo', beatSec: 0.08 })
      sendGroove(reference, { type: 'tempo', beatSec: 0.08 })
      // Warm layer roll history while effect is none.
      render(inst, 40, noise)
      render(reference, 40, noise)
      sendGroove(inst, { ...layerMsg, enabled: true, effect })
      sendGroove(reference, { ...layerMsg, enabled: false, effect })
      const wet = render(inst, 90, noise, { startIndex: 40 * BLOCK })
      render(reference, 90, noise, { startIndex: 40 * BLOCK })
      expect(wet.finite).toBe(true)
      expect(meanAbsDiff(wet.input, wet.outputL)).toBeGreaterThan(0.003)

      // Disable the drums layer: its effect state is cleared and the remaining layers match
      // a reference deck that never had the effect enabled on this layer.
      sendGroove(inst, { ...layerMsg, enabled: false, effect })
      const off = render(inst, 15, noise, { startIndex: 130 * BLOCK })
      const refOff = render(reference, 15, noise, { startIndex: 130 * BLOCK })
      expect(off.finite).toBe(true)
      expect(meanAbsDiff(off.outputL, refOff.outputL)).toBeLessThan(1e-6)

      // Re-enabling the layer with silent input must not replay stale effect state
      // (allow the first block for the residual filter state of other layers to decay).
      sendGroove(inst, { ...layerMsg, enabled: true, effect })
      const silentReenable = render(inst, 25, silence)
      expect(peakAbs(silentReenable.outputL.subarray(2 * BLOCK))).toBeLessThan(1e-3)

      // And clean input processes normally again.
      const again = render(inst, 30, noise)
      expect(again.finite).toBe(true)
      expect(peakAbs(again.outputL)).toBeGreaterThan(0.01)
    })
  }
})
