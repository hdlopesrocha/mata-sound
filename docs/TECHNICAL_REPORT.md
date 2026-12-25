# CUE & HOT CUE System — Technical Report

**Date:** 2026-12-25
**Scope:** Independent main CUE / HOT CUES A–H, conflict resolution, classic paused-CUE placement with post-hot-cue protection, pointer handling, overview strip, IndexedDB persistence of waveform analysis + cues, Quantize, waveform markers, and test coverage.
**Codebase note:** the request mentions `vulkan-engine`; this repository is **MATA Sound** and contains no `vulkan-engine` directory. The deck/audio engine lives in `src/audio/` (`AudioWorklet` transport `src/audio/worklets/deck-processor.js`, engine wrapper `src/audio/engine/deck-engine.ts`) with the application transport façade in `src/app/dj.ts`.

---

## 1. Requested contract

1. **Main CUE** — the DJ-selected playback starting point.
   - While paused/stopped: CUE sets & saves the current position as the main cue (standard CDJ behaviour) and previews playback from it while held; release pauses at the main cue.
   - During playback: CUE pauses playback and returns to the main cue.
   - PLAY while holding CUE continues normal playback from the current position.
2. **HOT CUES A–H** — eight independent hot cue points per deck that can be placed anywhere to instantly access sections, trigger repetitions/rhythmic effects and prepare drops/transitions.
3. **Independence**:
   - Main CUE and the eight HOT CUE points use **separate playback position variables and independent logic**.
   - Creating, triggering, modifying or deleting a HOT CUE must **never overwrite, move or reset the main CUE point**.
   - Using or modifying the main CUE must **never affect any HOT CUE**.
   - After triggering **any** HOT CUE, pressing the main CUE button must **always return playback to the original main cue**, paused, without overwriting it — even if the deck was paused at the hot-cue position in the meantime.
4. **Retained capabilities**: Quantize (ON: grid-aligned main/hot-cue placement and hot-cue triggering; OFF: exact), colour-coded A–H pads, markers on waveform + overview, per-track persistence/restoration, SHIFT/right-click deletion, de-click crossfade, sequence-guarded worklet sync, loop independence and degenerate-loop guard.

---

## 2. Root causes found and fixed

The user reported that the CUE/HOT CUE system was still not working after the previous iteration. Reproducing with **real mouse clicks, default autoplay policy and UI-only interaction** (plus data inspection after a full page reload) exposed five concrete defects:

