# Feature status — implemented, partial, planned

This matrix is deliberately conservative. “Implemented” means the feature does real work, is wired to the UI **and** (where applicable) to the official MIDI mapping, and is exercised by automated tests or the browser end-to-end test. “Partial” and “planned” items list exactly what is missing.

**Validation status at a glance**

- Unit tests: **268 passed** (`npm test`) — MIDI parser/mapping/profile coverage/device lifecycle, beat-grid/sync maths, analysis algorithms, mixer-math/WAV/smart playlists, the pure deck transport/CUE state machine (31 tests), quantize/cue-target/hot-cue identity tests (9 tests), loop gesture/state/planners + MIDI IN/OUT gesture router tests (34 tests), effect state/LED rules + real sample-level AudioWorklet DSP tests for all 19 Beat FX, all 7 Sound Color FX, Groove release + layer effects (45 tests), IndexedDB analysis clone/revive tests (5 tests), 59 visualisation tests (mapping 26, replay 13, audio analysis 7, simulations 6, engine lifecycle/GPU cleanup 7) and 9 top-section tests (Discover recommendations 4, Groove capture/swap/roll/release/kick-transient DSP 5).
- Real-browser end-to-end tests: **372 checks passed** (`npm run test:e2e`: `smoke.mjs` 68 checks + `cue-regression.mjs` 68 CUE/HOT CUE/Quantize independence checks + `cue-edge.mjs` 59 edge-case/multi-input checks (keyboard, simulated hardware MIDI, Performance Pads, DOM click/mouse/keyboard activation, pointer capture, loops, SLIP, end-of-track, track switching, engine restart, stress) + `real-user.mjs` 12 UI-only checks with real mouse clicks and default autoplay policy + `loops.mjs` 51 manual/auto loop checks (3 s hold, synchronized IN/OUT blink, RELOOP/EXIT, Quantize, pitch/BPM change, pause/resume, OUT-without-IN, deck independence, decks A–D, cancellation, keyboard, hardware MIDI IN/OUT short-vs-hold) + `effects.mjs` 21 effects/Release/LED checks (19 Beat FX, 6 destinations, 7 SC FX × 4 channels, 8 Pad FX × 4 decks, Groove hardware roll/trans/release/capture, Release FX, hardware LED blink convention) + `visuals.mjs` 62 visualisation checks (all 17 effects distinct, palettes/look/reset, real audio analysis, MIDI vs UI controller mapping, loop/reloop/half-loop/slip/BEAT-FX-Roll replay, resize, visibility, quality ladder, GPU disposal, exact deck column order) + `grv6-top.mjs` 31 DDJ-GRV6 top control section checks (Browse rotary/navigation/Discover/preview/safe-load/Instant-Double with settings copy, Groove GAIN/CAPTURE/DRUM SWAP/DRUM ROLL/DRUM RELEASE+LOCK including hardware hold/Shift+L, loop persistence across reload/clear); Chromium via Playwright, real production build, real AudioWorklets, real WebGL2, generated WAV fixtures, simulated DDJ-GRV6 MIDI messages).
- **Physical DDJ-GRV6 hardware validation: NOT performed** in this environment. The mapping comes from AlphaTheta's official MIDI message list and is verified against raw MIDI fixtures plus the simulator. A hardware test mode with a 28-step checklist is built into Settings → Hardware Test so the real controller can be validated quickly.

## 0. DDJ-GRV6 top control section

Full technical report: [docs/GRV6_TOP_SECTION.md](docs/GRV6_TOP_SECTION.md).

