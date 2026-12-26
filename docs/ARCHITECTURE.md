# Architecture

MATA Sound separates **hardware communication**, **application state**, **audio processing** and **rendering** into distinct layers. Hardware and UI both drive the same `DjController` façade, so the physical controller and the on-screen interface always stay in sync without duplicating logic.

## 1. System overview

```mermaid
flowchart LR
  subgraph Hardware
    GRV6["AlphaTheta DDJ-GRV6<br/>USB MIDI class device"]
    SIM["Simulated DDJ-GRV6<br/>(tests & hardware test mode)"]
    OUTDEV["Audio outputs<br/>master / headphones / booth"]
  end

  subgraph MIDI["MIDI layer (src/midi)"]
    WEBMIDI["WebMidiService<br/>discovery · hot-plug · reconnect · send"]
    PARSER["MIDI parser<br/>note/CC/pitch-bend · 14-bit pairs · relative encoders"]
    ENGINE["MidiMappingEngine<br/>data-driven official profile + overrides"]
    DISPATCH["MidiActionDispatcher<br/>hardware action → DjController"]
    LEDS["LedFeedback<br/>documented MIDI-OUT only"]
    LOG["Diagnostics / MIDI monitor<br/>ring buffer · latency stats"]
  end

  subgraph APP["Application layer (src/app, src/stores)"]
    DJ["DjController (dj.ts)<br/>transport · sync loop · mixer · FX · Groove · library · recording"]
    PINIA["Pinia stores<br/>deck · mixer · fx · groove · library · midi · system"]
    KB["Keyboard shortcuts"]
  end

  subgraph AUDIO["Audio layer (src/audio)"]
    CTX["AudioEngine<br/>AudioContext lifecycle · routing · diagnostics"]
    DECKW["deck-processor worklets ×4<br/>playback · loops · WSOLA key lock · scratch · slip"]
    GROOVEW["groove-processor worklets ×4<br/>layer separation + layer FX + roll/trans/release/capture"]
    PADFX["fx-processor ×4 (Pad FX)"]
    MIXER["MixerGraph<br/>trim · 3-band EQ · filter · SC FX · faders · crossfader · cue"]
    BEATFX["fx-processor (Beat FX)<br/>19 effects, tempo-synced"]
    LIMITER["limiter-processor"]
    REC["recorder-processor → WAV"]
    ROUTER["OutputRouter<br/>master sink · separate/split cue · booth"]
  end

  subgraph WORKERS["Background (Web Workers)"]
    WFW["waveform.worker<br/>3-band peaks + overview"]
    ANW["analysis.worker<br/>BPM · beat grid · key · loudness"]
  end

  subgraph UI["Vue 3 UI"]
    VIEWS["WorkspaceView / SettingsView"]
    COMP["Decks · Mixer · Groove Circuit · Beat FX · SC FX · Pads · Library"]
  end

  GRV6 -- "MIDI IN (notes/CC)" --> WEBMIDI
  SIM --> WEBMIDI
  WEBMIDI --> PARSER --> ENGINE --> DISPATCH --> DJ
  ENGINE --> LOG
  DJ --> LEDS --> WEBMIDI
  WEBMIDI -- "MIDI OUT (documented LEDs/meters)" --> GRV6
  ENGINE --> PINIA
  DJ <--> PINIA
  KB --> DJ
  COMP -- "actions" --> DJ
  PINIA -- "reactive state" --> COMP
  COMP -- "rAF telemetry / meters" --> AUDIO

  DJ --> CTX
  CTX --> DECKW --> GROOVEW --> PADFX --> MIXER --> BEATFX --> LIMITER --> ROUTER --> OUTDEV
  MIXER --> REC
  DJ -- "decodeAudioData / PCM transfer" --> DECKW
  UI -- "imported files" --> WORKERS
  WORKERS -- "cached analysis (IndexedDB)" --> DJ
```

Key rules:

- **No Vue reactivity on the audio hot path.** Audio runs in AudioWorklets and the `AudioEngine` object graph. Playhead positions, meter values and layer activity live in plain objects (`engine.telemetry[]`, `engine.meters`) and are polled by canvas `requestAnimationFrame` loops. Only discrete, low-frequency state (play/pause, loop active, BPM, mixer knob positions, etc.) is mirrored into Pinia.
- **Hardware is data-driven.** Vue components never contain MIDI numbers. Every incoming message is resolved by `MidiMappingEngine` against `grv6-official.json` → a `MidiActionEvent` → `MidiActionDispatcher` → `DjController` method (the same method the UI calls).
- **The audio engine has no Vue or Web MIDI dependency.** It can be driven and tested independently (the browser e2e test drives it directly through `window.__mata.dj`).

## 2. Audio signal graph

```mermaid
flowchart LR
  subgraph Decks
    DW["Deck worklet A–D"] --> GW["Groove processor A–D"] --> PFX["Pad FX A–D"] --> CHIN["Mixer channel input 1–4"]
  end

  subgraph Strip["Mixer channel strip (per channel)"]
    CHIN --> TRIM["Trim gain"] --> EQL["EQ low shelf 220 Hz"] --> EQM["EQ mid peak 1.2 kHz"] --> EQH["EQ high shelf 7.5 kHz"] --> SCFX["Sound Color FX worklet"] --> HPF["Channel filter HPF"] --> LPF["Channel filter LPF"]
    LPF --> CUE["Cue send (PFL, pre-fader)"] --> CUESUM["Cue sum"]
    LPF --> FADER["Channel fader"] --> ANALYSER["Channel meter analyser"]
    FADER --> TOSUM["Crossfader gain → sum"] --> MIXBUS["Mix bus"]
    FADER --> TOFX["Crossfader gain → FX input"]
  end

  subgraph FXRouting["Beat FX insert/send routing"]
    MIXBUS --> DIRECT["masterDirect"] --> MASTERPRE["Master pre-FX sum"]
    MIXBUS --> TOFXM["masterToFx"] --> FXIN["fx-processor (Beat FX)"]
    TOFX --> FXIN
    SAMPLER["Sampler 8 slots"] --> SAMP_SUM["samplerToSum"] --> MIXBUS
    SAMPLER --> SAMP_FX["samplerToFx"] --> FXIN
    FXIN --> FXOUT["fxToMaster"] --> MASTERPRE
    MIC["Optional microphone"] --> MASTERPRE
  end

  subgraph Master["Master, monitoring & recording"]
    MASTERPRE --> LIMITER["limiter-processor (peak limiter, mono switch)"] --> LIMOUT["limiter out"]
    LIMOUT --> MASTERGAIN["Master level"] --> MASTERIN["OutputRouter.masterIn"] --> MREC["Master meter + recorder tap"]
    LIMOUT --> BOOTH["Booth level"] --> BOOTHOUT["Booth device stream"]
    CUESUM --> HEADCUE["Cue blend (1 − mix)"] --> HEADSUM["Headphone sum"]
    LIMOUT --> HEADMST["Master blend (mix / master cue)"] --> HEADSUM
    HEADSUM --> HEADGAIN["Headphone level"] --> HEADMETER["Headphone meter"] --> ROUTER["OutputRouter.cueIn"]
    MASTERIN --> DEST["AudioContext.destination / split-cue merger"]
    ROUTER --> CUEDEST["Separate device stream or split-cue right"]
  end
```

Signal-flow notes:

- **Groove Circuit and Pad FX are per-deck inserts before the mixer channel**, so EQ, channel filter, fader and crossfader act on the processed sound.
- **Beat FX** is a single routed unit (hardware style: one effect/state, selected destination). The selected destination (CH1-4 post-fader/crossfader, MST whole mix bus, or SP sampler) always flows through the FX worklet: when the unit is OFF the worklet passes the dry signal unchanged while still capturing roll/brake history (so cold activation works), when ON it processes, and during Release FX the selected bus is routed direct while the worklet receives `feed: false` so delay/reverb tails ring out without new input (8 ms gain ramps). Changing destination/turning OFF clears DSP state/Release latch, preventing cross-channel tails. For *send-type* effects (delay/echo/reverb/spiral/helix/low-cut echo) the worklet returns dry + wet; for *insert-type* effects it returns the processed blend. A pure helper module `src/audio/fx/fx-state.ts` defines the single effect/LED state rules (blinking = ON) used by UI, controller and MIDI LED feedback.
- **PFL cue** is tapped pre-fader (post EQ / filter / SC FX) as on a hardware mixer; the headphone bus blends CUE and MASTER (post-limiter, pre master-level) with the headphone mix knob. MASTER CUE adds the master signal at unity.
- **Limiter** sits before the master level, booth level, headphone master blend and recording tap; master level and booth level are bounded to unity (≤ 0 dB gain) so nothing after the limiter can exceed the ceiling.
- **Recording** taps the final master output (`OutputRouter.masterIn`), i.e. exactly what leaves to the master device.

## 3. Deck transport worklet (`deck-processor.js`)

One `AudioWorkletProcessor` per deck. State lives in the audio thread; commands arrive via `port.postMessage`, status returns roughly every 21 ms (8 render quanta).

- **Direct playback**: `pos += tempo × direction × keyShiftRatio` with linear interpolation. `tempo = (1 + pitch%) × (1 + syncTrim%) × (1 + bend%)`.
- **Key lock (WSOLA)**: two 2048-sample Hann grains overlapped at hop 1024. Grain starts advance by `H × tempo × pitchRatio × dir`, and each new grain is aligned to the natural continuation of the previous grain by normalised cross-correlation over ±256 samples (coarse + fine search). Because grains are windowed with 50 % overlap, the position advance (tempo) and read rate (pitch) are independent.
- **Loops**: crossing-based wrap (forward: crossing `loopEnd` wraps into `loopStart`; reverse: crossing `loopStart` wraps to `loopEnd`), so a hot-cue jump outside the loop still plays normally until reaching the loop boundary.
- **Slip mode**: a virtual playhead (`virtualPos`) keeps advancing underneath scratches, censor, slip jumps and loop rolls; releasing the slip action returns playback to the virtual position.
- **Scratch**: while the platter is touched in vinyl mode the transport holds; jog ticks accumulate into sample deltas (`samplesPerTick = sampleRate × scratchSecondsPerTurn / ticksPerTurn`, defaults 1.8 s / 720 ticks) and are distributed evenly across each render quantum for smooth motion. A short level fade (~2–3 ms) removes DC steps while holding still.
- **Pitch bend**: jog wheel/platter (vinyl off) ticks feed a spring (`bendRate`, decays 14 % per quantum) scaled by `bendRangePercent`.
- **Search**: SHIFT+platter/wheel (CC41/CC38/CC39) moves the playhead by `delta × samplesPerTick × searchScale`.
- **Censor**: reverse playback while held with slip semantics (returns to the virtual playhead on release).
- **Loops / roll**: `slipLoopStart/End` loops the output over a roll region while the virtual playhead continues.
- **Telemetry**: position, playing, loop bounds, slip/scratch flags, output peak and (where `performance` exists in the worklet scope) processing load.

### 4.1 Transport state machine & GUI ↔ audio-thread sync

Deck transport logic is centralised in the pure module `src/audio/decks/playback-state.ts` (no DOM, no audio dependency, unit-tested): transport modes `stopped` / `playing` / `paused`, the CUE hold preview, latches, hot-cue jumps/triggers and slip jumps. Quantize placement/trigger targets live in the pure `src/audio/decks/cue-targets.ts`. `DjController` applies each returned plan as ordered worklet commands, mirrors the returned UI patch into the deck store, and persists the main cue (`track.cuePoint`) and hot cues (`track.hotCues`) on the track record. Highlights:

- **Main CUE** (own state variable `deck.cuePoint`, persisted as `track.cuePoint`): during playback → pauses playback and returns to the main cue; paused/stopped → sets & saves the current position as the new main cue (grid-snapped when Quantize is ON) and previews from it while held, release pauses at the main cue; paused/stopped at the main cue → previews without rewriting it; **after a hot cue was triggered** (`TransportFlags.fromHotCue`) → a paused CUE press returns to the original main cue without overwriting it (the flag is set by `planHotCueDown`, cleared by the CUE press, explicit SET CUE/Shift+C, back-to-start and track load); ended → previews from the main cue. PLAY while holding CUE continues normal playback from the current position (latch; later release is a no-op). Explicit main-cue selection: **SET CUE** / **Shift+C** / back-to-start.
- **HOT CUES A–H** (separate per-pad state `deck.hotCues[i].position`, persisted as `track.hotCues`): 8 colour-coded, independently persisted cue points per deck (`HOT_CUE_COLORS` / `HOT_CUE_LABELS`). Empty pad saves the current position (quantized when ON); assigned pad jumps instantly and starts/continues playback (quantized trigger target when ON; momentary slip jump in SLIP mode); SHIFT+pad / right-click deletes. Hot-cue plans never read or emit `cuePoint`; setting/changing the main cue never touches `hotCues`. Markers are drawn on the scrolling waveform (A–H badges with individual colours + main CUE marker) and the full-width overview strip. Pads and markers update reactively from `deck.hotCues` / `deck.cuePoint`.
- **Loop state & gesture separation**: loop state transitions live in the pure `src/audio/decks/loop-state.ts` (manual IN pending, manual OUT, automatic loop with track-time length `beats × 60 / beat-grid BPM` and Quantize-aware start, EXIT retaining bounds, RELOOP preserving auto/manual identity, resize/adjust). IN short/long-press timing lives in `src/audio/decks/loop-gesture.ts` (`AUTO_LOOP_HOLD_DURATION_MS = 3000`, press position captured once, one activation per press, cancellation clears the timer). `DjController` posts bounds to the deck worklet via `setLoop`, seeks when needed and restores loop state after an audio-engine restart. `DeckPanel.vue` binds pointer/mouse/keyboard input to the gesture detector and renders per-deck visual state; `MidiLoopInRouter` in `MidiActionDispatcher` routes the hardware D7 IN/4 BEAT button (note 16 press/release, with firmware note-20 hold companion) through the same detector, while SHIFT+IN (note 76) sets an immediate manual IN. While any loop is active both IN and OUT share the global `.blink` class/`led-blink` CSS animation (manual vs auto identified by label/data-state); hardware MIDI-OUT notes 16/17 use the same blink tick phase and a pending manual IN is a steady note 76, so lights stay synchronized and stop immediately on exit.
- **Cue points and loops are independent**: the transport model contains no loop state and never emits loop commands; the worklet only wraps when `loopUsable()` (enabled and at least 64 samples long) and rejects degenerate loops in `setLoop`. All loop boundaries are enforced in the audio thread (`advanceLogical`, `wrapRead`, `setLoop`); the UI only mirrors state and never wraps playback with timers.
- **Stopped vs paused**: a freshly loaded deck is parked at the saved main cue; CUE return and CUE-preview release pause playback at the main cue; Play starts/resumes from the current (parked) position. Pause stops at the current position; Play after Pause resumes from there. Track end → Play restarts from the main cue.
- **Exact logical position & storage**: `setCueAtPlayhead()`, paused CUE placement and hot-cue creation read `DeckEngine.currentPositionSec()` (pending seek target, interpolated playing position, or exact paused sample position) before applying the quantize rule (`cuePlacementPosition`). Cues are clamped to the track and persisted on the track record; `loadTrackToDeck()` restores `cuePoint` + `hotCues` and parks at the main cue. Persistence uses `clonePlain()` (`src/utils/clone.ts`) which preserves `Uint8Array` waveform/overview peaks (JSON cloning them previously blanked waveforms after a reload); `restoreTrackRecord()` revives legacy numeric-key peak objects loaded from IndexedDB.
- **Sequence-guarded status mirroring**: every command posted to the worklet carries a monotonic `seq`; every status echoes the last processed `seq`. `DjController` ignores replies older than its latest transport command for store mirroring, and `DeckEngine` keeps a pending seek target until the worklet confirms it. The worklet queue is FIFO, so commands reach the audio thread in order without blocking.
- **Click-free transport**: the worklet crossfades from the last rendered sample into the next audio over 96 samples (~2 ms at 48 kHz) after play / pause / seek / hot-cue jump / slip transitions, removing clicks at discontinuities without changing playback position, tempo or pitch.

