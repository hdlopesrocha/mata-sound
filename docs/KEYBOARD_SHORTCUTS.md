# Keyboard & mouse shortcuts

Keyboard shortcuts act on the **focused deck** (click a deck, use F1–F4, or use the tilt left/right of the Smart Rotary Selector). They are ignored while typing in an input.

## Keyboard

| Key | Action |
|---|---|
| F1 / F2 / F3 / F4 | Focus deck A / B / C / D |
| Space | Play / pause focused deck |
| C (hold) | **CUE (main cue).** While paused/stopped: sets & saves the current position as the main cue (snapped when Quantize is ON) and previews playback from it while held; release pauses at the main cue. While playing: pauses playback and returns to the main cue (release does nothing). **After a Hot Cue**: CUE always returns to the original main cue without overwriting it, even when pressed while paused at the hot-cue position. **Play while holding CUE**: continues normal playback from the current position; the later CUE release does nothing. |
| Shift + C | **SET CUE**: manually store the main cue at the current playhead position (snapped to the beat grid when Quantize is ON, exact when OFF) without changing playback. Never touches loops or hot cues. |
| S | Beat Sync toggle on focused deck |
| L | 4-beat auto loop toggle |
| Shift + L | Toggle DRUM RELEASE LOCK on the focused deck (latches/unlatches the echo/reverb release) |
| Q | Quantize toggle |
| K | Key Lock (Master Tempo) toggle |
| V | Vinyl mode toggle |
| P | Preview the selected library track in headphones |
| ← / → | Beat jump −4 / +4 beats (hold SHIFT: ±1 beat) |
| [ / ] | Pitch nudge −0.5 % / +0.5 % |
| − | Cycle tempo range (±6/10/16/25/50 %) |
| 1 … 8 | Performance pads 1–8 of the focused deck in the current pad mode (hold for momentary modes; hold SHIFT for Shift combinations). In Hot Cue mode: **A–H**. |
| Esc | Stop library preview |

## Mouse / touch

- **Knobs**: drag vertically (hold SHIFT for fine control), mouse wheel for fine steps, double-click to reset.
- **Faders**: drag the cap, arrow keys when focused, double-click to reset (0 dB / centre).
- **Deck waveform**: click to seek, wheel to zoom; **overview strip**: click to jump through the track.
- **Jog wheel visual** (deck transport row): drag up/down to scratch; hold SHIFT while dragging for search.
- **CUE button**: while paused/stopped, press and hold to set & save the current position as the main cue and preview from it; release pauses at the main cue. While playing, press CUE to pause playback and return to the main cue. After a hot cue has been triggered, CUE always returns to the original main cue without overwriting it (even if the deck was paused at the hot-cue position). Press PLAY while holding CUE to continue normal playback from the current position. CUE never touches hot cues.
- **Hot cue pads A–H**: each pad has its own colour, letter and independent position. Click an empty pad to save the current playback position; click an assigned pad to jump to that hot cue and start/continue playback; **SHIFT-click** or **right-click** deletes that hot cue. Pads are also shown on the waveform and full-width overview strip as A–H markers. With Quantize ON, placement and triggering snap to the beat grid; with Quantize OFF both use exact positions. All hot cues are saved per track and restored on load (including the waveform analysis). Creating, triggering, modifying or deleting a hot cue never changes the main cue; after any hot cue trigger, pressing CUE returns to the original main cue and pauses there without overwriting it.
- **SET CUE button** (deck, next to beat jump): manually stores the main cue at the current position without stopping playback — also available as Shift+C. Snapped to the beat grid when Quantize is ON, exact when OFF. Never modifies any hot cue.
- **Loop IN / OUT / RELOOP (deck buttons)**: short click/tap on **IN** only marks the loop-IN point at the press position (playback continues, no loop yet; pending state shown); **OUT** sets loop-OUT at the current position and starts loop playback. Press and hold **IN** for 3 seconds for an automatic 4-beat loop from the initial press position (Quantize-aware, starts playback). The same gesture works on the hardware IN/4 BEAT button (MIDI note 16: short press = manual IN, 3 s hold = auto 4-beat; SHIFT+IN = immediate manual IN). While any loop is active, IN and OUT blink synchronously (blinking LED = ON; both off when inactive); manual loops are labelled `LOOP`, automatic loops `AUTO LOOP`. **RELOOP/EXIT** exits without jumping or recalls the stored loop. Keyboard: focus IN and use Enter/Space (Space held 3 s = automatic loop; it does not toggle Play/Pause while IN is focused).
- **Beat FX / Release FX (Beat FX panel)**: click an effect button to select + activate it (click the active effect again or ON/OFF to turn off); **RELEASE** toggles tail-only bypass (hardware SHIFT+ON/OFF hold). Active effect/ON-OFF/Release/destination LEDs blink; disabled LEDs are off. **Sound Color FX**: global ON/OFF plus per-channel CH enable/type controls; channel LEDs blink only while that channel is actually processing.
- **Quantize (QUANT / Q)**: toggles beat-grid alignment for main cue and hot cue placement and hot cue triggering (plus loop IN/OUT, automatic loop start and beat jumps).
- **Library**: click selects, double-click loads to the focused deck; A/B/C/D buttons load directly; drag & drop files/folders onto the panel to import; star toggles favourite; headphone icon previews; pad icon loads to the next free sampler slot; trash removes from the library.
- **Beat FX / SC FX / Groove / Pads panels**: click effect cells, chips and toggles; tooltips on hover explain the control and its hardware equivalent.
- **Crossfader / curve / reverse / headphone mix / master cue**: mixer footer.
- **Top toolbar**: resume audio, MIDI connection, output device, recording controls (REC / PAUSE / STOP / WAV), Audio Setup, MIDI wizard, Help, Settings, Fullscreen.

