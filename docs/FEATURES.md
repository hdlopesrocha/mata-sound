# Feature status — implemented, partial, planned

This matrix is deliberately conservative. “Implemented” means the feature does real work, is wired to the UI **and** (where applicable) to the official MIDI mapping, and is exercised by automated tests or the browser end-to-end test. “Partial” and “planned” items list exactly what is missing.

**Validation status at a glance**

- Unit tests: **121 passed** (`npm test`) — MIDI parser/mapping/profile coverage/device lifecycle, beat-grid/sync maths, analysis algorithms, mixer-math/WAV/smart playlists, the pure deck transport/CUE state machine (31 tests), quantize/cue-target/hot-cue identity tests (9 tests) and IndexedDB analysis clone/revive tests (5 tests).
- Real-browser end-to-end tests: **207 checks passed** (`npm run test:e2e`: `smoke.mjs` 68 checks + `cue-regression.mjs` 68 CUE/HOT CUE/Quantize independence checks + `cue-edge.mjs` 59 edge-case/multi-input checks (keyboard, simulated hardware MIDI, Performance Pads, DOM click/mouse/keyboard activation, pointer capture, loops, SLIP, end-of-track, track switching, engine restart, stress) + `real-user.mjs` 12 UI-only checks with real mouse clicks and default autoplay policy; Chromium via Playwright, real production build, real AudioWorklets, generated WAV fixtures, simulated DDJ-GRV6 MIDI messages).
- **Physical DDJ-GRV6 hardware validation: NOT performed** in this environment. The mapping comes from AlphaTheta's official MIDI message list and is verified against raw MIDI fixtures plus the simulator. A hardware test mode with a 28-step checklist is built into Settings → Hardware Test so the real controller can be validated quickly.

## 1. Decks & transport

| Feature | Status | Notes |
|---|---|---|
| Four independent decks (A–D) | Implemented | Four `deck-processor` AudioWorklets, independent transport, pitch, loops, hot cues, sync, Groove, Pad FX; tested with 4 simultaneous playback in e2e. |
| Play / Pause, main CUE, explicit SET CUE | Implemented | Pure transport/CUE state machine (`src/audio/decks/playback-state.ts`, `docs/TECHNICAL_REPORT.md`). The **main CUE** is the DJ-selected playback starting point, stored on its own variable (`deck.cuePoint` / `track.cuePoint`). **While paused/stopped**, pressing & holding CUE sets & saves the current position as the main cue (grid-snapped when Quantize is ON, exact when OFF) and previews from it while held; release pauses at the main cue. **During playback**, CUE immediately pauses playback and returns to the main cue (release afterwards does nothing). **After a Hot Cue has been triggered**: during playback CUE returns to the original main cue paused; if the deck was paused on that hot cue, CUE returns to/previews the original main cue without overwriting it; a paused CUE anywhere else still sets & saves a new main cue there (explicit seeks also reset the hot-cue reference context). **PLAY while holding CUE** continues normal playback from the current position. **SET CUE** / **Shift+C** manually set the main cue (quantized per Quantize) without changing playback. CUE and hot-cue pads respond to pointer events, mouse-only events, click()/keyboard Enter activation and (pads) SHIFT/right-click. Pause → Play resumes from the paused position; end-of-track Play restarts from the main cue. Cue and loop states are independent; worklet rejects degenerate loops (< 64 samples). Hardware D1/D2 + SHIFT variants (censor, back-to-start). |
| HOT CUES A–H (8 colour-coded pads) | Implemented | Eight independent hot cues per deck labelled **A–H** with distinct colours (`HOT_CUE_COLORS` / `HOT_CUE_LABELS`) and their own position variables, shown on the deck pads, Pads panel, scrolling waveform (A–H badges + lines) and overview strip. Empty pad press saves the current position (quantized per Quantize setting) without changing transport; assigned pad press jumps instantly and starts playback (paused/stopped) or keeps playing (playing) — with Quantize ON the trigger target snaps to the beat grid; SLIP mode does a momentary slip jump. **SHIFT + pad** (hardware or UI) / right-click deletes the cue. All cues are saved on the track record (`track.hotCues`) and restored when the track is loaded again (verified across a full page reload). Pads operate independently per deck and are completely independent from the main CUE: creating, triggering, modifying or deleting a hot cue never moves/resets the main cue; setting/changing the main cue never touches any hot cue; after any hot cue trigger, main CUE always returns playback to the original main cue and pauses there (without overwriting it). Triggering a hot cue marks the transport so the next CUE press honours the original main cue. |
| Pitch fader ±6/10/16/25/50 % | Implemented | 14-bit CC0/32 (SHIFT CC5/37 treated as tempo); double-click reset; range cycle via MASTER TEMPO + SHIFT. |
| Key Lock (Master Tempo) | Implemented | WSOLA time-stretch in the deck worklet; first-order real-time implementation, not a studio-grade time-stretcher (some artefacts possible on extreme pitch shifts). |
| Key Shift pads / Keyboard pads | Implemented | Momentary (Keyboard) and permanent (Key Shift) semitone shifts; with Key Lock on, tempo stays constant. |
| Key Sync / Key Reset | Implemented | Uses Camelot-compatible `semitoneDistance` (relative major/minor = 0 shift). |
| Beat Sync + phase alignment + PLL | Implemented | Pitch lock, phase seek on start, continuous trim correction; e2e verifies BPM match and phase < 0.15 beat. |
| Sync master selection | Implemented | SHIFT + BEAT SYNC (hardware) or toggle in UI (sync-leader badge). |
| Manual beatmatching without Sync | Implemented | Pitch fader, pitch bend (jog), tempo display; sync never required. |
| Real-time waveforms + overview | Implemented | Canvas 2D, RGB multi-band from decoded audio peaks, beat grid, playhead, cue/loop/hot-cue markers, click-to-seek, wheel zoom, zoom via SHIFT+rotary. |
| Track duration / remaining / bar·beat / load time | Implemented | 15 Hz UI refresh + rAF waveform. |
| Tempo tap (grid) | Implemented | SHIFT + QUANTIZE on hardware; updates grid BPM + anchors at playhead, persisted. |

