# DDJ-GRV6 Top Control Section — Technical Report

This report documents the upper DDJ-GRV6 control section added at the very top of the MATA Sound
workspace: the **Browse Section** (Smart Rotary Selector, DISCOVER, BACK, VIEW, PREVIEW, LOAD
3 — LOAD 1 — LOAD 2 — LOAD 4) and the **Groove Circuit Section** (GAIN, DRUM SWAP 1–4 with
loop assignment, CAPTURE, DRUM ROLL 1–4, DRUM RELEASE + LOCK).

> Scope honesty: Groove Circuit continues to use **Spectral DSP (heuristic) separation**, not AI
> stem separation. Captured loops are real drums-band PCM from the playing track and DRUM SWAP
> replaces the heuristic Drums layer with a captured loop; Bass/Melody/Vocals layers remain live.
> The UI and this report label the approximation clearly.

---

## 1. Integration & layout

* `src/components/controller/Grv6TopSection.vue` is rendered as the **first row of `WorkspaceView`**,
  above the visualiser and above all decks, mixer strips, jog wheels, knobs and faders. No existing
  panel, control, effect or visualisation was removed; the workspace scrolls vertically as before
  (`min-height` raised from 1290 px to 1500 px; top section is 215 px tall at 1920×1080 and fits
  without horizontal overflow down to the 1500 px workspace minimum width).
* Two independent child components:
  * `src/components/controller/BrowseSection.vue` — Browse controls, Smart Rotary Selector, browser
    list/context screen, preview strip and LOAD deck buttons.
  * `src/components/controller/GrooveTopSection.vue` — Groove Circuit controls.
* The section uses the existing design tokens, `.panel` styling, `Knob` component, LED/blink
  convention (active = blinking LED) and data-tip tooltips. Every control is a native button,
  select or focusable rotary group with ARIA labels/pressed states and keyboard operation.

At 1920×1080 the Browse/Groove split is ≈ 889 × 1003 px; at 1500 px width it is ≈ 694 × 786 px,
with no control clipped or overflowing (verified by the browser suite).

---

## 2. Browse Section

### 2.1 Smart Rotary Selector

* Large physical-style rotary (`data-smart-rotary`): SVG tick ring, ribbed knob cap with amber
  marker, central **PUSH** button, and four directional ring buttons (▲ ▼ ◀ ▶).
* **Rotation**:
  * Mouse wheel over the dial accumulates delta and moves the real library selection one entry per
    notch; wheel events arriving within 95 ms are treated as fast rotation and step ×2
    (acceleration). SHIFT+wheel adjusts waveform zoom as before.
  * Pointer drag on the dial (vertical + small horizontal component) steps through entries every
    20 px and updates the visual rotation angle.
  * Hardware CC64 relative rotation goes through `dj.browseRotate(delta, shift)`: applies
    `encoderSensitivity`, accelerates (from ±4 ticks), clamps a single step to ±12 entries, and
    moves the context-aware browser selection.
* **Keyboard** (dial focused): ArrowUp/Down move selection, ArrowLeft = BACK, ArrowRight = enter,
  Enter/Space = context press. Ring buttons and PUSH are keyboard-focusable native buttons.
* **Context-sensitive press** (`dj.browsePress()`):
  * Playlist browser list → opens the selected playlist (pushes navigation snapshot).
  * Folder browser list → enters the selected folder (pushes snapshot).
  * Track list / playlist tracks / folder tracks / Discover → loads the selected track to the
    focused deck through the safe LOAD path.
* **Directional**:
  * Up/Down: `libraryStore.browseMove(±1)` — moves `selectedPlaylistId` in Playlist browser list,
    `selectedFolderId` in Folder list, or `selectedTrackId` in track lists / Discover results.
  * Left / BACK: `dj.browseBack()` → pops the browser history snapshot (restores panel, view,
    playlist/folder state, Discover, discovery selection, search and favourites); if history is
    empty it closes Discover or returns from a nested list/view to the library root. At the root it
    only shows an “At the top of the browser” toast — it never closes or navigates away from the app.
  * Right: `dj.browseEnter()` → same context entry/confirm path as press.

### 2.2 Browser state & VIEW layouts

`useLibraryStore` (`src/stores/library.ts`) now maintains:

* `browseView: 'library' | 'playlists' | 'folders' | 'expanded'` and `expandedList`.
* `browseHistory: BrowseSnapshot[]` (bounded at 30) with `pushBrowseSnapshot()`, `backBrowse()`,
  `restoreBrowser()`.
