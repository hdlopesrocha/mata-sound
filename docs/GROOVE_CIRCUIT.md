# Groove Circuit

Groove Circuit is available in two linked places that control the same per-deck AudioWorklet processor (`src/audio/worklets/groove-processor.js`):

1. **DDJ-GRV6 top control section (Groove Circuit panel)** — dedicated GAIN knob, four DRUM SWAP buttons with loop-assignment selectors, CAPTURE, four DRUM ROLL hold sections and DRUM RELEASE + LOCK. This panel sits at the very top of the workspace above all knobs/potentiometers (`BrowseSection` + `GrooveTopSection`).
2. **Detailed layer panel** below the deck row — the four heuristic layers (Drums, Bass, Melody, Vocals) with per-layer ON/OFF, LEVEL, effect, PARAM/WET, SYNC, activity meters and the legacy hardware swap-bank indicators.

Both panels are driven from screen controls and from the DDJ-GRV6's dedicated Groove Circuit MIDI messages.

## What it does — and what it does not

> **Mode badge in the UI: `SPECTRAL DSP · HEURISTIC — NOT AI STEMS`.**
>
> Groove Circuit runs in **Spectral DSP mode**. A stereo track is split in real time into four complementary layers using filters and stereo-centre extraction. This is genuine audio processing that lets you mute, rebalance and effect percussive highs, bass, centre mids and the residual side content independently — it is **not** neural source separation. Vocals in the side channel will end up in Melody, a centred synth can land in Vocals, kick drums partly live in Bass, and so on. No stem model is bundled and no true AI stems are claimed.

### Spectral DSP layer definitions (complementary — sum = original)

For each stereo sample frame `(L, R)`:

| Layer | Extraction | Typical content |
|---|---|---|
| **Bass** | One-pole low-pass of the mid signal `(L+R)/2` below 160 Hz, written to both channels (mono), minus transient kick attacks routed to Drums | Steady bassline / low sustain |
| **Drums** | High band `x − LP(x)` per channel above 3.5 kHz **plus** a transient-gated share of the < 160 Hz band | Hi-hats, cymbals, snare noise, air, kick attacks (~110 ms low-band burst on fast envelope rise) |
| **Vocals** | Centre component of what remains after Bass and Drums, high-passed at ≈ 200 Hz | Lead vocals, centred synths/snares |
| **Melody** | Residual: `remaining − Vocals` (side content + low/high residual differences) | Wide synths, pads, guitars, reverb tails |

The low-band transient gate (6 ms attack vs 160 ms slow envelope, 0.25 s start/reset warm-up) is still a
lightweight heuristic: it can also catch strong bass attacks, but it brings kick attacks into the Drums
layer and captured loops without changing latency. Because the four layers are computed by subtraction,
they **reconstruct the input exactly** when every layer is enabled at 100 % with no effects. CPU cost is
a handful of one-pole filters/envelopes plus per-layer effects.

### Per-layer controls (detailed panel)

- **ON/OFF** — bypasses the layer (same effect as a layer swap for that layer).
- **LEVEL** — 0–150 %, default 100 %. Drums level is additionally multiplied by the GAIN knob (centre 0.5 = ×1.0, left 0 = ×0, right 1.0 = ×2.0) and by the same GAIN for the drum-loop replacement/capture path.
- **Effect** — `No effect`, `Filter sweep` (one-pole LPF 18 kHz → 180 Hz by PARAM), `Trance gate` (beat-synced gate, duty 25–75 % by PARAM), `Trans chop` (8-step chop at half the beat division, density by PARAM), `Beat echo` (feedback echo with delay = SYNC beat length, feedback by PARAM, saturated feedback path), `Beat roll` (replays the last SYNC beat-length slice of the layer; WET sets roll depth).
- **PARAM / WET** knobs (disabled when effect = none).
- **SYNC** — beat division 1/8, 1/4, 1/2, 1, 2, 4 beats relative to the deck's current effective BPM (updates automatically with pitch/sync).
- **Reset** (per layer) and **RESET** (all layers + hardware swaps on that deck).
- **Activity meter** — 14-segment canvas fed by real RMS values posted by the worklet every ~512 samples.
- **Deck target** A/B/C/D in both panel headers (follows the focused deck).

## Top control section — DDJ-GRV6 Groove Circuit

