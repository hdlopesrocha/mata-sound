# Testing

Three layers of verification are used:

1. **Unit tests** (Vitest, Node) — pure logic and algorithms.
2. **Browser end-to-end tests** (`npm run test:e2e`) — the real production build in headless Chromium with real AudioWorklets, real analysis workers, generated WAV fixtures, and the simulated DDJ-GRV6 controller: `tests/e2e/smoke.mjs` (68 checks), `tests/e2e/cue-regression.mjs` (68 CUE / HOT CUE independence / Quantize / persistence regression checks), `tests/e2e/cue-edge.mjs` (59 CUE edge-case / multi-input checks) and `tests/e2e/real-user.mjs` (12 UI-only real-mouse checks under the default autoplay policy).
3. **Hardware validation** — must be performed on a physical DDJ-GRV6 (checklist below). **It has not been performed in this environment and no hardware-pass claim is made.**

## Running

```bash
npm test              # 121 unit tests, ~1-2 s
npm run test:e2e      # fixtures → build → preview → smoke (68) + cue regression (68) + cue edge (59) + real-user (12)
```

The e2e test uses `playwright-core` with a Chromium binary. Set `CHROME_PATH` to your Chromium/Chrome executable if it is not in the default location used by `tests/e2e/smoke.mjs` (`~/.cache/ms-playwright/chromium-1259/chrome-linux64/chrome`). Fixtures are generated deterministically by `tests/e2e/make-fixtures.mjs` and are not stored in the repository.

## Unit test suites (`tests/unit`)

| File | Tests | What it proves |
|---|---|---|
| `midi.spec.ts` | 19 | MIDI parsing (Note On/Off incl. velocity-0 rule, CC, PC, pitch bend, SysEx/other), official-jog offset-binary and browse two's-complement relative decoding, 14-bit combination, note naming/hex; profile fingerprints (messages, channels, LSB pairs, pad note encoding, shift channels, SC FX knob indices, Groove mapping); mapping engine across transport, SHIFT combos, 14-bit MSB/LSB pairing, jog deltas, pad mode+shift decoding, mode buttons and long-press, DECK side switching incl. velocity-disambiguated note 60, Groove, effects, browse, tilt/press/rotate, overrides/disable/learn/reset, monitor description. |
| `profile-coverage.spec.ts` | 7 | Compares the generated profile against `tests/fixtures/official-midi-messages.json` (300 MIDI-IN messages parsed from the official PDF): **all present, none invented except the flagged tilt-right alias**; feedback only where the official MIDI-OUT column is not “–”; metadata complete on every variant; quirk checks; recorded-style 37-message raw session fixture (`tests/fixtures/grv6-session.midilog.json`) mapped end-to-end through the mapping engine. |
| `midi-device.spec.ts` | 9 | `WebMidiService` with a mocked `MIDIAccess`: unsupported browser, permission denial, multiple inputs/outputs with GRV6 detection, incoming event forwarding with device identity, disconnect → reconnect (re-open) → unplug (handler detached) → replug (new port attached), output selection preference/explicit/fallback/send failure, no-output case, dispose; `SimulatedGrv6Device` connect gating, byte encoding, capture buffer bound. |
| `beatgrid.spec.ts` | 15 | Beat/bar maths, grid quantize, sync pitch (128 → 124 = −3.125 %), effective BPM incl. trim, phase error wrapping, phase-align offset, loop halve/double clamps, auto-loop bounds (snap + end clamp), roll bounds, beat jump incl. loop wrap, Camelot conversions/compatibility/semitone distance, key estimation from a chroma vector, dB/gain, EQ/fader curves, soft clip. |
| `analysis.spec.ts` | 11 | FFT peak detection; waveform peaks from real synthetic audio (band separation, overview aggregation); BPM detection on 100/120/128/140/174 BPM synthetic click tracks with hats/kicks (+ phase error < 35 ms, silence fallback); key detection on C major and A minor triads; silence handling. |
| `playback-cue.spec.ts` | 31 | Pure transport/CUE/HOT CUE state machine (`src/audio/decks/playback-state.ts`): paused CUE sets & saves the current position (with snap callback for Quantize ON) and previews while held, release pauses at the new cue; paused CUE at the main cue previews without rewrite; CUE during playback pauses and returns to the main cue (incl. after a hot cue jump); PLAY while holding continues from the current position and later release is a no-op; Pause during preview cancels hold; ended CUE previews the saved cue; **after a hot cue trigger, paused CUE on/near the hot cue returns to the original main cue without overwriting it; paused CUE away from the hot cue still sets a new main cue**; creating an empty hot cue leaves classic paused-CUE placement intact; SET CUE / back-to-start / explicit seek clear `fromHotCue`; Play/Pause/Play resume; end-of-track restart; empty hot pad save; assigned pad jumps & plays (playing/paused/stopped/ended) with rapid repeated triggers; hot cue during CUE preview; SLIP-mode hot cue + CUE during slip; explicit CUE↔HOT CUE independence loop over all 8 pads; loop independence; seeks; hold flags. |
| `cue-hotcue.spec.ts` | 9 | Quantize placement/trigger targets (`src/audio/decks/cue-targets.ts`): Quantize ON snaps main/hot cue placement and hot-cue triggering to the nearest beat-grid line; Quantize OFF keeps exact positions; no grid/invalid BPM stays exact; bounds clamping; sub-beat divisions; stored cues are not modified by quantized triggering. Also asserts 8 unique hot cue colours and A–H labels (`HOT_CUE_COLORS`, `HOT_CUE_LABELS`). |
| `serialization.spec.ts` | 5 | IndexedDB analysis persistence: `clonePlain` preserves `Uint8Array` waveform/overview peaks while deep-cloning tracks; legacy numeric-key objects (from older JSON.stringify storage) are revived back to `Uint8Array` by `reviveBytes`; arrays/Dates/primitives handled; invalid shapes rejected. |
| `mixer-recording.spec.ts` | 15 | Crossfader curves (constant-power, linear, sharp, reverse, assign), level mapping bounds, headphone blend incl. master cue, meter peak/RMS, hardware meter buckets, official beat indicator codes, output-support detection, WAV RIFF header/data/empty/clamping, smart playlist rules with AND/OR, mapping-variant validation. |

