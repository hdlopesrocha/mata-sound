import type {
  Grv6Control,
  MidiActionEvent,
  MidiInteraction,
  MidiMappingOverride,
  MidiVariant,
  ParsedMidiMessage,
  ValueTransform,
} from '@/types'
import {
  GRV6_PROFILE,
  findControl,
  padChannelInfo,
  padModeFromNote,
  variantSignature,
  type Grv6Profile,
} from './mappings/grv6-profile'
import { actionLabel } from './mappings/action-catalog'
import { decodeBrowseDelta, decodeJogDelta } from './parsers/midi-messages'

interface LookupEntry {
  controlId: string
  controlName: string
  variant: MidiVariant
  action: string
  shift: boolean
  role: 'single' | 'msb' | 'lsb'
  msbNumber?: number
  lsbNumber?: number
  source: 'official' | 'learned'
  padMode?: number
  padIndex?: number
  fixedDeck?: number
}

interface CcCache {
  msb?: number
  lsb?: number
}

export interface MappingEngineOptions {
  profile?: Grv6Profile
}

/**
 * Data-driven MIDI mapping engine for the DDJ-GRV6.
 *
 * It consumes parsed MIDI messages and emits high-level MidiActionEvents. It is
 * deliberately free of Web MIDI / DOM dependencies so it can be unit-tested
 * with recorded fixtures and a simulated device.
 */
export class MidiMappingEngine {
  readonly profile: Grv6Profile
  /** SHIFT state per deck channel (0..3). */
  readonly shiftHeld: [boolean, boolean, boolean, boolean] = [false, false, false, false]
  /** Deck currently controlled by the left (0) and right (1) side. */
  readonly sideDeck: [number, number] = [0, 1]

  private noteLookup = new Map<string, LookupEntry[]>()
  private ccLookup = new Map<string, LookupEntry[]>()
  private ccCache = new Map<string, CcCache>()
  private overrides = new Map<string, MidiMappingOverride>()
  private learnedEntries: Array<{ override: MidiMappingOverride; entry: LookupEntry }> = []

  constructor(options: MappingEngineOptions = {}) {
    this.profile = options.profile ?? GRV6_PROFILE
    this.rebuild()
  }

  get anyShift(): boolean {
    return this.shiftHeld[0] || this.shiftHeld[1] || this.shiftHeld[2] || this.shiftHeld[3]
  }

  isShiftHeld(channel: number): boolean {
    return channel >= 0 && channel <= 3 ? this.shiftHeld[channel] : this.anyShift
  }

  setOverrides(overrides: MidiMappingOverride[]): void {
    this.overrides = new Map(overrides.map((o) => [o.id, o]))
    this.rebuild()
  }

  getOverrides(): MidiMappingOverride[] {
    return Array.from(this.overrides.values())
  }

  resetTransientState(): void {
    this.shiftHeld[0] = this.shiftHeld[1] = this.shiftHeld[2] = this.shiftHeld[3] = false
    this.ccCache.clear()
  }

  /** Look up how a given message would be interpreted (used by the monitor). */
  describeMessage(msg: ParsedMidiMessage): { controlName?: string; action?: string } {
    if (msg.channel === null || msg.number === null) return {}
    const key = `${msg.channel}:${msg.number}`
    const entries = msg.type === 'cc' ? this.ccLookup.get(key) : this.noteLookup.get(key)
    if (!entries || entries.length === 0) return {}
    const e = this.pickEntry(entries, msg.channel)
    return { controlName: e.controlName, action: actionLabel(e.action) }
  }

  private rebuild(): void {
    this.noteLookup.clear()
    this.ccLookup.clear()
    this.learnedEntries = []

    for (const control of this.profile.controls) {
      for (const variant of control.variants) {
        if ((variant as MidiVariant & { outputOnly?: boolean }).outputOnly) continue
        if (variant.channels.length === 0) continue
        const sig = variantSignature(variant)
        const overrideId = `${control.id}|${sig}`
        const ov = this.overrides.get(overrideId)
        if (ov && !ov.enabled) continue
        const action = ov?.action ?? variant.action
        const base: Omit<LookupEntry, 'role'> = {
          controlId: control.id,
          controlName: control.name,
          variant,
          action,
          shift: variant.shift,
          source: 'official',
          padMode: variant.padMode,
          padIndex: variant.padIndex,
          fixedDeck: variant.fixedDeck,
        }
        for (const channel of variant.channels) {
          if (variant.type === 'note') {
            this.addEntry(this.noteLookup, `${channel}:${variant.number}`, { ...base, role: 'single' })
          } else if (variant.lsbNumber !== undefined) {
            this.addEntry(this.ccLookup, `${channel}:${variant.number}`, {
              ...base,
              role: 'msb',
              lsbNumber: variant.lsbNumber,
            })
            this.addEntry(this.ccLookup, `${channel}:${variant.lsbNumber}`, {
              ...base,
              role: 'lsb',
              msbNumber: variant.number,
            })
          } else {
            this.addEntry(this.ccLookup, `${channel}:${variant.number}`, { ...base, role: 'single' })
          }
        }
      }
    }

    // Learned custom bindings (user mapping editor "Learn").
    for (const ov of this.overrides.values()) {
      const learned = ov.learned
      if (!learned || !ov.enabled) continue
      const control = findControl(ov.controlId)
      const variant: MidiVariant = {
        shift: learned.shift,
        channels: [learned.channel],
        type: learned.type,
        number: learned.number,
        interaction: learned.interaction,
        transform: learned.transform,
        action: ov.action,
      }
      const entry: LookupEntry = {
        controlId: ov.controlId,
        controlName: `${control?.name ?? ov.controlId} (custom)`,
        variant,
        action: ov.action,
        shift: learned.shift,
        role: 'single',
        source: 'learned',
      }
      if (learned.interaction === 'relative-jog' && learned.transform === 'relative-jog') {
        // Keep the chosen transform
      }
      if (learned.type === 'note') {
        this.addEntry(this.noteLookup, `${learned.channel}:${learned.number}`, entry)
      } else {
        this.addEntry(this.ccLookup, `${learned.channel}:${learned.number}`, entry)
      }
      this.learnedEntries.push({ override: ov, entry })
    }
  }

