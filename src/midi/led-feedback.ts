import type { MidiService } from './midi-service'
import type { DjController } from '@/app/dj'
import { HARDWARE_BEAT_VALUES, meterToHardwareValue } from '@/audio/mixer/mixer-math'
import { GROOVE_LAYER_IDS, HARDWARE_PAD_MODES, TEMPO_RANGES } from '@/types'
import { isBeatFxReleaseActive, isScFxGlobalActive, ledBlinkOn } from '@/audio/fx/fx-state'

const PAD_LOOP_SIZES = [1 / 8, 1 / 4, 1 / 2, 1, 2, 4, 8, 16]
const KEY_SHIFT_PAD_OFFSETS = [-4, -3, -2, -1, 1, 2, 3, 4]
const ROLL_BEATS = [1 / 8, 1 / 4, 1 / 2, 1]

/**
 * Sends ONLY the MIDI-OUT messages documented in the official DDJ-GRV6
 * "List of MIDI messages" (LED echoes, channel level meters, beat indicator,
 * LOAD illumination, jog indicator). Controls without documented feedback are
 * never sent messages — the app state stays correct and the limitation is
 * documented in docs/MIDI_GRV6.md.
 */
export class LedFeedback {
  private cache = new Map<string, number>()
  private timer: ReturnType<typeof setInterval> | null = null
  private meterSmoothed = [0, 0, 0, 0]
  private tickCount = 0

  constructor(
    private readonly midi: MidiService,
    private readonly dj: DjController,
  ) {}

