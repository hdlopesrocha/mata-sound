# Visualisation Engine — Technical Report

MATA Sound integrates all **17 Amazing VR visual effects** as a wide, panoramic, music-reactive,
DJ-controlled 2D visualisation system. This report documents the port from the Android/Vulkan
reference implementation (`hdlopesrocha/amazing-vr`) to a browser WebGL2 engine, the
effect-specific parameter profiles, the complete DJ → visual mapping, real audio analysis,
loop/roll replay, UI integration, performance engineering and verification.

> **Scope:** 2D flat viewport only. No VR, stereo eye rendering, head tracking, phone sensors,
> VR lens distortion, 360° equirectangular projection or fulldome output is implemented or exposed.
> Amazing VR is used strictly as the reference for effects, parameters, palettes, shaders and
> post-processing.

---

## 1. Reference implementation (Amazing VR)

The Android app is a native C++ / Vulkan renderer with an optional WebGL-free web viewer. The
relevant source files are:

| Reference file | Role |
|---|---|
| `app/src/main/cpp/vulkan_renderer.cpp` | 12 colour palettes (`kPalettes`), UBO layout, per-effect draw dispatch, mesh/ribbon/sprite builders, splat & tree geometry, palette transitions, audio input smoothing, sensor/parameter state |
| `app/src/main/cpp/effects.cpp` | `GrayScott` 128², `Physarum` 288×162 / 16 000 agents, `SpaceTree` space colonisation, `SplatRosette` 4 390 splat template, `generateZomeTexture`, `generatePatternTexture` (3 RGB=XYZ pattern brushes) |
| `shaders/stage.frag` | Full-screen procedural stage for effects 5–16 (and backdrop for 0–4) — Zome Portals, Alchemy Pulse, Chromatic Breath, Turing Bloom aura, Cymatic Corolla, Lumen Roots bg, Mycelial Choir, Prism Splat bg, Einstein Corolla, Parallax Zome, Dreamweave, Aurora Mycelium |
| `shaders/mesh.frag`, `ribbon.frag`, `sprite.vert`, `sprite.frag`, `splat.vert`, `splat.frag`, `glowline.frag` | Petal/crystal mesh shading (including embossed RD petals), 1-bit RGB=XYZ pattern-brush ribbons, GPU 1-bit sprite systems, premultiplied Gaussian splats, space-tree glow lines & blossoms |
| `shaders/post.frag`, `bright.frag`, `blur.frag` | Bloom (two Gaussian levels), exposure, ACES tone mapping, gamma, LUT, mirror fold, depth grade, fader, vignette and grain |
| `shaders/common.glsl` | `pal()` / `palCyc()`, hashes, value noise/fbm, `bandBass/Mid/High/Level/Beat()` UBO accessors |
| `ControlOverlay.java`, `MainActivity.java` | Effect names, palette names, slider labels/ranges/defaults, post toggles, LUT names, mirror presets |
| `AudioAnalyzer.java` | Band ranges, band normalisation, smoothing and beat-envelope semantics |

Global parameter defaults mirrored by MATA Sound (`params[0..15]`):

| Param | Default | Range | Meaning |
|---|---|---|---|
| `P_TIME_DILATION` | 1.0 | 0.01–2.0 | simulation speed → MATA **SPEED** |
| `P_MOTION_GAIN` | 1.0 | 0.0–2.0 | motion/reactivity drive → MATA **INTENSITY** |
| `P_BLOOM` | 0.72 | 0–2.5 | bloom intensity |
| `P_BLOOM_THRESHOLD` | 1.0 | 0.1–2.0 | bloom threshold |
| `P_EXPOSURE` | 0.0 EV | −2.0–2.0 | exposure compensation |
| `P_MIRROR_ON` / `P_MIRROR_X` / `P_MIRROR_Y` | off / 2 / 2 | counts 1–6 | X/Y folded mirror |
| `P_DEPTH_ON` | off | toggle | depth grade (2D proxy in MATA) |
| `P_LUT_ON` / `P_LUT_SELECT` | off / 0 | Jewel, Ember, Glacier | procedural LUT looks |
| `P_FADER` / `P_FADER_WHITE` | 0 / black | 0–1 | full-frame fader overlay |
| `P_AUTO_PALETTE` | 1 | toggle | cycle Color Story every 8 beats |
| `P_SENSORS_ON` | 1 | toggle | unused in MATA (no phone sensors) |

The 12 Color Stories (five HDR stops each) are reproduced verbatim in `src/visual/palettes.ts`:
Solar Lotus, Deep Aurora, Coral Garden, Oceanic Portal, Violet Halo, Fire Alchemy, Emerald Canopy,
Jewel Dream, Rose Nebula, Electric Prism, Sakura Dusk, Cyan Bloom.

---

## 2. Architecture of the MATA Sound visual system

```
WorkspaceView.vue
  └─ VisualizerPanel.vue (panoramic viewport + compact controls)
        │ rAF (VisualEngine), ResizeObserver, pointer events, visibility
        ▼
VisualEngine (src/visual/engine.ts) ── owns WebGL2 + CPU sims + geometry builders
  │ 1. capture(nowSec, out)  → captureVisualInput(dj, settings, now, out)   [read-only, allocation-free]
  │ 2. VisualMapper.update(input, dt, liveParams)                          [pure mapping rules]
  │ 3. ReplayResolver.resolve(...) → ReplayTarget                          [audio loop / roll target]
  │ 4. VisualReplay.update(target, live, now, dt, renderParams)            [deterministic replay]
  │ 5. stepSimulations(params, dt)                                         [GrayScott / Physarum]
  │ 6. render(gl, params, aspect, dt)                                      [WebGL2 passes]
  ▼
canvas (WebGL2)  ← 11 render targets, 23 cached shader programs, 6 static/dynamic buffers, 7 VAOs
```

Files added by this subsystem:

| File | Purpose |
|---|---|
| `src/visual/types.ts` | Settings, snapshot, profile and mapping-output contracts |
| `src/visual/effects.ts` | Canonical 17-effect registry (names, codes, descriptions, tags, accent, program) |
| `src/visual/palettes.ts` | 12 Color Stories, JS `pal()`, palette uniform/lerp helpers, LUT names |
| `src/visual/profiles.ts` | Source-derived effect parameter profiles (one per effect) |
| `src/visual/defaults.ts`, `presets.ts` | Defaults and signature palette per effect |
| `src/visual/mapping.ts` | Reusable, allocation-free mapping engine (`VisualMapper`) |
| `src/visual/replay.ts`, `target.ts` | Loop/roll timeline replay, history ring, target resolver |
| `src/visual/sims.ts` | CPU port of GrayScott, Physarum, SpaceTree, SplatRosette, pattern textures |
| `src/visual/geometry.ts` | Allocation-free CPU geometry for mesh petals/crystals, ribbons, tree, splats, sprite draw tables |
| `src/visual/gl/shaders.ts`, `gl/glsl/stage.frag` | GLSL ES 3.00 shaders (stage, overlay, post, history, bloom) |
| `src/visual/engine.ts` | WebGL2 engine, adaptive quality, resize, visibility, context loss, disposal, debug hooks |
| `src/visual/snapshot.ts` | Read-only, allocation-free snapshot capture from Pinia stores + engine telemetry/analysis |
| `src/audio/analysis/visual-analysis.ts` | Real FFT/time-domain band analyser (per deck + master) |
| `src/stores/visual.ts` | UI settings store (Pinia) |
| `src/components/visualizer/VisualizerPanel.vue` | Panoramic viewport and compact controls |
| `tests/unit/visual-*.spec.ts` (6 files) | Mapping, replay, analysis, sims, engine mock-GL, profile/registry tests |
| `tests/e2e/visuals.mjs` | 62 browser checks (real WebGL2, real audio worklets, real UI) |

