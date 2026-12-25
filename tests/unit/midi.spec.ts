import { describe, expect, it } from 'vitest'
import {
  combine14Bit,
  decodeBrowseDelta,
  decodeJogDelta,
  formatHex,
  midiNoteName,
  parseMidiMessage,
} from '@/midi/parsers/midi-messages'
import { GRV6_PROFILE, HARDWARE_FX_ORDER, isGrv6Name, padChannelInfo, padModeFromNote } from '@/midi/mappings/grv6-profile'
import { MidiMappingEngine } from '@/midi/mapping-engine'
import type { MidiActionEvent } from '@/types'

const feed = (engine: MidiMappingEngine, bytes: number[], out: MidiActionEvent[] = []): MidiActionEvent[] => {
  const msg = parseMidiMessage(bytes, 0)
  if (msg) out.push(...engine.handleMessage(msg))
  return out
}

describe('MIDI message parsing', () => {
  it('parses note on / note off with velocity 0 as note off', () => {
    const on = parseMidiMessage([0x90, 11, 0x7f])!
    expect(on.type).toBe('noteon')
    expect(on.channel).toBe(0)
    expect(on.number).toBe(11)
    expect(on.value).toBe(127)
    const off = parseMidiMessage([0x90, 11, 0x00])!
    expect(off.type).toBe('noteoff')
    const explicitOff = parseMidiMessage([0x81, 12, 0x40])!
    expect(explicitOff.type).toBe('noteoff')
    expect(explicitOff.channel).toBe(1)
  })

  it('parses control change, program change and pitch bend', () => {
    const cc = parseMidiMessage([0xb0, 1, 64])!
    expect(cc).toMatchObject({ type: 'cc', channel: 0, number: 1, value: 64 })
    const pc = parseMidiMessage([0xc2, 5, 0])!
    expect(pc).toMatchObject({ type: 'programchange', channel: 2, number: 5 })
    const pb = parseMidiMessage([0xe0, 0x00, 0x40])!
    expect(pb.type).toBe('pitchbend')
    expect(pb.pitchBend).toBe(0)
    const pbMin = parseMidiMessage([0xe0, 0x00, 0x00])!
    expect(pbMin.pitchBend).toBe(-8192)
  })

  it('formats hex and note names like the official message list', () => {
    expect(formatHex([0x90, 0x0b, 0x7f])).toBe('90 0B 7F')
    expect(midiNoteName(0)).toBe('C-1')
    expect(midiNoteName(60)).toBe('C4')
    expect(midiNoteName(11)).toBe('B-1')
  })

  it('decodes jog offset-binary and browse two\u2019s-complement deltas', () => {
    // Jog: clockwise increases from 65, counterclockwise decreases from 63
    expect(decodeJogDelta(64)).toBe(0)
    expect(decodeJogDelta(65)).toBe(1)
    expect(decodeJogDelta(0x7f)).toBe(63)
    expect(decodeJogDelta(63)).toBe(-1)
    expect(decodeJogDelta(0)).toBe(-64)
    // Browse: clockwise 1..30, counterclockwise 127..98
    expect(decodeBrowseDelta(1)).toBe(1)
    expect(decodeBrowseDelta(30)).toBe(30)
    expect(decodeBrowseDelta(127)).toBe(-1)
    expect(decodeBrowseDelta(98)).toBe(-30)
    expect(decodeBrowseDelta(0)).toBe(0)
  })

  it('combines 14-bit CC pairs', () => {
    expect(combine14Bit(0x40, 0x00)).toBe(8192)
    expect(combine14Bit(0x7f, 0x7f)).toBe(16383)
    expect(combine14Bit(0x00, 0x00)).toBe(0)
  })
})