| Feature | Status | Notes |
|---|---|---|
| Top Browse Section | Implemented | First workspace row above the visualiser and every knob/fader. Physical-style central Smart Rotary Selector (wheel/pointer/keyboard rotation with acceleration, 4-way ring, context push), DISCOVER, BACK, VIEW, PREVIEW, LOAD 3 — LOAD 1 — LOAD 2 — LOAD 4. Controlled from screen and DDJ-GRV6 MIDI. |
| Smart Rotary navigation & browser history | Implemented | Real library selection movement, playlist browser list/open/BACK, folder navigation (imported relative folder paths or artist folders; All/Favourites virtual categories), VIEW cycles Library → Playlists → Folders → Expanded track list; bounded history snapshots restore panel/view/selection/Discover/search; BACK at root never closes the app. |
| DISCOVER recommendations | Implemented | Real library-only scoring from tracks currently playing on decks (Camelot key, BPM ±6 % & half/double, artist, loudness energy proxy, duration, favourite); deterministic reasons shown in top list + Library panel; select recommendation and load directly via LOAD 1–4; falls back to selected track when no deck plays. No fake/demo suggestions. |
| PREVIEW | Implemented | Dedicated `PreviewPlayer` on the cue/headphone bus (never Master/decks); play/stop toggle, pause/resume, stop control, title + live progress/time strip; 90 ms polling; preview ends clear state; works alongside deck playback. |
| LOAD 1–4, safe loading & Instant Double | Implemented | Existing `loadTrackToDeck` path; physical button order LOAD 3 — LOAD 1 — LOAD 2 — LOAD 4 mapped to Decks 3/1/2/4; loaded track info and state shown on buttons; replacing a playing deck requires a second press within 1.8 s; double-press within 500 ms performs Instant Double from a playing source deck (same playhead + play, copying pitch/tempo range/Key Lock/Key Shift/beat grid/sync state) or load-and-play on an empty/paused target. |
| Top Groove Circuit controls | Implemented | GAIN (centre 100 % unity, 0–200 %; drums/loop path only), DRUM SWAP 1–4 (assigned captured-loop replacement of heuristic Drums layer with tempo/phase sync and crossfades; per-slot assignment select), CAPTURE (drums-only bar-aligned loop extraction into reusable bounded loop bank persisted to IndexedDB + auto/manual slot assignment + clear; success/error feedback), DRUM ROLL 1–4 hold (1/8, 1/4, 1/2, 1 beat, smoothed), DRUM RELEASE echo/reverb hold + LOCK latch (distinct locked visual; never stops deck; Shift+L or hardware DRUM RELEASE hold ≥ 650 ms or custom MIDI mapping). Clearly labelled Spectral DSP heuristic, not AI stems. |

## 1. Decks & transport

| Feature | Status | Notes |
|---|---|---|
| Four independent decks (A–D) | Implemented | Four `deck-processor` AudioWorklets, independent transport, pitch, loops, hot cues, sync, Groove, Pad FX; tested with 4 simultaneous playback in e2e. Workspace columns are rendered directly in the DOM in the exact visual order — Studio: A, B, MIXER, C, D; Wide: A, B, C, D, MIXER (no CSS `order` shuffling). |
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
| Hardware mapping (GAIN, DRUM SWAP 1–4, SHIFT bank/mode fallback, DRUM ROLL 1–4, SHIFT trans, DRUM RELEASE, SHIFT reverb, CAPTURE, SHIFT capture length) | Implemented | Official notes route to the same methods as the top section; assigned captured loops drive real drum-loop replacement, empty slots keep legacy layer-swap bank semantics; LED feedback for swaps/roll/capture; DRUM RELEASE has no documented LED; LOCK has no dedicated hardware note but is reachable by holding DRUM RELEASE ≥ 650 ms or mapping `groove.releaseLock` via MIDI Learn. |
| Drum removal / layer manipulation | Implemented (heuristic) | **Spectral DSP mode** — complementary band/centre heuristic split with a low-band transient gate routing kick attacks into Drums (still heuristic envelope detection, not AI stems); labelled as such in the UI and docs. |
| True AI source separation into vocals/drums/bass/other (ONNX Runtime Web etc.) | **Planned / not implemented** | No model is bundled. The deck worklet outputs a single stereo bus; an extension interface is documented in `src/audio/stems/separation-provider.ts`. See `docs/GROOVE_CIRCUIT.md`. |
| CAPTURE / DRUM SWAP loop replacement | Implemented | CAPTURE extracts the last N bars (1/2/4/8, capped at 16 s) of the **drums-only** heuristic layer aligned to the deck bar grid (or BPM-derived phase when no grid) into a reusable bounded loop bank (max 12) persisted to IndexedDB and previews it in place; captured loops, DRUM SWAP slot assignments, capture length and target restore after reload. Captured loops can be assigned to any of the four DRUM SWAP slots, which replace the Drums layer in the worklet with tempo/phase-synced crossfaded playback while Bass/Melody/Vocals stay live. Press CAPTURE again stops preview without deleting the loop; CLEAR removes loops from memory and persistent storage and detaches slots. |