See [TECHNICAL_REPORT.md](TECHNICAL_REPORT.md) for the full state-transition table.

## 4. Synchronisation engine

Implemented in `src/app/dj.ts` (`syncTick`, every 50 ms) using pure maths in `src/audio/synchronisation/beatgrid.ts`.

1. **Leader resolution**: an explicit sync master (`isSyncMaster`) if loaded, else the first playing deck with a grid, else any loaded grid.
2. **BPM match**: for each synced follower `requiredPitch = (leaderEffectiveBpm / followerTrackBpm − 1) × 100`. The follower's tempo range is widened automatically if needed (up to ±50 %); a larger difference disables sync with a warning.
3. **Phase alignment**: beat phases are compared using each deck's own grid (`secondsToBeat`); on enabling sync (or when starting a synced deck) the follower is seeked forward by `phaseAlignOffsetSeconds` (< 1 follower beat) so beat phases match.
4. **Phase-locked loop**: while both play, the phase error (leader − follower beats) is corrected by a tiny tempo trim (`trim = clamp(err × 8, ±1.2 %)`). If the error exceeds 0.35 beats (e.g. after a loop or a stutter) it hard re-aligns instead. The trim is applied inside the worklet's tempo multiplier and does not change the pitch fader value shown to the user.
5. **Master beat clock** for Beat FX, SC FX (dub echo/space) and Groove Circuit layer effects: derived from the sync leader's effective BPM, or from tap tempo (`SHIFT + BEAT ▶` on hardware / TAP button) when a BPM override is active. `SHIFT + BEAT ◀` (AUTO) clears the override.

## 5. Analysis pipeline

```mermaid
sequenceDiagram
  participant U as User (import)
  participant L as LibraryService
  participant DB as IndexedDB / OPFS
  participant WF as waveform.worker
  participant AW as analysis.worker
  participant S as Pinia library store

  U->>L: select/drop audio files
  L->>DB: store original Blob (OPFS, fallback IDB) + TrackRecord (pending)
  L->>L: decodeForAnalysis (OfflineAudioContext, 44.1 kHz, PCM copy)
  L->>WF: transfer(channels[]) + sampleRate
  WF-->>L: 3-band peaks (60 cols/s) + overview, transfer channels back
  L->>AW: transfer(channels[]) + sampleRate, duration
  AW-->>L: BPM, first beat, confidence, key (Camelot), loudness, peak
  L->>DB: persist TrackAnalysis (grid, key, waveform, overview)
  L->>S: update track (done)
  L-->>L: applyAnalysisToDecks() if the track is already loaded
```

- Queue is sequential (one track at a time) so analysis never competes with live audio for CPU.
- BPM: low-weighted spectral-flux onset envelope → autocorrelation comb score with a 120-BPM log-normal prior → fastest strong candidate (avoids 3:2 and half-time aliases) → fine refinement → high-resolution energy-onset phase estimate in two windows → drift-corrected BPM + first beat.
- Key: power-weighted chroma from 55 Hz–2 kHz → Krumhansl-Schmuckler correlation over 24 keys → Camelot code.
- Waveform: complementary one-pole band split (bass < 160 Hz, drums > 3.5 kHz, mid residual) with per-column peaks → RGB multi-band display.
- Manual corrections (tap tempo, double/halve BPM, nudge grid, set grid at playhead) are persisted with the track record (`grid.manual`).

## 6. State & persistence