describe('DDJ-GRV6 official profile', () => {
  it('is generated from the official list with all controls and documented feedback', () => {
    expect(GRV6_PROFILE.profileId).toBe('grv6-official')
    expect(GRV6_PROFILE.controls.length).toBe(87)
    // Documented feedback controls: D1, D2, D5, D6, D7, D8, D17, D19, D20, G2-G10, M7, F2, F8, P1-P12, F9, M15, F1? (no), illumination
    const fb = (id: string) => GRV6_PROFILE.controls.find((c) => c.id === id)!.feedbackCapability
    expect(fb('D1')).toBe('documented')
    expect(fb('D9')).toBe('none') // RELOOP/EXIT has no documented MIDI-OUT
    expect(fb('D3')).toBe('none')
    expect(fb('G2')).toBe('documented')
    expect(fb('G11')).toBe('none')
    expect(fb('M7')).toBe('documented')
    expect(fb('F1:1')).toBe('none')
    expect(fb('F8')).toBe('documented')
    expect(fb('P9')).toBe('documented')
  })

  it('contains the official message numbers for representative controls', () => {
    const get = (id: string) => GRV6_PROFILE.controls.find((c) => c.id === id)!.variants
    const play = get('D1')
    expect(play[0]).toMatchObject({ type: 'note', number: 11, channels: [0, 1, 2, 3], action: 'deck.playPause' })
    expect(play[1]).toMatchObject({ number: 71, shift: true, action: 'deck.censor' })
    const cross = get('M1')[0]
    expect(cross).toMatchObject({ type: 'cc', number: 31, lsbNumber: 63, channels: [6] })
    const tempo = get('D18')
    expect(tempo[0]).toMatchObject({ type: 'cc', number: 0, lsbNumber: 32, channels: [0, 1, 2, 3] })
    expect(tempo[1]).toMatchObject({ type: 'cc', number: 5, lsbNumber: 37, shift: true })
    const pads = get('P1')
    expect(pads).toHaveLength(16)
    expect(pads[0]).toMatchObject({ number: 0, channels: [7, 9, 11, 13], padMode: 0, padIndex: 0 })
    expect(pads[1]).toMatchObject({ number: 0, channels: [8, 10, 12, 14], shift: true })
    expect(pads[14]).toMatchObject({ number: 112, padMode: 7, padIndex: 0 })
    const fx = get('F5').map((v) => v.number)
    expect(fx).toEqual([32, 33, 34, 35, 36, 37, 38, 39, 40, 41, 42, 43, 44, 45])
    expect(HARDWARE_FX_ORDER).toHaveLength(14)
    const groove = get('G2')
    expect(groove[0]).toMatchObject({ number: 0, action: 'groove.drumSwap', padIndex: 0 })
    expect(groove[1]).toMatchObject({ number: 44, shift: true, action: 'groove.swapShift' })
    const color = GRV6_PROFILE.controls.find((c) => c.id === 'F1:3')!.variants[0]
    expect(color).toMatchObject({ number: 25, lsbNumber: 57, fixedDeck: 2 })
  })

  it('helper functions', () => {
    expect(isGrv6Name('DDJ-GRV6')).toBe(true)
    expect(isGrv6Name('Some other controller')).toBe(false)
    expect(padChannelInfo(7)).toEqual({ deck: 0, shift: false })
    expect(padChannelInfo(10)).toEqual({ deck: 1, shift: true })
    expect(padChannelInfo(14)).toEqual({ deck: 3, shift: true })
    expect(padChannelInfo(5)).toBeNull()
    expect(padModeFromNote(0x55)).toBe(5)
  })
})