| # | Defect | Effect / repro | Fix |
|---|---|---|---|
| 1 | **Paused CUE stopped setting the main cue** | The previous iteration made CUE a pure "return" button. Pausing at a chosen point and clicking CUE jumped back to the old cue (usually 0) instead of setting the new main cue, so the DJ could not select the cue reference with CUE at all. Reproduced with real clicks: paused at 1.76 s → CUE jumped to 0.00 s and `cuePoint` stayed 0. | Restored classic paused-CUE behaviour: while paused/stopped, CUE sets & saves the current position as the main cue (snapped per Quantize) and previews from it while held; release pauses at the new main cue. Hot-cue independence is preserved by `fromHotCue` + the paused position: after a hot cue is triggered, CUE during playback always pauses at the original main cue; if paused on/near that hot cue, CUE previews/returns to the original main cue without overwriting it. |
| 2 | **`@pointerleave="cueUp"` released CUE prematurely; no pointer capture** | Moving the mouse off the CUE button while holding it (e.g., to click PLAY, or dragging slightly) fired `pointerleave → cueRelease`, pausing/rewinding the preview before PLAY landed. Real-mouse PLAY-while-holding-CUE failed (`preview 4.06 → latched 4.00`). | Removed `@pointerleave` from CUE and hot-cue pads; added `setPointerCapture()` on pointerdown so `pointerup` is reliably delivered even if the pointer leaves the button. |
| 3 | **Overview strip collapsed to a 24 px sliver** | `.ov-wrap` used `flex: 0 0 24px` (intended as height) in a horizontal flex row, so the overview canvas was 40 px wide and clipped; click-to-seek only worked in that tiny left region, and hot-cue markers were unusable. Measured `ovWrap.w = 24`, canvas 40 px. | Changed to `flex: 1 1 auto; min-width: 0;` — overview now spans the deck width (~292 px at 1920 viewport), all 8 markers are visible and click-to-seek works across the track. |
| 4 | **Persistence destroyed waveform analysis (`Uint8Array` → plain object)** | `stripTrackForStorage` in `dj.ts` and `toPlain` in `library-service.ts` used `JSON.parse(JSON.stringify(...))`. This converted `analysis.waveform/overview` typed arrays into `{ "0":.., "1":.. }` objects before saving to IndexedDB. After a page reload, `waveform.low.length` was undefined → blank waveforms, missing hot-cue/cue markers. Reproduced: after reload `waveType=[object Object], waveLen=null`. | Added `clonePlain` (deep clone preserving typed arrays, arrays, Date, unwrapping Vue proxies) in `src/utils/clone.ts`; used it for track saves and engine-restart deck snapshots. Added `reviveBytes` + `restoreTrackRecord()` so records already corrupted by older builds are revived (or re-queued for analysis) when loaded from IndexedDB. |
| 5 | **Right-click on a hot cue triggered it before deleting** (previously fixed, retained) | `pointerdown` fired for any button; right-clicking an assigned pad jumped to it and started playback before the context-menu delete. | Primary-button-only guard (`e.button === 0`) on CUE/hot-cue/performance pads. |
| 6 | **Sync phase-correction race after CUE paused a follower** (found on audit while adding the sync tests) | `syncTick()` ran `updateFollower()` for every synced deck using the worklet telemetry `playing` flag. Right after CUE paused a synced follower, the old worklet status could still say "playing", letting the phase PLL issue an aligning seek that moved the deck away from the main cue it had just been parked on. | `syncTick()` now skips followers unless the deck is **logically playing** (`d.playing`) and not in a CUE preview; CUE-returned decks stay exactly at the main cue. Covered by the sync tests (e2e 10c–10f + hardware deck-B CUE test H9). |
| 7 | **Audio-engine restart lost the playhead position for paused/stopped decks** (found by the new edge-case suite) | `afterEngineRestart()` read `deckPosition()` from the **new** engine, whose telemetry starts at 0. Demo: paused at main cue 6.631 s → restart at 44.1 kHz → position 0.000 s; pressing Play started at 0 instead of the parked cue. The old smoke test masked it (`abs(posDelta) < 4` while a deck was playing). | `restartAudioEngine()` snapshots each deck's exact logical position before teardown; `afterEngineRestart()` reloads with that `startSec`, restores paused/ended flags and transport mode, and keeps cue/hot-cue/waveform data. Verified by e2e R1–R2 (`pos=6.631` preserved, waveform `Uint8Array` renders, CUE/hot cues work). |
| 8 | **CUE/pads ignored non-pointer activation (`element.click()`, keyboard Enter, mousedown/mouseup-only)** | CUE and hot-cue pads only listened to `pointerdown`/`pointerup`. Playwright-style real clicks worked, but programmatic `.click()` (also used by keyboard Enter on a focused button and by automation/accessibility tools) and synthetic mousedown/mouseup-only events did nothing — the buttons appeared dead. | Added guarded `@click` fallbacks (detail=0 / no recent pointer) and `@mousedown`/`@mouseup` fallbacks on CUE, deck hot-cue pads and the Performance Pads panel; real pointer sequences are detected via timestamps (updated on pointerup) so they never double-fire. Covered by e2e D1–D7. |
| 9 | **Sticky `fromHotCue` blocked classic paused-CUE placement everywhere after any hot cue** | After triggering any hot cue in the session, every later paused CUE press returned to the old main cue instead of setting a new one — even at completely unrelated positions. This made the CUE button appear broken after using hot cues. | The hot-cue reference protection now only applies while the paused playhead sits on/near the just-triggered hot cue (1 s / ~2 beat window). A paused CUE anywhere else always sets & saves a new main cue; explicit seeks also clear `fromHotCue`. Covered by unit test and e2e D4 + 9d2/9d3. |

Additional retained fixes from earlier iterations: 96-sample (~2 ms) allocation-free de-click crossfade in the worklet; monotonic command `seq` echoed in statuses + stale-reply filtering + pending seek target; 64-sample degenerate-loop guard; hot-cue markers on waveform/overview; A–H colours/labels; persistence of `track.cuePoint` and `track.hotCues`.

---

## 3. Final behaviour

### 3.1 Main CUE (separate variable `deck.cuePoint`, persisted `track.cuePoint`)

