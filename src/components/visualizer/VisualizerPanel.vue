<script setup lang="ts">
import { computed, onActivated, onBeforeUnmount, onDeactivated, onMounted, ref, shallowRef } from 'vue'
import { getDj } from '@/app/dj'
import { useVisualStore } from '@/stores/visual'
import { VisualEngine, type VisualEngineStats } from '@/visual/engine'
import { captureVisualInput } from '@/visual/snapshot'
import { EFFECTS } from '@/visual/effects'
import { COLOR_STORIES, LUT_NAMES } from '@/visual/palettes'
import type { VisualQualityMode, VisualSource } from '@/visual/types'

const dj = getDj()
const visual = useVisualStore()

const viewportEl = ref<HTMLDivElement | null>(null)
const canvasEl = ref<HTMLCanvasElement | null>(null)
const supported = ref(true)
const stats = shallowRef<VisualEngineStats | null>(null)

let engine: VisualEngine | null = null
let observer: ResizeObserver | null = null
let removed = false

const effectMeta = computed(() => EFFECTS[Math.max(0, Math.min(EFFECTS.length - 1, Math.trunc(visual.settings.effect)))])

const statusLabel = computed(() => {
  const s = stats.value
  if (!supported.value) return 'NO WEBGL2'
  if (!s) return 'STARTING'
  if (s.suspended) return 'PAUSED'
  if (s.replayMode === 'fading') return 'RESUME'
  if (s.replayMode === 'recording') return 'LOOP REC'
  if (s.replayMode === 'capturing') return 'ROLL CAPTURE'
  if (s.replayMode === 'replaying') {
    if (s.replayKind === 'deck-loop') return 'LOOP REPLAY'
    if (s.replayKind === 'deck-roll') return 'ROLL REPLAY'
    return 'BEAT ROLL'
  }
  return 'LIVE'
})

const statusClass = computed(() => {
  const s = stats.value
  if (!s) return ''
  if (s.suspended) return 'paused'
  if (s.replayMode === 'replaying' || s.replayMode === 'recording' || s.replayMode === 'capturing' || s.replayMode === 'fading') return 'replay'
  return 'live'
})

function onEffectChange(ev: Event): void {
  visual.setEffect(Number((ev.target as HTMLSelectElement).value))
}
function onPaletteChange(ev: Event): void {
  visual.setPalette(Number((ev.target as HTMLSelectElement).value))
}
function onSourceChange(ev: Event): void {
  const v = (ev.target as HTMLSelectElement).value
  const src: VisualSource = v === 'master' ? 'master' : (Number(v) as VisualSource)
  visual.setSource(src)
}
function onQualityChange(ev: Event): void {
  visual.settings.quality = (ev.target as HTMLSelectElement).value as VisualQualityMode
}
function onLutLook(ev: Event): void {
  visual.settings.post.lutLook = Number((ev.target as HTMLSelectElement).value) as 0 | 1 | 2
}

function attachDebugHandle(): void {
  const w = window as unknown as { __mataVisual?: unknown; __mata?: { visual?: unknown } }
  const handle = {
    store: visual,
    engine,
    getStats: () => engine?.getStats() ?? null,
    getParams: () => engine?.getParams() ?? null,
  }
  w.__mataVisual = handle
  if (w.__mata && typeof w.__mata === 'object') w.__mata.visual = handle
}

function measure(): void {
  const el = viewportEl.value
  const c = canvasEl.value
  if (!el || !c) return
  const rect = el.getBoundingClientRect()
  const dpr = Math.min(window.devicePixelRatio || 1, 1.5)
  const cw = rect.width > 0 ? rect.width : 1280
  const ch = rect.height > 0 ? rect.height : 240
  if (engine) engine.setSize(cw, ch, dpr)
}

onMounted(() => {
  const canvas = canvasEl.value
  if (!canvas) return
  try {
    engine = new VisualEngine({
      canvas,
      capture: (nowSec, out) => captureVisualInput(dj, visual.settings, nowSec, out),
      onStats: (s) => {
        stats.value = s
      },
    })
    supported.value = engine.isSupported
    measure()
    engine.start()
    stats.value = engine.getStats()
    if (typeof ResizeObserver !== 'undefined' && viewportEl.value) {
      observer = new ResizeObserver(() => measure())
      observer.observe(viewportEl.value)
    }
  } catch (err) {
    supported.value = false
    console.warn('[visual] WebGL2 initialisation failed', err)
  }
  attachDebugHandle()
})

onActivated(() => {
  engine?.resume()
})
onDeactivated(() => {
  engine?.suspend()
})