## 4. Effects

| Feature | Status | Notes |
|---|---|---|
| Beat FX with 19 real DSP effects | Implemented | All run in `fx-processor.js`; 14 selectable from the hardware selector, 5 software-only (clearly marked). On-screen effect buttons select + activate a single click (click the active effect again to turn off); switching effects clears DSP state. Mobius Saw (ramp LFO) and Mobius Tri (triangle LFO) are distinct DSP. Every effect processes real audio; deactivation clears buffers so no stale tail reappears. Global blinking LED convention in UI and documented MIDI-OUT (ON/OFF note 71). |
| Beat selector, wet/dry, depth, time, feedback, Level/Depth, routing CH1–4/SP/MST, ON/OFF, Release FX, tap tempo, beat indicator feedback | Implemented | Tempo-synced from the master clock. The selected destination (CH1-4, SP or MST) always flows through the single Beat FX worklet: dry passthrough while OFF (capturing roll/brake history), processed while ON, and direct-bypassed while Release FX is held so tails ring out (feed=false + tail). Switching destination or turning OFF clears the effect state/Release latch to prevent cross-channel leakage. UI RELEASE toggle + hardware SHIFT+ON/OFF (note 67) with blinking LEDs. Routing verified per destination in e2e. |
| Pad FX | Implemented | 8 momentary presets per deck, real processing, hardware pads in Pad FX mode. |
| Sound Color FX (Filter, Dub Echo, Noise, Sweep, Crush, Pitch, Space) per channel | Implemented | Bipolar Color knobs on mixer strips, per-channel type cycling + per-channel enable toggle, global F2 bypass + SHIFT+F2 cycle, tempo-synced dub echo/space. Each of the four channels has an independent `FxUnit`/worklet (the `sc:` mode is derived from the effect id in the processor, fixing the previous complete bypass); knobs at centre bypass exactly; channel/global LEDs blink only while that channel is actually processing. |
| Effect parameter automation / external plugin models | Not planned | Effects are original DSP, not emulations of proprietary algorithms. |

## 4b. Visualisation (Amazing VR 2D engine)

Full technical report: [docs/VISUALISATION.md](docs/VISUALISATION.md).