  start(): void {
    if (this.timer) return
    this.midi.onCacheClear(() => this.clearCache())
    this.timer = setInterval(() => this.tick(), 80)
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer)
    this.timer = null
  }

  clearCache(): void {
    this.cache.clear()
  }

  /** Change-aware send. log=true only for low-rate informational feedback. */
  private send(key: string, bytes: number[], log = false): void {
    const value = bytes[2]
    if (this.cache.get(key) === value) return
    this.cache.set(key, value)
    this.midi.sendRaw(bytes, { log, label: 'LED feedback' })
  }

  private note(channel: number, note: number, on: boolean, log = false): void {
    this.send(`${0x90 | channel}:${note}`, [0x90 | channel, note & 0x7f, on ? 0x7f : 0x00], log)
  }

  /** Global LED convention for hardware feedback: active functions blink, inactive are off. */
  private led(active: boolean): boolean {
    return ledBlinkOn(active, this.tickCount)
  }

  private cc(channel: number, controller: number, value: number, log = false): void {
    this.send(`cc:${0xb0 | channel}:${controller}`, [0xb0 | channel, controller & 0x7f, Math.max(0, Math.min(127, Math.round(value)))], log)
  }

  tick(): void {
    const dj = this.dj
    if (!dj.systemStore.booted) return
    if (!dj.systemStore.settings.midiFeedbackEnabled) return
    this.tickCount++
    const decks = dj.deckStore.decks
    const grooveDecks = dj.grooveStore.decks
    const channels = dj.mixerStore.mixer.channels

    for (let i = 0; i < 4; i++) {
      const d = decks[i]
      const gs = grooveDecks[i]
      // Transport & deck buttons (documented echo notes)
      this.note(i, 11, d.playing)
      this.note(i, 12, d.loaded && !d.playing)
      this.note(i, 64, d.slipMode)
      this.note(i, 23, d.vinylMode)
      this.note(i, 53, d.quantize)
      // Loop IN and OUT use the SAME tick phase so they blink synchronously while a loop is active.
      // A pending manual IN (no complete loop yet) is shown as a steady shift-layer LED on note 76,
      // never as the blinking loop-active state.
      const loopLed = this.led(d.loop.active)
      this.note(i, 16, loopLed)
      this.note(i, 76, d.loop.pendingIn !== null)
      this.note(i, 17, loopLed)
      this.note(i, 26, d.keyLock)
      this.note(i, 88, d.sync)
      this.note(i, 92, d.isSyncMaster)
      this.note(i, 101, d.keyShift !== 0)
      // Groove Circuit
      const bank = gs.swapBank === 'A' ? gs.swapBankA : gs.swapBankB
      for (let b = 0; b < 4; b++) this.note(i, b, this.led(gs.activeDrumSlot === b || bank[b]))
      this.note(i, 44, gs.swapBank === 'A')
      this.note(i, 45, gs.swapBank === 'B')
      this.note(i, 46, !gs.swapMulti)
      this.note(i, 47, gs.swapMulti)
      for (let b = 0; b < 4; b++) {
        this.note(i, 4 + b, this.led(Math.abs(gs.drumRollBeats - ROLL_BEATS[b]) < 1e-6))
        this.note(i, 48 + b, this.led(Math.abs(gs.drumTransBeats - ROLL_BEATS[b]) < 1e-6))
      }
      this.note(i, 8, this.led(gs.captureActive))
      // Channel cue
      this.note(i, 84, channels[i].cue)

      // Pad mode buttons + pads
      const modeIdx = HARDWARE_PAD_MODES.indexOf(d.padMode)
      this.note(i, 27, modeIdx === 0)
      this.note(i, 105, modeIdx === 4)
      this.note(i, 30, modeIdx === 1)
      this.note(i, 107, modeIdx === 5)
      this.note(i, 32, modeIdx === 2)
      this.note(i, 109, modeIdx === 6)
      this.note(i, 34, modeIdx === 3)
      this.note(i, 111, modeIdx === 7)
      const padCh = 7 + i * 2
      const padShiftCh = padCh + 1
      const blinkPad = d.padMode === 'padFx' || d.padMode === 'beatLoop'
      for (let pad = 0; pad < 8; pad++) {
        const active = this.padLedOn(i, d.padMode, pad)
        const on = blinkPad ? this.led(active) : active
        const noteNum = modeIdx * 16 + pad
        this.note(padCh, noteNum, on)
        this.note(padShiftCh, noteNum, on)
      }

      // LOAD illumination (documented, channel 16)
      this.note(15, i, d.loaded)
    }

    // Channel level meters (MIDI-OUT CC2, channels 1-4) + jog indicators every other tick (~160 ms)
    const peaks = dj.engine.refreshMidiMeterPeaks()
    for (let i = 0; i < 4; i++) {
      const raw = peaks[i] ?? 0
      // fast attack, slow release for smooth LED ladder
      this.meterSmoothed[i] = Math.max(raw, this.meterSmoothed[i] * 0.82)
      const value = meterToHardwareValue(this.meterSmoothed[i]) & 0x7f
      this.cc(i, 2, value)
    }
    if (this.tickCount % 2 === 0) {
      for (let i = 0; i < 4; i++) {
        const tel = dj.engine.telemetry[i]
        const pos = tel.loaded && tel.durationSec > 0 ? (tel.positionSec / tel.durationSec) * 0x48 : 0
        this.cc(15, i, Math.max(0, Math.min(0x48, Math.round(pos))))
      }
    }

    // Effects section — all active functions blink; off functions are steady off.
    this.note(6, 0, this.led(isScFxGlobalActive(dj.systemStore.settings.colorFxGlobalEnabled)))
    const fx = dj.fxStore.beat
    this.note(4, 71, this.led(fx.active), false)
    this.note(4, 67, this.led(isBeatFxReleaseActive(fx, dj.fxStore.releaseHold)))
    const indicator = HARDWARE_BEAT_VALUES[fx.beats] ?? 0
    this.cc(4, 100, indicator, false)
    void TEMPO_RANGES
    void GROOVE_LAYER_IDS
  }

  private padLedOn(deckIndex: number, mode: string, pad: number): boolean {
    const dj = this.dj
    const d = dj.deckStore.decks[deckIndex]
    switch (mode) {
      case 'hotCue':
        return !!d.hotCues[pad]
      case 'stems': {
        const gs = dj.grooveStore.decks[deckIndex]
        const layers = GROOVE_LAYER_IDS
        if (pad < 4) {
          const l = layers[pad]
          return gs.layers[l].enabled && !gs.layers[l].swapped
        }
        const l = layers[pad - 4]
        return layers.every((x) => x === l || !gs.layers[x].enabled)
      }
      case 'sampler':
        return !!dj.engine.sampler?.slots[pad]?.buffer
      case 'padFx':
        return dj.fxStore.activePadFx[deckIndex] === pad
      case 'beatLoop':
        return d.loop.active && Math.abs(d.loop.beats - PAD_LOOP_SIZES[pad]) < 0.001
      case 'keyShift':
        return d.keyShift === KEY_SHIFT_PAD_OFFSETS[pad]
      default:
        return false
    }
  }
}
