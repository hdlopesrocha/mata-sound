# MATA Sound — DDJ-GRV6 DJ Workstation

A professional, independent, browser-based four-deck DJ workstation built for the **AlphaTheta DDJ-GRV6**, using **Vue 3 + TypeScript + Vite + Pinia**, the **Web Audio API / AudioWorklet**, **Web Workers**, **Web MIDI**, **IndexedDB** and **OPFS**.

It does **not** depend on rekordbox, Serato or any other DJ application. Every sound you hear is rendered by this application's own audio engine; every hardware message is interpreted by its own data-driven DDJ-GRV6 MIDI mapping built from AlphaTheta's official *List of MIDI messages*.

![Workspace](docs/screenshots/workspace.png)

> **Validation honesty:** every software subsystem is covered by automated unit tests (121 tests) and real-browser end-to-end runs (Chromium, 207 checks across the smoke suite, Cue/Hot Cue regression, CUE edge-case/multi-input suite and real-user UI flow). The MIDI integration was built from the official MIDI message list and validated with raw MIDI fixtures and a **simulated** DDJ-GRV6. **Physical DDJ-GRV6 hardware validation has not been performed in this environment** — run *Settings → Hardware Test* with your controller to complete it. See [docs/TESTING.md](docs/TESTING.md) and [docs/FEATURES.md](docs/FEATURES.md).

## Quick start

```bash
npm install
npm run dev          # http://localhost:5173  (COOP/COEP headers are set for cross-origin isolation)
# or
npm run build && npm run preview   # http://localhost:4173
```

Requirements: a Chromium-based desktop browser (Chrome / Edge / Opera / Brave) on a secure context (`http://localhost` or HTTPS) for Web MIDI and `setSinkId`. Desktop display 1920×1080 or larger recommended (the workspace scrolls down to 1500 px width).

Typical first run:

1. Connect the DDJ-GRV6 by USB, power it on, close other DJ software, allow MIDI access when prompted (top bar shows **DDJ-GRV6 CONNECTED**).
2. Import music in the **Music Library** panel (files or folders; nothing is uploaded). Analysis (BPM, key, 3-band waveform, beat grid) runs in Web Workers and is cached in IndexedDB.
3. Load tracks with the library **A/B/C/D** buttons, the hardware **LOAD 1–4** buttons, or drag audio files onto the library.
4. Raise TRIM/EQ/channel faders, move the crossfader, set **MASTER LEVEL**, press **PLAY**. Choose your headphone monitoring mode in the **Audio Setup** wizard (toolbar → Audio) — separate device or split-cue.

## Feature overview

