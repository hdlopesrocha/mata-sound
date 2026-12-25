import rawProfile from './grv6-official.json'
import type { Grv6Control, MidiVariant } from '@/types'

export interface Grv6Profile {
  profileId: string
  name: string
  device: {
    name: string
    manufacturer: string
    midiNameHints: string[]
    source: string
    sourceUrl: string
    accessed: string
  }
  channelMap: {
    deckChannels: number[]
    effect: number
    unused: number
    global: number
    padChannels: number[]
    midiOut: number
    notes: string
  }
  effectSelectors: Array<{ position: number; hardwareLabel: string; effect: string }>
  counts: { controls: number; variants: number }
  controls: Grv6Control[]
}

export const GRV6_PROFILE = rawProfile as unknown as Grv6Profile

export const DEVICE = GRV6_PROFILE.device

/** MIDI channel constants (0-based). */
export const GRV6_CHANNELS = {
  decks: [0, 1, 2, 3] as const,
  effect: 4,
  global: 6,
  padsNonShift: [7, 9, 11, 13] as const,
  padsShift: [8, 10, 12, 14] as const,
  midiOut: 15,
}

/** True when a Web MIDI port name looks like a DDJ-GRV6. */
export function isGrv6Name(name: string | null | undefined): boolean {
  if (!name) return false
  const upper = name.toUpperCase()
  return DEVICE.midiNameHints.some((hint) => upper.includes(hint.toUpperCase()))
}

export function findControl(id: string): Grv6Control | undefined {
  return GRV6_PROFILE.controls.find((c) => c.id === id)
}

export function variantSignature(v: Pick<MidiVariant, 'shift' | 'type' | 'number'>): string {
  return `${v.shift ? 1 : 0}|${v.type}|${v.number}`
}

/** Pad mode index (0..7) derived from the upper nibble of a pad note. */
export function padModeFromNote(note: number): number {
  return (note >> 4) & 0x0f
}

/** Convert a pad channel (0-based) to deck index + shift flag. */
export function padChannelInfo(channel: number): { deck: number; shift: boolean } | null {
  if (channel < 7 || channel > 14) return null
  return { deck: (channel - 7) >> 1, shift: ((channel - 7) & 1) === 1 }
}

/**
 * Map the 14 official Beat FX SELECT notes to application effects. Positions
 * 0..13 correspond to notes 32..45 on channel 5. The application offers a
 * superset of effects in software; the hardware selector selects these 14.
 */
export const HARDWARE_FX_ORDER = [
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
] as const

/** BEAT FX CH SELECT buttons (notes 16-22 / shift 24-30 on channel 5). */
export const HARDWARE_FX_ROUTES = ['ch1', 'ch2', 'ch3', 'ch4', 'sampler', 'master'] as const

/** Sound Color FX SEN / knob channel mapping is fixed channel 1..4 (index 0..3). */
export const SC_FX_HARDWARE_ORDER = ['filter', 'dubEcho', 'noise', 'sweep', 'crush', 'pitch', 'space'] as const

/** Drum roll lengths for G7..G10 (beats). */
export const HARDWARE_DRUM_ROLL_BEATS = [1 / 8, 1 / 4, 1 / 2, 1] as const