## 2. Mixer & monitoring

| Feature | Status | Notes |
|---|---|---|
| 4-channel mixer with gain, 3-band EQ, filter, fader, cue, meters, clip indicator | Implemented | Web Audio `BiquadFilterNode`s for EQ (lowshelf 220 Hz / peaking 1.2 kHz / highshelf 7.5 kHz) and channel filter (resonant HPF/LPF); post-fader analysers with hold + clip state; hardware CH CUE and level meter feedback. |
| Crossfader with curves, reverse, channel assign A/B/THRU | Implemented | Smooth (constant power), Linear, Sharp cut; tested in unit tests. |
| Master section: master level, VU, limiter with clip protection, booth level, headphone level/mix, master cue, mono/stereo | Implemented | Limiter = instant-attack peak limiter before master/booth/headphone master blend/recording tap; gain-reduction telemetry; mono switch (hardware M11). |
| PFL/Cue + independent headphone monitoring | **Partial (browser-limited)** | Fully implemented routing: separate device via media-element bridge (`HTMLMediaElement.setSinkId`), split-cue (L master / R cue, mono) on any stereo output, or off. AudioContext-level separation works only where the browser exposes `setSinkId` (Chromium desktop). The media-element bridge adds a small fixed latency. Not validated on every OS/audio driver. |
| Booth output | **Partial** | Independent booth level + third-device stream routing where supported; without a configured device booth is silent (documented). |
| Audio Setup wizard (devices, sample rate, latency hint, routing, tests, latency diagnostics) | Implemented | Restart engine with new sample rate/latency hint reloads decks; test tones (L/R/C/cue); device refresh; support flags. Buffer size itself is not configurable in Web Audio (documented). |
| Microphone input | Implemented (opt-in) | Off by default; enabling requests `getUserMedia` and routes through MIC LEVEL knob to the master (pre-limiter) and thus recording. |

## 3. Groove Circuit

| Feature | Status | Notes |
|---|---|---|
| Permanently visible panel with Drums, Bass, Melody, Vocals | Implemented | Lives between the deck row and the bottom panels in both layouts. |
| Per-layer enable, volume, effect selection, parameter, wet/dry, beat sync, reset, activity, deck target | Implemented | Effects: filter sweep, trance gate, trans chop, beat echo, beat roll. Real per-layer DSP in `groove-processor`. |
| Hardware mapping (GAIN, DRUM SWAP 1–4, SHIFT bank/mode, DRUM ROLL 1–4, SHIFT trans, DRUM RELEASE, SHIFT reverb, CAPTURE, SHIFT capture length) | Implemented | Official notes; LED feedback for swaps/roll/capture; DRUM RELEASE has no documented LED. |
| Drum removal / layer manipulation | Implemented (heuristic) | **Spectral DSP mode** — complementary band/centre heuristic split. **Not AI stem separation**; labelled as such in the UI and docs. |
| True AI source separation into vocals/drums/bass/other (ONNX Runtime Web etc.) | **Planned / not implemented** | No model is bundled. The deck worklet outputs a single stereo bus; an extension interface is documented in `src/audio/stems/separation-provider.ts`. See `docs/GROOVE_CIRCUIT.md`. |
| CAPTURE looper grab | Implemented | Grabs the last N bars (1/2/4/8, capped at 8 s) of the deck's post-Groove output from a rolling history buffer and loops it in place; press again to return to live playback. |

