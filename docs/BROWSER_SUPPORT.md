# Browser requirements & known limitations

## Recommended / tested configuration

| Item | Requirement |
|---|---|
| Browser | Desktop **Chromium** (Chrome, Edge, Opera, Brave) — the included e2e test ran against Chromium build 1259 (Playwright) in headless mode. |
| Secure context | `https://` or `http://localhost` (required by Web MIDI). The Vite dev/preview servers run on localhost. |
| Operating system | Any desktop OS supported by Chromium (Windows, macOS, Linux). |
| Display | 1920×1080 or 2560×1440 recommended. The workspace has a minimum layout width of 1500 px and scrolls below that; height scrolls below ~1000 px. Fullscreen is supported from the toolbar. |
| Audio output | At least one stereo output; two or three output devices (or split-cue) for headphone/booth monitoring. |
| Controller | AlphaTheta DDJ-GRV6 (USB MIDI class compliant; no driver needed on macOS, class-compliant on Windows 10/11 and Linux; on Windows, AlphaTheta's driver is optional for ASIO/low-latency audio). |

## Feature support matrix by browser capability

| Capability | Chromium desktop | Firefox | Safari |
|---|---|---|---|
| Web Audio API + AudioWorklet | Yes (tested) | Modern versions yes (not tested here) | Recent versions yes (not tested here) |
| Web MIDI (`navigator.requestMIDIAccess`) | Yes (with permission prompt) | **Not enabled by default / not supported** | **Not supported** |
| Web Workers (module) | Yes | Yes | Recent versions (not tested) |
| IndexedDB | Yes | Yes | Yes |
| OPFS (`navigator.storage.getDirectory`) | Yes | Recent versions | Recent versions (fallback to IndexedDB if unavailable) |
| `AudioContext.setSinkId()` | Yes (Chromium 110+) | Not supported | Not supported |
| `HTMLMediaElement.setSinkId()` | Yes (Chromium) | Not supported | Partial (AirPlay) |
| `AudioRenderCapacity` | Yes (Chromium) | No | No |
| SharedArrayBuffer / cross-origin isolation | Available (Vite sets COOP/COEP headers) | Available with headers | Available with headers |

Because **Web MIDI is effectively Chromium-only**, the DDJ-GRV6 integration requires a Chromium-based desktop browser. In other browsers the app still runs (the MIDI layer reports “not supported” and the simulator/UI/keyboard remain usable). This is a browser limitation, not an app bug; the app tells the user explicitly.

## Known browser limitations (honest list)

1. **Headphone monitoring** — only possible with a second output device (via the media-element bridge, Chromium only) or split-cue on one stereo output. `AudioContext` has a single destination; the bridge adds a small fixed latency and depends on the OS mixer. Not guaranteed on every OS/driver. The Audio Setup wizard shows whether the browser supports the required APIs and whether the cue bus is actually routed.
2. **Booth output** — needs a third output device with `HTMLMediaElement.setSinkId`; otherwise silent.
3. **Buffer size / fixed latency** — web pages cannot choose the hardware buffer size; only `latencyHint` and (optionally) sample rate at context creation. The app reports measured `baseLatency`/`outputLatency` instead of promising values. Underruns are only observable on browsers exposing `AudioRenderCapacity`.
4. **Audio device labels** — hidden until media-device permission is granted; the device picker falls back to generic labels until then.
5. **Autoplay policy** — an AudioContext starts suspended until a user gesture; the app resumes on the first click/keypress, shows a resume banner and retries output streams on gesture.
6. **System sleep / audio device change** — the browser may suspend or interrupt the AudioContext; the toolbar reflects the state, a banner/toast prompts to resume, and audio device lists refresh on `devicechange`. Re-selecting an output device may be required if the old one disappeared.
7. **Formats** — decoding depends on the browser's codecs (WAV, MP3, FLAC, AAC/M4A, OGG/Opus are generally supported in Chromium; some builds lack certain AAC/ALAC variants).
8. **Timers in background tabs** — UI meter loops and `setInterval` ticks are throttled when the tab is hidden; audio keeps playing because it runs in the audio thread, but MIDI LED feedback (meters/jog ring) updates slower while the tab is in the background.
9. **Memory** — decoded PCM for a loaded deck lives uncompressed in memory (≈ 23 MB per stereo minute at 48 kHz; double for 96 kHz). Four long tracks at 96 kHz can use a lot of memory; the default sample rate is the device default (usually 48 kHz).
10. **Recording length** — recordings are assembled in memory; multi-hour sets are not spooled to OPFS yet.
11. **Physical hardware** — not validated on a real DDJ-GRV6 in this environment; see `docs/TESTING.md` for the hardware checklist.
