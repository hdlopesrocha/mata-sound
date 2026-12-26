# AlphaTheta DDJ-GRV6 — MIDI mapping reference

> **Generated file** — produced by `npm run docs:mapping` from `src/midi/mappings/grv6-official.json` (the profile the application actually uses).

## Source & provenance

- **Document:** AlphaTheta DDJ-GRV6 List of MIDI messages (DDJ-GRV6_MIDI_Message_List_E1.pdf) (AlphaTheta, © 2024), accessed 2026-12-25.
- **URL:** <https://downloads.support.alphatheta.com/software_info/dj-controllers/DDJ-GRV6/DDJ-GRV6_MIDI_Message_List_E1.pdf>
- The mapping profile was generated programmatically from the PDF tables (all four pages), not from memory or from another DDJ model.
- Profile size: **87 controls / 316 message variants**; the official list contains **300 distinct MIDI-IN messages** (all present in the profile, verified by `tests/unit/profile-coverage.spec.ts`).
- **One extra alias** is mapped and explicitly flagged everywhere (profile, mapping editor, tests): Smart Rotary Selector tilt-right note `0x3E` (62) on channel 7. The official PDF lists `0x2E` (46); the openDJ project reports that rekordbox sends `0x3E`. Both are mapped; the alias is *not* in the official list.
- **Validation status:** the mapping is implemented from the official message list and verified with recorded-style raw MIDI fixtures plus the simulated DDJ-GRV6. **It has not been validated on a physical DDJ-GRV6 in this environment.** Use Settings → Hardware Test to validate on real hardware.

## MIDI channel assignment (from the official list)

| Function | 1-based MIDI channel | 0-based (hex status) |
|---|---|---|
| DECK 1 (except performance pads) | 1 | n = 0 (`0x9n` / `0xBn`) |
| DECK 2 | 2 | n = 1 |
| DECK 3 | 3 | n = 2 |
| DECK 4 | 4 | n = 3 |
| Effect section (F3–F9) | 5 | m = 4 (`0x94` / `0xB4`) |
| (No use) | 6 | m = 5 |
| Browse, Global section | 7 | m = 6 (`0x96` / `0xB6`) |
| DECK 1 pads (no shift / SHIFT) | 8 / 9 | p = 7 (`0x97`) / `0x98` |
| DECK 2 pads (no shift / SHIFT) | 10 / 11 | `0x99` / `0x9A` |
| DECK 3 pads (no shift / SHIFT) | 12 / 13 | `0x9B` / `0x9C` |
| DECK 4 pads (no shift / SHIFT) | 14 / 15 | `0x9D` / `0x9E` |
| MIDI-OUT communication | 16 | m = F (`0x9F` / `0xBF`) |

## Message interpretation rules

- **Buttons/pads** use Note On `0x9n note velocity` with `0x7F` = press (ON) and `0x00` = release (OFF). Toggle-type controls only act on press; momentary controls (CUE, jog touch, pads, DRUM ROLL/TRANS/RELEASE, censor, release-hold) act on press and release.
- **SHIFT** is tracked per deck channel (D3 sends Note 63 on channels 1–4). The effect/browse sections use "any SHIFT held". Pads encode SHIFT in the channel (channel +1) and the pad mode in the upper nibble of the note (`mode × 16 + padIndex`).
- **14-bit controls** send an MSB CC followed by an LSB CC (documented pairs, e.g. tempo CC0/CC32, trim CC4/CC36, EQ CC7/CC39, CC11/CC43, CC15/CC47, level/depth CC2/CC34, channel fader CC19/CC51, crossfader CC31/CC63, master CC8/CC40, booth CC9/CC41, headphones CC13/CC45, mix CC12/CC44, mic CC5/CC37, Groove gain CC18/CC50, SC FX CC23/CC55 … CC26/CC58). The engine combines both values to 0..16383.
- **Jog encoders** (CC34 vinyl-on platter, CC35 vinyl-off platter, CC41 SHIFT+platter, CC33 wheel side, CC38 SHIFT+wheel): offset-binary relative — `value − 64` gives −64…+63 ticks. 720 ticks are treated as one platter turn (1.8 s at 33⅓ RPM by default; configurable in the mapping editor).
- **Smart Rotary Selector** (CC64; SHIFT CC100): two's-complement relative — 1…63 clockwise, 127…65 counter-clockwise.
- **Smart Rotary tilt**: forward Note 56/57, backward Note 58/59, left Note 60/61, right Note 46/44, push Note 65/66. Tilt forward and backward on DRUM RELEASE (G11) both send Note 36 without SHIFT, so the two directions cannot be distinguished.
- **DECK buttons (D13–D16)**: pressing DECK 1/2/3/4 makes the *controller itself* switch the MIDI channel that side sends on. Messages: Note 114 on the pressed deck's channel, Note 60 with velocity `0x7F` on that deck's channel ("control on") and Note 60 velocity `0x00` on the previous deck's channel ("control off").
- **BEAT FX SELECT (F5)** is documented as 14 separate notes (32–45) on channel 5. Each selects one effect (table below).
- **Long press**: IN/4 BEAT sends Note 20 as a long-press companion (it keeps the note-16 hold gesture alive; the 3 s short/long timing is measured from note 16 down/up in software); SAMPLER MODE sends Note 121 (mapped to cycle pad mode).

## Interactions that are recognised but intentionally not implemented

- **Fader start messages** (M1 crossfader-start notes 80–85 on channel 7; M2 channel-fader-start notes 102, 93, 82 on deck channels) are mapped to `ignored.faderStart`: they appear in the MIDI monitor with their official names but never start playback or sync.
- **Android MONO/STEREO (M11)** is mapped to the real master mono switch (STEREO `0x00`, MONO `0x7F`).
- **SHIFT variants of BEAT FX CH SELECT (notes 24–30)** route to the same six targets as notes 16–22.

## Beat FX SELECT positions (F5, channel 5, notes 32–45)

| Note | Official label | Application effect |
|---|---|---|
| 32 | DELAY | Delay (`delay`) |
| 33 | ECHO | Echo (`echo`) |
| 34 | LOW CUT ECHO | Low Cut Echo (`lowCutEcho`) |
| 35 | SPIRAL | Spiral (`spiral`) |
| 36 | HELIX | Helix (`helix`) |
| 37 | REVERB | Reverb (`reverb`) |
| 38 | FLANGER | Flanger (`flanger`) |
| 39 | PHASER | Phaser (`phaser`) |
| 40 | FILTER | Filter (`filter`) |
| 41 | TRANS | Trans (`trans`) |
| 42 | PITCH | Pitch (`pitch`) |
| 43 | ROLL | Roll (`roll`) |
| 44 | MOBIUS SAW | Mobius Saw (`mobiusSaw`) |
| 45 | MOBIUS TRI | Mobius Tri (`mobiusTri`) |

The software Beat FX selector offers five additional effects that are not on the hardware selector: Ping Pong Delay, Vinyl Brake, Bit Crusher, Distortion and Noise. They can be selected in the on-screen Beat FX panel; the hardware has no MIDI-OUT for the selector, so its physical position cannot be updated from software (select the hardware knob position manually).

## MIDI-OUT feedback capability (documented only)

The LED feedback module (`src/midi/led-feedback.ts`) sends **only** messages listed in the MIDI-OUT columns of the official document. Controls whose MIDI-OUT column is “–” receive no messages; the application state stays correct, but the physical LED cannot be driven by software. This is a hardware/firmware limitation documented by AlphaTheta, not an application omission.

| Output function | Message | Values | Used for |
|---|---|---|---|
| Button/pad LED echo | Note On on the same channel/note as the input (`9n xx hh`, `9p xx hh`) | `0x00` off, `0x7F` on | PLAY/PAUSE, CUE, SLIP, QUANTIZE, IN/4 BEAT, OUT, MASTER TEMPO, BEAT SYNC, KEY SYNC, CH CUE, SOUND COLOR FX ON/OFF, BEAT FX ON/OFF, pads P1–P8, pad-mode buttons P9–P12, DRUM SWAP 1–4, CAPTURE, DRUM ROLL 1–4, and their SHIFT variants |
| Channel level meter (M15) | CC 2 on channels 1–4 (`Bn 02 hh`) | `0x26–0x40` 1 green · `0x41–0x56` 2 green · `0x57–0x64` 1 orange + 2 green · `0x65–0x76` 2 orange + 2 green · `0x77–0x7F` red + 2 orange + 2 green · below `0x26` off | Post-fader channel VU meters, ~12 updates/s, fast attack / slow release |
| Beat FX beat indicator (F9) | CC 100 on channel 5 (`B4 64 hh`) | `0x03`=1/4, `0x04`=1/2, `0x21`=3/4, `0x05`=1, `0x06`=2, `0x07`=4, `0x08`=8, `0x09`=16, `0x0A`=32 | Current Beat FX beat division (only the documented divisions have codes; 1/16 sends no update) |
| LOAD illumination | Note On channel 16 (`9F 00–03 hh`) | `0x00` / `0x7F` | Lit while the corresponding deck has a track loaded |
| Jog indicator | CC 0–3 on channel 16 (`BF 00–03 hh`) | `0x00–0x48` | Ring position = playhead progress through the track (updated ~6 times/s) |