Existing files touched: `mixer-graph.ts` (2048-pt analysers + read-only visual tap), `audio-engine.ts`
(5 analysis meters + `visualAnalysis` frames), `deck-processor.js` / `deck-engine.ts` (roll bounds in
status/telemetry), `WorkspaceView.vue` (panel slot above the existing rows), `main.ts` (debug handle),
`stores` unchanged for audio behaviour.

### 2.1 Threading & data rules

* Rendering runs **only** in `requestAnimationFrame` in `VisualEngine.frame()`.
* The audio thread is never rendered to and never blocked; analysis uses `AnalyserNode` snapshots
  polled by the existing 33 ms meter timer on the main thread.
* The engine reads a plain, preallocated snapshot (`VisualInput`) captured from the same Pinia stores
  and engine telemetry that hardware MIDI and UI both mutate. No raw MIDI data is read anywhere in
  `src/visual/`.
* Hot-path code avoids allocations (builders, uniforms, replay packs and ring buffers are preallocated);
  the only throttled allocations are the 4 Hz HUD statistics object and on-demand debug/test calls.

---

## 3. The 17 effects

Effects are compiled from the adapted Amazing VR stage shader for indices 5–16. Core effects 0–4
combine a 2D cosmic backdrop with ports of the original mesh, ribbon, pattern-brush and GPU-sprite
pipelines. Every effect keeps its distinctive procedural identity.

| # | Effect | Program | Key source parameters (Amazing VR) | 2D rendering |
|---|---|---|---|---|
| 0 | Lotus Mandala | `lotus` | 4 rings 13/9/7/5 petals, radii 0.28/0.17/0.10/0.05, lengths 1.24/0.98/0.78/0.55, tilts 0.10/0.30/0.58/0.88, 6 orbit crystals, ribbons 1–2, sprites (3×190, 0×60, 2×90) | Backdrop + 34 petals + 6 crystals + 2 pattern ribbons + 3 sprite systems |
| 1 | Helix Spirals | `helix` | 52 helix particles, R 0.94, z pitch 1.45, ribbons 0–2, sprites (0×360, 5×190, 2×100) | Backdrop + 52 particles + 3 ribbons + 3 sprite systems |
| 2 | Flowing Ribbons | `ribbons` | 3 × 144-segment strips, 3 pattern brushes 256×128 RGB=XYZ, 1-bit threshold 0.22, uRepeat 2.5/3.2/2.2, 30+20 mesh particles, sprites | Backdrop + 50 mesh particles + 3 pattern ribbons + sprites |
| 3 | Swarm Vortex | `swarm` | 820 vortex + 150 ambient sprites, centres ±0.92, radius 0.15–0.89, bridge h4>0.88, 44 mesh particles, ribbons 0/2, 6 sprite shapes | Backdrop + 44 mesh + ribbons + 820+150 sprites |
| 4 | Particle Fields | `particles` | 380 field + 90 orb sprites (spanX 6.2 / spanY 3.4 / spanZ 6.8), 44 mesh particles spread 4.8×2.5, ribbon 2 | Backdrop + 44 mesh + ribbon + 470 sprites |
| 5 | Zome Portals | stage 5 | 5 portals at x −0.60…0.60, radii 0.13/0.185/0.235/0.185/0.13, 5 painted portal worlds, 4 corner sigils, frame exp(−|d|·(190−70rs)), sprites (2×70, 5×48) | `fxZomePortals`, panorama spread clamp raised to 2.6, ctrl sway/rotation/radii |
| 6 | Alchemy Pulse | stage 6 | 4 elemental arms (Heat/Mass/Flow/Light energies), rings 0.15/0.30/0.50, hex sigil 0.082, plasma fbm, 12+8 petals, 24 crystals, 3 ribbons, 4 sprite systems (150/100/200/36) | `fxAlchemy` + full overlay stack |
| 7 | Chromatic Breath | stage 7 | 5 advection steps (dt 0.078), 3 curl modes (kx 2.2/3.6/5.2, ky 2.7/4.3/3.4, amp 0.62/0.40/0.24, speed 0.42/−0.55/0.66), 3 vortices, 4 dye bands, nozzle flare, 78-cell sparkles, sprites | `chromaticBreath`, full-width nozzle/dye domain |
| 8 | Turing Bloom | stage 8 + RD | GrayScott 128², D_A 1.0, D_B 0.5, feed 0.0545, kill 0.062, 1600-step prewarm, 35 petals (11/9/7/5/3), lengths 1.28…0.67, 8-lobe aura, 1 crystal | `fxTuringAura` + RD-textured petals/crystal (embossed) + sprites |
| 9 | Cymatic Corolla | stage 9 | Chladni modes (1,5), (2,5), (3,6); w1/w2/w3 from signals/energies/beat/bands; plate R 0.452; grain grids 190 & 115+25aH; 72 rim ticks; 16 petal echoes; 14 orbs | `fxCymatic` + 14 sprites |
| 10 | Lumen Roots | stage 10 + tree | 602 attractors in 7 Gaussian clusters; 810 nodes / 809 segments; pipe widths √(leaves/max); 413 blossoms; growth 15 s / 26 s cycle; sprites (4×64, 2×80) | `fxLumenBg` + glow-line tree & blossoms + sprites |
| 11 | Mycelial Choir | stage 11 + trail | Physarum 288×162, 16 000 agents, sense 7.5 / turn 0.55 / deposit 4.2, diffusion 60/40, decay 0.91, 4 food voices; 4 voice orbs, spores, 56 ambient sprites | `fxMycelial` (tiled trail) + sprites |
| 12 | Prism Splat Blossom | stage 12 + splats | 4 390 splats = 45 petals × 86 (17×5 + core) + 520 sparkles; rings 13/11/9/7/5; elevations −6…80°; lengths 1.26…0.70; widths 0.27…0.17; kernel exp(−r²(3.4−0.75aH)) | `fxSplatBg` + premultiplied splat instances + 18 orbs |
| 13 | Einstein Corolla | stage 13 | β = θ − θ_E²θ/|θ|²; θE 0.155 + 0.040·signals.y + 0.035·energies.x + 0.025·beat + 0.095·aB + 0.045·beatEnv; disp 0.55 + …; shadow 0.33θE; photon ring 0.022θE; 12/8/24 mandala folds; 70 dust sprites | `fxEinstein` (painted-sky shadow-mask bug fixed for 2D; see §3.1) + sprites |
| 14 | Parallax Zome | stage 14 | 3 layers disparities 0.12/0.52/1.0; 8-card filmstrip stripH 0.170; sun mandala 16 petals + 12 beads; rosette 8/12/16-fold; 2 islands; 2 leaves; 4 bokeh orbs; aperture 0.015–0.22 | `fxParallax`; mid/near layers spread horizontally with aspect |
| 15 | Dreamweave | stage 15 | 2 swirl passes, style 0.38–1.0, jewel palette transfer, iris grid 13.5, star grid 54, clean dusk scene (clouds, sun, ridges, lake, tree, blossoms) | `fxDreamweave`; sun/tree mirrored further apart with aspect |
| 16 | Aurora Mycelium | stage 16 + RD + trail + tree | Chromatic Breath at 0.46, RD aura zoom 0.95+0.14aB, Chladni stage at (0,−0.315) radii 0.47×0.125, ground network uv.y 0.61–0.98, mostly-grown tree (grow 0.86+0.14·lt/11), 18 petals + 10 crystals, sprites (4×56, 2×110, 5×70) | `fxAurora` + RD + trail + tree + mesh + sprites |

### 3.1 Stage shader adaptations (honest notes)