| Input | Deck state | Result |
|---|---|---|
| **CUE down** | Paused/stopped, away from main cue, and not sitting on a just-triggered hot cue | Sets & saves the current playback position as the main cue (snapped to nearest beat when Quantize ON, exact when OFF), persists it, and starts a **hold preview** from it (`cueHeld`, `cuePreview`). Works after hot-cue usage too. |
| **CUE down** | Paused/stopped at the main cue (± 40 ms) | Hold preview from the existing main cue; cue not rewritten. |
| **CUE down** | Paused/stopped **on/near the hot cue that was just triggered** (`fromHotCue && atHotCue`, tolerance ≈ 1 s / 1.5 beats) | Returns to the **original main cue** and previews while held; **never overwrites** it with the hot-cue position. Clears `fromHotCue`. |
| **CUE down** | Playing (normal or slip jump) | `pause` + `seek(mainCue)` → **pauses playback at the main cue**; clears `fromHotCue`. Release afterwards only clears the button visual. |
| **CUE down** | Ended | Previews from the saved main cue; the end position never overwrites it. |
| **CUE up** | Hold preview active | `pause` + `seek(mainCue)` → **pauses at the main cue**. |
| **CUE up** | After play→CUE pause, after PLAY latched, stray release | Only clears the button visual; no pause/play/seek/cue change. |
| **PLAY** | CUE hold preview active | **Continues normal playback from the current position** (latches: clears hold flags, keeps playing, no seek/restart; clears `fromHotCue`). Later CUE release is a no-op. |
| **PLAY** | Paused | Resumes from the paused position (never jumps to the cue). |
| **PLAY** | Stopped / loaded | Starts from the parked position (load parks at the saved main cue). |
| **PLAY** | Ended / near end | Seeks to the main cue and plays. |
| **SET CUE / Shift+C / `setCueAtPlayhead()`** | Any | Explicitly stores the main cue (quantized per Quantize) without changing transport/loops/hot cues; clears `fromHotCue`. |
| **SHIFT+CUE / back-to-start** | Any | Pauses at 0 and sets main cue to 0; clears `fromHotCue`; hot cues untouched. |

`fromHotCue` is set by **any assigned hot-cue trigger** (playing, paused/stopped/ended, CUE preview latch, slip jump) and cleared by the CUE press that honours it, an **explicit seek** (waveform/overview/beat jump — manual navigation), explicit SET CUE / Shift+C / back-to-start, and track load. Creating an empty hot cue does **not** set it. A paused CUE press keeps the original reference only when the playhead is on/near the just-triggered hot cue (or already at the main cue, or ended); anywhere else it sets/saves a new main cue at the current position.

### 3.2 HOT CUES A–H (separate variables `deck.hotCues[pad].position`, persisted `track.hotCues`)

| Input | Result |
|---|---|
| **Empty pad** | Saves the current logical position (`currentPositionSec()` → pending seek target / interpolated playing position / exact paused sample) through `cuePlacementPosition` (grid-snapped when Quantize ON, exact when OFF), fixed colour `HOT_CUE_COLORS[pad]` and label `A–H`. Transport state untouched; does not set `fromHotCue`; main cue untouched. |
| **Assigned pad, playing** | Instant jump to the hot cue and keeps playing. Target = `cueTriggerPosition` (snapped when Quantize ON, exact stored when OFF); stored position unchanged. Rapid repeated presses re-issue instant seeks. Sets `fromHotCue`. |
| **Assigned pad, paused/stopped/ended** | Instant jump and **starts playback** from the hot cue; release does nothing. Sets `fromHotCue`. |
| **Assigned pad during CUE preview** | Jumps and latches normal playback; later CUE release no-op. Sets `fromHotCue`. |
| **Assigned pad in SLIP mode while playing** | Momentary `slipJump`; release sends `slipRelease`. Sets `fromHotCue`. |
| **SHIFT + pad** (hardware/UI) / right-click | Deletes only that hot cue (persisted); main cue and other hot cues untouched. |
| **Main CUE pressed after any hot cue** | Pauses playback and returns to the original main cue (or previews from it while held if paused), never overwriting it. |

### 3.3 Independence invariants

| Invariant | Enforcement | Verification |
|---|---|---|
| Separate stored positions | `deck.cuePoint` vs. `deck.hotCues[i].position`; persisted separately as `track.cuePoint` / `track.hotCues` | unit + e2e + reload |
| Hot-cue plans never change the main cue | `planHotCueDown/Up` never emit `ui.cuePoint` or `cueSaved`; controller `hotCuePress`/`clearHotCue` don't touch `cuePoint` | unit independence loop over A–H; e2e 6c, 6f–6i, 7a–7g |
| Creating a hot cue never blocks/changes main cue | empty-pad plan leaves flags/transport unchanged and `fromHotCue` unchanged | unit test; e2e 6b–6c |
| After ANY hot cue, CUE returns to original main cue | Playing: `planCueDown` always pauses + seeks `savedCue`. Paused on/near the triggered hot cue: keeps `savedCue` without `ui.cuePoint`. Paused elsewhere: classic CUE sets a new main cue; explicit seek clears `fromHotCue` | unit tests; e2e 9b–9f + 9d2/9d3 + D4 (paused away sets new cue, hot cues unchanged) |
| Changing main cue never touches hot cues | `planSetCue` / explicit paused CUE only write `cuePoint` | unit tests; e2e 5e, 9a, 9a2 |
| Independent per deck | Separate store/transport/worklet per deck | e2e 10a; smoke 4-deck playback |