## Browser end-to-end test (`tests/e2e/smoke.mjs`)

The smoke test drives the real application through `window.__mata` (`dj`, `midi`, `leds`) and through DOM interactions. It currently performs **68 checks**, including:

- Boot: AudioContext running, four decks, cross-origin isolation.
- Simulated DDJ-GRV6 connects through the MIDI layer.
- Import of four generated WAV fixtures (128/124/140/100 BPM; C major, A minor, F major, D minor chords + kick/bass/hats/claps): **analysis in Web Workers** produces BPM within ±1, correct keys/Camelot, real 3-band waveform peaks and overview.
- Load to deck A (PCM → worklet), start playback with the **simulated hardware PLAY message**; verify interpolated position advances and master/channel meters show real audio.
- Deck B load + playback + **hardware BEAT SYNC**: sync flag/leader, pitch matching the leader BPM, phase error < 0.15 beat after 1.8 s, sync-off clears the trim.
- Deck C/D load and simultaneous four-deck playback; master output carries the mix.
- **Hardware Hot Cue** (set, jump, SHIFT clear), **loops** (4-beat auto loop, double/halve via SHIFT+CUE/LOOP CALL, playback stays inside loop, RELOOP/EXIT), **Beat Jump** mode + pad.
- **Jog wheel**: touch + rotation scratches (position moves while transport holds), release resumes, SHIFT+platter fast search.
- **Mixer CCs**: EQ HI 14-bit, TRIM, channel fader (post-fader meter drops to zero), crossfader, master/booth/headphone levels, CH CUE, split-cue headphone routing carries real audio on the cue bus.
- **Beat FX**: hardware selector (Reverb), ON/OFF, LEVEL/DEPTH, BEAT ▶ step with sync time + indicator code, CH SELECT MST, SHIFT ON/OFF release hold, processed audio still flowing, switch off.
- **Sound Color FX**: SC knob 14-bit, SHIFT+F2 type cycle, F2 global bypass.
- **Groove Circuit**: GAIN knob, DRUM SWAP (bank A), SHIFT bank B without touching drums, SHIFT+CAPTURE length, DRUM ROLL / SHIFT = DRUM TRANS held states, DRUM RELEASE echo/reverb hold, CAPTURE grab + stop; audio healthy afterwards.
- **Pads**: sampler slot load/trigger/release, Pad FX momentary real effect, Beat Loop pad, Key Shift pad + KEY SYNC reset, KEY SYNC relative-key resolution.
- **Recording**: start → pause → resume → stop → WAV header (RIFF/WAVE, 2 ch, 16-bit, 48 kHz), non-silent PCM, duration ≈ record + resume excluding the paused interval, export filename/state.
- **Audio engine restart** at 44.1 kHz: decks reload from local assets with positions preserved and playback resumed; audio flows again.
- **Settings UI**: mapping editor rows, MIDI monitor rows (in + out), **hardware test mode** simulated sequence 28/28 recognised, diagnostics page.
- CUE hardware message pauses playback and returns the deck to its main cue point; AudioContext still running; **zero console/page errors**.