| Area | What is implemented |
|---|---|
| **Decks (A–D)** | Four independent AudioWorklet transports driven by a pure, unit-tested transport/CUE state machine: play/pause, **main CUE** (while paused/stopped: sets & saves the current playback position as the main cue — snapped when Quantize is ON, exact when OFF — and previews while held; release pauses at the main cue; during playback: pauses playback and returns to the main cue; PLAY while holding continues playback; SET CUE / Shift+C explicit placement), **8 colour-coded Hot Cues A–H** using their own positions and independent logic (empty pad saves, assigned pad jumps & plays, SHIFT/right-click deletes, markers on the full-width overview + scrolling waveform, auto-saved per track and restored on load including waveform analysis; creating/triggering/modifying/deleting a hot cue never moves or resets the main cue, and after any hot cue CUE during playback returns to the original main cue paused, while a paused CUE at the hot-cue position returns there without overwriting; paused CUE anywhere else always sets a new main cue), cue activation via pointer, mouse, click and keyboard Enter, quantize on cue placement and hot-cue triggering, click-free declick crossfade on jumps/stops, pitch fader (14-bit, ±6/10/16/25/50%), key lock (WSOLA time-stretch), key shift pads, Beat Sync with phase alignment + PLL trim, sync master, real-time scrolling multi-band waveform + overview (from decoded audio), beat jump, slip mode, censor, vinyl/CDJ jog modes, tempo-range cycling, per-deck load timing. |
| **Mixer** | 4 channel strips: trim, 3-band EQ (low shelf / peaking / high shelf BiquadFilterNodes), channel filter (resonant HPF/LPF), Sound Color FX insert, channel fader (audio taper), PFL cue, crossfader assignment A/B/THRU, 3 crossfader curves, reverse, channel VU meters + clip hold, master/booth/headphone levels, headphone cue/master blend, master cue, mono/stereo switch, peak limiter with gain-reduction telemetry. |
| **Groove Circuit** | Always visible panel + dedicated per-deck processor: four layers (Drums, Bass, Melody, Vocals) with enable, level, effect (filter sweep, trance gate, trans chop, beat echo, beat roll), parameter, wet/dry, beat-synced rate, activity meters, reset, deck target. Hardware GAIN, DRUM SWAP 1–4 (+SHIFT bank/mode), DRUM ROLL 1–4 (+SHIFT trans), DRUM RELEASE (echo/SHIFT reverb) and CAPTURE (looper grab) are mapped. **Mode: Spectral DSP (heuristic) — explicitly *not* AI stem separation.** |
| **Beat FX** | 19 real DSP effects (Delay, Echo, Low Cut Echo, Spiral, Helix, Reverb, Flanger, Phaser, Filter, Trans, Pitch, Roll, Mobius Saw, Mobius Tri, Ping Pong Delay, Vinyl Brake, Bit Crusher, Distortion, Noise), tempo-synced beat divisions, wet/dry, depth, time, feedback, Level/Depth, routing to CH1–4 / Sampler / Master, release-hold, hardware selector, beat indicator feedback, tap tempo. |
| **Sound Color FX** | Per-channel Filter / Dub Echo / Noise / Sweep / Crush / Pitch / Space with bipolar Color knobs, global enable + type cycling, hardware F1/F2 (+SHIFT) mapping. |
| **Performance pads** | Hot Cue, Stems (Groove layer mute/solo), Beat Jump, Sampler, Keyboard, Pad FX (momentary real effects), Beat Loop, Key Shift — hardware P9–P12 (+SHIFT) mode buttons, pad LED feedback, SHIFT combinations. |
| **Jog wheels** | Vinyl scratch (platter touch + ticks), pitch bend (platter in vinyl-off / wheel side), fast search (SHIFT + platter or touch), 720 ticks/turn at 1.8 s/turn defaults, configurable. |
| **Loops** | Auto loop (1/32–64 beats), 4-beat toggle, manual loop in/out, reloop/exit, halve/double, saved loop memory + slots, slip loop/roll, beat-synced. |
| **Library** | Local import (files / folders / drag-drop), IndexedDB metadata + waveform cache, OPFS asset storage with IndexedDB fallback, background analysis (BPM, key, 3-band waveform peaks, overview, loudness), search, sort (artist/title/BPM/key/duration/added), playlists, smart playlists, favourites, history, Discover (related tracks), re-analysis, local preview in headphones. |
| **Recording** | Master-output capture (post-mixer, post-FX, post-limiter, post-master-level) in an AudioWorklet → 16-bit PCM chunks → WAV export; start / pause / resume / stop; live duration; mic only if explicitly enabled. |
| **Audio output** | Master via `AudioContext.setSinkId()` where supported; headphone monitoring via separate output device (media-element bridge with `setSinkId`) or split-cue (L master / R cue); booth output to a third device; Audio Setup wizard with latency/hint/sample-rate restart, device refresh, routing tests and test tones. |
| **Web MIDI** | Device discovery, hot-plug, reconnection, multiple devices, permission handling, input/output selection, data-driven official DDJ-GRV6 profile (87 controls, 316 variants), mapping editor with Learn/disable/reassign/export/import/reset, MIDI monitor with filters + JSON export, hardware test mode, documented-only LED/meter feedback, simulated DDJ-GRV6 for testing. |
| **Diagnostics** | Render load (AudioRenderCapacity where available), latency estimates, limiter reduction, track-load time, MIDI→action latency, storage estimate, mapping overrides, deck state; copy-as-JSON. |

Full honest breakdown (implemented / partially implemented / planned) is in [docs/FEATURES.md](docs/FEATURES.md).

## Scripts