* Playlist navigation: `selectedPlaylistId`, `playlistTracksOpen`. Creating or clicking a playlist
  opens it; BACK returns to the playlist list with the selection preserved.
* Folder navigation: `folderEntries` getter, `selectedFolderId`, `activeFolderId`, `folderTracksOpen`.
  Categories are real imported relative folder paths (from `webkitRelativePath`, stored as optional
  `TrackRecord.folder` on import) when present, otherwise artist folders; plus virtual `All tracks`
  and `Favourites` entries. Entering a folder filters `visibleTracks` to real tracks in that folder.
* **VIEW** (`dj.cycleBrowseView()`) cycles, also reflected in the Library panel tabs/cards and the
  `data-browse-view` chip:
  1. **Library** — normal track table.
  2. **Playlist browser** — playlist cards/list; open a playlist to see its tracks.
  3. **Folder navigation** — folder cards/list; enter a folder to see its tracks.
  4. **Expanded track list** — track table with larger rows and extra analysis metadata
     (loudness, key name, tags).
* Existing `Tracks / Playlists / Folders / Smart / History` tabs in `LibraryPanel.vue` call the
  same store actions, and the Discover toolbar chip now has a working click handler.
* Hardware mapping updates in `MidiActionDispatcher`:
  * `browse.rotate` → `browseRotate` (SHIFT waveform zoom).
  * `browse.tiltUp/Down` → `browseMove(∓1)`.
  * `browse.tiltLeft` → `browseBack()` (SHIFT: focus previous deck, preserving the old combos).
  * `browse.tiltRight` → `browseEnter()` (SHIFT: focus next deck).
  * `browse.press` → `browsePress()` (SHIFT: previous browser view).
  * `browse.back` → `browseBack()`.
  * `view.switchLayout` (VIEW) → `cycleBrowseView()` (SHIFT: Studio/Wide workspace layout).
  * `library.loadToDeck` → `browseLoad(deck, { play: shift })`.
  * `library.preview` → `togglePreview()` (SHIFT: `togglePreviewPause()`).

### 2.3 DISCOVER — real recommendation engine

`src/utils/recommendations.ts` exposes `recommendTracks(seedIds, tracks, limit)`; it only reads
metadata already in the local library/analysis:

* **Seeds**: `libraryStore.discoverSeedIds` is refreshed from the tracks **currently playing** on
  the performance decks (updated each `syncTick()`); if no deck is playing it falls back to the
  currently selected library track and the UI labels the basis accordingly (`discoverBasedOnPlaying`).
* **Scoring** per candidate (seed itself excluded):
  * Camelot key: same key +3.5, compatible neighbour/relative key +2.5.
  * BPM: within ±6 % gets up to +3.5 proportional to closeness; half/double-time ratio +0.9.
  * Artist match +1.2; analysis loudness (energy proxy): within 3 dB up to +1.2, within 6 dB +0.3;
    duration within 20 % +0.15; favourite +0.1.
  * Tracks with no usable match stay available at the bottom as real library entries
    (“In your library”, score 0.01) — no fake/static recommendations.
  * Each result carries its human-readable `reasons` (up to 3) and deterministic ordering.
* **UI**: DISCOVER toggles `libraryStore.discoverOpen` (snapshot pushed for BACK). The top section
  switches its context to DISCOVER and lists the scored recommendations with reason/score; the
  Library panel opens the Discover banner and the recommendation rows with load buttons. Selecting a
  recommendation sets `selectedTrackId`; pressing any LOAD button loads it directly to that deck.
  The old library chip is functional too. BACK closes Discover and restores the prior selection.

### 2.4 PREVIEW — dedicated cue/headphone path

`src/audio/engine/preview-player.ts` (`PreviewPlayer`, connected to `mixer.cueSum` only — never to
the mix bus/master) was extended with real transport state:

* `play(data, startSec)` decodes and starts a dedicated `AudioBufferSourceNode`; `pause()` stores
  the current offset and stops the source; `resume()` restarts from that offset; `stop()` cancels
  pending decodes and clears state. `active`, `playing`, `paused`, `duration`, `currentTime` and
  `progress` are read-only getters polled by the UI interval (90 ms) with no audio reactivity.