| Feature | Status | Notes |
|---|---|---|
| Panoramic 2D viewport above the workspace | Implemented | Wide WebGL2 canvas (`VisualizerPanel.vue`, ≈ 1882×248 CSS px at 1920×1080) as the first workspace row; all decks, waveforms, jog wheels, transport, mixer, Groove Circuit, FX, pads and library remain present. Compact selector/toggles/sliders + expandable LOOK popover. |
| All 17 Amazing VR effects (2D only) | Implemented | Lotus Mandala, Helix Spirals, Flowing Ribbons, Swarm Vortex, Particle Fields, Zome Portals, Alchemy Pulse, Chromatic Breath, Turing Bloom, Cymatic Corolla, Lumen Roots, Mycelial Choir, Prism Splat Blossom, Einstein Corolla, Parallax Zome, Dreamweave, Aurora Mycelium. Stage shaders 5–16 adapted from `stage.frag`; core 0–4 combine the backdrop with ports of mesh petals/crystals, RGB=XYZ pattern ribbons, GPU 1-bit sprites, Gaussian splats, space-colonisation tree, GrayScott 128², Physarum 288×162/16 000 agents. 17/17 distinct frames verified in e2e. No VR/stereo/head-lens/360/fulldome. |
| Color Stories, post-processing & global controls | Implemented | 12 palettes with exact five stops from `kPalettes`; auto palette every 8 beats; source selector (master/deck A–D); AUDIO and CTRL MOD toggles; speed 0.1–2.0× and intensity 0–2; LOOK: bloom, bloom threshold, exposure, mirror X/Y, LUT (Jewel/Ember/Glacier), 2D depth grade, black/white fader, quality auto/high/medium/low; RESET. Defaults match Amazing VR (`params[0..15]`). |
| Effect-specific parameter profiles & reusable mapping engine | Implemented | 17 source-derived profiles (`profiles.ts`): source params, HIGH→detail / MID→structure / LOW→mass targets and gains, LP/HP/resonance weights, pitch-time coupling, key-shift hue/twist, transform sensitivities, panorama notes. `VisualMapper` is pure, allocation-free, independent of MIDI/raw hardware. |
| Complete DJ → visual mapping | Implemented | Per-deck & master weights from fader/crossfader; TRIM; EQ HIGH/MID/LOW (neutral centre); channel FILTER progressive LP/HP + resonance; all 7 Sound Color FX (centre bypass); all 19 Beat FX (semantics + wet/dry/depth/time/feedback/level, divisions 1/16–32, routing, Release tails vs immediate stop); Pad FX; pitch/key shift; channel faders, crossfader, master level; Groove Circuit layers/drum; sampler; loop/roll state. |
| Real audio analysis (per deck + master) | Implemented | Read-only 2048-pt `AnalyserNode` taps → bass (28–180 Hz), mid (180–1800), high (1800–9000), RMS, peak, curved level, beat envelope (bass flux + 170 ms refractory), transients, per deck 0–3 and master, with fast-attack/slow-release smoothing. Independent audio/controller toggles verified. |
| Genuine visual loop / roll replay | Implemented | Deck loop / slip-loop timeline captures live visual frames keyed by real audio loop phase and replays them forward at the loop phase; supports 1/32–64 beats, auto/manual loops, 4-beat, RELOOP (persisted timeline), half/double resize (new timeline), slip loop (worklet roll region), smooth 0.14 s exit crossfade. Beat FX Roll / Pad FX Roll repeat the real preceding visual segment (capped at 1.5 s like the audio worklet) from a bounded history ring synchronized to the beat grid. |
| Performance, visibility & GPU hygiene | Implemented | rAF-only render loop, read-only snapshot, allocation-free hot path, adaptive resolution ladder 0.25–1.0 + low-quality sim reductions + floor frame skip; tab visibility suspend/resume with PAUSED status; context-loss recovery; `dispose()` deletes every GPU object, verified in unit + e2e tests. |
| Hardware validation of the visual feature | Not applicable / not performed | No controller hardware was available; controller mapping is verified through real UI events, DjController/MIDI action dispatch and the simulated GRV6 device. Software WebGL performance figures only (SwiftShader); no hardware GPU benchmark claim. |

## 5. Performance pads, jog & loops