onBeforeUnmount(() => {
  removed = true
  observer?.disconnect()
  observer = null
  engine?.dispose()
  engine = null
  const w = window as unknown as { __mataVisual?: unknown; __mata?: { visual?: unknown } }
  if (w.__mata && typeof w.__mata === 'object') delete w.__mata.visual
  if (w.__mataVisual) delete w.__mataVisual
  void removed
})
</script>

<template>
  <section class="visualizer panel" data-visualizer>
    <div class="viz-head">
      <div class="viz-title">
        <span class="viz-led" :class="statusClass" />
        <span class="upper tiny muted">VISUAL ENGINE</span>
        <b class="viz-name" data-visual-effect-name>{{ effectMeta.name }}</b>
        <span class="viz-code mono">{{ effectMeta.code }}</span>
        <span class="viz-kicker muted">{{ effectMeta.kicker }}</span>
      </div>
      <div class="viz-hud mono">
        <span class="viz-chip" :class="statusClass" data-visual-status>{{ statusLabel }}</span>
        <span class="viz-chip" data-visual-fps>{{ stats?.fps ?? 0 }} FPS</span>
        <span class="viz-chip" data-visual-res>{{ stats?.renderWidth ?? 0 }}×{{ stats?.renderHeight ?? 0 }}</span>
        <span class="viz-chip" data-visual-quality>{{ Math.round((stats?.qualityScale ?? 1) * 100) }}%</span>
      </div>
    </div>

    <div ref="viewportEl" class="viz-viewport" data-visual-viewport>
      <canvas ref="canvasEl" class="viz-canvas" data-visual-canvas aria-label="Panoramic music visualisation viewport" />
      <div v-if="!supported" class="viz-fallback">
        WebGL2 is not available in this browser — the visual viewport is disabled. Audio and DJ controls are unaffected.
      </div>
      <div v-if="stats?.contextLost" class="viz-fallback">Graphics context lost — waiting for the browser to restore it…</div>
    </div>

    <div class="viz-controls">
      <label class="viz-field">
        <span class="tiny upper muted">Effect</span>
        <select class="viz-select" data-visual-effect :value="visual.settings.effect" @change="onEffectChange">
          <optgroup label="CORE">
            <option v-for="e in EFFECTS.filter((x) => x.group === 'core')" :key="e.id" :value="e.id">{{ e.code }} · {{ e.name }}</option>
          </optgroup>
          <optgroup label="FRONTIER">
            <option v-for="e in EFFECTS.filter((x) => x.group === 'frontier')" :key="e.id" :value="e.id">{{ e.code }} · {{ e.name }}</option>
          </optgroup>
        </select>
      </label>

      <label class="viz-field">
        <span class="tiny upper muted">Color Story</span>
        <select class="viz-select" data-visual-palette :value="visual.settings.palette" @change="onPaletteChange">
          <option v-for="p in COLOR_STORIES" :key="p.index" :value="p.index">{{ p.name }}</option>
        </select>
      </label>

      <label class="viz-field">
        <span class="tiny upper muted">Source</span>
        <select class="viz-select narrow" data-visual-source :value="String(visual.settings.source)" @change="onSourceChange">
          <option value="master">MASTER</option>
          <option value="0">DECK A</option>
          <option value="1">DECK B</option>
          <option value="2">DECK C</option>
          <option value="3">DECK D</option>
        </select>
      </label>

      <div class="viz-toggles">
        <button class="viz-toggle" :class="{ on: visual.settings.audioReact }" :aria-pressed="visual.settings.audioReact" data-visual-audio title="Audio analysis drives the visuals" @click="visual.toggleAudio()">AUDIO</button>
        <button class="viz-toggle" :class="{ on: visual.settings.controllerReact }" :aria-pressed="visual.settings.controllerReact" data-visual-controller title="EQ, filter, SC FX, Beat FX, pitch, faders and crossfader drive the visuals" @click="visual.toggleController()">CTRL MOD</button>
        <button class="viz-toggle" :class="{ on: visual.settings.autoPalette }" :aria-pressed="visual.settings.autoPalette" data-visual-auto-palette title="Cycle Color Stories every 8 beats" @click="visual.settings.autoPalette = !visual.settings.autoPalette">AUTO PAL</button>
        <button class="viz-toggle" :class="{ on: visual.lookOpen }" :aria-pressed="visual.lookOpen" data-visual-look-toggle title="Bloom, exposure, mirror, LUT, depth, fader, quality" @click="visual.toggleLook()">LOOK</button>
      </div>

      <label class="viz-slider">
        <span class="tiny upper muted">Speed</span>
        <input v-model.number="visual.settings.speed" type="range" min="0.1" max="2" step="0.05" data-visual-speed aria-label="Visual speed" />
        <span class="mono tiny viz-val">{{ visual.settings.speed.toFixed(2) }}×</span>
      </label>

      <label class="viz-slider">
        <span class="tiny upper muted">Intensity</span>
        <input v-model.number="visual.settings.intensity" type="range" min="0" max="2" step="0.05" data-visual-intensity aria-label="Visual intensity" />
        <span class="mono tiny viz-val">{{ visual.settings.intensity.toFixed(2) }}</span>
      </label>

      <button class="viz-btn" data-visual-reset title="Reset visual settings" @click="visual.resetAll()">RESET</button>
    </div>

    <div v-if="visual.lookOpen" class="viz-look" data-visual-look>
      <label class="viz-slider compact">
        <span class="tiny upper muted">Bloom</span>
        <input v-model.number="visual.settings.post.bloom" type="range" min="0" max="2" step="0.02" data-visual-bloom />
        <span class="mono tiny viz-val">{{ visual.settings.post.bloom.toFixed(2) }}</span>
      </label>
      <label class="viz-slider compact">
        <span class="tiny upper muted">Threshold</span>
        <input v-model.number="visual.settings.post.bloomThreshold" type="range" min="0.2" max="1.6" step="0.02" data-visual-threshold />
        <span class="mono tiny viz-val">{{ visual.settings.post.bloomThreshold.toFixed(2) }}</span>
      </label>
      <label class="viz-slider compact">
        <span class="tiny upper muted">Exposure</span>
        <input v-model.number="visual.settings.post.exposure" type="range" min="-1.5" max="1.5" step="0.05" data-visual-exposure />
        <span class="mono tiny viz-val">{{ visual.settings.post.exposure >= 0 ? '+' : '' }}{{ visual.settings.post.exposure.toFixed(2) }} EV</span>
      </label>
      <button class="viz-toggle" :class="{ on: visual.settings.post.mirror }" :aria-pressed="visual.settings.post.mirror" data-visual-mirror @click="visual.settings.post.mirror = !visual.settings.post.mirror">MIRROR</button>
      <label class="viz-num">
        <span class="tiny muted">X</span>
        <input v-model.number="visual.settings.post.mirrorX" type="number" min="1" max="6" step="1" data-visual-mirror-x />
      </label>
      <label class="viz-num">
        <span class="tiny muted">Y</span>
        <input v-model.number="visual.settings.post.mirrorY" type="number" min="1" max="6" step="1" data-visual-mirror-y />
      </label>
      <button class="viz-toggle" :class="{ on: visual.settings.post.lut }" :aria-pressed="visual.settings.post.lut" data-visual-lut @click="visual.settings.post.lut = !visual.settings.post.lut">LUT</button>
      <label class="viz-field inline">
        <select class="viz-select narrow" data-visual-lut-look :value="visual.settings.post.lutLook" @change="onLutLook">
          <option v-for="(name, i) in LUT_NAMES" :key="name" :value="i">{{ name }}</option>
        </select>
      </label>
      <button class="viz-toggle" :class="{ on: visual.settings.post.depth }" :aria-pressed="visual.settings.post.depth" data-visual-depth @click="visual.settings.post.depth = !visual.settings.post.depth">DEPTH</button>
      <label class="viz-slider compact">
        <span class="tiny upper muted">Fader</span>
        <input v-model.number="visual.settings.post.fader" type="range" min="0" max="1" step="0.02" data-visual-fader />
        <span class="mono tiny viz-val">{{ Math.round(visual.settings.post.fader * 100) }}%</span>
      </label>
      <button class="viz-toggle" :class="{ on: visual.settings.post.faderWhite }" :aria-pressed="visual.settings.post.faderWhite" data-visual-fader-white @click="visual.settings.post.faderWhite = !visual.settings.post.faderWhite">{{ visual.settings.post.faderWhite ? 'WHITE' : 'BLACK' }}</button>
      <label class="viz-field inline">
        <span class="tiny upper muted">Quality</span>
        <select class="viz-select narrow" data-visual-quality-select :value="visual.settings.quality" @change="onQualityChange">
          <option value="auto">AUTO</option>
          <option value="high">HIGH</option>
          <option value="medium">MEDIUM</option>
          <option value="low">LOW</option>
        </select>
      </label>
      <span class="viz-desc muted tiny">{{ effectMeta.short }}</span>
    </div>
  </section>