**Controls without any documented MIDI-OUT** (no feedback is sent): SHIFT (D3), jog (D4), RELOOP/EXIT (D9), CUE/LOOP CALL ◀ ▶ (D10, D11), MEMORY (D12), DECK 1–4 (D13–D16), TEMPO (D18), Groove GAIN (G1), DRUM RELEASE (G11), all mixer knobs/faders (M1–M6, M8–M14; only CH CUE M7 and the level meter M15 have outputs), Sound Color FX knobs (F1), BEAT ◀ ▶ (F3, F4), BEAT FX SELECT (F5), CH SELECT (F6), LEVEL/DEPTH (F7).

## Complete control table

Channels are 1-based MIDI channels. “Shift” marks the SHIFT variant.

### Browse & global section (channel 7)

#### B1 — SMART ROTARY SELECTOR

Physical: Rotary encoder with push and 4-way tilt · Feedback: none documented

| Shift | MIDI-IN | Transform | Application action | MIDI-OUT | Condition / notes |
|---|---|---|---|---|---|
| — | CC 64 · ch 7 | relative-browse | Library: scroll selection (`browse.rotate`) | — |  |
| SHIFT | CC 100 · ch 7 | relative-browse | Library: scroll selection (`browse.rotate`) | — | SHIFT + rotate: waveform zoom |
| — | Note 56 · ch 7 | momentary | Library: move selection up (`browse.tiltUp`) | — | Tilt forward: move browser selection up |
| SHIFT | Note 57 · ch 7 | momentary | Library: move selection up (`browse.tiltUp`) | — | SHIFT + tilt forward: move browser selection up |
| — | Note 58 · ch 7 | momentary | Library: move selection down (`browse.tiltDown`) | — | Tilt backward: move browser selection down |
| SHIFT | Note 59 · ch 7 | momentary | Library: move selection down (`browse.tiltDown`) | — | SHIFT + tilt backward: move browser selection down |
| — | Note 60 · ch 7 | momentary | Browser: back (`browse.tiltLeft`) | — | Tilt left: BACK / previous browser panel or list |
| SHIFT | Note 61 · ch 7 | momentary | Browser: back (`browse.tiltLeft`) | — | SHIFT + tilt left: focus previous deck |
| — | Note 46 · ch 7 | momentary | Browser: enter / confirm (`browse.tiltRight`) | — | Tilt right: enter selected playlist/folder or confirm selected track |
| SHIFT | Note 63 · ch 7 | momentary | Browser: enter / confirm (`browse.tiltRight`) | — | SHIFT + tilt right: focus next deck |
| — | Note 65 · ch 7 | momentary | Smart Rotary: context press (`browse.press`) | — | Push: open selected playlist/folder or load selected track to focused deck |
| SHIFT | Note 66 · ch 7 | momentary | Smart Rotary: context press (`browse.press`) | — | SHIFT + push: previous browser view |
| — | Note 62 · ch 7 | momentary | Browser: enter / confirm (`browse.tiltRight`) | — | Tilt to the right - alias note 0x3E (rekordbox disagreement, community-observed, not in the official PDF) |

> Community note: openDJ/rekordbox report note 0x3E (62) instead of 0x2E (46) for tilt-right; both are mapped (the 62 alias is not in the official PDF).

#### B2 — DISCOVER

Physical: Button · Feedback: none documented

| Shift | MIDI-IN | Transform | Application action | MIDI-OUT | Condition / notes |
|---|---|---|---|---|---|
| — | Note 53 · ch 7 | momentary | Library: Discover recommendations (`browse.discover`) | — | DISCOVER: toggle real library recommendations based on currently playing tracks |
| SHIFT | Note 104 · ch 7 | momentary | Library: Discover recommendations (`browse.discover`) | — | DISCOVER: toggle real library recommendations based on currently playing tracks |

#### B3 — BACK

Physical: Button · Feedback: none documented

| Shift | MIDI-IN | Transform | Application action | MIDI-OUT | Condition / notes |
|---|---|---|---|---|---|
| — | Note 101 · ch 7 | momentary | Browser: back (`browse.back`) | — | BACK: return to previous browser state/panel, preserving selection |
| SHIFT | Note 102 · ch 7 | momentary | Browser: back (`browse.back`) | — | BACK: return to previous browser state/panel, preserving selection |

#### B4 — VIEW

Physical: Button · Feedback: none documented

| Shift | MIDI-IN | Transform | Application action | MIDI-OUT | Condition / notes |
|---|---|---|---|---|---|
| — | Note 122 · ch 7 | momentary | Browser: VIEW (`view.switchLayout`) | — | VIEW: cycle browser layouts (Library / Playlists / Folders / Expanded) |
| SHIFT | Note 103 · ch 7 | momentary | Browser: VIEW (`view.switchLayout`) | — | SHIFT + VIEW: switch Studio/Wide workspace layout |

#### B5 — PREVIEW

Physical: Button · Feedback: none documented

| Shift | MIDI-IN | Transform | Application action | MIDI-OUT | Condition / notes |
|---|---|---|---|---|---|
| — | Note 54 · ch 7 | momentary | Library: preview track in headphones (`library.preview`) | — | PREVIEW: toggle cue/phones preview of the selected track |
| SHIFT | Note 55 · ch 7 | momentary | Library: preview track in headphones (`library.preview`) | — | SHIFT + PREVIEW: pause/resume preview |

#### B6:1 — LOAD 1

Physical: Track load button · Feedback: none documented

| Shift | MIDI-IN | Transform | Application action | MIDI-OUT | Condition / notes |
|---|---|---|---|---|---|
| — | Note 70 · ch 7 | momentary | Library: load selected track to deck (`library.loadToDeck`) | — |  |
| SHIFT | Note 88 · ch 7 | momentary | Library: load selected track to deck (`library.loadToDeck`) | — | With SHIFT: load and start playing |

> LOAD illumination is a documented MIDI-OUT control (see illumination section).

#### B6:2 — LOAD 2

Physical: Track load button · Feedback: none documented

| Shift | MIDI-IN | Transform | Application action | MIDI-OUT | Condition / notes |
|---|---|---|---|---|---|
| — | Note 71 · ch 7 | momentary | Library: load selected track to deck (`library.loadToDeck`) | — |  |
| SHIFT | Note 89 · ch 7 | momentary | Library: load selected track to deck (`library.loadToDeck`) | — | With SHIFT: load and start playing |

> LOAD illumination is a documented MIDI-OUT control (see illumination section).

#### B6:3 — LOAD 3

Physical: Track load button · Feedback: none documented

| Shift | MIDI-IN | Transform | Application action | MIDI-OUT | Condition / notes |
|---|---|---|---|---|---|
| — | Note 72 · ch 7 | momentary | Library: load selected track to deck (`library.loadToDeck`) | — |  |
| SHIFT | Note 96 · ch 7 | momentary | Library: load selected track to deck (`library.loadToDeck`) | — | With SHIFT: load and start playing |

> LOAD illumination is a documented MIDI-OUT control (see illumination section).

#### B6:4 — LOAD 4

Physical: Track load button · Feedback: none documented

| Shift | MIDI-IN | Transform | Application action | MIDI-OUT | Condition / notes |
|---|---|---|---|---|---|
| — | Note 73 · ch 7 | momentary | Library: load selected track to deck (`library.loadToDeck`) | — |  |
| SHIFT | Note 97 · ch 7 | momentary | Library: load selected track to deck (`library.loadToDeck`) | — | With SHIFT: load and start playing |

> LOAD illumination is a documented MIDI-OUT control (see illumination section).

### Deck section (channels 1–4)

#### D1 — PLAY/PAUSE

Physical: Deck transport button · Feedback: documented MIDI-OUT

| Shift | MIDI-IN | Transform | Application action | MIDI-OUT | Condition / notes |
|---|---|---|---|---|---|
| — | Note 11 · ch 1/2/3/4 | toggle | Deck: play / pause (`deck.playPause`) | Note 11 (deck channel (9n), 0x00/0x7F) |  |
| SHIFT | Note 71 · ch 1/2/3/4 | momentary | Deck: censor (reverse) (`deck.censor`) | Note 71 (deck channel (9n), 0x00/0x7F) | With SHIFT: reverse roll / censor while held |