The stage shader in `src/visual/gl/glsl/stage.frag` is a mechanical port of Amazing VR `stage.frag`
followed by targeted 2D adaptations:

1. **UBO → uniforms**: `u.fx2.y` → `uAspect`, `u.fx.z` → `uFxBeat`, `u.signals*`/`u.energies`/`u.pointer`/`u.motion`
   → GLSL uniforms; `u.palette` → `uPalette[5]`; `common.glsl` inlined; Vulkan layout qualifiers removed.
2. **GLSL ES 3.00**: version/precision headers, array constructors (`float[5](…)`, `vec2[4](…)`), and an
   entry point that maps the panoramic canvas to the flat stage p-space used by Amazing VR:
   `p = ((vUv.x−0.5)·aspect, vUv.y−0.5)`, `uv = (vUv.x, 1−vUv.y)`.
3. **Panoramic layouts**: portal spread clamp 1.15→2.6; Lumen light shafts spread with aspect; Physarum
   vein fields tile horizontally to preserve aspect; Parallax mid/near layers scatter wider; Dreamweave
   sun/tree positions separate symmetrically; Chromatic Breath/Einstein already span the p.x range.
4. **Controller axes**: the mapper feeds EQ LOW/MID/HIGH into `u.signals` (plus `u.energies`), and every
   effect uses helpers `ctrlD()/ctrlS()/ctrlM()` (fine detail / structure / mass) in art-directed places
   (sparkle density, edge/ridge sharpness, sway/rotation, radii, pulse rates, etc.).
5. **Einstein Corolla source bug fixed**: Amazing VR's fetched `stage.frag` multiplies the lensed sky by
   `block = 1.0 − smoothstep(shadowR·0.86, shadowR·1.06, r)`, i.e. it zeroes the painted sky *outside*
   the tiny shadow radius instead of inside it. That contradicts the effect's own description ("bends a
   painted mandala sky…"). MATA inverts the mask (`block = smoothstep(...)`) and notes it in the source,
   so the mandala sky, rings, petals and dispersion are visible around the black shadow.
6. **Renderer-side stage backdrop** for effects 0–4 is a 2D adaptation of `backdropSpace()` from
   `stage.frag` (cosmic Zome halo, stars, extended side ring motifs), because the original core effects
   drew an equirectangular Zome sky texture on a 3D skybox.

### 3.2 Core effect overlays

* **Mesh petals/crystals** (`PETAL_VERT/FRAG`): instanced 2D quads with 12 floats/instance
  (`pos, angle, length, widthRatio, hue, glow, phase, seed, kind, unfold, twist`). Placement/lengths/tilts
  follow `buildMeshes()` in `vulkan_renderer.cpp`; 3D positions are projected through the flat 64° camera
  (`p = world.xy / (−z·1.2498)`), tilts foreshorten petal length, and the fragment shader ports the
  luminous vein/midrib/rim shading from `mesh.frag` plus the embossed reaction-diffusion branch for
  Turing Bloom. Buffers are capped at 400 instances.
* **Ribbons** (`RIBBON_VERT/FRAG`): 3 layers × 144 segments rebuilt per frame into a preallocated vertex
  buffer (position+UV, 4 floats). The CPU port of `buildRibbons()` computes the conical helix, S-curve
  banner and Lissajous curves; the fragment shader ports `ribbon.frag` (RGB=XYZ pattern textures, 1-bit
  mask, palette weighting, weave). Three 256×128 RGB=XYZ patterns are generated lazily from the
  `generatePatternTexture()` port.
* **GPU sprites** (`SPRITE_VERT/FRAG`): instanced 6-vertex quads whose vertex shader is a direct 2D port
  of `sprite.vert` — variant 0 helix, 1 twin vortices + bridge, 2 ambient field, 3 mandala orbit,
  4 elemental orbs, 5 tendril sparkles; procedural 1-bit shapes (petal, star, ring, bokeh, clover) from
  `sprite.frag`. Projection uses the same flat camera; draw counts/variants/sizes match
  `recordSprites()` exactly. `uAxes` scales particle size (detail), orbit (mass) and swirl (structure).
* **Gaussian splats** (`SPLAT_VERT/FRAG`): the 4 390-template rosette is built once from the
  `SplatRosette::build()` port; per frame it is rotated/tilted/scaled (source formulas), projected to
  p-space and drawn as premultiplied-alpha anisotropic Gaussian kernels from `splat.frag`. Painter order
  follows ring order (outer→inner) then sparkles instead of a per-frame 3D depth sort.
* **Space tree** (`GLOWLINE_VERT/FRAG`): `SpaceTree::build()` port (seed 1234567, 7 clusters × 86
  attractors, 10-node trunk, colonisation step 0.0155, influence 0.36, kill 0.036, pipe thickening),
  rendered as additive branch quads with calligraphic taper and radial blossom quads. Growth cycles match
  Amazing VR: Lumen Roots `lt = mod(T+1.5, 26)`, grow `lt/15 + 0.12·aBass`; Aurora `lt = mod(T+4, 30)`,
  grow `0.86 + 0.14·clamp(lt/11)`.

### 3.3 CPU simulations

| Simulation | Port details | Cost control |
|---|---|---|
| GrayScott (`sims.ts`) | 128×128 float A/B fields, 12 activator seeds (centre + 11-ring), 1600-step prewarm, 9-point stencil D_A=1/D_B=0.5, feed/kill clamped, RGB upload A/B·2.55/B·4.8 | Lazily initialised; per-frame substeps `round(2.5·timeScale)` capped 0–5; prewarm shortened to 350 steps only in manual LOW quality |
| Physarum | 288×162 toroidal trail field, 16 000 agents, sense 7.5 px, turn ±0.55 rad (+0.42/−0.84), deposit 4.2, 60/40 nine-point diffusion, decay 0.91, four Gaussian food sources | Lazy; 6 source prewarm substeps + 6 visual warm-up; per-frame `step(2, timeScale)` capped at 6 substeps; LOW quality uses 1 substep and skips alternate frames |
| SpaceTree | 602 attractors, 810 nodes / 809 segments, ~413 blossoms, deterministic xorshift RNG | Built once lazily on first need |
| SplatRosette | 4 390 templates × 13 floats, deterministic seed 424242 | Built once lazily |
| Pattern textures | 3 × 256×128 RGBA RGB=XYZ | Generated lazily per ribbon layer on first draw |

---

## 4. WebGL2 rendering pipeline

Canvas: `alpha:false`, `antialias:false`, `depth:false`, `stencil:false`, `preserveDrawingBuffer:false`.
HDR scene/bloom/history targets use `RGBA16F` when `EXT_color_buffer_float` / half-float renderability is
available (fallback `RGBA8` with an automatic completeness check).

Per frame:

1. **Scene pass** → `scene` target (11 render targets total):
   * effect ≥ 5: per-effect stage program (`#define STAGE_EFFECT n`, cached lazily; 12 programs) with
     `uTex0`/`uTex1` bound to RD / Physarum / dummy; or `backdrop` program for effects 0–4;
   * overlays in additive/premultiplied order: mesh petals/crystals, ribbons (per active layer with its
     pattern texture), splats, tree branches + blossoms, GPU sprite draw table.
2. **Blurred scene** (quarter-res separable 9-tap Gaussian) → `blurScene`, used for filter decomposition,
   detail response, reverb diffusion and post sharpening.
3. **Bloom**: bright pass from scene (threshold = `post.bloomThreshold`, knee 0.38, exposure scale 1) →
   quarter-res blur → downsample → 1/16 blur, matching Amazing VR's two-level bloom (`half·0.66 + wide·0.95`,
   added with `bloomIntensity·0.42`).