  private addEntry(map: Map<string, LookupEntry[]>, key: string, entry: LookupEntry): void {
    const list = map.get(key)
    if (list) {
      // Learned entries take precedence: insert at the front.
      if (entry.source === 'learned') list.unshift(entry)
      else list.push(entry)
    } else {
      map.set(key, [entry])
    }
  }

  private pickEntry(entries: LookupEntry[], channel: number): LookupEntry {
    if (entries.length === 1) return entries[0]
    // Prefer a variant whose shift flag matches the current physical SHIFT state.
    const shiftNow = channel <= 3 ? this.shiftHeld[channel] : this.anyShift
    return entries.find((e) => e.shift === shiftNow) ?? entries[0]
  }

  /**
   * Process one parsed MIDI message and return zero or more action events.
   * SHIFT button messages update internal state and emit an internal.shift event.
   */
  handleMessage(msg: ParsedMidiMessage): MidiActionEvent[] {
    if (msg.channel === null || msg.number === null) return []
    const channel: number = msg.channel
    const noteNumber: number = msg.number
    const nowMs = typeof performance !== 'undefined' ? performance.now() : Date.now()
    const latencyMs = msg.timestamp > 0 && Math.abs(nowMs - msg.timestamp) < 5000 ? Math.max(0, nowMs - msg.timestamp) : 0

    // --- SHIFT state tracking (D3: note 63 on deck channels 0..3)
    if (msg.type !== 'cc' && noteNumber === 63 && channel >= 0 && channel <= 3) {
      const pressed = msg.type === 'noteon' && msg.value > 0
      if (this.shiftHeld[channel] !== pressed) {
        this.shiftHeld[channel] = pressed
      }
      const control = findControl('D3')
      return [
        this.makeEvent({
          action: 'internal.shift',
          deck: channel,
          value: pressed ? 1 : 0,
          pressed,
          shift: pressed,
          controlId: 'D3',
          controlName: control?.name ?? 'SHIFT',
          interaction: 'button-push',
          transform: 'momentary',
          latencyMs,
          msg,
        }),
      ]
    }

    // --- Side deck tracking (D13-D16)
    if (msg.type !== 'cc' && (noteNumber === 114 || noteNumber === 115) && channel <= 3) {
      const pressed = msg.type === 'noteon' && msg.value > 0
      if (pressed) this.sideDeck[channel % 2] = channel
    }
    if (msg.type !== 'cc' && noteNumber === 60 && channel <= 3) {
      // "Deck N control on" (velocity 0x7F) / "off" (velocity 0x00)
      if (msg.type === 'noteon' && msg.value === 0x7f) {
        this.sideDeck[channel % 2] = channel
      }
    }

    const key = `${channel}:${noteNumber}`
    const isCc = msg.type === 'cc'
    const entries = isCc ? this.ccLookup.get(key) : this.noteLookup.get(key)
    if (!entries || entries.length === 0) return []

    const pressed = isCc ? msg.value > 0 : msg.type === 'noteon' && msg.value > 0
    let entry = this.pickEntry(entries, channel)
    // Note 60 on deck channels is shared by two official messages: "Deck N control on"
    // (velocity 0x7F) and "Deck N control off" (velocity 0x00). Disambiguate by velocity.
    const sideEntry = entries.find(
      (en) => en.action === (pressed ? 'deck.sideActive' : 'deck.sideInactive'),
    )
    if (sideEntry) entry = sideEntry
    const variant = entry.variant
    const transform = variant.transform
    const isPadChannel = channel >= 7 && channel <= 14
    const isDeckChannel = channel >= 0 && channel <= 3

    const events: MidiActionEvent[] = []

    const emit = (value: number, pressedFlag: boolean, extra: Partial<MidiActionEvent> = {}) => {
      const padInfo = isPadChannel ? padChannelInfo(channel) : null
      let shift: boolean
      if (padInfo) shift = padInfo.shift || variant.shift
      else if (isDeckChannel) shift = variant.shift || this.shiftHeld[channel]
      else shift = variant.shift || this.anyShift

      let deck: number | null = entry.fixedDeck ?? null
      if (deck === null && isDeckChannel) deck = channel
      if (deck === null && padInfo) deck = padInfo.deck

      // Pad messages encode the mode in the note number.
      let padMode = entry.padMode
      let padIndex = entry.padIndex
      if (variant.action === 'pad.press' || (isPadChannel && transform === 'momentary')) {
        padMode = padModeFromNote(noteNumber ?? 0)
        padIndex = (noteNumber ?? 0) & 0x0f
      }
      // Action-specific target overrides take precedence over the channel-derived deck.
      const action = entry.action
      let targetDeck = deck
      if (action === 'scfx.knob' && entry.fixedDeck !== undefined) targetDeck = entry.fixedDeck
      if (action === 'deck.sideSelect' || action === 'deck.sideActive' || action === 'deck.sideInactive') targetDeck = channel

      events.push(
        this.makeEvent({
          action,
          deck: targetDeck,
          value,
          pressed: pressedFlag,
          shift,
          controlId: entry.controlId,
          controlName: entry.controlName,
          padMode,
          padIndex,
          interaction: variant.interaction,
          transform,
          latencyMs,
          msg,
          ...extra,
        }),
      )
    }

    switch (transform) {
      case 'toggle': {
        if (pressed) emit(msg.value, true)
        break
      }
      case 'momentary': {
        // Note-off => value 0, pressed false. Note-on => velocity, pressed true.
        emit(pressed ? msg.value : 0, pressed)
        break
      }
      case 'touch': {
        emit(pressed ? msg.value : 0, pressed)
        break
      }
      case 'relative-jog':
      case 'relative-jog-search': {
        const delta = decodeJogDelta(msg.value)
        if (delta !== 0) emit(delta, delta > 0, { delta })
        break
      }
      case 'relative-browse': {
        const delta = decodeBrowseDelta(msg.value)
        if (delta !== 0) emit(delta, delta > 0, { delta })
        break
      }
      case 'absolute-14':
      case 'absolute-14-bipolar': {
        const cacheKey = `${channel}:${entry.role === 'msb' ? entry.msbNumber ?? variant.number : entry.msbNumber}`
        const cache = this.ccCache.get(cacheKey) ?? {}
        if (entry.role === 'msb') cache.msb = msg.value
        else cache.lsb = msg.value
        this.ccCache.set(cacheKey, cache)
        let combined: number
        if (entry.role === 'msb') combined = ((cache.msb ?? 0) << 7) | (cache.lsb ?? 0)
        else combined = ((cache.msb ?? 0) << 7) | (cache.lsb ?? 0)
        emit(combined, true, { delta: entry.role === 'msb' ? -2 : -1 })
        break
      }
      case 'absolute-7':
      case 'bipolar-7': {
        // For notes, velocity 0x7F = max (mono) and off = 0 (stereo); CC value as-is.
        emit(pressed && msg.type !== 'cc' ? msg.value : msg.value, pressed)
        break
      }
      case 'selector': {
        if (pressed) emit(msg.value, true)
        break
      }
      default:
        break
    }

    return events
  }