### 3.4 Quantize rules

| Action | Quantize ON (grid available) | Quantize OFF / no grid |
|---|---|---|
| Main cue placement (paused CUE, SET CUE, Shift+C) | Nearest beat-grid line, clamped to track | Exact current position |
| Hot cue creation (empty pad) | Nearest beat-grid line | Exact current position |
| Hot cue trigger | Stored position snapped to current beat grid; stored value untouched | Exact stored position |
| Main cue return/preview/release | Uses saved main cue (already quantized at placement) | Exact saved main cue |

### 3.5 Persistence & restoration

- Every cue/hot-cue change calls `persistDeckTrackMeta()` → `saveTrack(clonePlain(track))`; `clonePlain` preserves `Uint8Array` waveform/overview peaks and unwraps Vue reactive proxies into plain objects.
- `TrackRecord.cuePoint` and `TrackRecord.hotCues` are restored in `loadTrackToDeck()`, which parks the deck at the saved main cue.
- Legacy records saved by older builds through JSON cloning are repaired by `restoreTrackRecord()` on library init (numeric-key peak objects → `Uint8Array`); unusable analysis is dropped and re-queued.
- `afterEngineRestart()` snapshots decks with `clonePlain` so waveform analysis survives sample-rate/latency restarts.
- Verified by unload/reload and a full page reload followed by loading the track (e2e 11a–11d; real-user flow).

---

## 4. Architecture & changes by file

- `src/audio/decks/playback-state.ts` — pure transport/CUE/hot-cue state machine. `TransportFlags.fromHotCue`; `CueDownContext { position, cuePoint, snap, atHotCue }`; `planCueDown` sets/saves when paused away from cue unless at-cue/ended or (`fromHotCue && atHotCue`) — then it returns to the original main cue without overwrite; playing branch pauses + seeks main cue; `planHotCueDown` sets `fromHotCue` on every trigger (creation leaves it untouched); `planSetCue`/`planBackToStart`/`planSeek` clear it; no loop state anywhere.
- `src/audio/decks/cue-targets.ts` — pure quantize placement/trigger helpers.
- `src/app/dj.ts` — `cuePress` passes exact logical position + `cuePoint` + snap callback + `atHotCue` (`isNearHotCueTarget`); `applyPlan` persists `cueSaved` (paused CUE placement, SET CUE, back-to-start); `hotCuePress` uses only the pad's stored position for `targetPosition` and current position for `createPosition`; `persistDeckTrackMeta` saves `track.cuePoint` + `track.hotCues`; `afterEngineRestart` uses `clonePlain`; `stripTrackForStorage` uses `clonePlain`; `syncTick()` skips non-playing/preview followers; `restartAudioEngine()` snapshots logical deck positions before teardown and `afterEngineRestart()` reloads with them, restoring paused/ended/transport state.
- `src/utils/clone.ts` — `clonePlain` and `reviveBytes` (typed-array-preserving clone + legacy peak revival).
- `src/services/library-service.ts` — `toPlain` now `clonePlain`; `restoreTrackRecord` migrates/repairs tracks loaded from IndexedDB (revives peaks, fills missing `hotCues`, re-queues broken analysis, persists migrated records).
- `src/audio/worklets/deck-processor.js` — de-click crossfade (96 samples) on transport discontinuities; monotonic `seq` echo + forced statuses; `MIN_LOOP_SAMPLES = 64` / `loopUsable()` guard.
- `src/audio/engine/deck-engine.ts`, `engine-events.ts` — seq-numbered commands/statuses, `pendingSeek`, `currentPositionSec()`, fresh ended detection.
- `src/components/decks/DeckPanel.vue` — A–H pads with `aria-label`/`data-hotcue`; classic CUE + post-hot-cue tooltip; primary-button-only pointerdown; `setPointerCapture()`; removed `@pointerleave` release from CUE/hot-cue pads; **guarded `@click`, `@mousedown`/`@mouseup` fallbacks** so programmatic `element.click()`, keyboard Enter and mouse-only event sequences work without double-firing after real pointer events (timestamps refreshed on pointerup); Play/Pause button ARIA/icon state.
- `src/components/waveforms/DeckOverview.vue` — fixed `.ov-wrap` from `flex: 0 0 24px` to `flex: 1 1 auto; min-width: 0` so the overview spans the deck width and click-to-seek + markers work across the track.
- `src/components/waveforms/WaveformRenderer.ts` — A–H coloured markers + yellow CUE badge on waveform; A–H markers + main cue line on overview.
- `src/components/performance-pads/PerformancePads.vue` — Hot Cue pads A–H, hint text, primary-button guard, guarded click/mouse fallbacks.
- `src/stores/defaults.ts`, `src/types/music.ts` — `HOT_CUE_LABELS`, `HOT_CUE_COLORS`, `TrackRecord.cuePoint`.
- `src/components/settings/HelpModal.vue`, `src/views/SettingsView.vue` — updated help/shortcut text.
- Docs: `README.md`, `docs/FEATURES.md`, `docs/TESTING.md`, `docs/KEYBOARD_SHORTCUTS.md`, `docs/ARCHITECTURE.md`, `docs/AUDIO_ENGINE.md`, `docs/TROUBLESHOOTING.md`, this report.
- Unrelated systems (mixer, FX, Groove Circuit, sampler, recording, analysis algorithms) were not changed.