4. **History pass** (only while echo/dub-echo/space is active or tailing): ping-pong half-res targets;
   new scene is injected while an echo-type effect is feeding; previous history is shifted/zoomed/rotated
   by echo parameters and decayed according to `echoLifetime` (frame-dt based). New input stops on
   release/deactivation while the accumulated history keeps decaying.
5. **Post pass** to the canvas (see below).

### 4.1 Post-processing order

Base UV → mirror fold (counts 1–6, animated offsets) → aspect-corrected transform pipeline:
mass-axis zoom → Beat FX pitch zoom + beat-synced oscillation → spiral rotation → dual helicoid →
Mobius saw wrap / triangle fold → flanger comb ripple → SC sweep phase wave → key-shift twist →
crossfader balance parallax → noise domain warp → crush pixelation → RGB-split sampling (flanger /
distortion) → base scene + blurred scene + bloom textures.

Then: phaser ghost taps (channel-swapped rotated samples) → detail unsharp response → FILTER
decomposition (LP erodes high frequencies first (`1−smoothstep(0,0.68,lp)`), then large luminance/mass
(`1−0.92·smoothstep(0.55,1,lp)`); HP attenuates low/mass by up to 88 % and boosts high by 125 %;
resonance adds glowing edges) → reverb diffusion (`mix(col, low·0.92+col·0.12, rev·0.8)`) → history
echo taps (2–6 taps, optional ping-pong alternating sign by division parity, optional low-cut high-pass,
plus space diffusion samples) → bloom composite → trans gate → posterize → distortion contrast →
noise grain → LUT (Jewel/Ember/Glacier) → key-shift hue rotation (Rodrigues around grey axis) →
exposure (`EV + (intensity−1)·0.35`) → ACES tone map → gamma `sqrt` → 2D depth grade (five palette
strata from a radial depth proxy + structure shimmer) → crossfader balance shading → vignette → film
grain → fader overlay (black or white) → output.

`post` settings (bloom, threshold, exposure, mirror, LUT, depth, fader, look, quality) always come
from the **live** settings and are never captured by loop replay, so changing a look control applies
immediately even while a loop is replaying.

---

## 5. DJ → visual mapping engine

`VisualMapper` (`src/visual/mapping.ts`) is a reusable, allocation-free mapping engine. Its output is a
`VisualParams` object containing render uniforms (audio, signals/signals2/energies, beat pulse), axes
gains, FILTER state, SC/Beat/Pad FX state, combined render transforms, key shift, post settings and
debug modulations. `VisualMapper.update(input, dt, out)` never mutates the snapshot.

### 5.1 Weights, source selection and neutral rules

* **Channel effective weight** `dw[i] = faderPositionToGain(ch.fader) × crossfaderGainForAssign(xf, curve, reverse, assign)`.
* **Source = master**: EQ/filter/pitch/key weights are `dw[i]/Σdw` (normalised), so the master visual
  mixes all decks and the crossfader changes which decks dominate. Loop target picks the active loop/roll
  deck with the highest weight (playing decks win ties).
* **Source = deck s**: EQ/filter/pitch/key/groove/loop come from deck `s` weighted by `clamp(dw[s],0,1)`;
  other channels' SC FX bleed at 25 % of their weight; Beat FX uses its explicit route table.
* When `controllerReact=false`, all controller-derived values (axes, filter, SC, Beat/Pad FX, pitch,
  key, trim, master drive, loop/groove/sampler energies, crossfader balance) are neutral/zero. Audio
  analysis still runs and still drives audio-reactive parameters.
* When `audioReact=false`, visual audio inputs (`audioBass/Mid/High/Level/Beat`, audioActive) are zero,
  energies drop audio terms, and beat pulse falls back to the BPM clock pulse
  `0.22 + 0.78·exp(−phase·4.2)` (as in Amazing VR when no live audio is detected). The analysis meters
  themselves keep running for the HUD and other consumers.

### 5.2 EQ HIGH / MID / LOW (per deck, all four decks mapped)

Default EQ knob centre 0.5 = exactly neutral (`mod = 0`, gain = 1, `signals* = 0.5`). Knob position `p`
maps to signed modulation `(p − 0.5)·2`:

| Control | Axis | Target (per effect profile) | Neutral | Visual effect |
|---|---|---|---|---|
| **EQ HIGH** | `detail` | e.g. Lotus petal rim/crystal glow, Zome frame/glass/stars, Mycelial glow/spores, Cymatic grains/ticks, Splat sparkle/kernel, Einstein dispersion/stars, Dreamweave stars/edge | 0 → gain 1.0 | Boost: more fine detail, sharper edges, brighter/smaller particles, denser sparkles; Cut: softer, fewer fine details |
| **EQ MID** | `structure` | e.g. Lotus tilt/cant/twist, Helix angular speed, Ribbons S-curve, Zome sway/rotation, Alchemy swirl/arm angle, Turing RD feed drift & lobes, Lumen mist/sway, Parallax layer shear, Einstein lens drift/accretion | 0 → gain 1.0 | Boost: stronger deformation, faster oscillation, more twist; Cut: calmer structure |
| **EQ LOW** | `mass` | e.g. Lotus ring radius/length, Helix radius, Ribbons width/span, Zome portal radii/spread, Chromatic dye width, Turing aura/petal scale, Cymatic mode-1 weight/plate radius, Lumen growth, Splat scale, Einstein θE, Parallax aperture | 0 → gain 1.0 | Boost: larger-scale expansion/mass; Cut: smaller/lighter mass |

Aggregation: `detailMod = Σ ((eqHigh_i−0.5)·2) · w_i` (analogous mid/low), clamped to ±1. Each effect's
axis gain comes from its profile (`axes.detail.gain` etc., 0.22–0.38), so the same EQ move produces
effect-appropriate magnitudes. Groove/loop add small bounded terms to the gains (when controller
reactivity is on). `signals` then carries the axes to stage shaders:
`signals.y = 0.5 + 0.5·massMod`, `signals.z = 0.5 + 0.5·structureMod`,
`signals.w = 0.5 + 0.5·detailMod`, `signals.x = 0.5 + 0.25·(0.5·structure + 0.3·mass + 0.2·detail)`.

### 5.3 Channel FILTER (per deck, neutral at 0)

Bipolar channel filter `f ∈ [−1 (LPF), +1 (HPF)]`, weighted like EQ:
`chanLP = Σ max(−f_i,0)·w_i`, `chanHP = Σ max(f_i,0)·w_i`, `chanRes = Σ |f_i|·w_i`.

* **LP** (`negative`): `filterLP += chanLP · profile.filter.lpDetail`; progressive screen-space sweep
  removes fine detail/edges first, then large structures/mass; detail gain erodes faster than mass gain
  (`detailGain ×= 1 − 0.25·LP·lpDetail`, `massGain ×= 1 − 0.12·LP·lpMass`, `structureGain ×= 1 − 0.10·LP·lpMass`).
* **HP** (`positive`): `filterHP += chanHP · profile.filter.hpMass`; attenuates large low-frequency
  structures/mass (`massGain ×= 1 − 0.20·HP·hpMass`) while emphasising fine detail
  (`detailGain ×= 1 + 0.15·HP·hpDetail`) and high-pass edge response.
* **Resonance** rises with `|filter|`: glowing edge/high-frequency emphasis in post + contributions to
  energy light; `filterLP=filterHP=resonance=0` and gains exactly 1 at centre.

### 5.4 Sound Color FX — 7 types, per channel, centre = bypass

Knob `0.5` is exactly neutral (all SC outputs/transforms ≤ 0.004 → 0); channel must be armed
(global enabled + per-channel `colorFxEnabled`). Bipolar value `v = (knob−0.5)·2`, weighted by channel
SC weight (`source deck`: deck full weight + other channels at 25 %; `master`: normalised `dw`).

