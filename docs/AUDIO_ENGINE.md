# Audio engine

The audio engine (`src/audio/engine/`, `src/audio/worklets/`) is a plain TypeScript object graph around one `AudioContext`; it has no dependency on Vue or Web MIDI and can be driven directly (the e2e test does exactly that).

## Lifecycle

1. `AudioEngine.initialize({ latencyHint, sampleRate })` creates the `AudioContext` (browser default `interactive` hint, optional sample rate) and loads five worklet modules: `deck-processor`, `groove-processor`, `fx-processor`, `limiter-processor`, `recorder-processor` (self-contained `.js` files bundled as URLs — no transpilation needed inside `AudioWorkletGlobalScope`).
2. Nodes are constructed: 4 deck worklets, 4 groove worklets, 4 Pad FX units, 1 Beat FX unit, 4 SC FX units, limiter worklet, recorder worklet, `OutputRouter`, `MixerGraph`, `SamplerEngine`, `PreviewPlayer`.
3. `ensureStarted()` is attached to the first pointer/key gesture (autoplay policy) and resumes the context, then resumes bridged output streams.
4. `restart({ latencyHint, sampleRate })` tears everything down, rebuilds at the new configuration and lets the `DjController` reload loaded decks from OPFS/IndexedDB assets (positions, loops, hot cues, pitch, sync restored; sampler slots need reloading — documented in the wizard).
5. `teardown()` stops the meter timer, disposes nodes and closes the context (used by restart and available for tests).

## AudioWorklets

| Worklet | Instances | Input → Output | Highlights |
|---|---|---|---|
| `deck-processor.js` | 4 | none → stereo | Transport, varispeed + WSOLA key lock, loops (degenerate < 64-sample loops rejected), slip/roll, scratch, bend, search, censor; sequence-numbered commands echoed in statuses (forced status after transport commands); 96-sample de-click crossfade on jumps/pause/start; status every 8 quanta. |
| `groove-processor.js` | 4 | stereo → stereo | Heuristic 4-layer split, per-layer level/effects, hardware roll/trans/release, capture looper, RMS meters. |
| `fx-processor.js` | 9 (Beat FX, 4 Pad FX, 4 SC FX) | stereo → stereo | 19 Beat FX / 7 SC FX algorithms; `set` messages update parameters; buffers allocated lazily per effect. |
| `limiter-processor.js` | 1 | stereo → stereo | Instant-attack peak limiter (threshold −1 dBFS default, release 180 ms, hard ceiling 0.985), optional mono fold, reports gain reduction. |
| `recorder-processor.js` | 1 | stereo → stereo (sink) | Converts captured frames to 16-bit PCM in 0.5 s chunks and transfers them off the audio thread. |

All worklets are sample-accurate, avoid per-block allocations on their normal paths and communicate with the main thread only via `port.postMessage`.

Deck transport commands (`play`, `pause`, `seek`/`jump`, `slipJump`, `slipRelease`) carry a monotonic sequence number which the worklet echoes in every status; the main thread uses it to ignore stale replies. Transport discontinuities trigger a short ~2 ms crossfade from the last rendered sample into the new audio, removing clicks at hot-cue jumps, CUE preview start/stop and pause without changing positions, tempo or pitch.

### Beat FX algorithms (`fx-processor.js`)

| Effect | Type | DSP summary |
|---|---|---|
| Delay / Echo | send | Tempo-synced feedback delay line (time = selected beat length × (0.5 + TIME)), stereo linked, feedback 0.12–0.90. |
| Low Cut Echo | send | Echo with a 320 Hz one-pole high-pass inside the input/feedback path. |
| Ping Pong Delay | send | Mono-summed delay read at 1× and 2× the beat time on left/right. |
| Spiral / Helix | send | Two-grain (2048-sample Hann, hop 1024) variable-rate pitch shifter inside a feedback loop: Spiral +7…+12 semitones, Helix +5…+12 semitones per repeat. |
| Reverb | send | 6 parallel damped comb filters + 3 series all-pass filters per channel (Freeverb-style, right channel lengths +23 samples); feedback sets decay, depth sets damping. |
| Flanger | insert | Modulated short delay (0.3–5.8 ms), LFO 0.1–1.7 Hz, feedback, stereo phase offset. |
| Phaser | insert | 6 cascaded first-order all-pass stages per channel, LFO-swept coefficient, feedback. |
| Filter | insert | State-variable filter: Level/Depth below centre sweeps a 2-pole low-pass down to 120 Hz; above centre sweeps a high-pass up to 8 kHz; centre = dry. |
| Trans | insert | Gate cycling at the selected beat division; depth controls edge smoothing. |
| Roll | insert | Replays the last beat-length slice from a history buffer (crosses zero at activation). |
| Pitch | insert | Grain pitch shifter; Level/Depth 0.5 = unison, 0 = −12 st, 1 = +12 st. |
| Mobius Saw / Tri | insert | Tempo-synced saw/triangle LFO sweeping a resonant band-pass (4-beat cycle), mixed with dry. |
| Vinyl Brake | insert | Plays from a history buffer at a decreasing speed (1 − t)^1.7 over 2 beat lengths, producing a turntable spin-down. |
| Bit Crusher | insert | Quantisation (16 → ~2 bits) + sample-and-hold decimation (up to 29×). |
| Distortion | insert | `tanh` waveshaper, drive up to 31×, normalised. |
| Noise | insert | Xorshift white noise riser mixed into the dry signal. |