---

## 5. Thread-safety & real-time notes

- FIFO AudioWorklet port messages; every command carries a strictly increasing `seq` echoed in all statuses; store mirroring ignores stale replies; `pendingSeek` keeps logical positions coherent; transport commands force immediate statuses.
- No blocking/waits or new per-block allocations in `process()`; de-click state is scalar; the 96-sample crossfade (~2 ms @ 48 kHz) removes clicks without changing positions/tempo/pitch.
- Immediate `postMessage` seeks on CUE/hot cue; latency is one render quantum (~2.7 ms at 48 kHz/128) plus the short smooth ramp. Rapid repeated hot cue presses re-issue seeks directly.
- Transport plans emit only `play`, `pause`, `seek`, `slipJump`, `slipRelease` — no tempo/pitch/FX/loop commands; CUE previews are exempt from sync correction.

---

## 6. Test results

### 6.1 Unit tests (`npm test`) — **121 passed across 9 files**

- `playback-cue.spec.ts` — **31 tests**: paused CUE sets/saves current position (snap callback ON, exact OFF) and previews; release pauses at new cue; paused CUE at main cue no rewrite; CUE during playback pauses + returns main cue; **after hot cue + paused on/near it (`atHotCue`), CUE returns to original main cue without overwrite**; **after hot cue + paused away from it, CUE still sets & saves a new main cue** (classic placement); hot cue while playing + paused CUE returns original; creating empty pad doesn't set `fromHotCue`; SET CUE / back-to-start / explicit seek clear it; PLAY while holding latch; Pause during preview; ended; Play/Pause/Play resume; end-of-track restart; hot cues A–H (creation, jumps, rapid repeats, paused start, ended, preview latch, slip, CUE during slip); explicit CUE↔HOT CUE independence loop over all 8 pads; loop independence; seeks; hold flags.
- `cue-hotcue.spec.ts` — **9 tests**: quantize placement/trigger rules (ON snap incl. tie/divisions, OFF exact, no-grid exact, clamp), 8 unique colours, A–H labels.
- `serialization.spec.ts` — **5 tests**: `clonePlain` preserves `Uint8Array` waveform/overview peaks and deep-clones tracks; arrays/Dates/primitives; `reviveBytes` revives legacy numeric-key objects, accepts typed/number arrays, rejects invalid shapes.
- Existing suites unchanged: `beatgrid.spec.ts` (15), `midi.spec.ts` (19), `midi-device.spec.ts` (9), `profile-coverage.spec.ts` (7), `analysis.spec.ts` (11), `mixer-recording.spec.ts` (15).

### 6.2 Real-browser end-to-end (`npm run test:e2e`) — **207 checks passed**