| Feature | Status | Notes |
|---|---|---|
| Hot Cue, Stems, Beat Jump, Sampler, Keyboard, Pad FX, Beat Loop, Key Shift (+ labelled Saved Loop slots via SHIFT+Beat Loop) | Implemented | Hardware P9–P12 (+SHIFT) select modes; pad notes encode mode; pad LED feedback and mode-button LEDs documented. |
| Sampler (8 slots, hold-to-play, velocity) | Implemented | Load from library with “next free slot” / row button; slots cleared on engine restart (documented). |
| Saved Loops | Implemented | Saved loop memory (D12 + SHIFT recall) and 8 saved-loop slots via SHIFT + Beat Loop pads. |
| Jog wheels: scratch, bend, search, touch detection, vinyl mode, slip, censor | Implemented | Relative CC decoding, 720 ticks/turn @1.8 s defaults; high-resolution rotation (no touch-strip velocity on this hardware). |
| Manual loop, automatic 4-beat loop, Auto Loop 1/32–64 beats, RELOOP/EXIT, halve/double, loop roll/slip loop | Implemented | **IN button**: short press records only the pending loop-IN at the press position (playback continues, no loop is created, waveform shows an IN marker, OUT stays available); OUT closes the loop at the current position and the worklet starts wrapping between IN and OUT (zero-length/too-short combinations rejected, Quantize-collapsed pairs fall back to the exact OUT position). **Hold IN 3 s** (`AUTO_LOOP_HOLD_DURATION_MS = 3000`): creates an automatic 4-beat loop from the position captured at press (never 2 beats, once per press, cleared pending state, starts playback automatically); the length is exactly 4 × 60 / beat-grid BPM in track time (so pitch/tempo changes keep it musically 4 beats), Quantize ON snaps the start to the nearest beat, OFF keeps the exact press position. **Global LED convention**: while any loop is active (manual or automatic) IN and OUT share the single global `.blink` / `led-blink` animation and blink synchronously; the 4 BEAT pad blinks only for an active automatic 4-beat loop; manual loops stay labelled `LOOP` (never `AUTO`); hardware notes 16 and 17 use the same blink phase and go dark on exit; the pending manual IN is shown as a steady shift-layer LED (note 76), not as the blinking active-loop state. **Hardware IN/4 BEAT** (note 16) goes through the same gesture detector: short press/release commits only the manual IN at the press position, a 3 s hold creates the automatic 4-beat loop once (the firmware note-20 companion and repeated note-on messages cannot cause a second activation or early short press), and SHIFT+IN (note 76) is an immediate manual IN. RELOOP/EXIT disables the audio loop without seeking (playback continues past loop-out) and restores the stored loop without losing auto/manual identity. Each deck owns its loop state; gesture detection cancels cleanly on pointercancel/lost capture/blur/deck switch/unmount. Jog loop-out adjust via SHIFT+OUT. |
| Slip mode | Implemented | Scratch, censor, slip hot-cues, slip loop roll and slip beat-jump (returns after the jump duration). |
| Quantize | Implemented | Toggle any time (UI QUANT / hardware QUANTIZE / Q). When ON: aligns main CUE and HOT CUE placement to the nearest beat-grid line and synchronizes HOT CUE triggering with the beat grid; when OFF: cue points are placed and triggered at their exact positions. Also applied to loop IN/OUT, automatic loop start and beat jumps. Main cue placement via paused CUE, SET CUE and Shift+C is quantized; hot cues use the same rule. |

## 6. Library, analysis, recording

| Feature | Status | Notes |
|---|---|---|
| Local import (files, folders, drag-drop), search, sort, playlists, smart playlists, favourites, history, Discover | Implemented | IndexedDB metadata + OPFS assets (IDB fallback); no server upload. |
| Track analysis: BPM, key, duration, waveform, beat grid, peaks | Implemented | Web Workers; results cached in IndexedDB; manual grid corrections persisted. Algorithm quality: verified on synthetic fixtures (BPM within ±0.5, correct keys); real-world tracks may need manual BPM half/double or grid nudges (tools provided). Discover uses these real analysis fields. |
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
| LED feedback (bidirectional) | **Partial (documented limits)** | Only controls with documented MIDI-OUT are driven (button/pad LED echoes, channel meter CC2, beat indicator CC100, LOAD `9F`, jog ring `BF`). Global convention: active functions blink (Beat FX ON/OFF note 71, Release note 67, SC F2 note 0, loop IN/OUT notes 16/17 synchronized, Groove swaps/roll/trans/capture, Pad FX and Beat Loop pads), inactive functions are steadily off. Controls marked “–” in the official list (RELOOP, CUE/LOOP CALL, SHIFT, DRUM RELEASE, knobs…) cannot be lit from software; app state stays correct. |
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
- **Hardware Shift + DRUM SWAP** semantics follow the openDJ FLX-family convention for empty slots: SWAP 1 = Bank A, 2 = Bank B, 3 = Single, 4 = Multi. When a captured loop is assigned, DRUM SWAP engages that loop replacement instead.
- **Beat FX divisions** 1/16 has no documented indicator code; the last valid indicator code remains displayed on hardware while the software selection is 1/16.
- **MEMORY button** is used for Saved Loop store / recall; **Discover** scores real library recommendations from the tracks currently playing (Camelot key, BPM proximity/half-double, artist, loudness energy proxy, duration, favourite) with visible reasons; falls back to the selected track when nothing is playing.
