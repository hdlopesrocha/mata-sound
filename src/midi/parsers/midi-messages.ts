import type { MidiMessageType, ParsedMidiMessage } from '@/types'

const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B']

/** Note name using the convention of the DDJ-GRV6 MIDI message list (C-1 = note 0). */
export function midiNoteName(note: number): string {
  const octave = Math.floor(note / 12) - 1
  return `${NOTE_NAMES[((note % 12) + 12) % 12]}${octave}`
}

export function formatHex(bytes: ArrayLike<number>, upper = true): string {
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0'))
  return (upper ? hex.map((h) => h.toUpperCase()) : hex).join(' ')
}

/**
 * Parse a raw MIDI message (status + data bytes) into a structured object.
 * System real-time / common messages are returned as type "other".
 */
export function parseMidiMessage(
  data: ArrayLike<number>,
  timestamp: number = Date.now(),
): ParsedMidiMessage | null {
  if (!data || data.length === 0) return null
  const bytes = Uint8Array.from(data as ArrayLike<number>)
  const status = bytes[0]
  const base: Omit<ParsedMidiMessage, 'type' | 'channel' | 'number' | 'value'> = {
    bytes,
    status,
    timestamp,
  }

  if (status < 0x80) {
    // Running status without a preceding status byte is not resolvable here.
    return { ...base, type: 'other', channel: null, number: null, value: 0 }
  }

  if (status >= 0xf0) {
    const type: MidiMessageType = status === 0xf0 || status === 0xf7 ? 'sysex' : 'other'
    return { ...base, type, channel: null, number: null, value: bytes[1] ?? 0 }
  }

  const kind = status & 0xf0
  const channel = status & 0x0f
  const d1 = bytes[1] ?? 0
  const d2 = bytes[2] ?? 0

  switch (kind) {
    case 0x80:
      return { ...base, type: 'noteoff', channel, number: d1 & 0x7f, value: d2 & 0x7f }
    case 0x90: {
      const velocity = d2 & 0x7f
      // Note On with velocity 0 is defined as Note Off.
      const type: MidiMessageType = velocity === 0 ? 'noteoff' : 'noteon'
      return { ...base, type, channel, number: d1 & 0x7f, value: velocity }
    }
    case 0xb0:
      return { ...base, type: 'cc', channel, number: d1 & 0x7f, value: d2 & 0x7f }
    case 0xc0:
      return { ...base, type: 'programchange', channel, number: d1 & 0x7f, value: 0 }
    case 0xe0: {
      const lsb = d1 & 0x7f
      const msb = d2 & 0x7f
      const raw = (msb << 7) | lsb
      return { ...base, type: 'pitchbend', channel, number: null, value: raw, pitchBend: raw - 8192 }
    }
    default:
      return { ...base, type: 'other', channel, number: d1 & 0x7f, value: d2 & 0x7f }
  }
}

/**
 * Decode a DDJ-GRV6 jog wheel CC value.
 * Official list: "Turn clockwise: increases from 65 (0x41); turn counterclockwise:
 * decreases from 63 (0x3F)" — offset-binary relative encoding where 64 is zero.
 * Returns a signed delta in [-64, +63].
 */
export function decodeJogDelta(value: number): number {
  const v = value & 0x7f
  return v - 64
}

/**
 * Decode the SMART ROTARY SELECTOR (browse encoder) CC value.
 * Official list: clockwise 1..30 (0x01..0x1E), counterclockwise 127..98 (0x7F..0x62)
 * — two's-complement relative encoding. Returns a signed delta in [-64, +63].
 */
export function decodeBrowseDelta(value: number): number {
  const v = value & 0x7f
  if (v === 0) return 0
  return v < 64 ? v : v - 128
}

/** Decode a 14-bit CC pair (MSB << 7 | LSB). */
export function combine14Bit(msb: number, lsb: number): number {
  return (((msb & 0x7f) << 7) | (lsb & 0x7f)) & 0x3fff
}

/** Convert a 14-bit value (0..16383) to a bipolar -1..+1 value centered on 8192. */
export function bipolar14Bit(value: number): number {
  const v = Math.max(0, Math.min(16383, value))
  return v >= 8192 ? (v - 8192) / 8191 : (v - 8192) / 8192
}

/** Convert a 7-bit value (0..127) to a bipolar -1..+1 value centered on 64. */
export function bipolar7Bit(value: number): number {
  const v = Math.max(0, Math.min(127, value))
  return v >= 64 ? (v - 64) / 63 : (v - 64) / 64
}

const TYPE_LABELS: Record<MidiMessageType, string> = {
  noteon: 'Note On',
  noteoff: 'Note Off',
  cc: 'CC',
  pitchbend: 'Pitch Bend',
  programchange: 'Program Change',
  sysex: 'SysEx',
  other: 'Other',
}

export function describeMidiType(type: MidiMessageType): string {
  return TYPE_LABELS[type]
}

/** Human readable one-line summary used by the MIDI monitor. */
export function describeMidiMessage(msg: Pick<ParsedMidiMessage, 'type' | 'channel' | 'number' | 'value'>): string {
  const ch = msg.channel === null ? '-' : String(msg.channel + 1)
  switch (msg.type) {
    case 'noteon':
      return `Note On  ch${ch}  note ${msg.number} (${midiNoteName(msg.number ?? 0)})  vel ${msg.value}`
    case 'noteoff':
      return `Note Off ch${ch}  note ${msg.number} (${midiNoteName(msg.number ?? 0)})  vel ${msg.value}`
    case 'cc':
      return `CC       ch${ch}  cc ${msg.number}  value ${msg.value}`
    case 'pitchbend':
      return `PitchBend ch${ch}  value ${msg.value}`
    case 'programchange':
      return `Program  ch${ch}  pc ${msg.number}`
    case 'sysex':
      return `SysEx    ${msg.value} bytes`
    default:
      return `${msg.type} ch${ch}  ${msg.number ?? '-'}  ${msg.value}`
  }
}

/** Build a 3-byte MIDI message. */
export function buildMidiMessage(status: number, data1: number, data2: number): Uint8Array {
  return Uint8Array.from([status & 0xff, data1 & 0x7f, data2 & 0x7f])
}