* `dj.togglePreview()` is a consistent toggle for the selected track (press again while the same
  track is previewing → stops; selecting a different track starts the new preview). The preview
  strip has separate **PAUSE/RESUME** and **STOP** buttons, a progress bar, time and title; the
  `togglePreviewPause()` helper is also mapped to SHIFT+PREVIEW.
* Audio routing is unchanged from the original architecture (preview → cue/headphone bus), so decks
  and Master are unaffected. If no headphone output is routed the existing warning toast is shown;
  the preview player still runs independently of the decks.

### 2.5 LOAD 3 — LOAD 1 — LOAD 2 — LOAD 4, safe loading and Instant Double

The four LOAD buttons render in the physical order **LOAD 3, LOAD 1, LOAD 2, LOAD 4** and map to
Deck IDs 3→index2, 1→index0, 2→index1, 4→index3. Each button shows the deck colour badge,
LOAD label, loaded track title and status (Empty / Loading / Loaded · Ready / Playing / armed
confirmation).

`dj.browseLoad(deckId, { play })` uses the existing `loadTrackToDeck()` mechanism:

* **Normal single press** on an empty/paused/stopped deck loads the selected track and parks it at
  the saved cue (same rules as library loading); the deck panel and LOAD button update immediately
  from the store.
* **Safe replacement**: if the target deck is playing a different track, the first press only arms a
  confirmation (button turns red/armed, store `loadArmedDecks[deck]`, 1.8 s timer, toast); the deck
  keeps playing untouched. A second press within the window replaces the track and disarms.
* **Double-press** (two presses within 500 ms):
  * If the selected track is **currently playing on another deck**, the target loads the same track
    at the source deck's current playhead position and starts playing — a real **Instant Double**
    (source deck untouched, deck remains phase-aligned because both run the same track at the same
    position/rate). The target also copies the source deck's pitch, tempo range, Key Lock, Key
    Shift, beat grid/BPM/key analysis and sync state: if the source is a sync follower the target
    follows the source deck (matching its effective BPM); otherwise both run the copied pitch.
  * If no source is playing, the second rapid press starts playback on the loaded target deck
    (load-and-play).
  * The LOAD button stays clickable while loading so a rapid double press is not blocked by the
    loading state; the second press waits for the in-flight load promise and completes the double.
* SHIFT + LOAD (hardware) requests `loadTrackToDeck(..., { play: true })`; the same safety arming
  still applies when replacing a playing deck.

---

## 3. Groove Circuit top section

### 3.1 Audio architecture

The existing per-deck chain is unchanged: `DeckProcessor → GrooveProcessor → Pad FX → mixer channel`.
All new Groove controls live in the same `groove-processor.js` worklet; no extra audio engine or
extra node was introduced.

Worklet state added per deck:

* `drumSlots[4]`: optional stereo `Float32Array` loop buffers (structured-cloned from the
  main-thread reusable bank on assignment), `beats`, `captureBeatSec`, fractional `pos`, crossfade
  `env`.
* `activeDrumSlot` (-1 or 0..3), `capturePlay` (drums-only captured loop preview with fractional
  cursor, beats, captureBeatSec, bar-phase start), `captureEnv`, per-slot envelopes.
* `transportPlaying` state (sent from the main thread) so replacement/capture loops only advance
  while the deck is actually playing.
* Drums-only capture history ring: 16 s stereo (pre-replacement Drums layer output), replacing the
  previous post-Groove full-mix capture ring.
* Low-band transient gate: a fast 6 ms vs slow 160 ms envelope detector on the < 160 Hz mono band
  routes ~110 ms of each low-band transient (kick attack) from Bass into Drums. This is still a
  heuristic (not AI stems) but captured loops and DRUM SWAP now include kick attacks instead of only
  high-band hi-hats/cymbals; complementary reconstruction (all layers sum to the input) is preserved.
  The detector settles for 0.25 s after start/reset to avoid false triggers from initial filter ramp.
* Smoothed envelopes for DRUM ROLL (8 ms), DRUM RELEASE (5 ms), slot/capture crossfades (8 ms).

### 3.2 GAIN

The GAIN knob controls `grooveStore.decks[target].drumGainKnob` (0..1, centre 0.5 = unity 100 %,
max 200 %). It scales the Drums layer gain passed to the worklet (`layer.level × gainKnob`) and the
worklet now applies that same drums gain to captured-preview and DRUM SWAP replacement loop output,
so it controls the Groove drum/loop level in real time without altering the deck processors, mixer
faders or master gain. Double-click resets to centre.

### 3.3 CAPTURE and the reusable loop bank