## 4. Effects

| Feature | Status | Notes |
|---|---|---|
| Beat FX with 19 real DSP effects | Implemented | All run in `fx-processor.js`; 14 selectable from the hardware selector, 5 software-only (clearly marked). |
| Beat selector, wet/dry, depth, time, feedback, Level/Depth, routing CH1–4/SP/MST, ON/OFF, release-hold, tap tempo, beat indicator feedback | Implemented | Tempo-synced from the master clock; routing verified in e2e with real audio. |
| Pad FX | Implemented | 8 momentary presets per deck, real processing, hardware pads in Pad FX mode. |
| Sound Color FX (Filter, Dub Echo, Noise, Sweep, Crush, Pitch, Space) per channel | Implemented | Bipolar Color knobs on mixer strips, per-channel type cycling, global F2 bypass + SHIFT+F2 cycle, tempo-synced dub echo/space. |
| Effect parameter automation / external plugin models | Not planned | Effects are original DSP, not emulations of proprietary algorithms. |

## 5. Performance pads, jog & loops

| Feature | Status | Notes |
|---|---|---|
| Hot Cue, Stems, Beat Jump, Sampler, Keyboard, Pad FX, Beat Loop, Key Shift (+ labelled Saved Loop slots via SHIFT+Beat Loop) | Implemented | Hardware P9–P12 (+SHIFT) select modes; pad notes encode mode; pad LED feedback and mode-button LEDs documented. |
| Sampler (8 slots, hold-to-play, velocity) | Implemented | Load from library with “next free slot” / row button; slots cleared on engine restart (documented). |
| Saved Loops | Implemented | Saved loop memory (D12 + SHIFT recall) and 8 saved-loop slots via SHIFT + Beat Loop pads. |
| Jog wheels: scratch, bend, search, touch detection, vinyl mode, slip, censor | Implemented | Relative CC decoding, 720 ticks/turn @1.8 s defaults; high-resolution rotation (no touch-strip velocity on this hardware). |
| Auto Loop 1/32–64 beats, manual loop in/out, reloop/exit, halve/double, loop roll/slip loop | Implemented | Beat-synchronised using effective BPM; jog loop-out adjust via SHIFT+OUT. |
| Slip mode | Implemented | Scratch, censor, slip hot-cues, slip loop roll and slip beat-jump (returns after the jump duration). |
| Quantize | Implemented | Toggle any time (UI QUANT / hardware QUANTIZE / Q). When ON: aligns main CUE and HOT CUE placement to the nearest beat-grid line and synchronizes HOT CUE triggering with the beat grid; when OFF: cue points are placed and triggered at their exact positions. Also applied to loop in/out, auto loops and beat jumps. Main cue placement via paused CUE, SET CUE and Shift+C is quantized; hot cues use the same rule. |

## 6. Library, analysis, recording

| Feature | Status | Notes |
|---|---|---|
| Local import (files, folders, drag-drop), search, sort, playlists, smart playlists, favourites, history, Discover | Implemented | IndexedDB metadata + OPFS assets (IDB fallback); no server upload. |
| Track analysis: BPM, key, duration, waveform, beat grid, peaks | Implemented | Web Workers; results cached in IndexedDB; manual grid corrections persisted. Algorithm quality: verified on synthetic fixtures (BPM within ±0.5, correct keys); real-world tracks may need manual BPM half/double or grid nudges (tools provided). |
| Supported formats | Implemented (browser decode) | WAV verified in e2e; MP3/FLAC/AAC/OGG depend on the browser's decoder. |
| Headphone preview (PREVIEW) | Implemented | Routed to cue bus only; e2e verifies cue bus routing via split mode. |
| Recording: start/pause/resume/stop, duration, WAV export, captures master | Implemented | Real master capture verified in e2e (non-silent WAV, pause/resume duration check). 16-bit stereo WAV at the engine sample rate. |
| Safe recording buffers | Implemented | 0.5 s PCM chunks transferred from the audio thread; no blocking in `process()`. Long recordings are held in memory as 16-bit chunks (OPFS spooling for multi-hour sets is not implemented). |
| AI stems / stem packs | Planned | See Groove Circuit. |