| Store | Contents | Persistence |
|---|---|---|
| `deck` | Per-deck UI/transport state, hot cues, saved loops, loop state, pad mode, sync flags | Hot cues + manual grids saved with the track record |
| `mixer` | 4 channel strips, crossfader settings, master/booth/headphone levels, cue flags, limiter state, mono, mic flag | Session only (except settings below) |
| `fx` | Beat FX state, tap-tempo override, Pad FX presets, active momentary Pad FX | Session |
| `groove` | Per-deck Groove layers, hardware swap banks, roll/trans/release momentary states, capture state | Captured loops PCM/metadata + slot/capture settings persisted in IndexedDB (`grooveLoops` store + `groove-loops-state` kv); restored at boot |
| `library` | Tracks, playlists, smart playlists, history, selection/search/sort, sampler slot metadata | IndexedDB (`tracks`, `playlists`, `smartPlaylists`, `history`, `assets`, `overrides`, `kv`) + OPFS |
| `midi` | Permission, devices, selection, activity, shift state, log ring buffer, overrides, learn state, latency stats | Overrides in IndexedDB (`overrides`) |
| `system` | Settings (layout, waveform zoom, jog behaviour, audio routing, feedback toggle…), audio/recording status, toasts, overlay flags | `AppSettings` in IndexedDB (`kv`) |

Audio assets: original imported files are written to the **Origin Private File System** (`assets/` directory) when available, falling back to Blob storage in IndexedDB. Decoded PCM is **not** cached across tracks: it lives only in the deck worklet that is playing it, so memory stays bounded by four decks.

## 7. MIDI layer

- `WebMidiService` wraps `navigator.requestMIDIAccess`, attaches every input, opens ports, re-enumerates on `statechange`, and forwards raw messages with device identity. UI-independent and unit-tested with a mocked `MIDIAccess`.
- `MidiMappingEngine` builds lookup tables from the profile + user overrides. It handles SHIFT state per deck channel, pad mode-in-note decoding, pad SHIFT channels, 14-bit MSB/LSB pairing, relative encoders, long-press notes, DECK side switching and the Note-60 velocity disambiguation ("control on" `0x7F` / "control off" `0x00`).
- `MidiActionDispatcher` translates generic action IDs into `DjController` calls (the only place that knows hardware-specific conventions such as jog loop-out adjust or SC FX global cycling).
- `LedFeedback` polls low-frequency store state and plain engine meter snapshots at 12.5 Hz and sends **only** documented MIDI-OUT messages, with a change cache so only changed LEDs transmit. Cache clears on device reconnect.
- `MidiService` glues everything, records the log (600 entries), computes MIDI→action latency, implements Learn mode and persists overrides.

See [MIDI_GRV6.md](MIDI_GRV6.md) for the complete message table.

## 7b. Visualisation layer (`src/visual`)

The 2D visualisation subsystem is a self-contained, read-only consumer of the same state that hardware MIDI and UI mutate:

```
Pinia stores + engine telemetry + engine.visualAnalysis
        │ captureVisualInput() → preallocated VisualInput snapshot (read-only, allocation-free)
        ▼
VisualMapper (pure profile-driven mapping: EQ/FILTER/SC FX/Beat FX/Pad FX/pitch/key/faders/crossfader/
              master/Groove/sampler/loops/audio) → VisualParams
        ▼
ReplayResolver → VisualReplay (deck loop timelines keyed by audio loop phase; FX/Pad roll history ring)
        ▼
VisualEngine (requestAnimationFrame only)
  ├─ CPU sims: GrayScott 128², Physarum 288×162, SpaceTree, SplatRosette, RGB=XYZ pattern brushes
  ├─ WebGL2 passes: stage/core backdrop → mesh petals/crystals, pattern ribbons, splats, tree, GPU sprites
  │                  → quarter-res blur & two-level bloom → history feedback → post to canvas
  └─ adaptive quality, resize, visibility suspend/resume, context-loss recovery, GPU disposal
        ▼
VisualizerPanel.vue (panoramic canvas + compact controls; <keep-alive> deactivate suspends rendering)
```

* `src/audio/engine/mixer-graph.ts` exposes 2048-pt `AnalyserNode` taps for channels 0–3 and master; `AudioEngine.tickMeters()` runs a `VisualAnalysisMeter` per bus into plain `engine.visualAnalysis` frames (bass/mid/high/level/rms/peak/transient/beatEnvelope). No audio-thread rendering or blocking is involved.
* `DeckEngine` telemetry now carries the worklet's slip-loop bounds (`rollActive`, `rollStartSec`, `rollEndSec`) so visual roll replay and loop timelines follow real audio timestamps.
* Rendering order, effect profiles, complete mapping tables, replay mechanics, budgets and tests are documented in [VISUALISATION.md](VISUALISATION.md).