* `GrooveProcessor.grabCapture(bars, offsetSec)`:
  * Length = `min(16 s, bars × 4 × beatSec)` (bars 1/2/4/8, default 2).
  * `offsetSec` is computed on the main thread from the deck's current beat-grid phase since the
    last bar boundary; capture takes the segment ending at that bar boundary, aligned to the grid.
    If the deck has a BPM but no beat grid, the phase is derived from `position / (60 / BPM)` so
    bar alignment still works; with neither BPM nor grid the segment simply ends at the button press.
  * Insufficient history → clear error state + toast, no buffer posted.
  * 256-sample edge fades at the loop seam; preview loop starts at the current bar-phase offset so
    it plays in sync with the deck at trigger time and tempo-resamples with `captureBeatSec/beatSec`.
  * Worklet posts `capture` state messages (capturing/active/error) and a `captureBuffer` PCM copy
    to the main thread.
* Main thread `dj` (`groove:capture-buffer` handler):
  * Generates `GrooveLoopMeta` (name, source title/deck, bars, beats, duration, BPM, sample rate)
    and stores PCM in `grooveLoopBank` (`src/audio/engine/groove-loop-bank.ts`, bounded to 12 loops;
    oldest evicted and detached from slots).
  * Persists the loop metadata + stereo `Float32Array` PCM to IndexedDB (`grooveLoops` store in
    `mata-sound` DB v2, repository `src/services/groove-loop-repo.ts`). DRUM SWAP slot assignments,
    capture length, capture target and loop order are saved in the `groove-loops-state` kv record
    on explicit CAPTURE / slot-assign / length / target / clear / reset actions.
  * Auto-assigns the new loop to `captureTargetSlot` (when set) or the first empty slot, sends it to
    the deck's worklet, updates `capturedLoops` metadata in `useGrooveStore`, and toasts
    `captured N bars drum loop → DRUM SWAP n`.
  * On boot `dj.init()` restores the persisted loops + slot assignments before the engine starts,
    deletes orphaned/over-limit records, then pushes each deck's restored slot buffers into its
    Groove worklet (`syncAllGrooveDrumSlots`). Restored loops are immediately playable on any deck.
  * Status feedback (`captureStatus` idle/capturing/success/error, message, error text) drives the
    CAPTURE button text/LED/blink, status line and API/tests.
* Pressing CAPTURE again stops the in-place preview loop without deleting the stored loop or its
  slot assignment. Captured loops can be re-assigned at any time through the four slot selectors;
  CLEAR removes all stored loops from memory and IndexedDB, resets the saved assignments and detaches
  every slot/worklet buffer. Reset-deck clears that deck's saved slot assignments but keeps loops.

### 3.4 DRUM SWAP 1–4

* Each of the four slots has its own assignment selector; `grooveStore.decks[deck].drumSlotLoopIds`
  tracks the assigned loop ID. `dj.assignGrooveDrumSlot()` loads/clears the worklet slot and
  re-applies phase if the slot is active.
* `dj.grooveDrumSwap()` (hardware) / `toggleGrooveDrumSwap()` (UI):
  * If the slot has a captured loop, toggles one active replacement slot (single active loop); the
    main thread computes phase from the deck beat grid and sends `drumSwap { active, index, phase }`.
    While engaged, the worklet crossfades out the heuristic Drums layer and mixes in the assigned
    loop (respecting GAIN), leaving Bass/Melody/Vocals live; switching slots crossfades between
    them. Loop playback rate is `captureBeatSec / currentBeatSec` (tempo-sync) and phase is nudged
    from `syncTick()` only when > 1 % out of phase (handles seeks/loops/tempo changes without jitter).
  * Empty slots in the UI are disabled and pressing hardware DRUM SWAP falls back to the legacy
    layer-swap bank flags (keeps existing hardware semantics/tests working).
* Worklet mirrors its state (`slotState`) into `GrooveEngine.drumSwapState` for diagnostics/tests.

### 3.5 DRUM ROLL 1–4

Existing `grooveDrumRoll(deck, index, pressed)` and `hwRoll` worklet command now use the improved
smoothed roll path: lengths `[1/8, 1/4, 1/2, 1]` beats × deck effective BPM beat duration, ring
history pre-warmed with the final Groove drums signal (including an active DRUM SWAP loop or
capture preview), 8 ms fade-in/out crossfade. Top buttons are hold controls (pointer capture +
window release fallback + keyboard Space/Enter hold); active LED and `data-drum-roll` state reflect
the real held division; release returns smoothly to live drums. Only the Groove drums path changes
— other layers and the deck transport continue.