## 7. Web MIDI & hardware integration

| Feature | Status | Notes |
|---|---|---|
| Device discovery, connect/disconnect/reconnect, multiple devices, permission denial | Implemented | `WebMidiService`; unit-tested with mocked `MIDIAccess`; graceful wizard and status chips. |
| Official DDJ-GRV6 mapping database | Implemented | 87 controls / 316 variants generated from the official PDF; coverage test proves all 300 MIDI-IN messages are present and only one flagged alias is extra. |
| Note On/Off, CC, 14-bit CC pairs, relative encoders, long press | Implemented | Also Pitch Bend / Program Change parsing (not used by the GRV6 profile). |
| Shift combinations | Implemented | Per-deck SHIFT state; pads via SHIFT channels; global "any SHIFT" for FX/browse. |
| LED feedback (bidirectional) | **Partial (documented limits)** | Only controls with documented MIDI-OUT are driven (button/pad LED echoes, channel meter CC2, beat indicator CC100, LOAD `9F`, jog ring `BF`). Controls marked “–” in the official list (RELOOP, CUE/LOOP CALL, SHIFT, DRUM RELEASE, knobs…) cannot be lit from software; app state stays correct. |
| Mapping editor (view, learn, reassign, disable, reset, export/import, sensitivity/jog/fader behaviour) | Implemented | Overrides persisted in IndexedDB. |
| MIDI monitor (timestamp, type, channel, number, value, raw hex, control, action, filtering, export) | Implemented | Also logs MIDI-OUT feedback; export JSON. |
| Hardware test mode | Implemented | 28-step checklist against the official messages + clearly-labelled simulated sequence. |
| Fader-start MIDI messages, crossfader/channel-fader start | **Recognised, not implemented** | Logged as `ignored.faderStart`; no playback automation. |
| Physical hardware validation | **Outstanding** | Required on real DDJ-GRV6; see `docs/TESTING.md`. |

## 8. Real-time & quality

| Requirement | Status |
|---|---|
| AudioWorklet for latency-sensitive DSP | Implemented (deck, groove, fx, limiter, recorder) |
| No heavy processing in the Vue render cycle | Implemented (plain telemetry, rAF canvases, throttled store writes) |
| Avoid allocations in audio hot loops | Implemented for normal playback paths (buffers lazily allocated in message handlers / effect setup) |
| Track decoding/caching | Implemented (AudioBuffer → transferred Float32 PCM per deck; analysis cached in IndexedDB) |
| Handle device disconnection, browser suspension | Implemented (MIDI statechange; resume banner; context state events) |
| Diagnostics (render load, underruns where observable, latency, MIDI delay, load time) | Implemented (AudioRenderCapacity where available; honest “n/a” otherwise) |
| Extended playback stability test (hours) | **Not performed** — short automated sessions only. Recommended before live use. |
| Cross-browser validation | Chromium verified by e2e; Firefox/Safari are not supported for Web MIDI and have not been validated (documented). |

## 9. Known deviations & deliberate design choices

- **Groove Circuit is heuristic DSP**, not AI stems. The UI badge reads “SPECTRAL DSP · HEURISTIC — NOT AI STEMS”.
- **Smart Rotary tilt-right alias** note `0x3E` is mapped in addition to the official `0x2E`, flagged as not being in the official PDF.
- **DRUM RELEASE** direction cannot be distinguished (both tilts send note 36); SHIFT variants (38/39) are both treated as the reverb release mode.
- **SHIFT variants of BEAT FX CH SELECT** map to the same routing targets as the unshifted buttons.
- **Hardware Shift + DRUM SWAP** semantics follow the openDJ FLX-family convention: SWAP 1 = Bank A, 2 = Bank B, 3 = Single, 4 = Multi.
- **Beat FX divisions** 1/16 has no documented indicator code; the last valid indicator code remains displayed on hardware while the software selection is 1/16.
- **MEMORY button** is used for Saved Loop store / recall; **Discover** shows related tracks (compatible Camelot, close BPM, same artist).