**Sound Color FX** (`sc:` prefix): bipolar resonant SVF filter (LPF left / HPF right), Dub Echo (echo with low cut, feedback 0.35–0.80, 0.75 beat), Noise, Sweep (flanger), Crush (bit crusher), Pitch (grain shifter down to −7 st), Space (reverb send).

**Parameter semantics**: LEVEL/DEPTH (`level`) is the primary intensity macro; WET blends dry/processed (send effects: dry + wet return; insert effects: crossfade); DEPTH, TIME, FEEDBACK are effect-specific as noted above. All are smoothed / per-block safe against zipper noise.

## Mixer implementation details

- **Trim**: −12…+12 dB (0 at knob centre), gain node ramped with `setTargetAtTime`.
- **EQ**: lowshelf 220 Hz, peaking 1.2 kHz Q 0.8, highshelf 7.5 kHz; knob centre 0 dB, boost up to +9 dB, cut down to −26 dB with a small dead zone; ramped 15 ms.
- **Channel filter**: dedicated Biquad HPF + LPF pair, bipolar −1 (LPF → 100 Hz) … +1 (HPF → 9 kHz), Q increases towards the extremes.
- **Channel fader**: audio taper, unity (0 dB) at 80 % travel, up to +6 dB at the top, silence at the bottom.
- **Crossfader**: Smooth (cos/sin constant power), Linear, Sharp (cut through the centre: `(1−2p)^0.7`, `(2p−1)^0.7`); reverse swaps sides; assignment A/B/THRU per channel. Gains are applied on both the direct-to-sum and direct-to-FX paths so Beat FX routing does not change the level.
- **Levels**: master, booth and headphone knobs map 0…1 → gain 0…1 (`p^1.2`), so they can never amplify past unity after the limiter.
- **Cue/monitor blend**: headphone mix 0 = full PFL cue, 1 = full master; MASTER CUE adds the master at unity. PFL is tapped pre-fader.
- **Limiter**: threshold −1 dBFS default, enabled by default; true-peak sample limiter with instantaneous attack (no overshoot possible on the limited samples) and smooth release; gain reduction reported to the UI at ~47 Hz (store throttled).

## Output routing (`OutputRouter`)

| Mode | Master | Headphones | Requirements |
|---|---|---|---|
| Separate device | `ctx.destination` (sink selectable via `AudioContext.setSinkId()` when available) | `cueIn` → `MediaStreamAudioDestinationNode` → hidden `<audio>` element with `HTMLMediaElement.setSinkId(headphoneSinkId)` | Chromium desktop (`HTMLMediaElement.setSinkId`); one extra device; autoplay requires a user gesture (engine resumes on first interaction). |
| Split stereo cue | left channel = mono master, right channel = mono cue (ChannelMergerNode, both mono-downmixed) | right channel of the same output | Any stereo output; use a splitter cable. Master is mono in this mode. |
| Off | `ctx.destination` | cue bus not routed anywhere | — |
| Booth | independent booth gain from the limiter output → media-element stream with own sink device | — | `HTMLMediaElement.setSinkId` + third device; otherwise booth is silent. |

Honest notes:

- A single stereo output cannot provide independent headphone monitoring except through split-cue.
- The media-element bridge may add some latency and can be affected by the OS mixer; this is inherent to the browser sandbox. Web pages cannot access raw ASIO/WASAPI multi-channel devices.
- Device switching while playing is allowed; routing changes use short ramps for the direct paths and rebuild only the router's own edges (the master meter and recorder tap stay attached).

## Recording