#### D2 — CUE

Physical: Deck cue button · Feedback: documented MIDI-OUT

| Shift | MIDI-IN | Transform | Application action | MIDI-OUT | Condition / notes |
|---|---|---|---|---|---|
| — | Note 12 · ch 1/2/3/4 | momentary | Deck: cue (`deck.cue`) | Note 12 (deck channel (9n), 0x00/0x7F) |  |
| SHIFT | Note 72 · ch 1/2/3/4 | momentary | Deck: back to start & stop (`deck.backToStart`) | Note 72 (deck channel (9n), 0x00/0x7F) |  |

#### D3 — SHIFT

Physical: SHIFT button (per deck side) · Feedback: none documented

| Shift | MIDI-IN | Transform | Application action | MIDI-OUT | Condition / notes |
|---|---|---|---|---|---|
| — | Note 63 · ch 1/2/3/4 | momentary | Internal: SHIFT state (`internal.shift`) | — |  |

> Tracked per deck channel to resolve SHIFT combinations; no MIDI-OUT is documented.

#### D4 — JOG

Physical: Jog wheel platter (touch sensitive) and wheel side · Feedback: none documented

| Shift | MIDI-IN | Transform | Application action | MIDI-OUT | Condition / notes |
|---|---|---|---|---|---|
| — | CC 34 · ch 1/2/3/4 | relative-jog | Jog: platter (scratch / pitch bend) (`jog.platter`) | — | Vinyl on — Platter rotation while touched / vinyl mode on -> scratch |
| — | CC 35 · ch 1/2/3/4 | relative-jog | Jog: platter (scratch / pitch bend) (`jog.platter`) | — | Vinyl off — Platter rotation with vinyl mode off -> pitch bend |
| — | CC 41 · ch 1/2/3/4 | relative-jog-search | Jog: search (fast seek) (`jog.search`) | — | SHIFT + platter rotate |
| — | Note 54 · ch 1/2/3/4 | touch | Jog: platter touch (`jog.touch`) | — | Platter touch (vinyl on) |
| — | Note 103 · ch 1/2/3/4 | touch | Jog: platter touch (`jog.touch`) | — | Platter touch + SHIFT (fast search) |
| — | CC 33 · ch 1/2/3/4 | relative-jog | Jog: wheel side (pitch bend / search) (`jog.wheel`) | — | Wheel side rotate |
| SHIFT | CC 38 · ch 1/2/3/4 | relative-jog-search | Jog: search (fast seek) (`jog.search`) | — | SHIFT + wheel side rotate |

> JOG indicator illumination (MIDI-OUT ch16 CC0-3) is handled from deck telemetry.

#### D5 — SLIP

Physical: SLIP button · Feedback: documented MIDI-OUT

| Shift | MIDI-IN | Transform | Application action | MIDI-OUT | Condition / notes |
|---|---|---|---|---|---|
| — | Note 64 · ch 1/2/3/4 | toggle | Deck: slip mode (`deck.slipToggle`) | Note 64 (deck channel (9n), 0x00/0x7F) |  |
| SHIFT | Note 23 · ch 1/2/3/4 | toggle | Deck: vinyl mode (`deck.vinylToggle`) | Note 23 (deck channel (9n), 0x00/0x7F) | With SHIFT: toggle VINYL mode |

#### D6 — QUANTIZE

Physical: QUANTIZE button · Feedback: documented MIDI-OUT

| Shift | MIDI-IN | Transform | Application action | MIDI-OUT | Condition / notes |
|---|---|---|---|---|---|
| — | Note 53 · ch 1/2/3/4 | toggle | Deck: quantize (`deck.quantizeToggle`) | Note 53 (deck channel (9n), 0x00/0x7F) |  |
| SHIFT | Note 104 · ch 1/2/3/4 | momentary | Deck: tap tempo (track grid) (`deck.tapTempo`) | Note 104 (deck channel (9n), 0x00/0x7F) | With SHIFT: tap tempo for the track beat grid |

#### D7 — IN / 4 BEAT

Physical: Loop In / 4 Beat Loop button · Feedback: documented MIDI-OUT

| Shift | MIDI-IN | Transform | Application action | MIDI-OUT | Condition / notes |
|---|---|---|---|---|---|
| — | Note 16 · ch 1/2/3/4 | momentary | Deck: loop in (`deck.loopIn`) | Note 16 (deck channel (9n), 0x00/0x7F) | Short press: manual loop IN point (playback continues, wait for OUT); hold 3 s: automatic 4-beat loop from the press position |
| SHIFT | Note 76 · ch 1/2/3/4 | momentary | Deck: loop in (`deck.loopIn`) | Note 76 (deck channel (9n), 0x00/0x7F) | SHIFT: Loop In |
| — | Note 20 · ch 1/2/3/4 | momentary | Deck: loop in (`deck.loopIn`) | Note 20 (deck channel (9n), 0x00/0x7F) | Firmware long-press companion note (keeps the IN hold gesture alive; handled with note 16) |

#### D8 — OUT

Physical: Loop Out button · Feedback: documented MIDI-OUT

| Shift | MIDI-IN | Transform | Application action | MIDI-OUT | Condition / notes |
|---|---|---|---|---|---|
| — | Note 17 · ch 1/2/3/4 | momentary | Deck: loop out (`deck.loopOut`) | Note 17 (deck channel (9n), 0x00/0x7F) |  |
| SHIFT | Note 119 · ch 1/2/3/4 | momentary | Deck: adjust loop out with jog (`deck.loopOutAdjust`) | Note 119 (deck channel (9n), 0x00/0x7F) | SHIFT: adjust loop out with the jog wheel |

#### D9 — RELOOP / EXIT

Physical: Reloop / Exit button · Feedback: none documented

| Shift | MIDI-IN | Transform | Application action | MIDI-OUT | Condition / notes |
|---|---|---|---|---|---|
| — | Note 77 · ch 1/2/3/4 | momentary | Deck: reloop / exit (`deck.reloopExit`) | — |  |
| SHIFT | Note 80 · ch 1/2/3/4 | momentary | Deck: reloop / exit (`deck.reloopExit`) | — | SHIFT: reloop and stop |

#### D10 — CUE/LOOP CALL ◀

Physical: Cue/Loop Call left button · Feedback: none documented

| Shift | MIDI-IN | Transform | Application action | MIDI-OUT | Condition / notes |
|---|---|---|---|---|---|
| — | Note 81 · ch 1/2/3/4 | momentary | Deck: loop call / previous cue (`deck.loopCallPrev`) | — |  |
| SHIFT | Note 97 · ch 1/2/3/4 | momentary | Deck: halve loop (`deck.loopHalf`) | — |  |

#### D11 — CUE/LOOP CALL ▶

Physical: Cue/Loop Call right button · Feedback: none documented

| Shift | MIDI-IN | Transform | Application action | MIDI-OUT | Condition / notes |
|---|---|---|---|---|---|
| — | Note 83 · ch 1/2/3/4 | momentary | Deck: loop call / next cue (`deck.loopCallNext`) | — |  |
| SHIFT | Note 98 · ch 1/2/3/4 | momentary | Deck: double loop (`deck.loopDouble`) | — |  |

#### D12 — MEMORY

Physical: Cue/Loop Memory button · Feedback: none documented

| Shift | MIDI-IN | Transform | Application action | MIDI-OUT | Condition / notes |
|---|---|---|---|---|---|
| — | Note 61 · ch 1/2/3/4 | momentary | Deck: store loop in memory (`deck.saveLoopMemory`) | — |  |
| SHIFT | Note 62 · ch 1/2/3/4 | momentary | Deck: recall saved loop (`deck.recallLoopMemory`) | — |  |

> Mapped to Saved Loop memory (store the active loop / recall the last saved loop).

#### D13 — DECK 1

Physical: Deck select button (left side: DECK 1/3, right side: DECK 2/4) · Feedback: none documented

| Shift | MIDI-IN | Transform | Application action | MIDI-OUT | Condition / notes |
|---|---|---|---|---|---|
| — | Note 114 · ch 1 | momentary | Deck: side deck select (`deck.sideSelect`) | — | DECK 1 pressed: this side now controls deck 1 |
| — | Note 60 · ch 1 | momentary | Deck: side active report (`deck.sideActive`) | — | Deck 1 control on (value 0x7F) |
| — | Note 60 · ch 3 | momentary | Deck: side inactive report (`deck.sideInactive`) | — | Deck 3 control off (value 0x00) |
| SHIFT | Note 115 · ch 1 | momentary | Deck: side deck select (`deck.sideSelect`) | — | SHIFT + DECK 1 |

