# Troubleshooting

## MIDI / controller

**The top bar says “WEB MIDI UNSUPPORTED”.**
You are not in a Chromium-based desktop browser (Chrome, Edge, Opera, Brave). Firefox and Safari do not expose Web MIDI here. Open the app in Chromium over `http://localhost` or HTTPS.

**“MIDI PERMISSION DENIED”.**
Click the chip → **Allow MIDI access** (or use the site-settings lock icon in the address bar → MIDI devices → Allow), then retry. On some systems the prompt appears only after a page reload. `http://` on a LAN IP is not a secure context — use HTTPS or localhost.

**“DDJ-GRV6 NOT CONNECTED” although the controller is plugged in.**
1. Close rekordbox, Serato and any other DJ software (only one application should drive the controller; re-plug after closing).
2. Use a data-capable USB cable/port and power the unit on.
3. Click the chip → **Re-scan MIDI devices**. The controller may appear as “DDJ-GRV6” or “USB MIDI Device”.
4. Check the browser's site MIDI permission. Restart the browser if the port was claimed exclusively by another app.

**No LED feedback on some buttons.**
Only controls with documented MIDI-OUT in AlphaTheta's list are driven: PLAY/PAUSE, CUE, SLIP, QUANTIZE, IN/4 BEAT, OUT, MASTER TEMPO, BEAT SYNC, KEY SYNC, GROOVE DRUM SWAP/ROLL/CAPTURE, CH CUE, SOUND COLOR FX ON/OFF, BEAT FX ON/OFF, pads, pad-mode buttons, channel level meters, beat indicator, LOAD LEDs and jog ring. RELOOP/EXIT, CUE/LOOP CALL, SHIFT, DRUM RELEASE, knobs and faders have **no documented feedback** and cannot be lit by software. Check that a MIDI **output** port is listed in the MIDI wizard and that “Send documented LED / meter feedback” is ticked in Settings → Controller.

**Some buttons/sliders do nothing.**
Open **Settings → MIDI Monitor** and check whether messages arrive with the expected raw bytes. Then run **Settings → Hardware Test** for the 28 expected messages. If your unit sends a different note/CC, use the **Mapping Editor → Learn MIDI…** or reassign the variant and export your custom mapping.

**Fader-start / crossfader-start does nothing.**
These messages (notes 80–85 on channel 7 and 102/93/82 on deck channels) are recognised in the monitor as `ignored.faderStart` but intentionally not implemented.

## Cues, hot cues & quantize

**CUE set a different main cue than expected.**
While paused/stopped, the first CUE press sets & saves the main cue at the current position (snapped to the beat grid if Quantize is ON) and previews while held; release pauses there. To place the main cue at an exact position without previewing, use **SET CUE** (deck button or **Shift+C**). After a hot cue has been triggered, CUE always returns to the original main cue and never overwrites it — even if the deck is paused at the hot-cue position. If the playhead is already within 40 ms of the main cue, CUE only previews from it.

**A hot cue landed on a different position than the playhead.**
Check **QUANT**: when Quantize is ON, new hot cues and the main cue are snapped to the nearest beat-grid line and hot-cue triggers jump to the grid-aligned target. Turn QUANT off (button, **Q**, or hardware QUANTIZE) to store and trigger exact positions. If no beat grid is available the exact position is always used.

**SHIFT + hot cue pad did nothing.**
The pad must contain a cue to delete it. In the UI, Shift-click or right-click a filled pad. Hardware SHIFT-prefixed pad messages use the shift pad channel (notes 0–7 = A–H). Deleting or changing hot cues never changes the main cue, and changing the main cue never changes hot cues.

**Pressing CUE after using a hot cue goes somewhere unexpected.**
Hot cues use their own positions and never move the main cue. After any hot cue trigger, the next CUE press always returns to (and previews from) the original main cue without overwriting it — pressing CUE during playback pauses there. Triggering an empty pad (creating a hot cue) does not change the main cue or block classic paused-CUE placement. If the main cue itself is wrong, select it again with a paused CUE press or SET CUE / Shift+C.

**Hot cues disappeared after moving the audio file.**
Cues are stored on the track record in IndexedDB and restored when that library entry is loaded. Re-importing the same audio file creates a new track record (content-hash id depends on file metadata) unless the original library entry is used. Use **Settings → Diagnostics** / reload the original track to verify restoration.