</template>

<style scoped>
.visualizer {
  display: flex;
  flex-direction: column;
  min-width: 0;
  padding: 6px 8px 7px;
  gap: 5px;
  border-color: var(--line-strong);
  background: linear-gradient(180deg, rgba(16, 24, 40, 0.94) 0%, rgba(6, 10, 18, 0.97) 100%);
  overflow: hidden;
}
.viz-head { display: flex; align-items: center; justify-content: space-between; gap: 10px; min-height: 20px; }
.viz-title { display: flex; align-items: baseline; gap: 8px; min-width: 0; white-space: nowrap; overflow: hidden; }
.viz-name { font-size: 13px; letter-spacing: 0.02em; color: var(--text-0); }
.viz-code { font-size: 10px; color: var(--accent); opacity: 0.9; }
.viz-kicker { font-size: 10.5px; overflow: hidden; text-overflow: ellipsis; }
.viz-led { width: 7px; height: 7px; border-radius: 50%; background: var(--green); box-shadow: 0 0 8px var(--green); flex: 0 0 auto; align-self: center; }
.viz-led.replay { background: var(--amber); box-shadow: 0 0 9px var(--amber); animation: viz-pulse 0.9s ease-in-out infinite; }
.viz-led.paused { background: var(--text-3); box-shadow: none; }
@keyframes viz-pulse { 50% { opacity: 0.35; } }
.viz-hud { display: flex; gap: 4px; align-items: center; flex: 0 0 auto; }
.viz-chip { font-size: 9.5px; padding: 1px 6px; border-radius: 999px; border: 1px solid var(--line); color: var(--text-2); background: rgba(0, 0, 0, 0.25); }
.viz-chip.replay { color: #1a1206; background: var(--amber); border-color: transparent; font-weight: 700; }
.viz-chip.live { color: var(--green); border-color: rgba(57, 229, 140, 0.35); }
.viz-chip.paused { color: var(--amber); border-color: rgba(255, 176, 32, 0.35); }
.viz-viewport {
  position: relative;
  width: 100%;
  height: clamp(180px, 23vh, 280px);
  min-height: 168px;
  border-radius: 8px;
  overflow: hidden;
  background: #020409;
  border: 1px solid rgba(122, 170, 235, 0.22);
  box-shadow: inset 0 0 30px rgba(0, 0, 0, 0.65), 0 6px 18px rgba(0, 0, 0, 0.35);
}
.viz-canvas { display: block; width: 100%; height: 100%; touch-action: none; cursor: crosshair; }
.viz-fallback {
  position: absolute; inset: 0; display: flex; align-items: center; justify-content: center;
  text-align: center; padding: 16px; font-size: 12px; color: var(--text-1);
  background: rgba(4, 6, 12, 0.82);
}
.viz-controls { display: flex; flex-wrap: wrap; align-items: center; gap: 6px 10px; }
.viz-field { display: flex; flex-direction: column; gap: 1px; min-width: 0; }
.viz-field.inline { flex-direction: row; align-items: center; gap: 4px; }
.viz-select {
  height: 24px; border-radius: 6px; border: 1px solid var(--line); background: rgba(8, 13, 22, 0.9);
  color: var(--text-0); font-size: 11px; padding: 0 6px; min-width: 156px; max-width: 220px;
}
.viz-select.narrow { min-width: 74px; max-width: 110px; }
.viz-select:focus-visible, .viz-toggle:focus-visible, .viz-btn:focus-visible, input:focus-visible { outline: 1px solid var(--accent); outline-offset: 1px; }
.viz-toggles { display: flex; gap: 4px; align-items: center; }
.viz-toggle, .viz-btn {
  height: 24px; padding: 0 8px; border-radius: 6px; border: 1px solid var(--line);
  background: rgba(10, 16, 28, 0.9); color: var(--text-2); font-size: 10px; font-weight: 600;
  letter-spacing: 0.06em; white-space: nowrap;
}
.viz-toggle.on { color: #04141a; background: var(--accent); border-color: transparent; box-shadow: 0 0 10px rgba(35, 213, 255, 0.35); }
.viz-btn:hover, .viz-toggle:hover { border-color: var(--line-strong); color: var(--text-0); }
.viz-btn:hover { color: var(--amber); }
.viz-slider { display: flex; align-items: center; gap: 5px; height: 24px; }
.viz-slider input[type='range'] { width: 86px; accent-color: var(--accent); height: 16px; }
.viz-val { min-width: 38px; text-align: right; color: var(--text-1); font-size: 9.5px; }
.viz-look {
  display: flex; flex-wrap: wrap; align-items: center; gap: 5px 10px;
  padding-top: 5px; border-top: 1px dashed var(--line);
}
.viz-slider.compact input[type='range'] { width: 72px; }
.viz-num { display: flex; align-items: center; gap: 3px; }
.viz-num input {
  width: 38px; height: 24px; border-radius: 6px; border: 1px solid var(--line);
  background: rgba(8, 13, 22, 0.9); color: var(--text-0); font-size: 11px; padding: 0 4px;
}
.viz-desc { flex: 1 1 240px; min-width: 0; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; font-size: 10px; }
</style>