> The controller itself switches the MIDI channel a side sends on; these messages only report the selection.

#### D14 — DECK 2

Physical: Deck select button (left side: DECK 1/3, right side: DECK 2/4) · Feedback: none documented

| Shift | MIDI-IN | Transform | Application action | MIDI-OUT | Condition / notes |
|---|---|---|---|---|---|
| — | Note 114 · ch 2 | momentary | Deck: side deck select (`deck.sideSelect`) | — | DECK 2 pressed: this side now controls deck 2 |
| — | Note 60 · ch 2 | momentary | Deck: side active report (`deck.sideActive`) | — | Deck 2 control on (value 0x7F) |
| — | Note 60 · ch 4 | momentary | Deck: side inactive report (`deck.sideInactive`) | — | Deck 4 control off (value 0x00) |
| SHIFT | Note 115 · ch 2 | momentary | Deck: side deck select (`deck.sideSelect`) | — | SHIFT + DECK 2 |

> The controller itself switches the MIDI channel a side sends on; these messages only report the selection.

#### D15 — DECK 3

Physical: Deck select button (left side: DECK 1/3, right side: DECK 2/4) · Feedback: none documented

| Shift | MIDI-IN | Transform | Application action | MIDI-OUT | Condition / notes |
|---|---|---|---|---|---|
| — | Note 114 · ch 3 | momentary | Deck: side deck select (`deck.sideSelect`) | — | DECK 3 pressed: this side now controls deck 3 |
| — | Note 60 · ch 3 | momentary | Deck: side active report (`deck.sideActive`) | — | Deck 3 control on (value 0x7F) |
| — | Note 60 · ch 1 | momentary | Deck: side inactive report (`deck.sideInactive`) | — | Deck 1 control off (value 0x00) |
| SHIFT | Note 115 · ch 3 | momentary | Deck: side deck select (`deck.sideSelect`) | — | SHIFT + DECK 3 |

> The controller itself switches the MIDI channel a side sends on; these messages only report the selection.

#### D16 — DECK 4

Physical: Deck select button (left side: DECK 1/3, right side: DECK 2/4) · Feedback: none documented

| Shift | MIDI-IN | Transform | Application action | MIDI-OUT | Condition / notes |
|---|---|---|---|---|---|
| — | Note 114 · ch 4 | momentary | Deck: side deck select (`deck.sideSelect`) | — | DECK 4 pressed: this side now controls deck 4 |
| — | Note 60 · ch 4 | momentary | Deck: side active report (`deck.sideActive`) | — | Deck 4 control on (value 0x7F) |
| — | Note 60 · ch 2 | momentary | Deck: side inactive report (`deck.sideInactive`) | — | Deck 2 control off (value 0x00) |
| SHIFT | Note 115 · ch 4 | momentary | Deck: side deck select (`deck.sideSelect`) | — | SHIFT + DECK 4 |

> The controller itself switches the MIDI channel a side sends on; these messages only report the selection.

#### D17 — MASTER TEMPO

Physical: Master Tempo (key lock) button · Feedback: documented MIDI-OUT

| Shift | MIDI-IN | Transform | Application action | MIDI-OUT | Condition / notes |
|---|---|---|---|---|---|
| — | Note 26 · ch 1/2/3/4 | toggle | Deck: key lock (master tempo) (`deck.keyLockToggle`) | Note 26 (deck channel (9n), 0x00/0x7F) |  |
| SHIFT | Note 96 · ch 1/2/3/4 | momentary | Deck: tempo range (`deck.tempoRange`) | Note 96 (deck channel (9n), 0x00/0x7F) |  |

#### D18 — TEMPO

Physical: Tempo (pitch) fader, 14-bit · Feedback: none documented

| Shift | MIDI-IN | Transform | Application action | MIDI-OUT | Condition / notes |
|---|---|---|---|---|---|
| — | CC 0 (+LSB 32) · ch 1/2/3/4 | absolute-14-bipolar | Deck: tempo / pitch fader (`deck.tempo`) | — |  |
| SHIFT | CC 5 (+LSB 37) · ch 1/2/3/4 | absolute-14-bipolar | Deck: tempo / pitch fader (`deck.tempo`) | — | With SHIFT the fader sends CC5/CC37 (still treated as tempo) |

#### D19 — BEAT SYNC

Physical: Beat Sync button · Feedback: documented MIDI-OUT

| Shift | MIDI-IN | Transform | Application action | MIDI-OUT | Condition / notes |
|---|---|---|---|---|---|
| — | Note 88 · ch 1/2/3/4 | toggle | Deck: beat sync (`deck.sync`) | Note 88 (deck channel (9n), 0x00/0x7F) |  |
| SHIFT | Note 92 · ch 1/2/3/4 | momentary | Deck: set as sync leader (`deck.syncMaster`) | Note 92 (deck channel (9n), 0x00/0x7F) | SHIFT: make this deck the sync leader |

#### D20 — KEY SYNC

Physical: Key Sync button · Feedback: documented MIDI-OUT

| Shift | MIDI-IN | Transform | Application action | MIDI-OUT | Condition / notes |
|---|---|---|---|---|---|
| — | Note 101 · ch 1/2/3/4 | momentary | Deck: key sync (`deck.keySync`) | Note 101 (deck channel (9n), 0x00/0x7F) |  |
| SHIFT | Note 100 · ch 1/2/3/4 | momentary | Deck: reset key (`deck.keyReset`) | Note 100 (deck channel (9n), 0x00/0x7F) |  |

### Groove Circuit section (deck channels 1–4)

#### G1 — GAIN (Groove Circuit)

Physical: Groove Circuit GAIN knob, 14-bit (drums stem level) · Feedback: none documented

| Shift | MIDI-IN | Transform | Application action | MIDI-OUT | Condition / notes |
|---|---|---|---|---|---|
| — | CC 18 (+LSB 50) · ch 1/2/3/4 | absolute-14 | Groove Circuit: drums level (GAIN) (`groove.gain`) | — |  |

#### G2 — DRUM SWAP 1

Physical: Groove Circuit DRUM SWAP button · Feedback: documented MIDI-OUT

| Shift | MIDI-IN | Transform | Application action | MIDI-OUT | Condition / notes |
|---|---|---|---|---|---|
| — | Note 0 · ch 1/2/3/4 | toggle | Groove Circuit: DRUM SWAP (`groove.drumSwap`) | Note 0 (deck channel (9n), 0x00/0x7F) | DRUM SWAP 1: toggle assigned captured-loop drums replacement (empty slot: legacy bank swap) |
| SHIFT | Note 44 · ch 1/2/3/4 | momentary | Groove Circuit: bank / mode select (`groove.swapShift`) | Note 44 (deck channel (9n), 0x00/0x7F) | SHIFT + DRUM SWAP: legacy bank A/B / Single/Multi select |

#### G3 — DRUM SWAP 2

Physical: Groove Circuit DRUM SWAP button · Feedback: documented MIDI-OUT

| Shift | MIDI-IN | Transform | Application action | MIDI-OUT | Condition / notes |
|---|---|---|---|---|---|
| — | Note 1 · ch 1/2/3/4 | toggle | Groove Circuit: DRUM SWAP (`groove.drumSwap`) | Note 1 (deck channel (9n), 0x00/0x7F) | DRUM SWAP 2: toggle assigned captured-loop drums replacement (empty slot: legacy bank swap) |
| SHIFT | Note 45 · ch 1/2/3/4 | momentary | Groove Circuit: bank / mode select (`groove.swapShift`) | Note 45 (deck channel (9n), 0x00/0x7F) | SHIFT + DRUM SWAP: legacy bank A/B / Single/Multi select |

#### G4 — DRUM SWAP 3

Physical: Groove Circuit DRUM SWAP button · Feedback: documented MIDI-OUT

| Shift | MIDI-IN | Transform | Application action | MIDI-OUT | Condition / notes |
|---|---|---|---|---|---|
| — | Note 2 · ch 1/2/3/4 | toggle | Groove Circuit: DRUM SWAP (`groove.drumSwap`) | Note 2 (deck channel (9n), 0x00/0x7F) | DRUM SWAP 3: toggle assigned captured-loop drums replacement (empty slot: legacy bank swap) |
| SHIFT | Note 46 · ch 1/2/3/4 | momentary | Groove Circuit: bank / mode select (`groove.swapShift`) | Note 46 (deck channel (9n), 0x00/0x7F) | SHIFT + DRUM SWAP: legacy bank A/B / Single/Multi select |

#### G5 — DRUM SWAP 4

Physical: Groove Circuit DRUM SWAP button · Feedback: documented MIDI-OUT