| SC FX | Visual semantics | Mapping (|v| weighted) |
|---|---|---|
| **Filter** | LP / HP sweep + resonance | `v<0` → `filterLP += |v|·lpDetail`; `v>0` → `filterHP += v·hpMass`; resonance `|v|·0.8·profile.filter.resonance` |
| **Dub Echo** | delayed low-cut repetitions | `echoMix = max(·, a·(0.45+0.55a)·gain)`, 3 taps, `echoLowCut = 1`, offset `(0.014+0.022a)·(0.6+0.6·masterBeatSec)·gain`, lifetime `0.25 + masterBeatSec·(0.5+1.2a)`; feeds history ring |
| **Noise** | turbulence / grain | `noise += |v|·profile.transformGains.noise` (domain warp + grain) |
| **Sweep** | moving phase wave | `sweep += v·profile.transformGains.sweep` (signed phase sinusoid displacement) |
| **Crush** | quantised / pixelated | `crush = |v|·gain`, `posterize = |v|·(0.55+0.45|v|)·gain` |
| **Pitch** | movement / oscillation | `pitchOsc = |v|·gain`, `pitchZoom ×= 1 − 0.12|v|` (downward pitch shimmer) |
| **Space** | diffusion / trails | `spaceMix = |v|·(0.35+0.65|v|)·gain`, `reverbMix = 0.35|v|·gain` |

### 5.5 Beat FX — all 19 effects

Single hardware-style Beat FX unit: `effect`, `beats` (1/16…32), `active`, `levelDepth` (level), `wet`,
`depth`, `time`, `feedback`, `route` (master/ch1–4/sampler), `releaseHold`, BPM clock. Division phase is
derived from the **continuous beat position** (`ctx.currentTime / beatSecMaster`), not frame time.

Common: spin-down timing, SC and Beat FX are multiplied by a routing weight:

| Route | `routeWeight` |
|---|---|
| `master` | 1 |
| `chN` | source master: effective gain of channel N; source deck N: that deck's gain; source other deck: 0 |
| `sampler` | clamp(Σ playing sampler slot gains / 8, 0, 1) |

| Beat FX | Required visual semantics | Implementation / transforms |
|---|---|---|
| Delay | short discrete repetitions | `delay` strength `w(0.4+0.6l)(0.55+0.45d)(0.8+0.2fb)`; echo taps 2–4, short lifetime `0.08 + beatSec·(0.25+0.55fb)` |
| Echo | feedback repetitions | 3–6 taps; lifetime `0.15 + beatSec·(0.5+1.5fb)(0.6+0.4t)`; history tail |
| Low Cut Echo | high-passed repeats | like echo + `echoLowCut=1` (high-pass on history samples) |
| Ping Pong | alternating stereo repetitions | like echo + `echoPingPong=1`; tap sign alternates with beat-division parity |
| Spiral | rotational vortex twist | `spiral` strength + beat-synced rotation; tail decays |
| Helix | dual counter-rotating helicoid twist | `helix` strength + vertical wave; tail decays |
| Reverb | diffuse soft bloom | `reverbMix` (mix with blurred scene) + space tail |
| Flanger | comb ripple + chromatic fringe | `flanger` strength; horizontal ripple on UV + RGB split; tail decays |
| Phaser | phase-notch ghosts | `phaser` strength; two rotated channel-swapped ghost taps; tail decays |
| Filter | LPF/HPF sweep | level < 0.5 → `filterLP`, level ≥ 0.5 → `filterHP` (matches worklet direction); strength scaled by wet/depth/time/feedback; adds resonance; immediate stop |
| Trans | rhythmic gate at division | `transGate = 1 − amount` during second half of division phase, open first half (smoothed) |
| Pitch | pitch-shift movement/oscillation | ratio `2^((level−0.5)·2)` → `pitchZoom`, plus beat-synced zoom oscillation `pitchOsc` |
| Roll | **real visual segment repeat** | ReplayResolver enters `fx-roll`: the last `min(beatSec, 1.5 s)` of rendered frames captured from the history ring is repeated at the roll phase; also sets `rollActive` |
| Mobius Saw | rising sawtooth strip wrap | `mobiusSaw`; UV wrap offset driven by `fract(t / max(0.25, 4·beatSec))` |
| Mobius Tri | symmetric triangle fold | `mobiusTri`; vertical triangle-fold mapping with same 4-division cycle |
| Vinyl Brake | spin-down | brake ramp `t += dt / brakeDuration` (`max(0.25, min(2.2, 2·beatSec))·time/feedback factors`), `speed = (1−t)^1.7`; scales the visual clock (`timeScale`), plus post rotational feedback; smoothly recovers to 1 on release |
| Bit Crusher | pixelated + posterised | `crush` (spatial quantisation up to ~46 px) and `posterize` colour quantisation (20→3 levels); immediate stop |
| Distortion | clipping contrast + RGB tear | `distortion` contrast drive + beat-synced RGB split/tear; immediate stop |
| Noise | turbulence / grain | `noise` domain warp + time grain; immediate stop |

Control influences: every effect's strength depends on wet/depth/level (and effect-specific
time/feedback); beat division changes `beatSec`, division phase, lifetime, offsets, tap parity, LFO
cycles and `fxBeatSec/fxPhase` uniforms. Division values supported: `1/16, 1/8, 1/4, 1/2, 3/4, 1, 2, 4, 8,
16, 32` (beatSec = 60/BPM × beats).

**Tails and Release FX:** `TAIL_BEAT_FX = {delay, echo, lowCutEcho, pingPong, reverb, flanger, phaser,
helix, spiral}`. While feeding, the tail energy rises; when the unit is deactivated or Release FX is
held (`releaseHold` → `feeding=false`), no new transform input is applied and only the tail decays
exponentially (τ from feedback/time/beatSec) and is routed into the history/space transforms. Immediate
effects (filter, trans, pitch, roll, mobius, vinylBrake, bitCrusher, distortion, noise) drop to zero on
the same frame. History injection stops while not feeding while the history buffer decays naturally.

**Beat FX UI state** is the same state hardware MIDI mutates (`toggleBeatFx`, `toggleBeatFxEffect`,
`setBeatFxEffect`, `setBeatFxBeats`, `setBeatFxRoute`, `setBeatFxReleaseHold`).

### 5.6 Pad FX

`activePadFx[deck]` presets (Echo, Reverb, Filter, Vinyl Brake, Trans, Roll, Bit Crusher, Flanger) are
mapped with the same transform pipeline (`VisualPadFxResult`), using the deck's BPM/pitch for beat
timing; the Roll preset triggers the same visual segment-repeat replay as Beat FX Roll. Pad FX are
weighted by the selected deck (or strongest deck in master mode) and also decay tails after release.

### 5.7 Pitch, key, trim, faders, crossfader, master, Groove, sampler, loops