- Tap: `OutputRouter.masterIn` — i.e. post mixer, post Beat FX, post limiter, post master level (the actual master signal). Booth/headphone streams and the cue bus are not recorded. The optional microphone is recorded only if explicitly enabled (it feeds the master pre-limiter).
- `recorder-processor` converts to 16-bit PCM in the audio thread in 0.5 s chunks (24 000 frames at 48 kHz) and transfers each `ArrayBuffer` to the main thread; pause simply stops accumulation.
- On stop the chunks are assembled into a RIFF/WAVE file (`encodeWavFromPcm16`) and offered as a download (`mata-sound-recording-<timestamp>.wav`). Chunk memory is held as 16-bit arrays (≈ 5.5 MB/min stereo at 48 kHz); multi-hour sets are not spooled to disk.

## Performance & diagnostics

- **Latency**: `AudioContext.baseLatency` (processing) and `outputLatency` (estimated output) are shown in Audio Setup and Diagnostics. The app never promises a fixed latency — it depends on the OS, driver, browser and buffer chosen by the browser. `latencyHint` (`interactive` / `balanced` / `playback`) and sample rate can be changed in the wizard (engine restart).
- **Render load & underruns**: where the browser implements `AudioRenderCapacity` (Chromium), `averageLoad`, `peakLoad` and `underrunRatio` are collected continuously; elsewhere the toolbar shows “OK/—” and Diagnostics says “not observable in this browser”. Deck worklets additionally measure their own processing time when `performance` exists in worklet scope.
- **MIDI → action latency**: measured from message arrival to dispatched action (JavaScript side only) — average/max shown in Monitor and Diagnostics.
- **Track loading**: measured PCM→worklet time per deck (`loadTimeMs`, also in Diagnostics).
- **Suspension handling**: context state changes update the toolbar; suspension shows a resume banner and a toast; the first user gesture resumes.
- **Memory hygiene**: PCM is transferred (zero-copy) into worklets, never duplicated in JS after load; the library keeps only compact analysis data (3-band peaks, overview, grid, key) in IndexedDB; groove/fx working buffers are allocated lazily.

## Visual analysis taps (read-only)

For the 2D visualisation engine (`docs/VISUALISATION.md`), the mixer's existing analysers were raised to 2048-point FFTs and `MixerGraph.readVisualAnalyser(bus, freqDbOut, timeOut)` was added:

- **Per-deck/channel buses** (`0..3`): the post-fader, pre-crossfader channel analyser (after trim → EQ → SC FX → channel filter → fader).
- **Master bus** (`'master'`): the analyser on `output.masterIn` (post limiter, post master level), the same signal that feeds the recorder.

`AudioEngine.tickMeters()` (33 ms timer, main thread) reads those taps and updates one `VisualAnalysisMeter` per bus (`src/audio/analysis/visual-analysis.ts`) into plain `engine.visualAnalysis.channels[0..3]` / `.master` frames: band energies (bass 28–180 Hz, mid 180–1800 Hz, high 1800–9000 Hz), curved level, RMS, peak, transient and a bass-flux beat envelope with 170 ms refractory. Nothing is computed in or posted to the audio worklets, so audio processing is unaffected. The visual engine only reads these plain numbers from its snapshot.


## Groove top-section DSP & preview transport additions

* **GrooveProcessor** (`src/audio/worklets/groove-processor.js`): drum-loop replacement slots (`loadDrumLoop`/`clearDrumLoop`/`drumSwap`/`syncDrumPhase`), transport gate (`transport`), drums-only 16 s capture history ring, heuristic low-band kick transient gate into Drums (complementary sum preserved), bar-grid offset capture (`capture { bars, offsetSec }`), capture preview cursor, smoothed DRUM ROLL/DRUM RELEASE, and `slotState`/`captureBuffer` messages. Per-sample processing stays allocation-free; PCM copies/allocations happen only on the user's CAPTURE/loop-assignment messages.
* **`GrooveEngine`** mirrors `drumSwapState` and forwards transport/loop/phase commands; **`grooveLoopBank`** (`src/audio/engine/groove-loop-bank.ts`) stores the bounded reusable captured-loop PCM on the main thread. **`groove-loop-repo.ts`** persists loop PCM/metadata and slot/capture assignments in IndexedDB (`grooveLoops` store, DB v2) and restores them into the bank + worklets on boot.
* **`PreviewPlayer`**: now exposes `active`/`playing`/`paused`/`currentTime`/`duration`/`progress` with pause/resume/stop; still connected only to the cue/headphone bus (`mixer.cueSum`), never to the master sum.