| Control | Real behaviour |
|---|---|
| **GAIN** (knob, centre = 100 % unity, 0–200 %) | Controls the Groove Circuit drums/percussion path only: original Drums layer, captured-loop preview and any active DRUM SWAP replacement loop. It never changes deck, channel or Master volume. The live activity meter and audio level follow the knob in real time; double-click resets to centre. |
| **DRUM SWAP 1–4** | Each slot has its own loop-assignment selector (any stored captured loop, or empty). Pressing an assigned slot engages/toggles **real drum-loop replacement** in the worklet: the heuristic Drums layer is crossfaded out and replaced by the assigned captured loop, while Bass, Melody and Vocals continue live. Playback is tempo-resampled to the current deck BPM and phase-aligned to the deck beat grid; switching buttons crossfades between loops. The active button/LED blinks only while the worklet is actually engaged. Empty slots are visibly unavailable in the top section (press CAPTURE first); hardware DRUM SWAP on an empty slot keeps the legacy layer-swap bank behaviour. |
| **CAPTURE** | Extracts the last `captureBars` bars (1, 2, 4 or 8; default 2) of the track's **drums-only** heuristic layer from a continuous 16 s history ring. Capture length is bar/beat-grid based (`bars × 4 × beatSec`), capture end is aligned to the last bar boundary using the deck's beat grid (or BPM-derived phase when a grid is absent), and short edge fades keep the loop seam click-free. The captured loop is stored in a reusable, bounded loop bank (max 12 loops, stereo PCM, shared by all decks/slots) **and persisted to IndexedDB** so it survives a page reload; it loops in place as a drums preview while CAPTURE is active. Pressing CAPTURE again stops the preview loop; the stored loop remains assigned. Capture status is reported visibly (`CAPTURING` → `CAPTURED · STORED` or a clear error if not enough drum history has played yet). |
| **Capture length / target** | Cycles 1 → 2 → 4 → 8 bars (`SHIFT + CAPTURE` on hardware) and selects where a newly captured loop auto-assigns (`AUTO` = first empty slot, or SWAP 1–4). Per-deck length/target and all DRUM SWAP slot assignments are saved and restored with the loops after reload. |
| **Captured loops (`LOOPS n` / CLEAR)** | Shows the number of reusable captured loops; captured loops + assignments are restored on boot into the Groove worklets. CLEAR removes them from the bank and IndexedDB and detaches them from every DRUM SWAP slot/worklet buffer on all decks. Individual slots can be reassigned at any time with the per-slot selectors. |
| **DRUM ROLL 1–4** (hold) | Beat-synced roll of the Groove Circuit drums signal only (original drums, captured preview or active DRUM SWAP loop), lengths 1/8, 1/4, 1/2 and 1 beat relative to the deck's effective BPM. Implemented by replaying the drums ring history; an 8 ms crossfade envelope gives click-free start/stop. Releasing returns smoothly to live drums; the deck/master never stop. |
| **DRUM RELEASE** (hold) | Smoothly crossfades the Groove Circuit drums into the already-warm echo/reverb-style delay tail (Echo mode: delay ≈ 3/16 beat, feedback 0.6; Reverb mode: 70 ms, feedback 0.8). Release fades back to dry drums with a 5 ms declick ramp. Only the drums path is affected. |
| **DRUM RELEASE LOCK** | Distinct violet locked state. LOCK latches DRUM RELEASE on (activating the selected mode if it was idle) so it stays active after releasing the momentary button; pressing LOCK again unlocks and smoothly stops the effect unless the button is still held. Reachable from the screen button, **Shift+L** keyboard shortcut, **holding hardware DRUM RELEASE ≥ 650 ms** (press again while locked to unlock), or a custom MIDI Learn mapping of `groove.releaseLock`. |
| **Echo / Reverb mode chip** | Selects the DRUM RELEASE character (hardware `SHIFT + DRUM RELEASE` selects Reverb). |

## Hardware DRUM SWAP mapping

The DDJ-GRV6's four DRUM SWAP buttons (and SHIFT variants) still send the documented Groove Circuit MIDI notes per deck channel:

- **With a captured loop assigned to DRUM SWAP slot N**: DRUM SWAP N engages/toggles that replacement loop (tempo/phase synced as above).
- **With the slot empty (legacy fallback)**: the original two-bank layer-mute semantics remain for backward compatibility:

| Button | Bank A (empty slot) | Bank B (empty slot) |
|---|---|---|
| DRUM SWAP 1 | take out kick → mutes **Drums** | take out bass → mutes **Bass** |
| DRUM SWAP 2 | take out hi-hats → mutes **Drums** | take out instruments → mutes **Melody** |
| DRUM SWAP 3 | take out all drums → mutes **Drums** | take out vocals → mutes **Vocals** |
| DRUM SWAP 4 | everything but drums → mutes Bass, Melody, Vocals | everything but vocals → mutes Drums, Bass, Melody |

- **SHIFT + DRUM SWAP 1 / 2** selects Bank A / Bank B; **SHIFT + DRUM SWAP 3 / 4** selects Single / Multi for the legacy bank swaps.
- Swaps and manual layer ON/OFF are independent: a layer only sounds when it is ON in the panel **and** not muted by any active legacy swap.
- Hardware LEDs: DRUM SWAP 1–4 LED feedback follows active replacement slots or legacy swap flags; CAPTURE blinks while active; DRUM ROLL LEDs follow the held division.