| Shift | MIDI-IN | Transform | Application action | MIDI-OUT | Condition / notes |
|---|---|---|---|---|---|
| — | Note 3 · ch 1/2/3/4 | toggle | Groove Circuit: DRUM SWAP (`groove.drumSwap`) | Note 3 (deck channel (9n), 0x00/0x7F) | DRUM SWAP 4: toggle assigned captured-loop drums replacement (empty slot: legacy bank swap) |
| SHIFT | Note 47 · ch 1/2/3/4 | momentary | Groove Circuit: bank / mode select (`groove.swapShift`) | Note 47 (deck channel (9n), 0x00/0x7F) | SHIFT + DRUM SWAP: legacy bank A/B / Single/Multi select |

#### G6 — CAPTURE

Physical: Groove Circuit CAPTURE button · Feedback: documented MIDI-OUT

| Shift | MIDI-IN | Transform | Application action | MIDI-OUT | Condition / notes |
|---|---|---|---|---|---|
| — | Note 8 · ch 1/2/3/4 | momentary | Groove Circuit: CAPTURE (`groove.capture`) | Note 8 (deck channel (9n), 0x00/0x7F) | CAPTURE: extract bar-aligned drums loop to the reusable loop bank / toggle preview loop |
| SHIFT | Note 43 · ch 1/2/3/4 | momentary | Groove Circuit: capture length (`groove.captureLength`) | Note 43 (deck channel (9n), 0x00/0x7F) | SHIFT + CAPTURE: cycle capture length 1/2/4/8 bars |

#### G7 — DRUM ROLL 1

Physical: Groove Circuit DRUM ROLL button (momentary while held) · Feedback: documented MIDI-OUT

| Shift | MIDI-IN | Transform | Application action | MIDI-OUT | Condition / notes |
|---|---|---|---|---|---|
| — | Note 4 · ch 1/2/3/4 | momentary | Groove Circuit: DRUM ROLL (`groove.drumRoll`) | Note 4 (deck channel (9n), 0x00/0x7F) |  |
| SHIFT | Note 48 · ch 1/2/3/4 | momentary | Groove Circuit: DRUM TRANS (`groove.drumTrans`) | Note 48 (deck channel (9n), 0x00/0x7F) |  |

#### G8 — DRUM ROLL 2

Physical: Groove Circuit DRUM ROLL button (momentary while held) · Feedback: documented MIDI-OUT

| Shift | MIDI-IN | Transform | Application action | MIDI-OUT | Condition / notes |
|---|---|---|---|---|---|
| — | Note 5 · ch 1/2/3/4 | momentary | Groove Circuit: DRUM ROLL (`groove.drumRoll`) | Note 5 (deck channel (9n), 0x00/0x7F) |  |
| SHIFT | Note 49 · ch 1/2/3/4 | momentary | Groove Circuit: DRUM TRANS (`groove.drumTrans`) | Note 49 (deck channel (9n), 0x00/0x7F) |  |

#### G9 — DRUM ROLL 3

Physical: Groove Circuit DRUM ROLL button (momentary while held) · Feedback: documented MIDI-OUT

| Shift | MIDI-IN | Transform | Application action | MIDI-OUT | Condition / notes |
|---|---|---|---|---|---|
| — | Note 6 · ch 1/2/3/4 | momentary | Groove Circuit: DRUM ROLL (`groove.drumRoll`) | Note 6 (deck channel (9n), 0x00/0x7F) |  |
| SHIFT | Note 50 · ch 1/2/3/4 | momentary | Groove Circuit: DRUM TRANS (`groove.drumTrans`) | Note 50 (deck channel (9n), 0x00/0x7F) |  |

#### G10 — DRUM ROLL 4

Physical: Groove Circuit DRUM ROLL button (momentary while held) · Feedback: documented MIDI-OUT

| Shift | MIDI-IN | Transform | Application action | MIDI-OUT | Condition / notes |
|---|---|---|---|---|---|
| — | Note 7 · ch 1/2/3/4 | momentary | Groove Circuit: DRUM ROLL (`groove.drumRoll`) | Note 7 (deck channel (9n), 0x00/0x7F) |  |
| SHIFT | Note 51 · ch 1/2/3/4 | momentary | Groove Circuit: DRUM TRANS (`groove.drumTrans`) | Note 51 (deck channel (9n), 0x00/0x7F) |  |

#### G11 — DRUM RELEASE

Physical: Groove Circuit DRUM RELEASE (tilt forward / backward) · Feedback: none documented

| Shift | MIDI-IN | Transform | Application action | MIDI-OUT | Condition / notes |
|---|---|---|---|---|---|
| — | Note 36 · ch 1/2/3/4 | momentary | Groove Circuit: DRUM RELEASE (`groove.drumRelease`) | — | Tilt forward: echo release while held; hold ≥ 650 ms latches DRUM RELEASE LOCK (press again to unlock) |
| SHIFT | Note 38 · ch 1/2/3/4 | momentary | Groove Circuit: DRUM RELEASE (`groove.drumRelease`) | — | SHIFT + tilt forward: reverb release while held; hold ≥ 650 ms latches DRUM RELEASE LOCK (press again to unlock) |
| — | Note 36 · ch 1/2/3/4 | momentary | Groove Circuit: DRUM RELEASE (`groove.drumRelease`) | — | Tilt backward: echo release while held; hold ≥ 650 ms latches DRUM RELEASE LOCK (press again to unlock) |
| SHIFT | Note 39 · ch 1/2/3/4 | momentary | Groove Circuit: DRUM RELEASE (`groove.drumRelease`) | — | SHIFT + tilt backward: reverb release while held; hold ≥ 650 ms latches DRUM RELEASE LOCK (press again to unlock) |

> Tilt forward and backward both send note 36 without SHIFT; the two directions are indistinguishable in MIDI-IN. There is no dedicated physical LOCK message: holding DRUM RELEASE ≥ 650 ms (echo note 36 or SHIFT reverb notes 38/39) latches/unlatches LOCK; pressing while locked releases it.

### Mixer section

#### M1 — CROSSFADER

Physical: Crossfader, 14-bit (channel 7) · Feedback: none documented

| Shift | MIDI-IN | Transform | Application action | MIDI-OUT | Condition / notes |
|---|---|---|---|---|---|
| — | CC 31 (+LSB 63) · ch 7 | absolute-14 | Mixer: crossfader (`mixer.crossfader`) | — |  |
| — | Note 80 · ch 7 | momentary | Not implemented: fader start message (`ignored.faderStart`) | — | Crossfader start message (not implemented by this application) |
| — | Note 84 · ch 7 | momentary | Not implemented: fader start message (`ignored.faderStart`) | — | Crossfader start message (not implemented by this application) |
| — | Note 81 · ch 7 | momentary | Not implemented: fader start message (`ignored.faderStart`) | — | Crossfader start message (not implemented by this application) |
| — | Note 85 · ch 7 | momentary | Not implemented: fader start message (`ignored.faderStart`) | — | Crossfader start message (not implemented by this application) |
| — | Note 82 · ch 7 | momentary | Not implemented: fader start message (`ignored.faderStart`) | — | Crossfader start message (not implemented by this application) |
| — | Note 83 · ch 7 | momentary | Not implemented: fader start message (`ignored.faderStart`) | — | Crossfader start message (not implemented by this application) |

> Crossfader start notes 80-85 (PLAY/SYNC/CUE) are recognised and shown in the MIDI monitor but do not trigger playback.

#### M2 — CH FADER

Physical: Channel fader, 14-bit (per channel) · Feedback: none documented

| Shift | MIDI-IN | Transform | Application action | MIDI-OUT | Condition / notes |
|---|---|---|---|---|---|
| — | CC 19 (+LSB 51) · ch 1/2/3/4 | absolute-14 | Mixer: channel fader (`mixer.channelFader`) | — |  |
| — | Note 102 · ch 1/2/3/4 | momentary | Not implemented: fader start message (`ignored.faderStart`) | — | Channel fader start message (not implemented by this application) |
| — | Note 93 · ch 1/2/3/4 | momentary | Not implemented: fader start message (`ignored.faderStart`) | — | Channel fader start message (not implemented by this application) |
| — | Note 82 · ch 1/2/3/4 | momentary | Not implemented: fader start message (`ignored.faderStart`) | — | Channel fader start message (not implemented by this application) |

#### M3 — TRIM

Physical: Channel trim/gain knob, 14-bit · Feedback: none documented

| Shift | MIDI-IN | Transform | Application action | MIDI-OUT | Condition / notes |
|---|---|---|---|---|---|
| — | CC 4 (+LSB 36) · ch 1/2/3/4 | absolute-14 | Mixer: trim / gain (`mixer.trim`) | — |  |

#### M4 — EQ HI

