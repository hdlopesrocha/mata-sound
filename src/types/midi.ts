/** MIDI integration types. Channel numbers are 0-based internally (0 = MIDI ch 1). */

export type MidiMessageType = 'noteon' | 'noteoff' | 'cc' | 'pitchbend' | 'programchange' | 'sysex' | 'other'

export interface ParsedMidiMessage {
  /** Raw bytes as received. */
  bytes: Uint8Array
  type: MidiMessageType
  /** 0-based channel 0..15 (null for sysex). */
  channel: number | null
  /** Note number or CC/PC number (null for sysex / pitch bend). */
  number: number | null
  /** Note velocity (0..127) or CC value (0..127). */
  value: number
  /** Pitch bend signed value (-8192..8191) when type === 'pitchbend'. */
  pitchBend?: number
  /** Raw status byte. */
  status: number
  timestamp: number
}

export type MidiInteraction =
  | 'button-push'
  | 'button-toggle'
  | 'pad'
  | 'relative-jog'
  | 'relative-encoder'
  | 'absolute-knob-7'
  | 'absolute-fader-14'
  | 'absolute-knob-14'
  | 'absolute-selector'
  | 'touch'
  | 'none'

export type ValueTransform =
  | 'momentary'
  | 'toggle'
  | 'trigger'
  | 'relative-jog'
  | 'relative-jog-search'
  | 'relative-browse'
  | 'absolute-7'
  | 'absolute-14'
  | 'absolute-14-bipolar'
  | 'bipolar-7'
  | 'selector'
  | 'touch'
  | 'fixed'

/** Documented MIDI output specification for LED/indicator feedback. */
export interface MidiFeedbackSpec {
  type: 'note' | 'cc'
  /** Channel spec, e.g. "n" (deck channel), "p" (pad channel), or fixed 0-based list. */
  channels: number[] | 'deck' | 'pad'
  number: number | 'deck'
  /** Value kind: on/off 0x7F/0x00, or raw range. */
  valueKind: 'onoff' | 'range'
  min?: number
  max?: number
  /** Official condition text, if any. */
  note?: string
}

export interface MidiVariant {
  /** True when the physical SHIFT is held (or pad shift channel is used). */
  shift: boolean
  /** 0-based MIDI channels this variant listens on. */
  channels: number[]
  type: 'note' | 'cc'
  /** Note number or CC MSB controller number. */
  number: number
  /** 14-bit LSB controller number, when the control is high resolution. */
  lsbNumber?: number
  interaction: MidiInteraction
  transform: ValueTransform
  /** Canonical application action id (data-driven dispatch). */
  action: string
  /** Documented MIDI-OUT feedback for this exact variant, if any. */
  feedback?: MidiFeedbackSpec
  /** Extra note number that represents a long press of the same control. */
  longPressNumber?: number
  /** Condition text from the official list (e.g. "Vinyl on", "Hot Cue mode"). */
  condition?: string
  /** Pad mode index (0..7) for pad variants. */
  padMode?: number
  padIndex?: number
  /** Fixed deck / mixer channel target for controls that are not sent on deck channels. */
  fixedDeck?: number
  /** Human readable note from the official list. */
  description?: string
}

export type HardwareSection = 'browse' | 'deck' | 'groove-circuit' | 'mixer' | 'effect' | 'pads' | 'illumination'

export interface Grv6Control {
  /** Stable identifier, e.g. "D1", "P1", "F5:44". */
  id: string
  /** Figure code from the official list. */
  fig: string
  /** Official UI name. */
  name: string
  section: HardwareSection
  /** Human readable physical description. */
  physical: string
  /** Whether the official list documents any MIDI-OUT feedback for this control. */
  feedbackCapability: 'documented' | 'partial' | 'none'
  variants: MidiVariant[]
  notes?: string
}

export interface MidiMappingOverride {
  /** Unique id, e.g. `${controlId}|${signature}` */
  id: string
  controlId: string
  /** `${shift ? 1 : 0}|${type}|${number}` — identifies a variant inside the control. */
  variantSignature: string
  /** Replacement action for the official variant (or the original when learning only). */
  action: string
  enabled: boolean
  /** When SHIFT is held, the override applies only to the shift variant and vice versa. */
  shiftScoped?: boolean
  /** User-learned MIDI binding added on top of the official profile. */
  learned?: {
    type: 'note' | 'cc'
    channel: number
    number: number
    shift: boolean
    interaction: MidiInteraction
    transform: ValueTransform
  }
}

export type MidiDeviceRole = 'controller' | 'secondary' | 'all'

export interface MidiDeviceInfo {
  id: string
  name: string
  manufacturer: string
  state: 'connected' | 'disconnected'
  type: 'input' | 'output'
  connection: 'open' | 'closed' | 'pending'
  isGrv6: boolean
  role: MidiDeviceRole
}

export interface MidiLogEntry {
  id: number
  timestamp: number
  direction: 'in' | 'out'
  deviceName: string
  bytes: number[]
  hex: string
  type: MidiMessageType
  channel: number | null
  number: number | null
  value: number
  summary: string
  controlName?: string
  action?: string
  actionLabel?: string
}

/** High-level application actions produced by the mapping engine. */
export interface MidiActionEvent {
  action: string
  /** Deck / channel index 0..3 when the message targets a deck channel, pad channel or fixed channel. */
  deck: number | null
  /** Value in a meaning defined per action (0/1, delta ticks, 0..127, 0..16383, selector index). */
  value: number
  /** True while a momentary control is held (press) and false on release. */
  pressed: boolean
  /** Raw delta for relative controls (+/-). */
  delta?: number
  shift: boolean
  /** Source control id. */
  controlId: string
  /** Human readable name of the mapped control. */
  controlName: string
  /** Variant metadata forwarded for the dispatcher. */
  padMode?: number
  padIndex?: number
  interaction: MidiInteraction
  transform: ValueTransform
  /** Measurement of MIDI receive -> action emission latency in ms. */
  latencyMs: number
  timestamp: number
  /** Original parsed message. */
  message: ParsedMidiMessage
}
