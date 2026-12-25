# Groove Circuit

Groove Circuit is a permanent, prominent panel in the main workspace (between the deck row and the FX/pads/library row) and a real per-deck AudioWorklet processor (`src/audio/worklets/groove-processor.js`). It is controlled from the screen and from the DDJ-GRV6's dedicated Groove Circuit buttons.

## What it does — and what it does not

> **Mode badge in the UI: `SPECTRAL DSP · HEURISTIC — NOT AI STEMS`.**
>
> Groove Circuit currently runs in **Spectral DSP mode**. A stereo track is split in real time into four complementary layers using filters and stereo-centre extraction. This is a genuine audio-processing technique that lets you mute, rebalance and effect percussive highs, bass, centre mids and the residual side content independently — but it is **not** neural source separation. Vocals in the side channel will end up in Melody, a centred synth can land in Vocals, kick drums partly live in Bass, and so on. No stem model is bundled and no true AI stems are claimed.

### Spectral DSP layer definitions (complementary — sum = original)

For each stereo sample frame `(L, R)`:

| Layer | Extraction | Typical content |
|---|---|---|
| **Bass** | One-pole low-pass of the mid signal `(L+R)/2` below 160 Hz, written to both channels (mono) | Kick fundamental, bassline |
| **Drums** | High band: `x − LP(x)` per channel above 3.5 kHz | Hi-hats, cymbals, snare noise, air |
| **Vocals** | Centre component of what remains after Bass and Drums, high-passed at ≈ 200 Hz | Lead vocals, centred synths/snares |
| **Melody** | Residual: `remaining − Vocals` (side content + low/high residual differences) | Wide synths, pads, guitars, reverb tails |

Because the four layers are computed by subtraction, they **reconstruct the input exactly** when every layer is enabled at 100 % with no effects. There is no added latency beyond filter state; CPU cost is a handful of one-pole filters plus per-layer effects.

### Per-layer controls

Each layer strip (Drums, Bass, Melody, Vocals) provides:

- **ON/OFF** — bypasses the layer (same effect as a layer swap for that layer).
- **LEVEL** — 0–150 %, default 100 %. Drums level is additionally multiplied by the hardware GAIN knob (centre 0.5 = ×1.0, left 0 = ×0, right 1.0 = ×2.0).
- **Effect** — `No effect`, `Filter sweep` (one-pole LPF 18 kHz → 180 Hz by PARAM), `Trance gate` (beat-synced gate, duty 25–75 % by PARAM), `Trans chop` (8-step chop at half the beat division, density by PARAM), `Beat echo` (feedback echo with delay = SYNC beat length, feedback by PARAM, saturated feedback path), `Beat roll` (replays the last SYNCE beat-length slice of the layer; WET sets roll depth).
- **PARAM / WET** knobs (disabled when effect = none).
- **SYNC** — beat division 1/8, 1/4, 1/2, 1, 2, 4 beats relative to the deck's current effective BPM (updates automatically with pitch/sync).
- **Reset** (per layer) and **RESET** (all layers + hardware swaps on that deck).
- **Activity meter** — 14-segment canvas fed by real RMS values posted by the worklet every ~512 samples.
- **Deck target** A/B/C/D in the panel header (follows the focused deck).

### Hardware DRUM SWAP mapping

The DDJ-GRV6's four DRUM SWAP buttons correspond to two "banks" of four swaps, active on the deck channel they are sent on:

| Button | Bank A | Bank B |
|---|---|---|
| DRUM SWAP 1 | take out kick → mutes **Drums** | take out bass → mutes **Bass** |
| DRUM SWAP 2 | take out hi-hats → mutes **Drums** | take out instruments → mutes **Melody** |
| DRUM SWAP 3 | take out all drums → mutes **Drums** | take out vocals → mutes **Vocals** |
| DRUM SWAP 4 | everything but drums → mutes Bass, Melody, Vocals | everything but vocals → mutes Drums, Bass, Melody |

