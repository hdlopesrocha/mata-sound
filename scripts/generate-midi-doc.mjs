// Generates docs/MIDI_GRV6.md from the official profile JSON + action catalog.
import fs from 'node:fs'
import path from 'node:path'

const root = process.cwd()
const profile = JSON.parse(fs.readFileSync(path.join(root, 'src/midi/mappings/grv6-official.json'), 'utf8'))
const catalogSrc = fs.readFileSync(path.join(root, 'src/midi/mappings/action-catalog.ts'), 'utf8')
const labels = {}
for (const m of catalogSrc.matchAll(/\{ id: '([^']+)', label: '([^']+)'/g)) labels[m[1]] = m[2]
const label = (id) => (labels[id] ? `${labels[id]} (\`${id}\`)` : `\`${id}\``)

const chText = (channels) => {
  if (channels === 'deck') return 'deck channel (9n)'
  if (channels === 'pad') return 'pad channel (9p)'
  return channels.map((c) => c + 1).join(', ')
}
const numType = (type, number) => `${type === 'note' ? 'Note' : 'CC'} ${number}`
const inCh = (v) => {
  const chans = v.channels.map((c) => c + 1).join('/')
  return `${v.type === 'note' ? 'Note' : 'CC'} ${v.number}${v.lsbNumber !== undefined ? ` (+LSB ${v.lsbNumber})` : ''} · ch ${chans}`
}
const fbText = (v) => {
  if (!v.feedback) return '—'
  const f = v.feedback
  return `${f.type === 'note' ? 'Note' : 'CC'} ${f.number} (${chText(f.channels)}, ${f.valueKind === 'onoff' ? '0x00/0x7F' : 'range'})`
}
const clean = (s) => (s ?? '').replace(/\|/g, '\\|')

const lines = []
lines.push('# AlphaTheta DDJ-GRV6 — MIDI mapping reference')
lines.push('')
lines.push('> **Generated file** — produced by `npm run docs:mapping` from `src/midi/mappings/grv6-official.json` (the profile the application actually uses).')
lines.push('')
lines.push('## Source & provenance')
lines.push('')
lines.push(`- **Document:** ${profile.device.source} (AlphaTheta, © 2024), accessed ${profile.device.accessed}.`)
lines.push(`- **URL:** <${profile.device.sourceUrl}>`)
lines.push('- The mapping profile was generated programmatically from the PDF tables (all four pages), not from memory or from another DDJ model.')
lines.push(`- Profile size: **${profile.counts.controls} controls / ${profile.counts.variants} message variants**; the official list contains **300 distinct MIDI-IN messages** (all present in the profile, verified by \`tests/unit/profile-coverage.spec.ts\`).`)
lines.push('- **One extra alias** is mapped and explicitly flagged everywhere (profile, mapping editor, tests): Smart Rotary Selector tilt-right note `0x3E` (62) on channel 7. The official PDF lists `0x2E` (46); the openDJ project reports that rekordbox sends `0x3E`. Both are mapped; the alias is *not* in the official list.')
lines.push('- **Validation status:** the mapping is implemented from the official message list and verified with recorded-style raw MIDI fixtures plus the simulated DDJ-GRV6. **It has not been validated on a physical DDJ-GRV6 in this environment.** Use Settings → Hardware Test to validate on real hardware.')
lines.push('')
lines.push('## MIDI channel assignment (from the official list)')
lines.push('')
lines.push('| Function | 1-based MIDI channel | 0-based (hex status) |')
lines.push('|---|---|---|')
lines.push('| DECK 1 (except performance pads) | 1 | n = 0 (`0x9n` / `0xBn`) |')
lines.push('| DECK 2 | 2 | n = 1 |')
lines.push('| DECK 3 | 3 | n = 2 |')
lines.push('| DECK 4 | 4 | n = 3 |')
lines.push('| Effect section (F3–F9) | 5 | m = 4 (`0x94` / `0xB4`) |')
lines.push('| (No use) | 6 | m = 5 |')
lines.push('| Browse, Global section | 7 | m = 6 (`0x96` / `0xB6`) |')
lines.push('| DECK 1 pads (no shift / SHIFT) | 8 / 9 | p = 7 (`0x97`) / `0x98` |')
lines.push('| DECK 2 pads (no shift / SHIFT) | 10 / 11 | `0x99` / `0x9A` |')
lines.push('| DECK 3 pads (no shift / SHIFT) | 12 / 13 | `0x9B` / `0x9C` |')
lines.push('| DECK 4 pads (no shift / SHIFT) | 14 / 15 | `0x9D` / `0x9E` |')
lines.push('| MIDI-OUT communication | 16 | m = F (`0x9F` / `0xBF`) |')
lines.push('')
lines.push('## Message interpretation rules')
lines.push('')
lines.push('- **Buttons/pads** use Note On `0x9n note velocity` with `0x7F` = press (ON) and `0x00` = release (OFF). Toggle-type controls only act on press; momentary controls (CUE, jog touch, pads, DRUM ROLL/TRANS/RELEASE, censor, release-hold) act on press and release.')
lines.push('- **SHIFT** is tracked per deck channel (D3 sends Note 63 on channels 1–4). The effect/browse sections use "any SHIFT held". Pads encode SHIFT in the channel (channel +1) and the pad mode in the upper nibble of the note (`mode × 16 + padIndex`).')
lines.push('- **14-bit controls** send an MSB CC followed by an LSB CC (documented pairs, e.g. tempo CC0/CC32, trim CC4/CC36, EQ CC7/CC39, CC11/CC43, CC15/CC47, level/depth CC2/CC34, channel fader CC19/CC51, crossfader CC31/CC63, master CC8/CC40, booth CC9/CC41, headphones CC13/CC45, mix CC12/CC44, mic CC5/CC37, Groove gain CC18/CC50, SC FX CC23/CC55 … CC26/CC58). The engine combines both values to 0..16383.')
lines.push('- **Jog encoders** (CC34 vinyl-on platter, CC35 vinyl-off platter, CC41 SHIFT+platter, CC33 wheel side, CC38 SHIFT+wheel): offset-binary relative — `value − 64` gives −64…+63 ticks. 720 ticks are treated as one platter turn (1.8 s at 33⅓ RPM by default; configurable in the mapping editor).')
lines.push('- **Smart Rotary Selector** (CC64; SHIFT CC100): two\'s-complement relative — 1…63 clockwise, 127…65 counter-clockwise.')
lines.push('- **Smart Rotary tilt**: forward Note 56/57, backward Note 58/59, left Note 60/61, right Note 46/44, push Note 65/66. Tilt forward and backward on DRUM RELEASE (G11) both send Note 36 without SHIFT, so the two directions cannot be distinguished.')
lines.push('- **DECK buttons (D13–D16)**: pressing DECK 1/2/3/4 makes the *controller itself* switch the MIDI channel that side sends on. Messages: Note 114 on the pressed deck\'s channel, Note 60 with velocity `0x7F` on that deck\'s channel ("control on") and Note 60 velocity `0x00` on the previous deck\'s channel ("control off").')
lines.push('- **BEAT FX SELECT (F5)** is documented as 14 separate notes (32–45) on channel 5. Each selects one effect (table below).')
lines.push('- **Long press**: IN/4 BEAT sends Note 20 as a long-press companion (it keeps the note-16 hold gesture alive; the 3 s short/long timing is measured from note 16 down/up in software); SAMPLER MODE sends Note 121 (mapped to cycle pad mode).')
lines.push('')
lines.push('## Interactions that are recognised but intentionally not implemented')
lines.push('')
lines.push('- **Fader start messages** (M1 crossfader-start notes 80–85 on channel 7; M2 channel-fader-start notes 102, 93, 82 on deck channels) are mapped to `ignored.faderStart`: they appear in the MIDI monitor with their official names but never start playback or sync.')
lines.push('- **Android MONO/STEREO (M11)** is mapped to the real master mono switch (STEREO `0x00`, MONO `0x7F`).')
lines.push('- **SHIFT variants of BEAT FX CH SELECT (notes 24–30)** route to the same six targets as notes 16–22.')
lines.push('')
lines.push('## Beat FX SELECT positions (F5, channel 5, notes 32–45)')
lines.push('')
lines.push('| Note | Official label | Application effect |')
lines.push('|---|---|---|')
const FX_LABELS = { delay: 'Delay', echo: 'Echo', lowCutEcho: 'Low Cut Echo', spiral: 'Spiral', helix: 'Helix', reverb: 'Reverb', flanger: 'Flanger', phaser: 'Phaser', filter: 'Filter', trans: 'Trans', pitch: 'Pitch', roll: 'Roll', mobiusSaw: 'Mobius Saw', mobiusTri: 'Mobius Tri' }
for (const e of profile.effectSelectors) {
  lines.push(`| ${32 + e.position} | ${e.hardwareLabel} | ${FX_LABELS[e.effect] ?? e.effect} (\`${e.effect}\`) |`)
}
lines.push('')
lines.push('The software Beat FX selector offers five additional effects that are not on the hardware selector: Ping Pong Delay, Vinyl Brake, Bit Crusher, Distortion and Noise. They can be selected in the on-screen Beat FX panel; the hardware has no MIDI-OUT for the selector, so its physical position cannot be updated from software (select the hardware knob position manually).')
lines.push('')
lines.push('## MIDI-OUT feedback capability (documented only)')
lines.push('')
lines.push('The LED feedback module (`src/midi/led-feedback.ts`) sends **only** messages listed in the MIDI-OUT columns of the official document. Controls whose MIDI-OUT column is “–” receive no messages; the application state stays correct, but the physical LED cannot be driven by software. This is a hardware/firmware limitation documented by AlphaTheta, not an application omission.')
lines.push('')
lines.push('| Output function | Message | Values | Used for |')
lines.push('|---|---|---|---|')
lines.push('| Button/pad LED echo | Note On on the same channel/note as the input (`9n xx hh`, `9p xx hh`) | `0x00` off, `0x7F` on | PLAY/PAUSE, CUE, SLIP, QUANTIZE, IN/4 BEAT, OUT, MASTER TEMPO, BEAT SYNC, KEY SYNC, CH CUE, SOUND COLOR FX ON/OFF, BEAT FX ON/OFF, pads P1–P8, pad-mode buttons P9–P12, DRUM SWAP 1–4, CAPTURE, DRUM ROLL 1–4, and their SHIFT variants |')
lines.push('| Channel level meter (M15) | CC 2 on channels 1–4 (`Bn 02 hh`) | `0x26–0x40` 1 green · `0x41–0x56` 2 green · `0x57–0x64` 1 orange + 2 green · `0x65–0x76` 2 orange + 2 green · `0x77–0x7F` red + 2 orange + 2 green · below `0x26` off | Post-fader channel VU meters, ~12 updates/s, fast attack / slow release |')
lines.push('| Beat FX beat indicator (F9) | CC 100 on channel 5 (`B4 64 hh`) | `0x03`=1/4, `0x04`=1/2, `0x21`=3/4, `0x05`=1, `0x06`=2, `0x07`=4, `0x08`=8, `0x09`=16, `0x0A`=32 | Current Beat FX beat division (only the documented divisions have codes; 1/16 sends no update) |')
lines.push('| LOAD illumination | Note On channel 16 (`9F 00–03 hh`) | `0x00` / `0x7F` | Lit while the corresponding deck has a track loaded |')
lines.push('| Jog indicator | CC 0–3 on channel 16 (`BF 00–03 hh`) | `0x00–0x48` | Ring position = playhead progress through the track (updated ~6 times/s) |')
lines.push('')
lines.push('**Controls without any documented MIDI-OUT** (no feedback is sent): SHIFT (D3), jog (D4), RELOOP/EXIT (D9), CUE/LOOP CALL ◀ ▶ (D10, D11), MEMORY (D12), DECK 1–4 (D13–D16), TEMPO (D18), Groove GAIN (G1), DRUM RELEASE (G11), all mixer knobs/faders (M1–M6, M8–M14; only CH CUE M7 and the level meter M15 have outputs), Sound Color FX knobs (F1), BEAT ◀ ▶ (F3, F4), BEAT FX SELECT (F5), CH SELECT (F6), LEVEL/DEPTH (F7).')
lines.push('')
lines.push('## Complete control table')
lines.push('')
lines.push('Channels are 1-based MIDI channels. “Shift” marks the SHIFT variant.')
lines.push('')

const sections = [
  ['browse', 'Browse & global section (channel 7)'],
  ['deck', 'Deck section (channels 1–4)'],
  ['groove-circuit', 'Groove Circuit section (deck channels 1–4)'],
  ['mixer', 'Mixer section'],
  ['effect', 'Effect section (channel 5, SC FX knobs channel 7)'],
  ['pads', 'Performance pads'],
]
for (const [sec, title] of sections) {
  lines.push(`### ${title}`)
  lines.push('')
  const controls = profile.controls.filter((c) => c.section === sec)
  for (const c of controls) {
    lines.push(`#### ${c.fig} — ${c.name}`)
    lines.push('')
    const meta = [`Physical: ${c.physical}`, `Feedback: ${c.feedbackCapability === 'documented' ? 'documented MIDI-OUT' : c.feedbackCapability === 'partial' ? 'partial' : 'none documented'}`]
    lines.push(meta.join(' · '))
    lines.push('')
    if (c.id.startsWith('P') && c.variants.length > 4 && c.section === 'pads' && ['P1', 'P2', 'P3', 'P4', 'P5', 'P6', 'P7', 'P8'].includes(c.id)) {
      const pad = c.fig.slice(1)
      lines.push(`Pad ${pad}: MIDI-IN note = \`mode × 16 + ${Number(pad) - 1}\` on channels 8/10/12/14 (no SHIFT) or 9/11/13/15 (SHIFT). MIDI-OUT: note echo on the active pad channel. Pad modes: 0 Hot Cue, 1 Stems, 2 Beat Jump, 3 Sampler, 4 Keyboard, 5 Pad FX, 6 Beat Loop, 7 Key Shift.`)
      lines.push('')
      continue
    }
    lines.push('| Shift | MIDI-IN | Transform | Application action | MIDI-OUT | Condition / notes |')
    lines.push('|---|---|---|---|---|---|')
    for (const v of c.variants) {
      const cond = [v.condition, v.description].filter(Boolean).join(' — ')
      lines.push(`| ${v.shift ? 'SHIFT' : '—'} | ${inCh(v)} | ${v.transform} | ${label(v.action)} | ${fbText(v)} | ${clean(cond) || ''} |`)
    }
    lines.push('')
    if (c.notes) {
      lines.push(`> ${c.notes}`)
      lines.push('')
    }
  }
}

lines.push('### MIDI-OUT only controls')
lines.push('')
const outOnly = profile.controls.filter((c) => c.section === 'illumination' || c.id === 'M15' || c.id === 'F9')
lines.push('| Control | Function | MIDI-OUT | Notes |')
lines.push('|---|---|---|---|')
for (const c of outOnly) {
  for (const v of c.variants) {
    const f = v.feedback
    lines.push(`| ${c.fig} (${c.name}) | ${v.description ?? c.physical} | ${f ? `${f.type === 'note' ? 'Note' : 'CC'} ${f.number} · ch ${chText(f.channels)} · ${f.valueKind === 'range' ? 'range' : '0x00/0x7F'}` : '—'} | ${clean(f?.note ?? '')} |`)
  }
}
lines.push('')
lines.push('## Custom mappings & overrides')
lines.push('')
lines.push('- **Mapping editor** (Settings → Mapping Editor): inspect every variant, reassign the action, disable a variant, add extra "learned" bindings for any action, tune jog/encoder behaviour, export/import JSON and reset everything to the official profile.')
lines.push('- **Persistence:** overrides are stored in IndexedDB (`overrides` object store) and applied on every startup.')
lines.push('- **Learn mode:** press *Learn MIDI…*, then move a control on the controller. The captured note/CC is added as an extra binding; the official mapping stays intact unless you also apply a different action to the variant.')
lines.push('- **Disabled variants** are stored as disabled overrides, so the official profile itself stays untouched and can always be restored.')
lines.push('')
lines.push('## Latency & diagnostics')
lines.push('')
lines.push('- Every incoming Web MIDI message is timestamped with `performance.now()` on arrival; the mapping engine measures the time until the action event is produced (shown in the MIDI monitor and Diagnostics). This measures JavaScript processing, not USB/driver/controller latency (which a web page cannot observe).')
lines.push('- The MIDI monitor shows timestamp, direction, device, raw hex bytes, message type/channel/number/value, recognised hardware control and mapped action; it can be paused, filtered and exported as JSON.')
lines.push('')

fs.mkdirSync(path.join(root, 'docs'), { recursive: true })
fs.writeFileSync(path.join(root, 'docs/MIDI_GRV6.md'), lines.join('\n'))
console.log('wrote docs/MIDI_GRV6.md', lines.length, 'lines')