- `tests/e2e/smoke.mjs` — **68/68** (no regressions in decks, sync, loops, sampling, mixer, FX, Groove, recording, engine restart, MIDI, settings).
- `tests/e2e/cue-regression.mjs` — **68/68** (key evidence in section 6.3).
- `tests/e2e/cue-edge.mjs` — **59/59** (new CUE edge-case / multi-input suite):
  - **Keyboard**: Space play/pause; C hold sets main cue (grid-snapped) + previews, release pauses at it; Shift+C while playing moves main cue without stopping; Digit1/2/3 create A/B/C while paused (main cue untouched); Shift+Digit2 deletes only B (recreate works); Digit1 triggers hot cue A; KeyC during playback returns paused to main cue; KeyQ toggles Quantize; C hold + Space latches (release no-op); hot cue during C hold preview latches playback from the hot cue.
  - **Simulated DDJ-GRV6 hardware only**: CUE down paused sets/saves main cue + previews, note-off pauses there; PLAY then CUE returns paused to main cue; PLAY while holding CUE latches; pad E create/trigger/CUE return/SHIFT+pad delete; QUANTIZE note toggles; deck B pad A + PLAY + hot cue + CUE (deck A untouched); SHIFT+CUE pauses at 0 and sets main cue 0 without touching hot cues.
  - **Performance Pads panel**: pad F create (main cue unchanged), assigned pad playing jump, Shift-click delete.
  - **DOM / mouse / keyboard activation fallbacks**: programmatic `element.click()` on CUE while paused sets/saves the main cue and parks there; `element.click()` on empty pad D creates it, assigned pad D while playing jumps & keeps playing; keyboard Enter on the focused CUE button while paused away from any hot cue (after hot-cue usage) sets a new main cue and preserves all hot cues; mousedown/mouseup-only CUE preview/release; mousedown/mouseup-only pad F creation; programmatic Shift+click deletes F only.
  - **Pointer capture**: real mouse holds CUE, drags off the button → preview keeps playing; release outside pauses at main cue.
  - **Loops**: 4-beat loop remains active through hot cue jump and CUE return (main cue/hot cues untouched); deactivation lets playback pass the old loop end; degenerate 2-sample loop rejected and playback advances.
  - **SLIP mode**: real mouse hold/release of a hot cue momentarily jumps and returns to the virtual playhead while playing; CUE during playback returns paused to main cue and clears slip state.
  - **Seek while playing**: waveform and overview clicks seek without pausing and leave cues untouched.
  - **End of track**: ended state; CUE previews main cue + release parks there; Play restarts main cue; hot cue from ended starts at the hot cue.
  - **Track switching**: loading track B on deck A shows track B's own persistent state (B's hot cue from deck B); loading track A back restores A's main cue (0 after back-to-start) + A/B/C hot cues and parks there; per-track records intact.
  - **Engine restart at 44.1 kHz**: cue 6.631 s/hot cues restored, waveform `Uint8Array` intact and rendering (bright pixels 15292), playhead preserved at 6.631 s (previously reset to 0), CUE/hot cues still work.
  - **Stress**: 18 rapid hot-cue → (every third also Pause at hot cue) → CUE cycles all settle paused at the original main cue with hot cues unchanged; afterwards a manual pause + CUE selects a new grid-aligned main cue (classic placement works again after CUE return) with hot cues unchanged.
- `tests/e2e/real-user.mjs` — **12/12**: UI-only flow with real mouse clicks and the browser's default autoplay policy (no forced autoplay flag): first click resumes audio; paused CUE sets main cue (1.557 → snapped 1.487 s); overview is wide (290 px) and click-to-seek at 25 %/60 % lands at 5.5/13.2 s; empty pads A (5.7 s) and B (13.18 s) save without moving main cue; play → CUE returns to main cue; empty pad C while playing saves at 2.42 s with playback continuing; hot cue A while playing jumps to 5.7 s while main cue stays 1.487 s; CUE returns paused to 1.487 s; hot cue B from paused → pause at 13.70 s → CUE while paused returns to 1.487 s **without overwriting the main cue**; waveform click-to-seek works; full page reload + UI load renders waveform/overview (typed peaks intact, bright pixels), restores 3 hot cues + main cue 1.487 s parked there; Play → CUE still works. Zero console/page errors.
- The same real-user flow was also executed against both `vite preview` (production build) and `npm run dev` (Vite dev server): 12/12 both times.

### 6.3 Key evidence from `cue-regression.mjs` (68 checks)