Physical: Channel EQ high knob, 14-bit · Feedback: none documented

| Shift | MIDI-IN | Transform | Application action | MIDI-OUT | Condition / notes |
|---|---|---|---|---|---|
| — | CC 7 (+LSB 39) · ch 1/2/3/4 | absolute-14 | Mixer: EQ high (`mixer.eqHigh`) | — |  |

#### M5 — EQ MID

Physical: Channel EQ mid knob, 14-bit · Feedback: none documented

| Shift | MIDI-IN | Transform | Application action | MIDI-OUT | Condition / notes |
|---|---|---|---|---|---|
| — | CC 11 (+LSB 43) · ch 1/2/3/4 | absolute-14 | Mixer: EQ mid (`mixer.eqMid`) | — |  |

#### M6 — EQ LOW

Physical: Channel EQ low knob, 14-bit · Feedback: none documented

| Shift | MIDI-IN | Transform | Application action | MIDI-OUT | Condition / notes |
|---|---|---|---|---|---|
| — | CC 15 (+LSB 47) · ch 1/2/3/4 | absolute-14 | Mixer: EQ low (`mixer.eqLow`) | — |  |

#### M7 — CH CUE

Physical: Channel headphone cue button · Feedback: documented MIDI-OUT

| Shift | MIDI-IN | Transform | Application action | MIDI-OUT | Condition / notes |
|---|---|---|---|---|---|
| — | Note 84 · ch 1/2/3/4 | toggle | Mixer: channel cue (PFL) (`mixer.channelCue`) | Note 84 (deck channel (9n), 0x00/0x7F) |  |
| SHIFT | Note 57 · ch 1/2/3/4 | momentary | Mixer: channel cue (PFL) (`mixer.channelCue`) | Note 57 (deck channel (9n), 0x00/0x7F) | SHIFT: exclusive cue (solo PFL) for this channel |

#### M8 — MASTER LEVEL

Physical: Master level knob, 14-bit (channel 7) · Feedback: none documented

| Shift | MIDI-IN | Transform | Application action | MIDI-OUT | Condition / notes |
|---|---|---|---|---|---|
| — | CC 8 (+LSB 40) · ch 7 | absolute-14 | Mixer: master level (`mixer.masterLevel`) | — |  |

#### M9 — MASTER CUE

Physical: Master cue button (channel 7) · Feedback: none documented

| Shift | MIDI-IN | Transform | Application action | MIDI-OUT | Condition / notes |
|---|---|---|---|---|---|
| — | Note 99 · ch 7 | toggle | Mixer: master cue (`mixer.masterCue`) | — |  |
| SHIFT | Note 98 · ch 7 | toggle | Mixer: master cue (`mixer.masterCue`) | — |  |

#### M10 — BOOTH LEVEL

Physical: Booth level knob, 14-bit (channel 7) · Feedback: none documented

| Shift | MIDI-IN | Transform | Application action | MIDI-OUT | Condition / notes |
|---|---|---|---|---|---|
| — | CC 9 (+LSB 41) · ch 7 | absolute-14 | Mixer: booth level (`mixer.boothLevel`) | — |  |

#### M11 — MONO/STEREO (Android)

Physical: MONO/STEREO switch (channel 7) · Feedback: none documented

| Shift | MIDI-IN | Transform | Application action | MIDI-OUT | Condition / notes |
|---|---|---|---|---|---|
| — | Note 109 · ch 7 | absolute-7 | Mixer: mono / stereo (`mixer.monoStereo`) | — |  |

> Official list: STEREO = 0x00, MONO = 0x7F.

#### M12 — HEADPHONES LEVEL

Physical: Headphone level knob, 14-bit (channel 7) · Feedback: none documented

| Shift | MIDI-IN | Transform | Application action | MIDI-OUT | Condition / notes |
|---|---|---|---|---|---|
| — | CC 13 (+LSB 45) · ch 7 | absolute-14 | Mixer: headphone level (`mixer.headphoneLevel`) | — |  |

#### M13 — HEADPHONES MIX

Physical: Headphone mix knob, 14-bit (channel 7) · Feedback: none documented

| Shift | MIDI-IN | Transform | Application action | MIDI-OUT | Condition / notes |
|---|---|---|---|---|---|
| — | CC 12 (+LSB 44) · ch 7 | absolute-14 | Mixer: headphone mix (`mixer.headphoneMix`) | — |  |

#### M14 — MIC LEVEL

Physical: Mic level knob, 14-bit (channel 7) · Feedback: none documented

| Shift | MIDI-IN | Transform | Application action | MIDI-OUT | Condition / notes |
|---|---|---|---|---|---|
| — | CC 5 (+LSB 37) · ch 7 | absolute-14 | Mixer: mic level (`mixer.micLevel`) | — |  |

> Requires enabling a microphone input in Audio Setup; off by default.

#### M15 — CH LEVEL METER

Physical: Channel level meter LEDs (MIDI-OUT only) · Feedback: documented MIDI-OUT

| Shift | MIDI-IN | Transform | Application action | MIDI-OUT | Condition / notes |
|---|---|---|---|---|---|
| — | CC 2 · ch 1/2/3/4 | fixed | Feedback only: channel meter (`feedback.channelMeter`) | CC 2 (deck channel (9n), range) |  |

> Output-only documented control. Values below 0x26 turn all LEDs off.

### Effect section (channel 5, SC FX knobs channel 7)

#### F1 — SOUND COLOR FX (CH 1)

Physical: Sound Color FX knob (channel 7) · Feedback: none documented

| Shift | MIDI-IN | Transform | Application action | MIDI-OUT | Condition / notes |
|---|---|---|---|---|---|
| — | CC 23 (+LSB 55) · ch 7 | absolute-14 | Sound Color FX: knob (`scfx.knob`) | — | SOUND COLOR FX (CH 1) |

#### F1 — SOUND COLOR FX (CH 2)

Physical: Sound Color FX knob (channel 7) · Feedback: none documented

| Shift | MIDI-IN | Transform | Application action | MIDI-OUT | Condition / notes |
|---|---|---|---|---|---|
| — | CC 24 (+LSB 56) · ch 7 | absolute-14 | Sound Color FX: knob (`scfx.knob`) | — | SOUND COLOR FX (CH 2) |

#### F1 — SOUND COLOR FX (CH 3)

Physical: Sound Color FX knob (channel 7) · Feedback: none documented

| Shift | MIDI-IN | Transform | Application action | MIDI-OUT | Condition / notes |
|---|---|---|---|---|---|
| — | CC 25 (+LSB 57) · ch 7 | absolute-14 | Sound Color FX: knob (`scfx.knob`) | — | SOUND COLOR FX (CH 3) |

#### F1 — SOUND COLOR FX (CH 4)

Physical: Sound Color FX knob (channel 7) · Feedback: none documented

| Shift | MIDI-IN | Transform | Application action | MIDI-OUT | Condition / notes |
|---|---|---|---|---|---|
| — | CC 26 (+LSB 58) · ch 7 | absolute-14 | Sound Color FX: knob (`scfx.knob`) | — | SOUND COLOR FX (CH 4) |

#### F2 — SOUND COLOR FX ON/OFF

Physical: Sound Color FX on/off button (channel 7) · Feedback: documented MIDI-OUT

| Shift | MIDI-IN | Transform | Application action | MIDI-OUT | Condition / notes |
|---|---|---|---|---|---|
| — | Note 0 · ch 7 | toggle | Sound Color FX: on / off (`scfx.toggle`) | Note 0 (7, 0x00/0x7F) |  |
| SHIFT | Note 8 · ch 7 | momentary | Sound Color FX: next effect (`scfx.nextType`) | Note 8 (7, 0x00/0x7F) | SHIFT: select the next Sound Color FX type |

#### F3 — BEAT ◀

Physical: Beat FX beat length left button (channel 5) · Feedback: none documented

| Shift | MIDI-IN | Transform | Application action | MIDI-OUT | Condition / notes |
|---|---|---|---|---|---|
| — | Note 74 · ch 5 | momentary | Beat FX: beat length ◀ (halve) (`beatfx.beatLeft`) | — |  |
| SHIFT | Note 102 · ch 5 | momentary | Beat FX: beat length ◀ (halve) (`beatfx.beatLeft`) | — | SHIFT: AUTO beat (reset to 1 beat / master clock) |

#### F4 — BEAT ▶

Physical: Beat FX beat length right button (channel 5) · Feedback: none documented

| Shift | MIDI-IN | Transform | Application action | MIDI-OUT | Condition / notes |
|---|---|---|---|---|---|
| — | Note 75 · ch 5 | momentary | Beat FX: beat length ▶ (double) (`beatfx.beatRight`) | — |  |
| SHIFT | Note 107 · ch 5 | momentary | Beat FX: beat length ▶ (double) (`beatfx.beatRight`) | — | SHIFT: tap tempo for the master beat clock |