### Cue / Hot Cue / Quantize regression suite (`tests/e2e/cue-regression.mjs`, 68 checks)

Runs on a fresh page with the generated fixtures and verifies actual audio positions over time (not just store flags), DOM state, canvas pixels, simulated DDJ-GRV6 messages, IndexedDB persistence across a full page reload and real audio output:

- **Paused CUE sets the main cue**: holding CUE at an off-grid position while paused sets & saves the position as the main cue (snapped with Quantize ON, deck + track record) and previews from it; the preview advances; release pauses at the new main cue; Play starts from the main cue and advances; real audio meter > 0 and AudioContext running; Play/Pause button icon states.
- **Pause / Play**: Pause stops at the current position (Play icon shown); Play resumes from the paused position, not from the cue, and advances.
- **CUE during playback**: pauses playback and returns to the main cue; releasing keeps the deck paused at the main cue; Play starts from the main cue again; no loop flags.
- **PLAY while holding CUE**: holding CUE at the main cue previews without modifying it; clicking Play while CUE is held continues normal playback from the current position (no pause/rewind, Pause icon); releasing CUE afterwards does nothing and playback keeps advancing.
- **Main cue placement / Quantize**: paused CUE with Quantize ON moves the main cue to the grid-snapped position, previews and release pauses there (track record updated); Quantize OFF paused CUE stores the exact position and pauses exactly there; SET CUE with Quantize ON snaps without starting playback; Shift+C with Quantize OFF is exact; SET CUE while playing moves the main cue (grid-aligned) without interrupting playback or touching loops/hot cues.
- **HOT CUES A–H**: deck pads + Pads panel labelled A–H; empty pads save the current position (snapped with Quantize ON) without changing transport; creating hot cues never changes the main cue (deck + track record); each cue has its own colour and label (DOM reflects filled state, colour and accessible label); empty pad pressed while playing saves a grid-aligned cue without interrupting playback or changing the main cue; assigned pad while playing jumps instantly to its cue and keeps playing with audio still rendering and main cue/all hot cues unchanged; 32 rapid hardware pad presses stay stable/playing with pitch, BPM, loop and main cue untouched; assigned pad while paused jumps to the cue and starts playback; hardware SHIFT+pad, UI SHIFT-click and right-click delete cues (main cue and other hot cues untouched); re-saving a deleted cue at a grid position works.
- **Quantize OFF / ON exactness + triggering**: empty pad with Quantize OFF stores the exact position and triggering uses the exact target (main cue untouched); an off-grid cue triggered with Quantize ON jumps to the beat-grid snapped target while its stored position and the main cue stay untouched.
- **Waveform / overview markers**: canvas pixel inspection confirms every visible hot cue is drawn with its individual colour on the scrolling waveform, the main CUE badge/marker is drawn, and all 8 hot cues plus the main cue appear on the full-width overview strip. The overview strip spans the deck width and click-to-seek works from 20 % to 80 % of the track (regression: it previously collapsed to a 24 px sliver).
- **CUE ↔ HOT CUE independence**: changing the main cue with SET CUE and with Shift+C (Quantize OFF, exact) leaves all 8 hot cues identical; triggering a hot cue during playback jumps there without touching the main cue; pressing main CUE afterwards pauses and returns to the original main cue, release leaves it paused there. **Classic conflict scenario**: trigger a hot cue from paused, pause at the hot cue, press main CUE while paused → returns to the original main cue and pauses there without overwriting it. For **every** hot cue A–H: triggering from paused starts playback at that hot cue; pressing main CUE always returns playback to the original main cue and pauses there; all 8 hot cues remain identical throughout.
- **Independent decks + Beat Sync**: deck B hot cue does not affect deck A or either main cue; deck B synced to deck A; synced Pause → Play resumes from the paused position (not the cue); CUE pauses playback and returns to the saved cue; Play after CUE starts within one sync-aligned beat and advances while BPM match and phase error stay locked.
- **Persistence**: main cue + all 8 hot cues are saved on the track record; unloading and reloading the track restores positions/colours/labels and parks at the main cue; a full page reload restores both main cue and all 8 hot cues from IndexedDB; loading the track after the full page reload confirms waveform analysis peaks are intact (`Uint8Array`), the waveform renders (bright-pixel check), all 8 pads + cue are restored and the deck parks at the main cue (regression: JSON storage previously destroyed typed-array peaks).
- Zero console/page errors.