## Audio

**No sound.**
- Click once anywhere (autoplay policy) — the banner “Audio engine suspended” disappears when running.
- Check the toolbar: AUDIO running, output device selected, engine OK.
- Mixer: TRIM not at minimum, channel fader up (~80 %), crossfader not cutting the channel, channel assigned to the right side (or THRU), MASTER LEVEL up, cue/master mix on the headphones set towards CUE for PFL.
- Test the output with **Audio Setup → Master test tone (L/R/C)**.

**Headphones don't play cue / preview.**
Headphone monitoring must be configured in **Audio Setup → Routing**: either *Separate device* (choose a second output device; Chromium only) or *Split stereo cue* (master on left, cue on right of the same output). In “Off” mode the cue bus is not routed anywhere. Also check channel CUE buttons, headphone level, and the CUE ⟷ MST mix (full left = cue only).

**Audio stutters or drops out.**
- Use the DDJ-GRV6's own audio interface or a class-compliant interface with ASIO/WASAPI-exclusive drivers where possible; avoid Bluetooth audio for master output.
- In Audio Setup choose `balanced` or `playback` latency hint, or switch the sample rate to 48 kHz and restart the engine.
- Close CPU-heavy tabs/apps; check the toolbar ENGINE load and **Settings → Diagnostics** (render load, underruns where observable).
- Reduce active Groove layer effects (echo/roll allocate more buffers) or the number of simultaneous heavy effects.

**“Headphone stream playback blocked”.**
The browser requires a user gesture for the hidden media elements. Click anywhere in the page; the engine calls `play()` again. If it still fails, re-apply routing from Audio Setup.

**After changing sample rate the decks are empty or reloading.**
The engine restarts and automatically reloads tracks from the local library; sampler slots and a recording in progress are cleared. Wait a moment for “reloading”. If the track asset was removed from browser storage, re-import it.

## Library & analysis

**A file won't import.**
Only formats the browser can decode are supported (WAV, MP3, FLAC, AAC/M4A, OGG/Opus in Chromium). Large files take a moment; the import bar shows progress. Check `analysisError` via the error badge on the track row / Diagnostics.

**BPM or key looks wrong.**
Automatic detection is a heuristic. Use SHIFT+QUANTIZE (tap tempo) on hardware or the tap button; in the deck use the BPM/grid tools (double/halve, nudge grid, set grid at playhead) — corrections are saved with the track. For very short or beatless tracks, manual tap is the reliable route.

**Tracks disappeared after clearing browser data.**
Metadata lives in IndexedDB and audio files in OPFS/IndexedDB under the browser profile for this origin. Clearing site data removes them — the original files on disk are untouched; re-import.

## Groove Circuit

**The “vocals” layer contains instruments or drums bleed into melody.**
That is expected in **Spectral DSP (heuristic) mode** — it is a real-time band/centre split, not AI stem separation. Use the layer effects and level controls for creative shaping. True AI stems are not implemented (see `docs/GROOVE_CIRCUIT.md`).

**CAPTURE says “not enough audio history yet”.**
The capture grabs the *last* bars, so the deck must have been producing audio for at least that many bars (capture length is capped at 8 s). Let it play a bit longer or choose a shorter capture length.

**DRUM RELEASE lights / direction.**
DRUM RELEASE has no documented MIDI-OUT (no LED feedback) and both tilt directions send the same note (36); SHIFT variants (38/39) both select the reverb-style tail.

## Recording

**The WAV is silent.**
Recording taps the actual master output. If the master is silent (faders down, crossfader closed, no deck playing or master level at zero) the recording is silent too. Cue/headphone audio is **not** recorded unless it is part of the master mix.

**Recording has gaps after pause.**
Pause intentionally stops capturing; resume continues into the same file without the paused interval.

## Mapping editor

**“Reset to official GRV6 profile”** removes all custom actions and learned bindings (the generated official profile itself is immutable). Export a JSON backup first.

**Import mapping fails.**
The file must be the JSON exported by this app (`{ format: 'mata-sound-midi-overrides', overrides: [...] }`). Invalid entries are ignored/reported.

## Diagnostics

**Render load shows “n/a”.**
`AudioRenderCapacity` is not implemented in this browser/build; per-worklet timing is also only available where `performance` exists in worklet scope. Underrun numbers are therefore not observable and the app says so instead of guessing.