#### F5 — BEAT FX SELECT

Physical: Beat FX effect selector (channel 5) · Feedback: none documented

| Shift | MIDI-IN | Transform | Application action | MIDI-OUT | Condition / notes |
|---|---|---|---|---|---|
| — | Note 32 · ch 5 | selector | Beat FX: select effect (hardware selector) (`beatfx.selectHardware`) | — | BEAT FX SELECT (DELAY) |
| — | Note 33 · ch 5 | selector | Beat FX: select effect (hardware selector) (`beatfx.selectHardware`) | — | BEAT FX SELECT (ECHO) |
| — | Note 34 · ch 5 | selector | Beat FX: select effect (hardware selector) (`beatfx.selectHardware`) | — | BEAT FX SELECT (LOW CUT ECHO) |
| — | Note 35 · ch 5 | selector | Beat FX: select effect (hardware selector) (`beatfx.selectHardware`) | — | BEAT FX SELECT (SPIRAL) |
| — | Note 36 · ch 5 | selector | Beat FX: select effect (hardware selector) (`beatfx.selectHardware`) | — | BEAT FX SELECT (HELIX) |
| — | Note 37 · ch 5 | selector | Beat FX: select effect (hardware selector) (`beatfx.selectHardware`) | — | BEAT FX SELECT (REVERB) |
| — | Note 38 · ch 5 | selector | Beat FX: select effect (hardware selector) (`beatfx.selectHardware`) | — | BEAT FX SELECT (FLANGER) |
| — | Note 39 · ch 5 | selector | Beat FX: select effect (hardware selector) (`beatfx.selectHardware`) | — | BEAT FX SELECT (PHASER) |
| — | Note 40 · ch 5 | selector | Beat FX: select effect (hardware selector) (`beatfx.selectHardware`) | — | BEAT FX SELECT (FILTER) |
| — | Note 41 · ch 5 | selector | Beat FX: select effect (hardware selector) (`beatfx.selectHardware`) | — | BEAT FX SELECT (TRANS) |
| — | Note 42 · ch 5 | selector | Beat FX: select effect (hardware selector) (`beatfx.selectHardware`) | — | BEAT FX SELECT (PITCH) |
| — | Note 43 · ch 5 | selector | Beat FX: select effect (hardware selector) (`beatfx.selectHardware`) | — | BEAT FX SELECT (ROLL) |
| — | Note 44 · ch 5 | selector | Beat FX: select effect (hardware selector) (`beatfx.selectHardware`) | — | BEAT FX SELECT (MOBIUS SAW) |
| — | Note 45 · ch 5 | selector | Beat FX: select effect (hardware selector) (`beatfx.selectHardware`) | — | BEAT FX SELECT (MOBIUS TRI) |

> The official list documents 14 selector positions as separate notes 32-45.

#### F6 — BEAT FX CH SELECT

Physical: Beat FX channel select buttons (channel 5) · Feedback: none documented

| Shift | MIDI-IN | Transform | Application action | MIDI-OUT | Condition / notes |
|---|---|---|---|---|---|
| — | Note 16 · ch 5 | momentary | Beat FX: channel select (`beatfx.route`) | — | BEAT FX CH SELECT CH 1 |
| SHIFT | Note 24 · ch 5 | momentary | Beat FX: channel select (`beatfx.route`) | — | SHIFT + BEAT FX CH SELECT CH 1 |
| — | Note 17 · ch 5 | momentary | Beat FX: channel select (`beatfx.route`) | — | BEAT FX CH SELECT CH 2 |
| SHIFT | Note 25 · ch 5 | momentary | Beat FX: channel select (`beatfx.route`) | — | SHIFT + BEAT FX CH SELECT CH 2 |
| — | Note 18 · ch 5 | momentary | Beat FX: channel select (`beatfx.route`) | — | BEAT FX CH SELECT CH 3 |
| SHIFT | Note 26 · ch 5 | momentary | Beat FX: channel select (`beatfx.route`) | — | SHIFT + BEAT FX CH SELECT CH 3 |
| — | Note 19 · ch 5 | momentary | Beat FX: channel select (`beatfx.route`) | — | BEAT FX CH SELECT CH 4 |
| SHIFT | Note 27 · ch 5 | momentary | Beat FX: channel select (`beatfx.route`) | — | SHIFT + BEAT FX CH SELECT CH 4 |
| — | Note 22 · ch 5 | momentary | Beat FX: channel select (`beatfx.route`) | — | BEAT FX CH SELECT SP (SAMPLER) |
| SHIFT | Note 30 · ch 5 | momentary | Beat FX: channel select (`beatfx.route`) | — | SHIFT + BEAT FX CH SELECT SP (SAMPLER) |
| — | Note 20 · ch 5 | momentary | Beat FX: channel select (`beatfx.route`) | — | BEAT FX CH SELECT MST (MASTER) |
| SHIFT | Note 28 · ch 5 | momentary | Beat FX: channel select (`beatfx.route`) | — | SHIFT + BEAT FX CH SELECT MST (MASTER) |

#### F7 — LEVEL/DEPTH

Physical: Beat FX level/depth knob, 14-bit (channel 5) · Feedback: none documented

| Shift | MIDI-IN | Transform | Application action | MIDI-OUT | Condition / notes |
|---|---|---|---|---|---|
| — | CC 2 (+LSB 34) · ch 5 | absolute-14 | Beat FX: level / depth (`beatfx.levelDepth`) | — |  |

#### F8 — BEAT FX ON/OFF

Physical: Beat FX on/off button (channel 5) · Feedback: documented MIDI-OUT

| Shift | MIDI-IN | Transform | Application action | MIDI-OUT | Condition / notes |
|---|---|---|---|---|---|
| — | Note 71 · ch 5 | toggle | Beat FX: on / off (`beatfx.toggle`) | Note 71 (5, 0x00/0x7F) |  |
| SHIFT | Note 67 · ch 5 | momentary | Beat FX: release (tail only) (`beatfx.releaseHold`) | Note 67 (5, 0x00/0x7F) | SHIFT: effect release — stop feeding the effect while held so the tail rings out |

#### F9 — BEAT FX Beat indicator

Physical: Beat FX beat length indicator LEDs (MIDI-OUT only) · Feedback: documented MIDI-OUT

| Shift | MIDI-IN | Transform | Application action | MIDI-OUT | Condition / notes |
|---|---|---|---|---|---|
| — | CC 100 · ch 5 | fixed | Feedback only: beat indicator (`feedback.beatIndicator`) | CC 100 (5, range) |  |

### Performance pads

#### P1 — PAD 1

Physical: Performance pad 1 (DECK 1-4, channel 8/9, 10/11, 12/13, 14/15) · Feedback: documented MIDI-OUT

Pad 1: MIDI-IN note = `mode × 16 + 0` on channels 8/10/12/14 (no SHIFT) or 9/11/13/15 (SHIFT). MIDI-OUT: note echo on the active pad channel. Pad modes: 0 Hot Cue, 1 Stems, 2 Beat Jump, 3 Sampler, 4 Keyboard, 5 Pad FX, 6 Beat Loop, 7 Key Shift.

#### P2 — PAD 2

Physical: Performance pad 2 (DECK 1-4, channel 8/9, 10/11, 12/13, 14/15) · Feedback: documented MIDI-OUT

Pad 2: MIDI-IN note = `mode × 16 + 1` on channels 8/10/12/14 (no SHIFT) or 9/11/13/15 (SHIFT). MIDI-OUT: note echo on the active pad channel. Pad modes: 0 Hot Cue, 1 Stems, 2 Beat Jump, 3 Sampler, 4 Keyboard, 5 Pad FX, 6 Beat Loop, 7 Key Shift.

#### P3 — PAD 3

Physical: Performance pad 3 (DECK 1-4, channel 8/9, 10/11, 12/13, 14/15) · Feedback: documented MIDI-OUT

Pad 3: MIDI-IN note = `mode × 16 + 2` on channels 8/10/12/14 (no SHIFT) or 9/11/13/15 (SHIFT). MIDI-OUT: note echo on the active pad channel. Pad modes: 0 Hot Cue, 1 Stems, 2 Beat Jump, 3 Sampler, 4 Keyboard, 5 Pad FX, 6 Beat Loop, 7 Key Shift.

#### P4 — PAD 4

Physical: Performance pad 4 (DECK 1-4, channel 8/9, 10/11, 12/13, 14/15) · Feedback: documented MIDI-OUT