### CUE edge-case / multi-input suite (`tests/e2e/cue-edge.mjs`, 59 checks)

Exercises every input path and interaction around the cue system on the production build:

- **Keyboard controls**: `Space` play/pause; `C` hold sets & saves the main cue (grid-aligned) and previews, release pauses there; `Shift+C` while playing moves the main cue without stopping; `Digit1/2/3` create hot cues A/B/C while paused without touching the main cue; `Shift+Digit2` deletes only B (recreate works); `Digit1` triggers hot cue A from paused; `KeyC` during playback returns to the original main cue paused; `KeyQ` toggles Quantize; holding `C` + `Space` latches playback from the current position and releasing `C` is a no-op; pressing a hot cue during a `C` hold preview jumps there and latches.
- **DOM / mouse / keyboard activation fallbacks**: programmatic `element.click()` on CUE while paused sets/saves the main cue and parks there; `element.click()` on empty pad D creates a hot cue, assigned pad D while playing jumps & keeps playing; keyboard Enter on the focused CUE button while paused away from any hot cue sets a new main cue even after hot-cue usage (hot cues unchanged); mousedown/mouseup-only CUE preview/release; mousedown/mouseup-only empty pad F creation; programmatic Shift+click deletes F only.
- **Simulated DDJ-GRV6 hardware messages only**: CUE down while paused sets/saves main cue + previews, note-off pauses at it; PLAY then CUE returns paused to main cue; PLAY while holding CUE latches (CUE note-off no-op); pad E creation, trigger from paused, hardware CUE return, hardware SHIFT+pad deletion; hardware QUANTIZE toggle; deck B hardware pad A + PLAY + CUE (deck A untouched); hardware SHIFT+CUE back-to-start pauses at 0 and sets main cue 0 without touching hot cues.
- **Performance Pads panel**: empty pad F click saves a hot cue without changing the main cue; assigned pad while playing jumps & keeps playing; Shift-click deletes F (main cue + other cues unchanged).
- **Pointer capture / drag**: holding CUE with a real mouse and dragging off the button keeps previewing; releasing outside still ends the preview and pauses at the main cue.
- **Loops + CUE/HOT CUE**: 4-beat loop activation keeps working across hot-cue jumps and CUE returns; main cue + hot cues untouched; loop deactivation lets playback run past the old loop end; degenerate 2-sample loop is rejected by the worklet and playback advances.
- **SLIP mode hot cue**: real mouse hold/release performs a momentary slip jump and returns to the virtual playhead while playing; CUE during playback returns to the main cue paused and clears slip state.
- **Seek while playing**: waveform click and overview click move the playhead while keeping playback running and leave main cue/hot cues untouched.
- **End of track**: reaches `ended`; CUE previews from main cue and release pauses there (end position never overwrites); Play restarts from main cue; hot cue from ended starts playback at the hot cue.
- **Track switching**: loading track B on deck A shows track B's own persistent state (B's hot cue from deck B, not A's); loading track A back restores its main cue + hot cues and parks at main cue; per-track records preserved.
- **Engine restart at 44.1 kHz**: after restart deck A reloads with main cue + hot cues restored, waveform analysis typed arrays intact and rendering, playhead preserved at the cue (previously reset to 0 for paused/stopped decks); CUE/hot cues still work.
- **Stress**: 18 rapid hot-cue → (every third: Pause at hot cue) → CUE cycles all settle paused at the original main cue with hot cues unchanged.
- Zero console/page errors.

### Real-user UI flow (`tests/e2e/real-user.mjs`, 12 checks)

Drives the app only through real mouse clicks/keyboard on the visible UI (no internal API calls for transport, seek or cue creation) with the browser's **default autoplay policy** (audio starts suspended until the first real click), then reloads the page:

- Click anywhere → AudioContext running.
- Import WAV via the file input, load with the library Load button.
- Play → Pause → click CUE: sets and saves the main cue at the paused position (grid-aligned) and parks there.
- Click the overview strip at 25 % / 60 % → seeks to those positions; click empty hot cue pads A/B → saved without moving the main cue; overview strip is wide (>150 px).
- Play → CUE returns to the main cue; play from the main cue and click empty pad C while playing → cue saved without stopping playback and main cue untouched.
- Trigger hot cue A while playing → jumps and keeps playing; main cue unchanged.
- Main CUE during playback → back to original main cue paused.
- Trigger hot cue B from paused, pause at it, click main CUE while paused → back to original main cue without overwriting it.
- Waveform click-to-seek works.
- Full page reload + UI load → waveform/overview render (typed peaks intact, bright-pixel checks), main cue + all saved hot cues restored, parked at main cue; Play → CUE still returns paused to the main cue.
- Zero console/page errors.

Full root-cause analysis and state-transition table: [TECHNICAL_REPORT.md](TECHNICAL_REPORT.md).

Screenshots from the run are written to `/tmp/opencode/shots` (or `$SHOT_DIR`).

## What is *not* covered by automation

- Physical MIDI transport/timing, controller firmware quirks and actual LED colours/visibility.
- Analog output quality, real acoustic latency, Bluetooth/USB audio driver behaviour.
- Multi-hour stability / memory growth under continuous load.
- Real music library files (tested only with synthetic tracks).
- Browsers other than the tested Chromium build (Firefox/Safari lack Web MIDI).

## Hardware validation checklist (real DDJ-GRV6)

1. Open the app in Chromium (Chrome/Edge/Opera/Brave) over `http://localhost` or HTTPS, connect and power the controller, allow MIDI access. Confirm the top bar shows **DDJ-GRV6 CONNECTED** (input and output) — not “SIMULATED”.
2. Open **Settings → MIDI Monitor** and verify incoming raw bytes for PLAY, CUE, jog touch/rotation, faders and knobs (14-bit MSB+LSB pairs), pads, Shift variants.
3. Open **Settings → Hardware Test** and perform all 28 steps on the physical unit without enabling “Count simulated messages”. All steps should turn green; report any step that stays amber/red (expected message mismatch).
4. Verify **jog feel** (touch = scratch in vinyl mode, wheel side = bend, SHIFT+platter = search) and adjust *Scratch seconds per turn* / *Jog ticks per turn* in the Mapping Editor if one platter turn does not move the track ≈ 1.8 s.
5. Test **DECK 1/2/3/4** switching on both sides (traktor-style messages 114 / 60) and confirm the UI focused deck and hardware channel switch together.
6. Test **Groove Circuit** controls: GAIN, DRUM SWAP 1–4 and SHIFT bank/mode, DRUM ROLL 1–4 and SHIFT trans, DRUM RELEASE (both tilt directions and SHIFT), CAPTURE and SHIFT length.
7. Test **pad modes** P9–P12 with and without SHIFT and check pad LEDs; verify hot cues A–H: empty pad saves, assigned pad jumps & plays, SHIFT+pad deletes, pad LEDs mirror filled cues; saved loops (SHIFT+Beat Loop pads) and sampler hold.
7b. Test the **CUE / HOT CUE / Quantize** flow on hardware: pause mid-track and press-hold CUE (sets & saves the main cue there + previews, release pauses at the cue); press PLAY while holding CUE (playback continues, release does nothing); while playing press CUE (pauses and returns to main cue); trigger hot cues A–H and confirm none changes the main cue; after a hot cue, pause at the hot cue and press CUE → must return to the original main cue without overwriting it; toggle QUANTIZE and confirm placement/triggering snap; SHIFT+pad deletes a hot cue without affecting the main cue or other hot cues; use SET CUE / Shift+C and confirm hot cues stay; unload/reload the track and confirm the main cue + hot cues + waveform are restored.
8. Test **Beat FX** selector positions 1–14, CH SELECT 1–4/SP/MST, LEVEL/DEPTH, ON/OFF and SHIFT release, BEAT ◀ ▶ (+SHIFT AUTO/TAP), beat indicator LEDs.
9. Test **Sound Color FX** F1 knobs 1–4, F2 and SHIFT+F2, and confirm LED echo.
10. Verify **MIDI-OUT** targets: PLAY/CUE/SYNC etc. LED echoes, channel level meters, LOAD LEDs and jog ring indicators. Confirm controls without documented feedback (RELOOP/EXIT, CUE/LOOP CALL, DRUM RELEASE, knobs) behave as expected with no LED.
11. Record any discrepancy in the mapping editor (reassign/learn) and in the issue notes; update `docs/FEATURES.md`.