| Area | Checks | Measured evidence |
|---|---|---|
| Paused CUE sets main cue + preview | 1.0–1b | Off-grid 3.984 s → holding CUE saves main cue 3.825 s (deck + track record), previews 4.05 → 4.31 s; release pauses at 3.825 s (`paused=true`, `mode=paused`) |
| Play from main cue + audio | 1d–1g | Play 4.02 → 4.21 → 4.40 → 4.57 → 4.76 s; Pause icon; AudioContext running, master peak 0.0972 |
| Pause → Play resume | 2a–2c | Paused 5.276 s → resumes 5.45 → 5.64 → 5.81 → 5.98 → 6.15 s |
| CUE during playback | 3a–3d | 6.17 s → paused at 3.825 s, stays paused after release; Play restarts 4.01 → 4.54 s |
| PLAY while holding CUE (real pointer capture) | 4a–4c | Preview 4.07 → latched 4.31 → 4.60 s; release at 4.86 → advances to 5.56 s; main cue unchanged |
| Paused CUE placement + Quantize | 5a–5e | ON: raw 9.605 → cue 9.437, preview 9.64, park 9.437; OFF: exact 10.4330 stored & parked; SET CUE ON raw 11.008 → 10.840 (paused preserved); Shift+C OFF exact 11.3683; SET CUE while playing 11.37 → 11.775 with playback 12.05 → 12.26 s and hot cues/loops untouched |
| HOT CUES A–H creation/use | 6.0–6i | Pads A–G saved at 2.89…14.11 s; main cue stays 11.775 s (deck + track record); 8 unique colours/labels; pad H while playing saved 14.581 s with playback continuing 14.73 → 15.28 s; pad C jump 15.31 → 6.63 → 7.45 s with audio (peak 0.0516) and all cues unchanged; 32 rapid hardware presses stable (pitch 0 %, BPM 128.30, loop off, main cue unchanged); pad E from paused starts 10.37 → 11.21 s |
| Delete / modify hot cues | 7a–7g | Hardware SHIFT deletes G; UI SHIFT-click deletes F; right-click deletes D then re-save at 8.502 s; quantize OFF exact 11.5413 / 12.4766 s; quantize ON trigger target 12.7105 s with stored 12.4766 s unchanged; main cue 11.775 s throughout |
| Markers waveform + overview | 8a–8d | 7 visible cues (A–G) found in colour on waveform; main CUE marker found; all 8 + main cue on overview; overview 292 px wide; click 20 % → 4.40 s, 80 % → 17.60 s (duration 22.0 s) |
| Main cue changes preserve hot cues | 9a, 9a2 | SET CUE main 11.775 → 13.178 s with 8/8 hot cues identical; Shift+C exact 13.7066 s with 8/8 identical |
| Hot cue → CUE | 9b–9d | Playing at 14.10 s → hot cue B 4.93 s (main cue 13.707) → CUE → paused at 13.707 s; release stays 13.707 s; hot cues identical |
| Conflict scenario: paused at hot cue → CUE | 9d2–9d3 | Hot cue C from paused → paused at 6.91 s (`fromHotCue=true`, main cue 13.707 unchanged) → CUE while paused → paused at 13.707 s, main cue still 13.707 s, hot cues identical, `fromHotCue=false` |
| Every pad A–H → CUE | 9e–9f | A–H from paused start at 2.99, 4.85, 6.73, 8.60, 10.48, 12.82, 11.86, 14.67 s; CUE after each returns paused to 13.71 s; hot cues identical |
| Deck B independence + Beat Sync | 10a–10f | Deck B pad A @4.91 s leaves deck A cues/main cue untouched; B synced (pitch 3.094 %, leader 0); Pause→Play 7.41 → 8.12 s; CUE pauses at 0.000 s; Play after CUE 0.157 → 1.94 s; BPM 128.30 / 128.32, phase err 0.002 beats |
| Persistence incl. full reload + waveform | 11a–11d | Record cue 13.707 s + 8/8 cues; unload/reload restore & park 13.707 s; page reload restores cue 13.707 + 8/8 cues; loading after page reload: waveform peaks are `Uint8Array` (len 1320), waveform renders (bright pixels 16326), 8/8 pads restored, parked 13.707 s |
| Errors | final | Zero console/page errors |

### 6.4 Commands executed

```bash
npx vue-tsc --noEmit -p tsconfig.app.json   # clean
npm test                                    # 121 passed (9 files)
npm run test:e2e                            # smoke 68/68 + cue-regression 68/68 + cue-edge 59/59 + real-user 12/12
npm run build                               # production build succeeds
# real-user flow also validated against `npm run dev` on :5173 (12/12)
```

---

## 7. Requirement checklist