Pad 4: MIDI-IN note = `mode × 16 + 3` on channels 8/10/12/14 (no SHIFT) or 9/11/13/15 (SHIFT). MIDI-OUT: note echo on the active pad channel. Pad modes: 0 Hot Cue, 1 Stems, 2 Beat Jump, 3 Sampler, 4 Keyboard, 5 Pad FX, 6 Beat Loop, 7 Key Shift.

#### P5 — PAD 5

Physical: Performance pad 5 (DECK 1-4, channel 8/9, 10/11, 12/13, 14/15) · Feedback: documented MIDI-OUT

Pad 5: MIDI-IN note = `mode × 16 + 4` on channels 8/10/12/14 (no SHIFT) or 9/11/13/15 (SHIFT). MIDI-OUT: note echo on the active pad channel. Pad modes: 0 Hot Cue, 1 Stems, 2 Beat Jump, 3 Sampler, 4 Keyboard, 5 Pad FX, 6 Beat Loop, 7 Key Shift.

#### P6 — PAD 6

Physical: Performance pad 6 (DECK 1-4, channel 8/9, 10/11, 12/13, 14/15) · Feedback: documented MIDI-OUT

Pad 6: MIDI-IN note = `mode × 16 + 5` on channels 8/10/12/14 (no SHIFT) or 9/11/13/15 (SHIFT). MIDI-OUT: note echo on the active pad channel. Pad modes: 0 Hot Cue, 1 Stems, 2 Beat Jump, 3 Sampler, 4 Keyboard, 5 Pad FX, 6 Beat Loop, 7 Key Shift.

#### P7 — PAD 7

Physical: Performance pad 7 (DECK 1-4, channel 8/9, 10/11, 12/13, 14/15) · Feedback: documented MIDI-OUT

Pad 7: MIDI-IN note = `mode × 16 + 6` on channels 8/10/12/14 (no SHIFT) or 9/11/13/15 (SHIFT). MIDI-OUT: note echo on the active pad channel. Pad modes: 0 Hot Cue, 1 Stems, 2 Beat Jump, 3 Sampler, 4 Keyboard, 5 Pad FX, 6 Beat Loop, 7 Key Shift.

#### P8 — PAD 8

Physical: Performance pad 8 (DECK 1-4, channel 8/9, 10/11, 12/13, 14/15) · Feedback: documented MIDI-OUT

Pad 8: MIDI-IN note = `mode × 16 + 7` on channels 8/10/12/14 (no SHIFT) or 9/11/13/15 (SHIFT). MIDI-OUT: note echo on the active pad channel. Pad modes: 0 Hot Cue, 1 Stems, 2 Beat Jump, 3 Sampler, 4 Keyboard, 5 Pad FX, 6 Beat Loop, 7 Key Shift.

#### P9 — HOT CUE MODE

Physical: Performance pad mode button (per deck) · Feedback: documented MIDI-OUT

| Shift | MIDI-IN | Transform | Application action | MIDI-OUT | Condition / notes |
|---|---|---|---|---|---|
| — | Note 27 · ch 1/2/3/4 | momentary | Pads: select pad mode (`pad.mode`) | Note 27 (deck channel (9n), 0x00/0x7F) | Hot Cue |
| SHIFT | Note 105 · ch 1/2/3/4 | momentary | Pads: select pad mode (`pad.mode`) | Note 105 (deck channel (9n), 0x00/0x7F) | Keyboard (SHIFT) |

#### P10 — STEMS MODE

Physical: Performance pad mode button (per deck) · Feedback: documented MIDI-OUT

| Shift | MIDI-IN | Transform | Application action | MIDI-OUT | Condition / notes |
|---|---|---|---|---|---|
| — | Note 30 · ch 1/2/3/4 | momentary | Pads: select pad mode (`pad.mode`) | Note 30 (deck channel (9n), 0x00/0x7F) | Stems |
| SHIFT | Note 107 · ch 1/2/3/4 | momentary | Pads: select pad mode (`pad.mode`) | Note 107 (deck channel (9n), 0x00/0x7F) | Pad FX (SHIFT) |

#### P11 — BEAT JUMP MODE

Physical: Performance pad mode button (per deck) · Feedback: documented MIDI-OUT

| Shift | MIDI-IN | Transform | Application action | MIDI-OUT | Condition / notes |
|---|---|---|---|---|---|
| — | Note 32 · ch 1/2/3/4 | momentary | Pads: select pad mode (`pad.mode`) | Note 32 (deck channel (9n), 0x00/0x7F) | Beat Jump |
| SHIFT | Note 109 · ch 1/2/3/4 | momentary | Pads: select pad mode (`pad.mode`) | Note 109 (deck channel (9n), 0x00/0x7F) | Beat Loop (SHIFT) |

#### P12 — SAMPLER MODE

Physical: Performance pad mode button (per deck) · Feedback: documented MIDI-OUT

| Shift | MIDI-IN | Transform | Application action | MIDI-OUT | Condition / notes |
|---|---|---|---|---|---|
| — | Note 34 · ch 1/2/3/4 | momentary | Pads: select pad mode (`pad.mode`) | Note 34 (deck channel (9n), 0x00/0x7F) | Sampler |
| SHIFT | Note 111 · ch 1/2/3/4 | momentary | Pads: select pad mode (`pad.mode`) | Note 111 (deck channel (9n), 0x00/0x7F) | Key Shift (SHIFT) |
| — | Note 121 · ch 1/2/3/4 | momentary | Pads: mode long press (`pad.modeLongPress`) | Note 121 (deck channel (9n), 0x00/0x7F) | Long press of SAMPLER MODE |

### MIDI-OUT only controls

| Control | Function | MIDI-OUT | Notes |
|---|---|---|---|
| M15 (CH LEVEL METER) | Channel level meter LEDs (MIDI-OUT only) | CC 2 · ch deck channel (9n) · range | 0x26-0x40 one green; 0x41-0x56 two greens; 0x57-0x64 one orange + two greens; 0x65-0x76 two oranges + two greens; 0x77-0x7F red + two oranges + two greens |
| F9 (BEAT FX Beat indicator) | Beat FX beat length indicator LEDs (MIDI-OUT only) | CC 100 · ch 5 · range | 0x03=1/4, 0x04=1/2, 0x21=3/4, 0x05=1, 0x06=2 (light 1 and 4), 0x07=4, 0x08=8, 0x09=16, 0x0A=32 |
| LOAD (LOAD (DECK 1) illumination) | Track load button LED | Note 0 · ch 16 · 0x00/0x7F | OFF=0x00, ON=0x7F |
| LOAD (LOAD (DECK 2) illumination) | Track load button LED | Note 1 · ch 16 · 0x00/0x7F | OFF=0x00, ON=0x7F |
| LOAD (LOAD (DECK 3) illumination) | Track load button LED | Note 2 · ch 16 · 0x00/0x7F | OFF=0x00, ON=0x7F |
| LOAD (LOAD (DECK 4) illumination) | Track load button LED | Note 3 · ch 16 · 0x00/0x7F | OFF=0x00, ON=0x7F |
| JOG (JOG indicator (DECK 1)) | Jog wheel ring indicator LEDs | CC 0 · ch 16 · range | hh : 0x00-0x48 |
| JOG (JOG indicator (DECK 2)) | Jog wheel ring indicator LEDs | CC 1 · ch 16 · range | hh : 0x00-0x48 |
| JOG (JOG indicator (DECK 3)) | Jog wheel ring indicator LEDs | CC 2 · ch 16 · range | hh : 0x00-0x48 |
| JOG (JOG indicator (DECK 4)) | Jog wheel ring indicator LEDs | CC 3 · ch 16 · range | hh : 0x00-0x48 |

## Custom mappings & overrides

- **Mapping editor** (Settings → Mapping Editor): inspect every variant, reassign the action, disable a variant, add extra "learned" bindings for any action, tune jog/encoder behaviour, export/import JSON and reset everything to the official profile.
- **Persistence:** overrides are stored in IndexedDB (`overrides` object store) and applied on every startup.
- **Learn mode:** press *Learn MIDI…*, then move a control on the controller. The captured note/CC is added as an extra binding; the official mapping stays intact unless you also apply a different action to the variant.
- **Disabled variants** are stored as disabled overrides, so the official profile itself stays untouched and can always be restored.

## Latency & diagnostics

- Every incoming Web MIDI message is timestamped with `performance.now()` on arrival; the mapping engine measures the time until the action event is produced (shown in the MIDI monitor and Diagnostics). This measures JavaScript processing, not USB/driver/controller latency (which a web page cannot observe).
- The MIDI monitor shows timestamp, direction, device, raw hex bytes, message type/channel/number/value, recognised hardware control and mapped action; it can be paused, filtered and exported as JSON.
