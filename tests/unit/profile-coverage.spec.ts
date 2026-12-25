import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { GRV6_PROFILE } from '@/midi/mappings/grv6-profile'
import { flattenProfile, MidiMappingEngine } from '@/midi/mapping-engine'
import { parseMidiMessage } from '@/midi/parsers/midi-messages'
import { validateMidiVariant } from '@/utils/validation'

interface OfficialMessage {
  channels: string
  type: 'note' | 'cc'
  number: number
  row: number
  hasOutput: boolean
}

const official = JSON.parse(
  readFileSync(resolve(__dirname, '../fixtures/official-midi-messages.json'), 'utf8'),
) as { source: string; count: number; messages: OfficialMessage[] }

function channelSpec(channels: number[]): string {
  return channels.map((c) => String(c + 1)).join('/')
}

const keyOf = (channels: string, type: string, number: number) => `${channels}|${type}|${number}`

describe('Official DDJ-GRV6 MIDI coverage (generated from the AlphaTheta PDF)', () => {
  const flat = flattenProfile()
  const profileMessages = new Map<string, { hasFeedback: boolean; action: string; controlId: string }>()
  for (const f of flat) {
    const v = f.variant
    if (f.control.section === 'illumination') continue
    const key = keyOf(channelSpec(v.channels), v.type, v.number)
    if (!profileMessages.has(key)) {
      profileMessages.set(key, { hasFeedback: !!v.feedback, action: v.action, controlId: f.control.id })
    }
  }
  const officialSet = new Map(official.messages.map((m) => [keyOf(m.channels, m.type, m.number), m]))

  it('every MIDI-IN message in the official list is present in the profile', () => {
    const missing: string[] = []
    for (const [key, m] of officialSet) {
      if (!profileMessages.has(key)) missing.push(`${key} (row ${m.row})`)
    }
    expect(missing).toEqual([])
    expect(official.count).toBe(300)
  })

  it('the profile contains no invented MIDI messages (only the explicitly flagged alias is extra)', () => {
    const extras: string[] = []
    for (const [key, info] of profileMessages) {
      if (!officialSet.has(key)) {
        // The only allowed extra: Smart Rotary tilt-right alias note 0x3E (62) on channel 7, documented by openDJ/rekordbox.
        expect(key, `unexpected extra message from ${info.controlId}`).toBe('7|note|62')
        extras.push(key)
        expect(info.controlId).toBe('B1')
      }
    }
    expect(extras).toEqual(['7|note|62'])
    const aliasVariant = flat.find((f) => f.control.id === 'B1' && f.variant.number === 62)!
    expect(aliasVariant.variant.description).toMatch(/alias/i)
    expect(aliasVariant.variant.description).toMatch(/not in the official PDF/i)
  })

  it('MIDI-OUT LED feedback is only attached to messages documented with an output in the official list', () => {
    const violations: string[] = []
    let withFeedback = 0
    for (const f of flat) {
      const v = f.variant
      if (f.control.section === 'illumination') continue
      if (!v.feedback) continue
      withFeedback++
      const key = keyOf(channelSpec(v.channels), v.type, v.number)
      const off = officialSet.get(key)
      if (!off || !off.hasOutput) violations.push(`${f.control.id} ${key}`)
    }
    expect(violations).toEqual([])
    expect(withFeedback).toBeGreaterThan(100)
  })

  it('documents which controls have no documented feedback (official list shows "-" for MIDI-OUT)', () => {
    const noFeedback = (id: string) => GRV6_PROFILE.controls.find((c) => c.id === id)!.feedbackCapability
    for (const id of ['D3', 'D4', 'D9', 'D10', 'D11', 'D12', 'D13', 'G1', 'G11', 'M3', 'M4', 'M5', 'M6', 'M8', 'M9', 'F1:1', 'F3', 'F4', 'F5', 'F6']) {
      expect(noFeedback(id), id).toBe('none')
    }
    for (const id of ['D1', 'D2', 'D5', 'D6', 'D7', 'D8', 'D17', 'D19', 'D20', 'G2', 'G6', 'G7', 'M7', 'M15', 'F2', 'F8', 'F9', 'P1', 'P9', 'P12']) {
      expect(noFeedback(id), id).toBe('documented')
    }
  })

  it('includes complete mapping metadata on every variant (channels, type, transform, action, interaction)', () => {
    let count = 0
    for (const f of flat) {
      const errors = validateMidiVariant(f.variant)
      expect(errors, `${f.control.id} ${JSON.stringify(f.variant)}`).toEqual([])
      count++
    }
    expect(count).toBeGreaterThan(300)
  })

  it('documented chip-specific quirks are present (pads encode mode in note, shift pads on +1 channel, D7 long press note 20)', () => {
    const pads = GRV6_PROFILE.controls.find((c) => c.id === 'P3')!
    expect(pads.variants).toHaveLength(16)
    const beatLoopShift = pads.variants.find((v) => v.padMode === 6 && v.shift)!
    expect(beatLoopShift.number).toBe(0x60 + 2)
    expect(beatLoopShift.channels).toEqual([8, 10, 12, 14])
    const d7 = GRV6_PROFILE.controls.find((c) => c.id === 'D7')!
    expect(d7.variants.map((v) => v.number)).toEqual([16, 76, 20])
  })
})

describe('Recorded-style MIDI session fixture', () => {
  interface SessionEntry {
    hex: string
    expect: null | { action: string; deck?: number; pressed?: boolean; shift?: boolean; value?: number; delta?: number; padIndex?: number; padMode?: number }
  }
  const session = JSON.parse(readFileSync(resolve(__dirname, '../fixtures/grv6-session.midilog.json'), 'utf8')) as {
    name: string
    messages: SessionEntry[]
  }

  it('maps every message of the fixture to the expected application action(s)', () => {
    const engine = new MidiMappingEngine()
    for (const entry of session.messages) {
      const bytes = entry.hex.split(' ').map((h) => parseInt(h, 16))
      const parsed = parseMidiMessage(bytes, 0)!
      const events = engine.handleMessage(parsed)
      if (entry.expect === null) {
        // Toggle release / shift release on non-held channel produce no event
        expect(events, entry.hex).toHaveLength(0)
        continue
      }
      expect(events.length, `${entry.hex} → ${JSON.stringify(events)}`).toBeGreaterThan(0)
      const ev = events[0]
      expect(ev, entry.hex).toMatchObject(entry.expect)
    }
  })
})