| Requirement | Status | Evidence |
|---|---|---|
| Main CUE is the DJ-selected playback starting point | Done | `deck.cuePoint` / `track.cuePoint`; paused CUE, SET CUE, Shift+C; e2e 1a, 5a–5e, 11a–11d |
| Pressing CUE during playback returns to reference point and pauses | Done | `planCueDown` playing → pause+seek, `paused=true`, `mode=paused`; e2e 3a–3b, 9c, 10d; real-user flow |
| Paused CUE sets & saves the main cue and previews while held (always, including after hot-cue usage away from hot cues) | Done | unit 31 tests; e2e 1a–1c, 5a–5b, D1, D4; real-user flow (paused 1.557 s → cue 1.487 s) |
| Release pauses at the main cue; PLAY while holding continues | Done | e2e 1c, 4a–4c; real-user flow |
| Eight independent HOT CUES A–H placeable anywhere | Done | `hotCues[0..7]`; e2e 6b, 6f, 9e; real-user flow |
| Instant hot cue jumps / rapid repeated triggering | Done | e2e 6g, 6h (32 rapid hardware presses stable); unit tests |
| Separate playback position variables & independent logic | Done | `deck.cuePoint` vs. `deck.hotCues[i].position`; no cross-writes; unit + e2e |
| Creating/triggering/modifying/deleting a hot cue never overwrites/moves/resets main cue | Done | e2e 6c, 6f–6i, 7a–7g, 9b, 9d2, 9e; unit tests |
| Using/modifying main cue never affects any hot cue | Done | e2e 5e, 9a, 9a2; unit tests |
| After ANY hot cue, main CUE returns to original main cue (playing or paused on the hot cue); classic paused-CUE placement still works elsewhere | Done | unit; e2e 9b–9f + 9d2/9d3 (all A–H → main cue paused), D4 (paused away sets a new cue, hot cues unchanged); real-user flow |
| Works with real mouse/autoplay (no synthetic-only passes) | Done | `real-user.mjs` 12/12 with default autoplay + real clicks, both preview & dev |
| Overview strip usable + markers visible | Done | CSS fix; e2e 8c–8d (292 px, click 20 %/80 %); real-user flow |
| Persistence restores cues + waveform after reload | Done | `clonePlain`/`reviveBytes`/migration; unit `serialization.spec.ts`; e2e 11a–11d; real-user reload flow |
| No pointer-release / right-click conflicts | Done | pointer capture, no `pointerleave` release, primary-button-only; e2e 4b, 7g; real-user flow |
| No unintended BPM/pitch/tempo/FX changes | Done | Plans emit only play/pause/seek/slip; e2e 6h checks pitch/BPM/loop; smoke 68/68 |
| Quantize ON aligns main/hot cue placement + hot cue triggers; OFF exact | Done | `cue-targets.ts`; unit 9 tests; e2e 5a–5c, 6b, 7b–7f |
| Colour-coded A–H, waveform + overview markers, saved per track | Done | e2e 6a, 6d–6f, 7g, 8a–8d, 11a–11d |
| Cue/loop independence + degenerate-loop guard | Done | No loop state in transport; loop flags off in cue flows; `MIN_LOOP_SAMPLES = 64` |
| All input paths & edge cases (keyboard, hardware MIDI, Pads panel, DOM click/mousedown/keyboard Enter activation, pointer drag, loops, SLIP, waveform/overview seek while playing, end-of-track, track switching, engine restart, rapid stress) | Done | `cue-edge.mjs` 59/59; `real-user.mjs` 12/12; unit 121/121 |
| Audio-engine restart keeps cues, playhead position and waveform analysis | Done | e2e R1–R2 (cue 6.631 s/pos 6.631 s preserved at 44.1 kHz, waveform typed peaks render); fix in `restartAudioEngine` snapshot |
| No regressions in playback/mixing/effects/decks | Done | `smoke.mjs` 68/68; existing unit suites pass |
| Physical DDJ-GRV6 validation | **Not done in this environment** | Validated with real AudioWorklets + DOM in Chromium and simulated official MIDI messages; checklist items 7–7b in `docs/TESTING.md` for real hardware |

---

## 8. Notes and limitations

- **Semantics summary**: paused CUE always sets/saves the current position as the main cue (classic DJ behaviour, quantized per Quantize) and previews while held, except when already at the main cue, ended, or paused on/near the hot cue that was just triggered (then it returns to/previews the original main cue without overwriting it). During playback CUE pauses and returns to the main cue. Creating/triggering/deleting hot cues never changes the main cue; modifying the main cue never changes hot cues. Explicit seeks reset the post-hot-cue reference context. CUE and hot-cue pads work with pointer, mouse-only, click()/keyboard Enter, SHIFT and right-click activation.
- Hot cues latch on press (release is a no-op except SLIP mode where release ends the momentary jump). Empty pad creation does not change transport.
- Beat Sync followers keep the existing ≤ 1 beat phase alignment on playback start (e2e 10e–10f); CUE hold previews are exempt from sync correction.
- Legacy IndexedDB tracks with damaged waveform peaks are repaired when loaded; unusable analysis is dropped so it can be re-analysed.
- **Physical DDJ-GRV6 hardware has not been tested here**; the mapping was exercised through official simulated controller messages and real DOM interactions in Chromium. Use the updated hardware checklist in `docs/TESTING.md` (items 7–7b) for real-device verification.