## Other hardware Groove messages

| Hardware | Behaviour |
|---|---|
| **DRUM ROLL 1–4** (hold) | Same as the UI DRUM ROLL hold sections (1/8, 1/4, 1/2, 1 beat, smoothed). |
| **SHIFT + DRUM ROLL 1–4** (DRUM TRANS, hold) | Beat-synced 50 % chop of the Drums layer at 1/8…1 beat. |
| **DRUM RELEASE** (hold, tilt forward or backward) | Echo release on the drums path; respects LOCK when latched. Hold ≥ 650 ms to latch LOCK; press again while locked to unlock. |
| **SHIFT + DRUM RELEASE** (hold) | Reverb-style faster/denser release on the drums path; same ≥ 650 ms hold-to-LOCK gesture. |
| **CAPTURE** | Toggles the drums-loop capture/preview (same as UI CAPTURE). |
| **SHIFT + CAPTURE** | Cycles capture length 1 → 2 → 4 → 8 bars. |

Hardware notes: DRUM RELEASE tilt-forward and tilt-backward both send note 36 (the controller does not distinguish them in MIDI-IN); SHIFT variants send 38/39 and are both treated as the reverb release. There is no dedicated physical LOCK note and no documented MIDI-OUT for DRUM RELEASE, so its hardware LED cannot be updated from software; software detects the hold gesture on the existing release notes. LED feedback for swaps, roll and capture uses the documented Note-On echoes (see `docs/MIDI_GRV6.md`).

## Worklet implementation notes

- **Buffers** are allocated lazily only when needed: layer roll history (4 s stereo per layer when `roll` is selected), echo lines (4 s stereo per layer when `echo` is selected), drums ring buffer (4 s) for hardware roll/trans/release, release tail buffer (2 s), drums-only capture history ring (16 s stereo, allocated on first process) and up to 4 DRUM SWAP loop buffers per deck (structured-cloned from the reusable main-thread bank only on assignment).
- **Capture history** records the pre-replacement drums layer output continuously; CAPTURE copies the bar-aligned segment, applies 256-sample edge fades, starts a synchronized preview cursor (`offset` from the bar boundary) and posts the PCM copy to the main-thread `grooveLoopBank` + metadata in `grooveStore.capturedLoops`. Main-thread persistence (`src/services/groove-loop-repo.ts`) writes PCM + metadata to IndexedDB (`grooveLoops` store, DB v2) and slot/capture settings to kv; boot restores them and re-sends worklet slot buffers.
- **Phase/tempo sync**: DRUM SWAP loop playback uses a fractional cursor with tempo ratio `captureBeatSec / currentBeatSec`; the main thread computes the engaged loop's beat-grid phase on activation and sends periodic phase corrections from `syncTick()` (only nudging when genuinely out of phase to avoid jitter). Loops advance only while the deck is playing; pausing resumes at the matching phase. Capture preview uses the same tempo ratio.
- **Declick / smoothing**: 8 ms one-pole envelopes crossfade DRUM SWAP slots (multiple slots mix while switching), capture preview, DRUM ROLL and DRUM RELEASE; all smoothing is per-sample and sample-rate independent.
- **Tempo message** sets `beatSec` (seconds per beat from the deck's effective BPM) and recomputes every layer's `divSec`.
- **Real-time discipline**: all per-sample math runs on plain floats/typed arrays inside `process()` with no allocations in normal rendering. Captured-loop/echo/roll storage is bounded; clearing loops or resetting releases references.

## Planned: true AI source separation

True 4-stem separation (vocals / drums / bass / other) remains **planned, not implemented**: it requires a bundled inference runtime/model (e.g. **ONNX Runtime Web** with WebGPU or WASM + SIMD threads) and no such model is shipped in this build. The heuristic low-band transient gate improves kick capture, but it is still DSP, not a neural stem separator. When a provider is added it should run **offline as a pre-processing step** before a track is played so live audio is never interrupted, with stems cached in OPFS/IndexedDB. The intended extension point is `src/audio/stems/separation-provider.ts`:

- `StemSeparationProvider` describes capabilities, model info and an offline `separate(pcm, sampleRate, onProgress) → four stereo stems`.
- The deck processor would be extended to play four stem buffers in lockstep, and the Groove processor would apply its level/FX/wet/capture/DRUM SWAP controls to true stems instead of the heuristic layers.
- The UI must continue to clearly label the active mode (`spectral-dsp` vs `ai-stems:<model>`), and CAPTURE/DRUM SWAP/roll/trans would operate on real stems.

Until such a provider is installed and a model is bundled, the application intentionally offers and labels only **Spectral DSP (heuristic)** — no AI stems are claimed or faked. The "Stems" performance pad mode controls these four heuristic layers (pads 1–4 mute, pads 5–8 solo) and its hint text says so.