describe('MidiMappingEngine', () => {
  it('maps transport, shift combos and per-deck channels', () => {
    const e = new MidiMappingEngine()
    const play1 = feed(e, [0x90, 11, 0x7f])
    expect(play1[0]).toMatchObject({ action: 'deck.playPause', deck: 0, pressed: true, shift: false })
    const play4 = feed(e, [0x93, 11, 0x7f])
    expect(play4[0]).toMatchObject({ action: 'deck.playPause', deck: 3 })
    // release of a toggle emits nothing
    expect(feed(e, [0x90, 11, 0x00])).toHaveLength(0)
    // SHIFT on deck 2, then shift+play = censor (note 71)
    const shift = feed(e, [0x91, 63, 0x7f])
    expect(shift[0]).toMatchObject({ action: 'internal.shift', deck: 1, pressed: true })
    expect(e.shiftHeld).toEqual([false, true, false, false])
    const censorDown = feed(e, [0x91, 71, 0x7f])
    expect(censorDown[0]).toMatchObject({ action: 'deck.censor', deck: 1, pressed: true, shift: true })
    const censorUp = feed(e, [0x91, 71, 0x00])
    expect(censorUp[0]).toMatchObject({ action: 'deck.censor', deck: 1, pressed: false })
    feed(e, [0x91, 63, 0x00])
    expect(e.shiftHeld[1]).toBe(false)
  })

  it('decodes 14-bit controls from MSB/LSB pairs (tempo, crossfader, EQ, FX depth)', () => {
    const e = new MidiMappingEngine()
    const tempo = feed(e, [0xb2, 0, 0x40])
    expect(tempo[0]).toMatchObject({ action: 'deck.tempo', deck: 2, value: 8192 })
    const tempoLsb = feed(e, [0xb2, 32, 0x7f])
    expect(tempoLsb[0]).toMatchObject({ action: 'deck.tempo', deck: 2, value: 8192 | 0x7f })
    const cross = feed(e, [0xb6, 31, 0x00])
    expect(cross[0]).toMatchObject({ action: 'mixer.crossfader', deck: null, value: 0 })
    const crossLsb = feed(e, [0xb6, 63, 0x40])
    expect(crossLsb[0].value).toBe(0x40)
    const eq = feed(e, [0xb3, 11, 0x7f])
    expect(eq[0]).toMatchObject({ action: 'mixer.eqMid', deck: 3, value: (0x7f << 7) })
    const fx = feed(e, [0xb4, 2, 0x40])
    expect(fx[0]).toMatchObject({ action: 'beatfx.levelDepth', deck: null, value: 8192 })
    const fxLsb = feed(e, [0xb4, 34, 0x00])
    expect(fxLsb[0].value).toBe(8192)
  })

  it('maps jog CCs with relative deltas and touch state', () => {
    const e = new MidiMappingEngine()
    const platter = feed(e, [0xb0, 34, 0x41]) // +1
    expect(platter[0]).toMatchObject({ action: 'jog.platter', deck: 0, delta: 1 })
    const vinylOff = feed(e, [0xb0, 35, 0x3f]) // -1
    expect(vinylOff[0]).toMatchObject({ action: 'jog.platter', deck: 0, delta: -1 })
    const search = feed(e, [0xb0, 41, 0x7f]) // +63
    expect(search[0]).toMatchObject({ action: 'jog.search', deck: 0, delta: 63 })
    const touchDown = feed(e, [0x90, 54, 0x7f])
    expect(touchDown[0]).toMatchObject({ action: 'jog.touch', deck: 0, pressed: true })
    const touchUp = feed(e, [0x90, 54, 0x00])
    expect(touchUp[0]).toMatchObject({ action: 'jog.touch', deck: 0, pressed: false })
    const wheel = feed(e, [0xb3, 33, 0x42]) // +2 on deck 4
    expect(wheel[0]).toMatchObject({ action: 'jog.wheel', deck: 3, delta: 2 })
  })

  it('maps pads with mode encoded in the note and shift encoded in the channel', () => {
    const e = new MidiMappingEngine()
    // Deck 2, non-shift channel 9 (0-based), Hot Cue mode pad 2 (note 2)
    const hc = feed(e, [0x99, 0x02, 0x7f])
    expect(hc[0]).toMatchObject({ action: 'pad.press', deck: 1, padMode: 0, padIndex: 2, pressed: true, shift: false })
    // Deck 2 shift channel 10, Beat Loop mode pad 5 -> note 0x60 + 5 = 101 (0x65)
    const bl = feed(e, [0x9a, 0x65, 0x7f])
    expect(bl[0]).toMatchObject({ action: 'pad.press', deck: 1, padMode: 6, padIndex: 5, shift: true })
    // Deck 4 shift channel 14, Key Shift pad 7 -> 0x70 + 7 = 119
    const ks = feed(e, [0x9e, 119, 0x40])
    expect(ks[0]).toMatchObject({ deck: 3, padMode: 7, padIndex: 7, shift: true, value: 64 })
    // release
    const up = feed(e, [0x99, 0x02, 0x00])
    expect(up[0]).toMatchObject({ action: 'pad.press', pressed: false, padIndex: 2 })
  })

  it('maps pad mode buttons and long press', () => {
    const e = new MidiMappingEngine()
    expect(feed(e, [0x92, 27, 0x7f])[0]).toMatchObject({ action: 'pad.mode', deck: 2, padMode: 0 })
    expect(feed(e, [0x92, 105, 0x7f])[0]).toMatchObject({ action: 'pad.mode', padMode: 4, shift: true })
    expect(feed(e, [0x90, 30, 0x7f])[0]).toMatchObject({ action: 'pad.mode', padMode: 1 })
    expect(feed(e, [0x90, 107, 0x7f])[0]).toMatchObject({ action: 'pad.mode', padMode: 5 })
    expect(feed(e, [0x91, 109, 0x7f])[0]).toMatchObject({ action: 'pad.mode', padMode: 6, deck: 1 })
    expect(feed(e, [0x91, 121, 0x7f])[0]).toMatchObject({ action: 'pad.modeLongPress', padMode: 3, deck: 1 })
  })

  it('tracks side deck switching from DECK 1-4 messages', () => {
    const e = new MidiMappingEngine()
    expect(e.sideDeck).toEqual([0, 1])
    // Press DECK 3: note 114 on ch3, note 60 off on ch1, note 60 on (0x7F) on ch3
    feed(e, [0x92, 114, 0x7f])
    expect(e.sideDeck[0]).toBe(2)
    const offEvent = feed(e, [0x92, 60, 0x00])
    expect(offEvent[0]).toMatchObject({ action: 'deck.sideInactive', deck: 2, pressed: false })
    const onEvents = feed(e, [0x92, 60, 0x7f])
    expect(e.sideDeck[0]).toBe(2)
    expect(onEvents[0]).toMatchObject({ action: 'deck.sideActive', deck: 2, pressed: true })
  })

  it('maps Groove Circuit controls and Shift variants', () => {
    const e = new MidiMappingEngine()
    expect(feed(e, [0xb1, 18, 0x7f])[0]).toMatchObject({ action: 'groove.gain', deck: 1, value: 0x7f << 7 })
    expect(feed(e, [0x90, 2, 0x7f])[0]).toMatchObject({ action: 'groove.drumSwap', deck: 0, padIndex: 2, pressed: true })
    expect(feed(e, [0x90, 46, 0x7f])[0]).toMatchObject({ action: 'groove.swapShift', deck: 0, padIndex: 2, shift: true })
    expect(feed(e, [0x93, 4, 0x7f])[0]).toMatchObject({ action: 'groove.drumRoll', deck: 3, padIndex: 0, pressed: true })
    expect(feed(e, [0x93, 48, 0x7f])[0]).toMatchObject({ action: 'groove.drumTrans', deck: 3, padIndex: 0, pressed: true })
    expect(feed(e, [0x93, 4, 0x00])[0]).toMatchObject({ action: 'groove.drumRoll', pressed: false })
    expect(feed(e, [0x92, 36, 0x7f])[0]).toMatchObject({ action: 'groove.drumRelease', deck: 2, padIndex: 0 })
    expect(feed(e, [0x92, 38, 0x7f])[0]).toMatchObject({ action: 'groove.drumRelease', deck: 2, padIndex: 1, shift: true })
    expect(feed(e, [0x92, 8, 0x7f])[0]).toMatchObject({ action: 'groove.capture', deck: 2 })
  })

  it('maps effects section: SC FX knobs, FX select, route, depth, on/off and beat buttons', () => {
    const e = new MidiMappingEngine()
    const knob = feed(e, [0xb6, 26, 0x40])
    expect(knob[0]).toMatchObject({ action: 'scfx.knob', deck: 3, value: 8192 })
    const knobLsb = feed(e, [0xb6, 58, 0x01])
    expect(knobLsb[0].value).toBe(8193)
    expect(feed(e, [0x96, 0, 0x7f])[0]).toMatchObject({ action: 'scfx.toggle', pressed: true })
    expect(feed(e, [0x96, 8, 0x7f])[0]).toMatchObject({ action: 'scfx.nextType', pressed: true })
    const sel = feed(e, [0x94, 36, 0x7f])
    expect(sel[0]).toMatchObject({ action: 'beatfx.selectHardware', padIndex: 4 })
    const route = feed(e, [0x94, 22, 0x7f])
    expect(route[0]).toMatchObject({ action: 'beatfx.route', padIndex: 4 })
    const routeShift = feed(e, [0x94, 28, 0x7f])
    expect(routeShift[0]).toMatchObject({ action: 'beatfx.route', padIndex: 5, shift: true })
    const beatL = feed(e, [0x94, 74, 0x7f])
    expect(beatL[0]).toMatchObject({ action: 'beatfx.beatLeft', pressed: true })
    const beatRShift = feed(e, [0x94, 107, 0x7f])
    expect(beatRShift[0]).toMatchObject({ action: 'beatfx.beatRight', shift: true })
    expect(feed(e, [0x94, 71, 0x7f])[0]).toMatchObject({ action: 'beatfx.toggle' })
    expect(feed(e, [0x94, 67, 0x7f])[0]).toMatchObject({ action: 'beatfx.releaseHold', pressed: true })
    expect(feed(e, [0x94, 67, 0x00])[0]).toMatchObject({ action: 'beatfx.releaseHold', pressed: false })
  })

  it('maps browse controls, load buttons and relative browse encoder', () => {
    const e = new MidiMappingEngine()
    expect(feed(e, [0xb6, 64, 0x03])[0]).toMatchObject({ action: 'browse.rotate', delta: 3 })
    expect(feed(e, [0xb6, 100, 0x7f])[0]).toMatchObject({ action: 'browse.rotate', delta: -1, shift: true })
    expect(feed(e, [0xb6, 64, 0x38])[0]).toMatchObject({ action: 'browse.rotate', delta: 56 })
    expect(feed(e, [0x96, 70, 0x7f])[0]).toMatchObject({ action: 'library.loadToDeck', deck: 0 })
    expect(feed(e, [0x96, 97, 0x7f])[0]).toMatchObject({ action: 'library.loadToDeck', deck: 3, shift: true })
    expect(feed(e, [0x96, 122, 0x7f])[0]).toMatchObject({ action: 'view.switchLayout' })
    expect(feed(e, [0x96, 54, 0x7f])[0]).toMatchObject({ action: 'library.preview' })
    // Smart rotary tilt (documented notes)
    const tilt = [56, 58, 60, 46].map((n) => feed(e, [0x96, n, 0x7f])[0].action)
    expect(tilt).toEqual(['browse.tiltUp', 'browse.tiltDown', 'browse.tiltLeft', 'browse.tiltRight'])
    const tiltAlias = feed(e, [0x96, 62, 0x7f])
    expect(tiltAlias[0].action).toBe('browse.tiltRight')
    const press = feed(e, [0x96, 65, 0x7f])[0]
    expect(press.action).toBe('browse.press')
  })

  it('handles overwritten actions, disabled controls and learned bindings', () => {
    const e = new MidiMappingEngine()
    e.setOverrides([
      { id: 'D1|0|note|11', controlId: 'D1', variantSignature: '0|note|11', action: 'deck.cue', enabled: true },
      { id: 'D2|0|note|12', controlId: 'D2', variantSignature: '0|note|12', action: 'deck.cue', enabled: false },
      {
        id: 'D6|0|note|53', controlId: 'D6', variantSignature: '0|note|53', action: 'deck.sync', enabled: true,
        learned: { type: 'cc', channel: 0, number: 20, shift: false, interaction: 'button-push', transform: 'toggle' },
      },
    ])
    expect(feed(e, [0x91, 11, 0x7f])[0].action).toBe('deck.cue')
    expect(feed(e, [0x90, 12, 0x7f])).toHaveLength(0)
    // Official D6 (note 53) is rewritten to sync, plus a learned CC 20 on channel 1
    expect(feed(e, [0x90, 53, 0x7f])[0].action).toBe('deck.sync')
    expect(feed(e, [0xb0, 20, 0x7f])[0].action).toBe('deck.sync')
    // Reset restores the official profile
    e.setOverrides([])
    expect(feed(e, [0x90, 11, 0x7f])[0].action).toBe('deck.playPause')
    expect(feed(e, [0x90, 12, 0x7f])[0].action).toBe('deck.cue')
    expect(feed(e, [0xb0, 20, 0x7f])).toHaveLength(0)
  })

  it('description lookup for the monitor', () => {
    const e = new MidiMappingEngine()
    const msg = parseMidiMessage([0x94, 71, 0x7f], 0)!
    const d = e.describeMessage(msg)
    expect(d.controlName).toBe('BEAT FX ON/OFF')
    expect(d.action).toContain('Beat FX')
  })
})