## Hardware quick reference (DDJ-GRV6)

See [MIDI_GRV6.md](MIDI_GRV6.md) for every message. Most useful combinations:

| Hardware | Action |
|---|---|
| SHIFT + PLAY/PAUSE | Censor (reverse while held) |
| SHIFT + CUE | Back to start & stop |
| SHIFT + SLIP | Vinyl mode toggle |
| SHIFT + QUANTIZE | Tap tempo for the track grid |
| IN/4 BEAT short press (or SHIFT + IN/4 BEAT) | Manual loop in (wait for OUT) |
| Hold IN/4 BEAT 3 s | Automatic 4-beat loop from the press position |
| SHIFT + OUT | Loop-out adjust mode (use jog/search to resize) |
| SHIFT + RELOOP/EXIT | Reloop & stop |
| SHIFT + CUE/LOOP CALL ◀ / ▶ | Halve / double loop (or with no loop: previous/next hot cue) |
| MEMORY / SHIFT + MEMORY | Store active loop / recall last saved loop |
| SHIFT + MASTER TEMPO | Cycle tempo range |
| SHIFT + BEAT SYNC | Make deck the sync leader |
| SHIFT + KEY SYNC | Reset key shift |
| SHIFT + DRUM SWAP 1/2/3/4 | Bank A / Bank B / Single / Multi |
| SHIFT + DRUM ROLL 1–4 | DRUM TRANS hold |
| SHIFT + DRUM RELEASE | Reverb-style release hold |
| Hold DRUM RELEASE ≥ 650 ms | Latch DRUM RELEASE LOCK (echo note 36 or SHIFT reverb notes 38/39); press again while locked to unlock |
| SHIFT + CAPTURE | Cycle capture length (1/2/4/8 bars) |
| SHIFT + pad (Hot Cue mode, pads 1–8 = A–H) | Delete that hot cue (main cue untouched) |
| SHIFT + P9–P12 | Keyboard / Pad FX / Beat Loop / Key Shift pad modes |
| SHIFT + Beat Loop pads | Store / recall saved loops (slots 1–8) |
| SHIFT + SOUND COLOR FX | Cycle Sound Color FX type on all channels |
| SHIFT + BEAT ◀ | AUTO — reset Beat FX length to 1 beat and clear tap override |
| SHIFT + BEAT ▶ | Tap tempo for the Beat FX master clock |
| SHIFT + BEAT FX ON/OFF (hold) | Effect release: stop feeding the FX, let the tail ring out |
| CH CUE + SHIFT | Exclusive cue (solo PFL) for that channel |
| Smart Rotary Selector | Rotate: scroll browser selection (SHIFT: waveform zoom) · tilt ↑/↓: move selection · tilt ←/→: BACK / enter selected playlist-folder or load selected track (SHIFT: focus previous/next deck) · press: context open/load (SHIFT: previous browser view) |
| LOAD 1–4 (+SHIFT) | Load selected track to deck 1–4 (SHIFT: load & play) · double-press = Instant Double from a playing deck |
| DISCOVER / BACK / VIEW | Real recommendations based on playing tracks / previous browser state / cycle Library → Playlists → Folders → Expanded views (SHIFT+VIEW: workspace layout) |
| PREVIEW (+SHIFT) | Toggle cue/phones preview of the selected track / pause-resume preview |