| Command | Purpose |
|---|---|
| `npm run dev` | Vite dev server with COOP/COEP headers |
| `npm run build` | Type-check (`vue-tsc`) + production build |
| `npm run preview` | Serve the production build |
| `npm test` | Unit tests (Vitest, 121 tests) |
| `npm run test:e2e` | Generates WAV fixtures, builds, starts preview, runs the real-browser smoke test (68 checks), the Cue/Hot Cue/Quantize regression suite (68 checks), the CUE edge-case/multi-input suite (59 checks: keyboard, hardware MIDI, Performance Pads, DOM click/mouse/keyboard activation, loops, SLIP, restart, track switching, stress) and the real-user UI flow with default autoplay policy (12 checks) — needs Chromium, set `CHROME_PATH` if necessary |
| `npm run docs:mapping` | Regenerates [docs/MIDI_GRV6.md](docs/MIDI_GRV6.md) from the profile used by the app |

## Project structure

```
src/
  app/           dj.ts (DjController façade), keyboard.ts, router.ts
  components/    decks, mixer, groove-circuit, beat-fx, sound-color-fx, performance-pads,
                 jog-wheel, waveforms, library, midi, settings, layout, common
  audio/
    engine/      AudioEngine, MixerGraph, Deck/Groove/Fx/Recorder engines, OutputRouter, Sampler, Preview
    worklets/    deck-processor.js, groove-processor.js, fx-processor.js, limiter-processor.js, recorder-processor.js
    analysis/    FFT, onset/BPM, key, waveform peaks, TrackAnalyzer worker facade
    synchronisation/beatgrid.ts (beat math, sync, loops)
    mixer/mixer-math.ts, recording/wav.ts, stems/ (separation provider interface docs)
  midi/
    devices/     WebMidiService, SimulatedGrv6Device
    mappings/    grv6-official.json + grv6-profile.ts + action-catalog.ts
    parsers/     midi-messages.ts
    mapping-engine.ts, action-dispatcher.ts, midi-service.ts, led-feedback.ts
  workers/       analysis.worker.ts, waveform.worker.ts
  stores/        Pinia stores (deck, mixer, fx, groove, library, midi, system)
  services/      IndexedDB/OPFS persistence, library service, track repo
  types/         Shared TypeScript interfaces
  utils/         audio-math, music-key, smart-playlist, validation
docs/            Architecture, MIDI reference, audio engine, Groove Circuit, features, testing, browser support, troubleshooting
tests/           unit/ (Vitest) and e2e/ (real-browser smoke)
scripts/         generate_mapping.py (PDF → profile), generate-midi-doc.mjs
```

## Documentation

- [docs/TECHNICAL_REPORT.md](docs/TECHNICAL_REPORT.md) — CUE / HOT CUE system technical report: root causes, state machine, quantize, persistence, changes, test results
- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) — architecture, data flow, diagrams, module boundaries
- [docs/MIDI_GRV6.md](docs/MIDI_GRV6.md) — complete official mapping, Shift combinations, feedback capability, limitations
- [docs/AUDIO_ENGINE.md](docs/AUDIO_ENGINE.md) — worklets, signal graph, mixer, effects, headphone routing, latency, recording
- [docs/GROOVE_CIRCUIT.md](docs/GROOVE_CIRCUIT.md) — Groove Circuit DSP, controls, hardware mapping, honest limits, AI-stem plan
- [docs/FEATURES.md](docs/FEATURES.md) — implemented / partial / planned matrix + acceptance criteria status
- [docs/TESTING.md](docs/TESTING.md) — automated tests, browser test, hardware validation checklist, fixture provenance
- [docs/BROWSER_SUPPORT.md](docs/BROWSER_SUPPORT.md) — browser requirements & known limitations
- [docs/TROUBLESHOOTING.md](docs/TROUBLESHOOTING.md) — common issues and fixes
- [docs/KEYBOARD_SHORTCUTS.md](docs/KEYBOARD_SHORTCUTS.md) — keyboard & mouse shortcuts

## Credits & sources

- Hardware mapping source: AlphaTheta, *DDJ-GRV6 List of MIDI messages* (DDJ-GRV6_MIDI_Message_List_E1.pdf, © 2024).
- Community cross-reference for the Smart Rotary tilt-right note discrepancy and FLX-family conventions: the openDJ project documentation/script (noted, not copied).
- Everything else (UI, DSP, engine, analysis, mapping database) is original work created for this project. No proprietary artwork, logos or assets from AlphaTheta, Algoriddim or any other vendor are included.