### 3.6 DRUM RELEASE + LOCK

* `grooveDrumRelease(deck, mode, pressed)` keeps the existing momentary semantics (echo mode 1 /
  reverb mode 2) and updates `drumReleaseMode`; lock-aware release keeps the effect active when
  `drumReleaseLock` is on.
* `setGrooveReleaseLock(deck, locked?)`: LOCK latches DRUM RELEASE on (activating the current mode if
  idle) with a distinct violet locked LED/border; unlocking stops it smoothly unless the momentary
  button is currently held. The top release button uses pointer/mouse/keyboard hold handlers with a
  click fallback; mode chip toggles Echo/Reverb.
* Access paths beyond the screen LOCK button: **Shift+L** toggles LOCK on the focused deck, and
  **holding hardware DRUM RELEASE ≥ 650 ms** (echo note 36 or SHIFT reverb notes 38/39) latches LOCK
  via a dispatcher timer; releasing keeps it active, pressing DRUM RELEASE again while locked
  unlocks it (same behaviour as the on-screen release button). There is still no dedicated physical
  LOCK message; the action is also registered as `groove.releaseLock` in the MIDI action catalog so
  any buttons/knobs can be mapped to it with MIDI Learn / the Mapping Editor.
* Worklet release now uses a warm delay line and a 5 ms crossfade envelope for both entry and exit
  (click-free start/return), affecting only the Groove drums path. Main deck playback is never
  touched.

### 3.7 MIDI & LED integration

* Groove MIDI mappings (`G1–G11`) dispatch to the same `dj` methods as the UI; DRUM RELEASE hold
  doubles as the LOCK gesture (≥ 650 ms) and `groove.releaseLock` is available for custom mappings
  (no dedicated hardware note exists for LOCK).
* LED feedback (`LedFeedback`) shows DRUM SWAP 1–4 active for either a captured-loop replacement
  slot or legacy bank swap; CAPTURE and DRUM ROLL feedback follow actual active state as before.
* Browse/VIEW/BACK/DISCOVER/PREVIEW/LOAD MIDI mappings route through the new browser/preview/safe-load
  methods described above.

---

## 4. Resource bounds & real-time discipline

| Area | Implementation |
|---|---|
| Main-thread loops | No new audio node; `syncTick()` (existing 50 ms timer) updates playing-track seeds for Discover, transport state and active drum-loop phase. |
| Worklet rendering | Per-sample loops only over plain arrays; no allocations inside normal `process()`; envelopes are scalar per sample. |
| Loop bank | `grooveLoopBank` bounded to 12 captured loops; eviction detaches slots and deletes the evicted IndexedDB record; each deck has at most 4 slot buffers; capture history ring 16 s per deck. Persisted loops are bounded by the same 12-loop limit. |
| Capture/load copies | PCM copy/allocation only on explicit CAPTURE/load user actions (never per audio block or animation frame). IndexedDB writes are asynchronous and only happen on explicit CAPTURE / assign / length / target / clear / reset actions. |
| UI preview | 90 ms interval reads preview getters; no Vue reactivity in audio; preview source torn down on stop/end/unmount. |
| Browser history | Bounded to 30 snapshots; selection movement doesn't push snapshots (only view/list navigation changes). |

---

## 5. Tests

### Unit (`npm test`)

* `tests/unit/recommendations.spec.ts` (4): no-seed/self exclusion; key+BPM+artist+energy ranking
  with real reasons; half/double-time and multi-seed scoring; deterministic fallback for
  unanalysed real library tracks.
* `tests/unit/groove-top.spec.ts` (5): worklet DSP tests for drums-only bar-aligned CAPTURE
  (buffer length, beats, PCM energy, edge fades, preview toggle, error when history short),
  DRUM SWAP replacement/crossfade/bass preservation/tempo change/clear, heuristic low-band kick
  transient routing with steady-bass exclusion and exact layer-sum reconstruction, smoothed
  DRUM ROLL and DRUM RELEASE return to dry.
* Existing 259 tests remain green (total **268 tests / 18 files**).

### Browser end-to-end (`tests/e2e/grv6-top.mjs`, 31 checks)

Real production build, real library fixtures, real AudioWorklets, real UI events (wheel, pointer
drag/hold, keyboard, selects, buttons), simulated MIDI:

* **T1–T2 Layout**: top section above visualiser and all knobs; 215 px tall; 4 decks/mixer/FX/
  Groove/pads/library preserved; LOAD order 3—1—2—4; all Groove controls present.
* **B1–B7 Browse**: rotor wheel/keyboard/ring buttons move real selection; hardware CC64/VIEW/
  DISCOVER/BACK messages drive the same state; VIEW cycles all 4 layouts with DOM sync; playlist
  create/back/enter/left flow preserving selection; real folder categories + filtered entry +
  BACK; repeated BACK never closes browser.
* **D1–D3 Discover**: seeded by the playing deck track (not selected/fake), scored recommendations
  with reasons/UI list/Library panel; select recommendation → LOAD 2 loads it to Deck B and shows
  title; BACK restores prior selection.
* **P1–P3 Preview**: selected track plays on the preview player without loading decks or feeding
  master (master peak stays ~0); title/progress UI; pause holds position and resume continues;
  PREVIEW toggles stop and STOP button stops.
* **L1–L4 LOAD**: LOAD 3/4/2 map to Decks C/D/B and update UI; single press on a playing deck arms
  confirmation while keeping playback, second press replaces; double press on LOAD 4 performs real
  Instant Double at source position and copies pitch/Key Lock/Key Shift/tempo range/grid; double
  press on empty Deck B loads and plays.
* **G1–G10 Groove**: GAIN knob drag changes live drums meter with master/deck volume unchanged and
  resets at centre; four DRUM ROLL holds use 1/8, 1/4, 1/2, 1 beat with active LED/blink and stop
  cleanly; DRUM RELEASE echo/reverb hold + LOCK latch (distinct locked visual, deck keeps playing,
  unlock returns); hardware DRUM RELEASE hold ≥ 650 ms latches/unlatches LOCK and Shift+L toggles
  it; CAPTURE extracts 2-bar 128 BPM drum loop, stores/assigns to SWAP 1, shows success/LED, stops
  preview without losing loop; slot selectors assign to all four slots and worklet buffers load;
  capture length cycles; all four DRUM SWAP buttons engage/toggle their slot in the worklet with
  blinking LED and loop level follows GAIN; a full page reload restores loop PCM/metadata + all
  slot assignments into the worklet and restored PCM plays; CLEAR removes loops/slots/buffers and
  clears persistent storage (verified after a second reload).
* Zero console/page errors.

---

## 6. Honest limitations

* **Heuristic drums separation (not AI stems)**: the captured loop and replaced layer still come
  from the real-time heuristic Spectral DSP split, not a neural stem model. The low-band transient
  gate now includes kick attacks, but it is envelope-based: it can also catch strong low-frequency
  bass note attacks, and still misses snare body/room content outside the high band. Bass, Melody
  and Vocals remain approximations as documented in `docs/GROOVE_CIRCUIT.md`; no AI stems are
  claimed or faked.
* **Captured loop persistence** is implemented (IndexedDB, max 12 loops, slot assignments/capture
  settings restored across reloads). Storage still depends on browser IndexedDB availability and
  quota; if IndexedDB is unavailable the loops fall back to the in-memory bank for the session.
* **Capture alignment**: capture end is aligned to the deck's bar grid phase when a beat grid is
  available; with a BPM but no grid it uses BPM-derived phase; with neither it takes the last
  `bars × 4 × beatSec` seconds ending at the button press.
* **Instant Double scope**: it now copies track, playhead position/play state, pitch, tempo range,
  Key Lock, Key Shift, beat grid/key analysis and sync state (target follows the source when the
  source is synced). Active loops, hot-cue edits not yet saved to the track and deck-specific pad
  mode are not copied (source deck untouched).
* **LOCK hardware mapping**: there is still no dedicated DDJ-GRV6 MIDI message for LOCK. It is
  reachable via the screen button, **Shift+L**, **holding hardware DRUM RELEASE ≥ 650 ms** (echo
  note 36 or SHIFT reverb notes 38/39; press again to unlock), or custom MIDI Learn mapping of
  `groove.releaseLock`. Physical DRUM RELEASE has no documented LED output.
* **Hardware validation**: no physical DDJ-GRV6 was available; all controller paths were verified
  through real UI events and the simulated GRV6 MIDI device. Software browser/WebAudio testing only.
  Physical validation remains an explicit open item — see the checklist in `docs/TESTING.md`.