| State | Mapping |
|---|---|
| **Pitch fader (%)** | `timeScale = speed · (1 + pitch%/100 · profile.pitchTime) · brakeSpeed`; weighted average across decks in master mode. `profile.pitchTime` 0.95–1.15 per effect. |
| **Key shift (semitones)** | `keyHueDeg = semitones · profile.keyHueDegPerSemitone` (8–13°/st) → post hue rotation; `keyTwist = semitones · profile.keyTwist` (0.04–0.08) → structural twist; `paletteShift = keyHueDeg/360`. Forced to 0 when controller reactivity is off. |
| **TRIM (dB)** | Per-channel `trimDb/12` weighted signed `trimDrive`; adds to heat energy and HUD; centre 0 dB = 0. |
| **Channel fader** | Effective gain in `dw` (weights EQ/filter/SC/pitch/loop/routing); at 0 a deck stops contributing controller modulation. |
| **Crossfader** | `crossfaderLeft/Right` from `computeCrossfaderGains(pos, curve, reverse)`; `crossfaderBalance = left − right` shifts horizontal parallax/shading in post; also changes per-deck weights through `crossfaderGainForAssign` (A/B/THRU). |
| **Master level** | `masterDrive = masterLevel − 0.8`; adds to exposure (`+0.8·drive` EV), heat/light energies and intensity of master HUD. Neutral at 0.8 (unity). |
| **Groove Circuit** | Layer audible level deltas (`levelMod`), active layer effects (`effectAmount` from param·wet·level for filter/gate/trans/stutter/echo/roll), drum gain/roll/trans/release/capture (`drumMod`) map into flow/mass/light energies and structure/detail/mass gain offsets; `grooveEnergy` exposed. Swapping/lowering layers reduces mass energy. |
| **Sampler** | `samplerEnergy = Σ playing loaded slot gains / 8`; adds to light energy and detail gain offset. |
| **Loops / transport** | `loopIndicator` = active loop/roll weight for source (or strongest deck for master); adds small axis/energy offsets and drives the replay system. `rollIndicator` includes deck roll, Beat FX Roll and Pad FX Roll. |
| **Energies** | `heat/mass/flow/light` = base + audio terms (when active) + controller terms: `heat` ← massMod, trim, masterDrive, loop, groove; `mass` ← structureMod, massMod, groove level/drum, loop; `flow` ← structureMod, groove effects, loop, masterDrive, drum; `light` ← detailMod, sampler, masterDrive, resonance, groove, loop. All clamped 0..1. |

### 5.8 Per-effect profiles (source-derived axes and filter weights)

| # | Effect | detail gain | structure gain | mass gain | LP detail/mass | HP mass/detail | resonance | pitchTime | keyHue °/st |
|---|---|---|---|---|---|---|---|---|---|
| 0 | Lotus Mandala | 0.28 | 0.30 | 0.32 | 1.04 / 0.84 | 0.96 / 0.96 | 0.98 | 1.00 | 9 |
| 1 | Helix Spirals | 0.26 | 0.34 | 0.30 | 1.06 / 0.82 | 0.98 / 0.97 | 1.00 | 1.00 | 11 |
| 2 | Flowing Ribbons | 0.25 | 0.32 | 0.28 | 1.10 / 0.80 | 0.94 / 1.02 | 0.94 | 1.05 | 12 |
| 3 | Swarm Vortex | 0.24 | 0.30 | 0.32 | 1.08 / 0.80 | 0.95 / 1.00 | 0.96 | 1.10 | 13 |
| 4 | Particle Fields | 0.22 | 0.24 | 0.26 | 1.14 / 0.78 | 0.92 / 1.04 | 0.90 | 0.95 | 8 |
| 5 | Zome Portals | 0.26 | 0.30 | 0.34 | 1.03 / 0.86 | 0.96 / 0.98 | 1.02 | 1.00 | 9 |
| 6 | Alchemy Pulse | 0.28 | 0.32 | 0.34 | 1.02 / 0.85 | 0.95 / 0.99 | 1.04 | 1.00 | 10 |
| 7 | Chromatic Breath | 0.26 | 0.30 | 0.30 | 1.08 / 0.82 | 0.94 / 1.03 | 0.92 | 1.15 | 12 |
| 8 | Turing Bloom | 0.28 | 0.32 | 0.32 | 1.05 / 0.82 | 0.94 / 1.02 | 0.96 | 1.00 | 10 |
| 9 | Cymatic Corolla | 0.30 | 0.36 | 0.36 | 1.06 / 0.82 | 0.95 / 1.03 | 1.02 | 1.00 | 11 |
| 10 | Lumen Roots | 0.26 | 0.32 | 0.30 | 1.08 / 0.86 | 0.96 / 1.02 | 0.90 | 1.00 | 9 |
| 11 | Mycelial Choir | 0.26 | 0.30 | 0.32 | 1.10 / 0.86 | 0.94 / 1.04 | 0.92 | 1.05 | 10 |
| 12 | Prism Splat Blossom | 0.28 | 0.32 | 0.34 | 1.09 / 0.80 | 0.93 / 1.05 | 1.00 | 1.05 | 12 |
| 13 | Einstein Corolla | 0.28 | 0.30 | 0.38 | 1.05 / 0.88 | 0.98 / 1.03 | 1.08 | 1.00 | 11 |
| 14 | Parallax Zome | 0.26 | 0.34 | 0.32 | 1.08 / 0.86 | 0.95 / 1.04 | 0.96 | 1.10 | 9 |
| 15 | Dreamweave | 0.26 | 0.34 | 0.30 | 1.07 / 0.84 | 0.93 / 1.04 | 0.94 | 1.05 | 13 |
| 16 | Aurora Mycelium | 0.28 | 0.30 | 0.34 | 1.06 / 0.84 | 0.95 / 1.03 | 1.00 | 1.05 | 11 |

Each profile also carries: `sourceParams` (name/value/range/source file reference for every geometry
or shader constant), `axes.detail/structure/mass` targets + source references, `audioPath` (which
Amazing VR signals carry bass/mid/high/level/beat), `controllerPath` (signals/energies semantics),
`transformGains` (0.8–1.45 per transform for effect-sensitive FX response) and a `panorama` description.
See `src/visual/profiles.ts`.

---

## 6. Real audio analysis

`MixerGraph` uses 2048-point `AnalyserNode` taps (Blackman-windowed FFT, smoothing 0) for each channel
(post-fader, pre-crossfader) and the master bus (post master level). `AudioEngine.tickMeters()` (33 ms)
calls `MixerGraph.readVisualAnalyser()` for buses 0–3 and master and runs a `VisualAnalysisMeter` per
bus (`src/audio/analysis/visual-analysis.ts`), writing plain `VisualAnalysisFrame` records into
`engine.visualAnalysis.channels[0..3]` and `.master`:

| Field | Semantics (Amazing VR `AudioAnalyzer` port) |
|---|---|
| `bass / mid / high` | 28–180 Hz, 180–1800 Hz, 1800–9000 Hz bins: `avg = rms(linear magnitudes)`; `clamp01(pow(min(1, avg·gain), 0.65))`; calibrated gains 5.0 / 16.0 / 110.0 (compensating AnalyserNode magnitude scaling and bin-count dilution) |
| `level` | `clamp01(pow(min(1, rms(timeDomain)·3.6), 0.8))` |
| `rms / peak` | linear time-domain RMS and peak |
| `beatEnvelope` | 0..1 decaying beat envelope: bass flux > 0.045, bass target > max(0.12, avgBass·1.12), 170 ms refractory; fast attack 1.0, decay rate 4.96/s |
| `transient` | max of beat trigger and flux transient, decay 7/s |

Smoothing rates: fast attack ~18/s, release ~2.2/s (level 16/s / 2.1/s), mirroring the source's
fast-attack/slow-release 20 Hz behaviour with dt-based exponential smoothing.

The visual snapshot builder adds transport context (BPM, beat position/phase, division, position, rate,
pitch, loop/roll state) from the stores and deck telemetry. `audioReact` gates the audio terms in
visual output; `controllerReact` gates controller-derived terms — the two work independently.

---

## 7. Loop / roll replay

Two bounded deterministic mechanisms (`src/visual/replay.ts`):

### 7.1 Deck loop timeline