  private makeEvent(args: {
    action: string
    deck: number | null
    value: number
    pressed: boolean
    shift: boolean
    controlId: string
    controlName: string
    padMode?: number
    padIndex?: number
    interaction: MidiInteraction
    transform: ValueTransform
    latencyMs: number
    msg: ParsedMidiMessage
    delta?: number
  }): MidiActionEvent {
    const event: MidiActionEvent = {
      action: args.action,
      deck: args.deck,
      value: args.value,
      pressed: args.pressed,
      shift: args.shift,
      controlId: args.controlId,
      controlName: args.controlName,
      padMode: args.padMode,
      padIndex: args.padIndex,
      interaction: args.interaction,
      transform: args.transform,
      latencyMs: args.latencyMs,
      timestamp: args.msg.timestamp,
      message: args.msg,
    }
    if (args.delta !== undefined) event.delta = args.delta
    return event
  }
}

/** Helper used by the mapping editor to compute an override id. */
export function overrideIdFor(control: Grv6Control, variant: MidiVariant): string {
  return `${control.id}|${variantSignature(variant)}`
}

/** Every variant (flattened) with its control — used by the mapping editor UI. */
export interface FlatVariant {
  control: Grv6Control
  variant: MidiVariant
  id: string
}

export function flattenProfile(profile: Grv6Profile = GRV6_PROFILE): FlatVariant[] {
  const out: FlatVariant[] = []
  for (const control of profile.controls) {
    for (const variant of control.variants) {
      if ((variant as MidiVariant & { outputOnly?: boolean }).outputOnly) continue
      out.push({ control, variant, id: overrideIdFor(control, variant) })
    }
  }
  return out
}