- **SHIFT + DRUM SWAP 1 / 2** selects Bank A / Bank B; **SHIFT + DRUM SWAP 3 / 4** selects Single (one swap at a time per bank) / Multi (swaps add up). This follows the DDJ-FLX6-family convention documented by the openDJ project.
- Each bank keeps its own 4-button state, so swaps set in Bank A remain effective when you switch to Bank B (the LED row shows the active bank's buttons; shift LEDs indicate bank A / bank B / single / multi).
- Swaps and manual layer ON/OFF are independent: a layer only sounds when it is ON in the panel **and** not muted by any active swap.

### Momentary hardware functions (drums layer)

| Hardware | Behaviour |
|---|---|
| **DRUM ROLL 1–4** (hold) | Beat-synced roll of the Drums layer only (other layers keep playing): lengths 1/8, 1/4, 1/2, 1 beat. Implemented by replaying the pre-effect drums signal from a ring buffer. |
| **SHIFT + DRUM ROLL 1–4** (DRUM TRANS, hold) | Beat-synced 50 % chop of the Drums layer at 1/8…1 beat. |
| **DRUM RELEASE** (hold, tilt forward or backward) | Dry drums layer is muted while an echo tail (delay = 3/16 beat, feedback 0.6) rings out; releasing restores dry drums. |
| **SHIFT + DRUM RELEASE** (hold) | Same but with a denser, faster tail (70 ms delay, feedback 0.8) labelled reverb release. |
| **CAPTURE** | Grabs the last `captureBars` bars (1, 2, 4 or 8; capped at 8 s) of the deck's post-Groove output from a rolling history buffer, applies a short fade at the loop seam and loops it in place. Press again to return to live playback. |
| **SHIFT + CAPTURE** | Cycles capture length 1 → 2 → 4 → 8 bars. |

Hardware notes: DRUM RELEASE tilt-forward and tilt-backward both send note 36 (the controller does not distinguish them in MIDI-IN); the SHIFT variants send 38 and 39 and are both treated as the reverb release. There is no documented MIDI-OUT for DRUM RELEASE, so its LED cannot be updated from software. LED feedback for swaps, roll and capture uses the documented Note-On echoes (see `docs/MIDI_GRV6.md`).

## Worklet implementation notes

- Buffers are allocated lazily only when needed: layer roll history (4 s stereo per layer when `roll` is selected), echo lines (4 s stereo per layer when `echo` is selected), drums ring buffer (4 s) for hardware roll/release, release tail buffer (2 s), and the post-Groove capture history (8 s stereo, allocated on engine start → ~3 MB per deck).
- Capture history records the post-Groove output continuously, so CAPTURE can grab material that has already played.
- The tempo message sets `beatSec` (seconds per beat from the deck's effective BPM) and recomputes every layer's `divSec`.
- All per-layer math runs on plain floats inside `process()`; no allocations occur during rendering.

## Planned: true AI source separation

True 4-stem separation (vocals / drums / bass / other) would use an inference backend such as **ONNX Runtime Web** (WebGPU or WASM + SIMD threads) in a dedicated worker, run **offline as a pre-processing step** before a track is played so live audio is never interrupted, with stems cached in OPFS/IndexedDB. The intended extension point is `src/audio/stems/separation-provider.ts`:

- `StemSeparationProvider` describes capabilities, model info and an offline `separate(pcm, sampleRate, onProgress) → four stereo stems`.
- The deck processor would be extended to play four stem buffers in lockstep, and the Groove processor would apply its level/FX/wet controls to true stems instead of the heuristic layers.
- The UI must continue to clearly label the active mode (`spectral-dsp` vs `ai-stems:<model>`), and CAPTURE/roll/trans would operate on real stems.

Until such a provider is installed and a model is bundled, the application intentionally offers and labels only **Spectral DSP (heuristic)**. The "Stems" performance pad mode controls these four heuristic layers (pads 1–4 mute, pads 5–8 solo) and its hint text says so.