* **Capture**: while a deck loop is active (or a slip-loop/roll region is reported by the worklet:
  `rollActive`, `rollStartSec`, `rollEndSec`, exposed through `DeckTelemetry`), every rendered frame's
  replay-relevant `VisualParams` are packed into a 128-float record and stored with the **real audio loop
  phase** `fract((trackPosition − start)/(end − start))` (`loopPhase()` in `replay.ts`; track position
  comes from `DeckEngine.currentPositionSec()`, which extrapolates the worklet's loop-wrapped position).
  Timelines are per key (`deck:N:loop`, `deck:N:roll`) and capped at 2048 samples (decimated by 2 on
  overflow).
* **Completion**: the first pass completes on any backward phase jump (wrap detection robust to skipped
  frames) or once one expected loop period (`durationSec / rate`, ×1.03) of wall time has elapsed. The
  timeline then replays interpolated samples at the live audio loop phase, wrapping seamlessly across
  the loop boundary (last→first blend). It returns to the exact recorded start at phase 0 and plays
  forward synchronized to the audio loop timestamps (not to wall-clock elapsed time). Any loop length
  from **1/32 to 64 beats** works through the same phase mechanism; auto/manual loops and half/double
  resizing simply provide new bounds (a bounds change resets the timeline so it re-records the new loop).
* **Persist / RELOOP**: timelines persist after loop exit. RELOOP with the same bounds immediately
  enters replay from the existing timeline without a new recording pass.
* **Slip loop**: the worklet's `slipLoopStart/End` region is mirrored into telemetry and resolved as
  `kind='deck-roll'`; while held it captures/replays the loop-roll region; on release the target
  disappears and the engine cross-fades back to live (audio returns to the virtual playhead).
* **Exit**: when a replay target ends, the last replayed packed frame cross-fades into the live state
  over `EXIT_FADE_SEC = 0.14 s` (smoothstep interpolation), then live rendering resumes. Structural
  changes (effect, palette, audio/controller toggles, source, mirror/LUT/depth post toggles) hash into a
  `replaySignature` that invalidates timelines so a new look starts live immediately. Speed and
  intensity do not invalidate replay.

### 7.2 Beat FX Roll / Pad FX Roll segment repeat

Roll effects repeat **real captured visual content**, not a frozen frame or a re-simulation:

* A 512-frame ring buffer records the last ~8.5 s of rendered packed frames with monotonic timestamps.
* On Roll activation, the segment `min(beatSec, 1.5 s)` (the same 1.5 s cap as the audio worklet's roll
  history) immediately before activation is copied from the ring and normalized to phase 0..1.
* The resolver computes the roll phase from the continuous beat clock since activation
  (`fract(elapsedSec / segSec)`), so the segment repeats in sync with the audio roll; if history is cold,
  the first segment is captured live then repeated.
* Deactivation cross-fades to live over 0.14 s. Deck loop replay has priority over FX roll if both are
  active; Pad FX roll works the same way via its preset beat division and deck BPM.

Serialized fields: effect, palette, palette shift, sim time, time scale, intensity, audio block, beat
pulse/phase/position, axes/modulations, signals/signals2/energies, key shift/twist and every render
transform. Beat/Pad FX metadata flags and all post/look settings remain live. Memory is bounded
(≈ 1 MB per deck timeline; ≤ 8 timeline keys; ring 512 × 128 floats).

---

## 8. UI integration

`VisualizerPanel.vue` is placed as the first, full-width row of `WorkspaceView` (all decks, mixer, Groove
Circuit, Beat/Pad FX, SC FX, performance pads and library remain unchanged; workspace rows now
`auto minmax(392px,1.08fr) auto minmax(300px,1.22fr)` with `min-height: 1290px` and existing scrolling).

* **Viewport**: wide panoramic canvas (CSS height `clamp(180px, 23vh, 280px)`; at 1920×1080 the panel is
  ≈ 1882×248 CSS px, aspect ≈ 7.6:1). Pointer drag/hover updates the Amazing VR pointer inputs
  (Einstein lens, Parallax shear, Dreamweave style) with `touch-action: none`.
* **Controls** (compact single bar):
  * Effect selector (17, grouped CORE / FRONTIER), Color Story selector (12), Source selector
    (MASTER / DECK A–D).
  * Toggles: AUDIO, CTRL MOD, AUTO PAL, LOOK.
  * Sliders: SPEED (0.1–2.0×), INTENSITY (0–2), plus RESET (defaults: effect 0, palette 0, speed 1,
    intensity 1, neutral post).
  * **LOOK** popover: bloom 0–2, threshold 0.2–1.6, exposure −1.5…+1.5 EV, mirror toggle + X/Y 1–6,
    LUT toggle + Jewel/Ember/Glacier, depth toggle, fader 0–100 % + black/white, quality
    auto/high/medium/low, and the effect one-line description.
  * HUD chips at 4 Hz (throttled): LIVE / LOOP REC / LOOP REPLAY / ROLL REPLAY / ROLL CAPTURE / RESUME /
    PAUSED / NO WEBGL2, FPS, render resolution, quality %, status LED.
* Selecting an effect suggests its signature Color Story (`presets.ts`).
* Settings live in `useVisualStore` (`src/stores/visual.ts`), consumed read-only by the engine snapshot.
* Debug/test handle: `window.__mata.visual = { store, engine, getStats, getParams }` (and
  `window.__mataVisual`); `engine.debugRenderNow()` runs one synchronous capture→map→replay→render→readPixels
  pass for tests.

---

## 9. Performance, lifecycle & resource bounds

| Concern | Implementation |
|---|---|
| Render loop | `requestAnimationFrame` only; never in the audio thread; no Vue state writes per frame |
| Allocations | Preallocated snapshot, mapping output, geometry scratch buffers, replay pack buffers, history ring, WebGL buffers/VAOs; throttled 4 Hz stats object only |
| Adaptive quality | Ladder `[0.25, 0.35, 0.45 (LOW), 0.56, 0.68 (MEDIUM), 0.82, 1.0 (HIGH)]`; AUTO starts at 0.56, drops 2 levels on > 70 ms frames, 1 level after two > 22 ms frames, climbs 1 level after 60 frames < 18.5 ms; compile-hitchn frames are excluded; at the 0.25 floor with sustained > 22 ms frames the update cadence is halved to protect audio/UI. Manual quality modes are fixed. |
| Resolution caps | Backing store capped at 1920×720 (DPR clamped ≤ 1.5), minimum 64×36; HDR `RGBA16F` when renderable else `RGBA8` |
| GPU resources | 23 cached shader programs max (12 stage + 11 shared), 11 render targets, 6 buffers, 7 VAOs, 3 sim/pattern texture slots (+1 dummy) — all recreated on resize (old deleted first) |
| Simulations | Cached singletons; GrayScott substeps ≤ 5; Physarum capped ≤ 6 substeps per call and reduced in LOW; tree/splat templates built once |
| Replay budgets | ≤ 8 timelines × 2048 × 128 floats (≈ 1 MB each); history ring 512 × 128 floats; roll segment ≤ 1.5 s |
| Tab visibility | `visibilitychange` → `suspend()` cancels rAF and emits PAUSED; `resume()` resets dt (no time jump); panel `onDeactivated/onActivated` also suspend/resume under `<keep-alive>` |
| Context loss | `webglcontextlost` prevents default and pauses; `webglcontextrestored` reinitialises GL objects and resumes |
| Disposal | `dispose()` cancels rAF, removes all listeners, deletes every program/shader/buffer/VAO/texture/FBO and loses the context; idempotent |

Measured in headless Chromium with SwiftShader (software WebGL2, 1920×1080 host): after adaptivity the
default Lotus Mandala renders at ≈ 30–40 fps at 471×62 (0.25 scale); at manual LOW (0.45 → 847×112) it
runs ~30 fps; manual HIGH (1.0 → 1882×248) runs 4–8 fps depending on effect. These numbers reflect the
software rasteriser only — no hardware GPU performance claim is made.

---

## 10. Verification

### 10.1 Unit tests (`npm test`, Vitest/Node)

**268 tests / 18 files** (previous 196 + 59 visual tests + 4 loop MIDI gesture tests + 9 top-section tests):

| File | Tests | Coverage |
|---|---|---|
| `visual-mapping.spec.ts` | 26 | Registry parity (17 effects, 12 palettes with exact stops, 17 unique profiles + source refs); EQ HIGH/MID/LOW isolation, neutral centre, 4-deck and master aggregation, fader/crossfader weights; channel FILTER neutral/LP/HP progressive/resonance/effect-specific; all 7 SC FX semantics + centre bypass + disable/global/bleed; all 19 Beat FX semantics + control influences (wet/depth/level/time/feedback/division) + every division 1/16…32 + tail decay & Release FX (immediate stop) + routing weights/sampler; Pad FX echo/reverb/roll; pitch/key per profile; trim/master/crossfader; Groove/sampler/loops; audio vs controller independence and per-deck/master source selection; auto palette 8-beat cycle; post passthrough; 17 distinct mapped outputs; MIDI-free mapping source check |
| `visual-replay.spec.ts` | 13 | First-pass record → exact-start forward replay for 4-beat loops; all loop lengths 1/32…64 beats; auto/manual/slip flags; slip-loop replay + exit fade; exit crossfade, RELOOP immediate replay, half-loop re-record; effect/signature invalidation + live post settings; mid-phase loop wrap blend; Beat FX Roll segment repeat (history capture + cold capture); pack/unpack roundtrip; signature stability; `loopPhase`; decimation/bounded memory for 64-beat loops; timeline key bound |
| `visual-analysis.spec.ts` | 7 | Silence; band separation (bass/mid/high frequencies); RMS/peak/level curve; attack/release smoothing; beat envelope flux/refractory/transient; high-only onsets do not trigger beats; alternate sample rate/FFT + defensive handling |
| `visual-sims.spec.ts` | 6 | GrayScott determinism/pixels/feed-kill; Physarum 16 000 agents / 288×162 determinism/substep cap; SpaceTree determinism/segment widths/blossoms; SplatRosette exactly 4 390 splats (3 870 + 520); RGB=XYZ pattern textures; hash helpers |
| `visual-engine.spec.ts` | 7 | Mock WebGL2: rAF-only start, lazy compile & frame render, medium resolution; suspend/resume frames; resize target leak check; adaptive quality ladder, manual modes & frame skip; dispose deletes every created GPU object & listener; context lost/restored; graceful unsupported fallback |
| existing 13 files | 209 | Audio/UI/MIDI/loop/FX tests (incl. 4 hardware MIDI IN/OUT gesture router tests in `loops.spec.ts` and 9 new tests in `recommendations.spec.ts` / `groove-top.spec.ts`) all still pass |

### 10.2 Browser end-to-end (`npm run test:e2e`, real build + real WebGL2 + real AudioWorklets)

**372 checks total**: smoke **68**, cue-regression **68**, cue-edge **59**, real-user **12**, loops **51**,
effects **21**, `visuals.mjs` **62**, and `grv6-top.mjs` **31**:

* V1–V6: panoramic panel integrated above the workspace without removing decks/mixer/FX/Groove/pads/library;
  exact DOM + visual deck column order A,B,MIXER,C,D (studio) and A,B,C,D,MIXER (wide);
  live WebGL2 stats/bounded resources; **all 17 effects selected through the real UI select**, each rendering
  a non-black frame; 17/17 distinct frame hashes; effect header metadata.
* V7–V12: Color Story selector changes rendered frame; auto palette toggle; source selector; AUDIO/CTRL MOD
  toggle behaviour; SPEED/INTENSITY sliders; LOOK popover controls and their visible frame effect (white vs
  black fader); RESET defaults.
* V13–V15: real audio analysis from a playing fixture (per-deck + master bands, level/rms/peak/beat); source
  deck isolation (idle deck silent); audio reactivity off zeroes visual audio while real analysis continues.
* V16–V24: MIDI CC EQ HIGH/LOW axes; **MIDI vs UI equivalence**; trim/fader/crossfader/master mapping via
  MIDI; channel filter LP/HP/resonance; all 7 SC FX through real controller state + centre bypass + SC knob
  via MIDI.
* V25–V31: all 19 Beat FX via real state; UI echo activation + tail decay; Release FX tail vs immediate
  stop; division & routing isolation; pitch/key; Groove & sampler; **MIDI vs UI Beat FX ON/OFF** equivalence.
* V32–V38: real 4-beat UI loop records then replays; replay continuity; UI loop exit → LIVE; RELOOP replays
  the stored timeline without re-record; ½ resize resets & re-records; slip loop (worklet) → deck-roll replay
  → live; Beat FX Roll segment repeat → live.
* V39–V45: controller modulation off; viewport resize & restore without leaks; tab visibility hidden →
  frames frozen + PAUSED → visible resumes; quality selector high/low ladder; `dispose()` zeroes GPU
  resources and stops frames; zero console/page errors.

Run commands:

```bash
npm test            # 268 unit tests
npm run test:e2e    # 372 browser checks (includes visuals.mjs + grv6-top.mjs)
npm run typecheck
npm run build
```

No physical hardware validation was performed for this feature (see limitations).

---

## 11. Limitations & notes

* **2D adaptation, not a pixel-identical Vulkan port.** 3D meshes, splats, ribbons, sprites and the sky
  are projected to a 2D stage plane; depth sorting of splats is replaced by ring painter order; stage
  effects rely on the 2D fragment port and panoramic layout tweaks. The 17 procedural identities,
  constants, mathematical models, palettes and post chain are preserved, but the result is a 2D VJ view.
* **Panoramic aspect.** The viewport is much wider than Amazing VR's typical 20:9 frame; effects were
  adapted as described in §3.1. Some hero compositions remain centred with procedural backdrop/ambient
  layers filling the sides.
* **Software WebGL performance.** In headless CI (SwiftShader) auto quality settles at 0.25 scale and
  manual HIGH is slow; real-GPU frame rates were not benchmarked here.
* **Filter approximation.** Channel/BEAT/SC filter sweeps are implemented as screen-space low/high
  decomposition plus per-effect parameter scaling (detail erodes before mass under LP), not by re-running
  each procedural effect at a reduced frequency range. Resonance is a visual edge/glow emphasis.
* **Depth grade.** Amazing VR uses a real depth buffer quantised into five palette strata; MATA's 2D
  adaptation uses a radial depth proxy + structure shimmer.
* **Audio calibration.** Band gains (5.0 / 16.0 / 110.0) were calibrated against the deterministic e2e
  fixtures and AnalyserNode's FFT scaling. Different masters may saturate bass earlier; the source
  bandNorm curve and smoothing are unchanged.
* **Replay semantics.** While a deck loop is replaying, controller changes are recorded into the timeline
  and therefore do not alter the replayed look until exit (structural look changes invalidate the
  timeline immediately). Visual click/meter analysis continues live; loop replay is driven by track
  phase so it requires frames to sample the first pass (very long frames decimate or complete by one
  period elapsed).
* **FX roll segment cap.** Visual Beat/Pad FX Roll repeats the last `min(beatSec, 1.5 s)` segment,
  matching the audio worklet's roll history cap; divisions longer than that repeat the 1.5 s segment.
* **Einstein shadow-mask fix** and other deliberate deviations are documented in §3.1.
* **Hardware validation** of this feature on a physical DDJ-GRV6 was not performed in this
  environment; controller input is verified through real browser UI events, DjController/MIDI action
  dispatch and the simulated GRV6 MIDI device. No hardware-pass claim is made.
* **No VR / 3D / 360 / fulldome outputs**, no phone sensors, no WebXR, no neural style transfer
  (Dreamweave is the same procedural stand-in as Amazing VR).