## 7c. DDJ-GRV6 top control section (`src/components/controller`, Browse + Groove)

The first workspace row (`Grv6TopSection.vue`, above the visualiser and every deck/mixer knob) is split into two independent panels:

* **BrowseSection.vue** — Smart Rotary Selector (pointer/wheel/keyboard + 4-way ring + PUSH), DISCOVER, BACK, VIEW, PREVIEW, LOAD 3—1—2—4. It reads/mutates `useLibraryStore` (`browseView`, playlist/folder navigation, bounded `browseHistory` snapshots, Discover seeds from playing decks) and calls `DjController` browser methods (`browseRotate`, `browseMove`, `browsePress`, `browseBack`, `browseEnter`, `toggleDiscover`, `cycleBrowseView`, `togglePreview`, `togglePreviewPause`, `browseLoad`).
  * `src/utils/recommendations.ts` scores real library tracks with Camelot key, BPM (incl. half/double), artist, analysis loudness and duration; no external/fake suggestions.
  * `PreviewPlayer` routes only into `mixer.cueSum` and now supports play/switch, pause/resume, stop and polled progress; `dj.togglePreview` is a consistent stop/start toggle.
  * `browseLoad` wraps `loadTrackToDeck` with two-press replacement confirmation for playing decks and double-press Instant Double (same track/position/play from a playing source deck) or load-and-play.
* **GrooveTopSection.vue** — GAIN knob, DRUM SWAP 1–4 with per-slot captured-loop selectors, CAPTURE + length/target, DRUM ROLL 1–4 holds, DRUM RELEASE echo/reverb + LOCK. It drives the existing per-deck GrooveProcessor worklet: drums-only 16 s history ring, bar-grid-aligned capture, heuristic low-band kick transient routing into Drums, main-thread bounded reusable `grooveLoopBank` (max 12 loops) backed by IndexedDB persistence (`groove-loop-repo.ts` restores PCM/metadata/slots at boot), worklet loop slots with tempo/phase-synced crossfaded playback, smoothed roll/release envelopes, render-free `slotState` mirror. LOCK is reachable via UI, Shift+L, hardware DRUM RELEASE hold ≥ 650 ms, or a custom `groove.releaseLock` MIDI mapping. `syncTick()` sends transport state, active loop phase corrections and Discover playing-track seeds; `MidiActionDispatcher` routes the same DDJ-GRV6 MIDI messages to these methods. See [GRV6_TOP_SECTION.md](GRV6_TOP_SECTION.md).

## 8. Rendering performance

- Waveform/overview canvases draw once per `requestAnimationFrame`, reading the engine's interpolated playhead (`DeckEngine.currentPositionSec()`, which extrapolates from the last worklet status using `tempoRate × direction`). DPR is capped at 2.
- Waveform drawing aggregates real peak columns into one vertical bar per pixel column (max per band), draws beat grid lines behind the waveform, markers and playhead on top. No CSS animation is used for waveform motion.
- Meters (`MeterBar.vue`, Groove activity canvases) poll `engine.meters` in their own rAF loops.
- Tooltips are CSS-only (`data-tip`), avoiding component overhead.
- UI store updates from high-rate sources are throttled (limiter reduction ≤ 5 Hz, BPM clock phase 20 Hz).

## 9. Error handling

- AudioContext suspension/interruption → top banner + click/keypress resume; `context:interrupted` toast.
- Output routing failures (sink selection, stream playback blocked) → `error` events → toasts + diagnostics.
- Deck load failures → deck error banner + toast; analysis failures → status `error` with message on the track tooltip.
- MIDI permission denial/unsupported browser → status chips + connection wizard guidance; mapping engine still works with the simulator.
- Missing assets after clearing browser storage → load fails gracefully with a message; remove/re-import the track.
