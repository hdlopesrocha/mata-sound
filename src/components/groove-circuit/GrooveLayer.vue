<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import type { BeatDivision, DeckId, GrooveLayerEffect, GrooveLayerId } from '@/types'
import { getAudioEngine } from '@/audio/engine/audio-engine'
import { getDj } from '@/app/dj'
import { GROOVE_LAYER_IDS } from '@/types'
import { isGrooveLayerAudible, isGrooveLayerEffectActive } from '@/audio/fx/fx-state'
import Knob from '@/components/common/Knob.vue'
import Icon from '@/components/common/Icon.vue'

const props = defineProps<{ deckId: DeckId; layerId: GrooveLayerId }>()
const dj = getDj()
const gs = computed(() => dj.grooveStore.decks[props.deckId])
const layer = computed(() => gs.value.layers[props.layerId])
const layerIndex = GROOVE_LAYER_IDS.indexOf(props.layerId)

const META: Record<GrooveLayerId, { label: string; color: string; desc: string }> = {
  drums: { label: 'Drums', color: '#ff8a3d', desc: 'High band (> 3.5 kHz): hats, cymbals and transient air' },
  bass: { label: 'Bass', color: '#23d5ff', desc: 'Mono low band (< 160 Hz): kick and bassline' },
  melody: { label: 'Melody', color: '#b07bff', desc: 'Side content and low/mid residual: synths, leads, pads' },
  vocals: { label: 'Vocals', color: '#ff5aa5', desc: 'Centre component of the mid band (≈ 200 Hz – 3.5 kHz)' },
}
const meta = computed(() => META[props.layerId])

const EFFECTS: Array<{ id: GrooveLayerEffect; label: string }> = [
  { id: 'none', label: 'No effect' },
  { id: 'filter', label: 'Filter sweep' },
  { id: 'gate', label: 'Trance gate' },
  { id: 'trans', label: 'Trans chop' },
  { id: 'echo', label: 'Beat echo' },
  { id: 'roll', label: 'Beat roll' },
]
const DIVS: BeatDivision[] = ['1/8', '1/4', '1/2', '1', '2', '4']

const loadNorm = computed(() => layer.value.level / 1.5)
const setLoad = (v: number) => dj.setGrooveLayer(props.deckId, props.layerId, { level: v * 1.5 })
const fxNone = computed(() => layer.value.effect === 'none')
const audible = computed(() => isGrooveLayerAudible(layer.value, layer.value.swapped))
const fxActive = computed(() => isGrooveLayerEffectActive(layer.value, layer.value.swapped))

const paramTip = computed(() => {
  switch (layer.value.effect) {
    case 'filter': return 'Filter cutoff sweep — 0 = open (18 kHz), 1 = closed (180 Hz)'
    case 'gate': return 'Gate duty cycle — 25% … 75% open per beat division'
    case 'trans': return 'Chop density of the 8-step trans pattern'
    case 'echo': return 'Echo feedback (delay time follows the SYNC beat division)'
    case 'roll': return 'Beat roll — replays the last SYNC-length slice (wet = roll depth)'
    default: return 'Select an effect to enable its parameters'
  }
})

const setEffect = (e: Event) => {
  dj.setGrooveLayer(props.deckId, props.layerId, { effect: (e.target as HTMLSelectElement).value as GrooveLayerEffect })
}
const setSync = (e: Event) => {
  dj.setGrooveLayer(props.deckId, props.layerId, { syncBeats: (e.target as HTMLSelectElement).value as BeatDivision })
}

/* Activity meter canvas (polls plain engine meter snapshot in rAF) */
const actRef = ref<HTMLCanvasElement | null>(null)
let raf = 0
let disposed = false
let levelSmooth = 0
const draw = () => {
  if (disposed) return
  raf = requestAnimationFrame(draw)
  const canvas = actRef.value
  if (!canvas) return
  const eng = getAudioEngine()
  const raw = eng.meters.grooveLayers[props.deckId]?.[layerIndex] ?? 0
  const target = Math.min(1, Math.pow(raw * 4.5, 0.6))
  levelSmooth = target > levelSmooth ? target : levelSmooth * 0.9 + target * 0.1
  const dpr = Math.min(2, window.devicePixelRatio || 1)
  const w = 14
  const h = 72
  if (canvas.width !== w * dpr || canvas.height !== h * dpr) {
    canvas.width = w * dpr
    canvas.height = h * dpr
    canvas.style.width = `${w}px`
    canvas.style.height = `${h}px`
  }
  const ctx = canvas.getContext('2d')
  if (!ctx) return
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
  ctx.clearRect(0, 0, w, h)
  const segs = 14
  const gap = 2
  const segH = (h - gap * (segs - 1)) / segs
  const lit = Math.round(levelSmooth * segs)
  const active = isGrooveLayerAudible(layer.value, layer.value.swapped)
  for (let i = 0; i < segs; i++) {
    const y = h - (i + 1) * segH - i * gap
    const on = i < lit
    ctx.globalAlpha = active ? 1 : 0.25
    ctx.fillStyle = on ? meta.value.color : 'rgba(130, 160, 210, 0.16)'
    ctx.beginPath()
    ctx.roundRect(1, y, w - 2, segH, 1.5)
    ctx.fill()
  }
  ctx.globalAlpha = 1
}

onMounted(() => { raf = requestAnimationFrame(draw) })
onBeforeUnmount(() => { disposed = true; cancelAnimationFrame(raf) })
</script>

<template>
  <div class="layer" :class="{ muted: !layer.enabled || layer.swapped, fxOn: fxActive }" :style="{ '--layer-color': meta.color }" :data-layer="layerId" :data-layer-audible="audible ? 'true' : 'false'" :data-layer-fx="fxActive ? 'true' : 'false'">
    <div class="layer-head">
      <span class="layer-dot" />
      <span class="layer-name">{{ meta.label }}</span>
      <span v-if="layer.swapped" class="layer-tag swap" data-tip="Muted by a hardware DRUM SWAP button">SWAPPED</span>
      <span v-else-if="!layer.enabled" class="layer-tag" data-tip="Layer disabled">MUTED</span>
      <span v-if="layer.effect !== 'none'" class="layer-tag fx" :class="{ on: fxActive, blink: fxActive }" data-tip="Layer effect active — blinks while processing audio">{{ layer.effect }}</span>
      <span class="grow" />
      <button
        class="pill"
        :class="{ on: audible, blink: audible }"
        :aria-pressed="layer.enabled"
        data-tip="Enable / disable this layer (bypass). Blinking = audible/active."
        @click="dj.setGrooveLayer(deckId, layerId, { enabled: !layer.enabled })"
      >
        {{ layer.swapped ? 'SWAP' : audible ? 'ON' : 'OFF' }}
      </button>
      <button class="reset" data-tip="Reset this layer" @click="dj.resetGrooveLayer(deckId, layerId)">
        <Icon name="sync" :size="11" />
      </button>
    </div>
    <div class="layer-body">
      <div class="act-wrap" data-tip="Live layer activity (real signal energy in the worklet)">
        <canvas ref="actRef" />
      </div>
      <div class="knobs">
        <Knob
          :model-value="loadNorm"
          :min="0"
          :max="1"
          :default-value="1 / 1.5"
          label="LEVEL"
          :size="44"
          :color="meta.color"
          :display="`${Math.round(layer.level * 100)}%`"
          :tooltip="`${meta.label} layer volume (0–150%) — double-click = 100%`"
          @update:model-value="setLoad"
        />
        <div class="fx-col">
          <select class="fx-select" :value="layer.effect" :data-tip="`${meta.label} layer effect`" @change="setEffect">
            <option v-for="e in EFFECTS" :key="e.id" :value="e.id">{{ e.label }}</option>
          </select>
          <div class="fx-knobs">
            <Knob
              :model-value="layer.param"
              :min="0"
              :max="1"
              :default-value="0.5"
              label="PARAM"
              :size="30"
              :color="meta.color"
              :disabled="fxNone"
              :tooltip="paramTip"
              @update:model-value="(v) => dj.setGrooveLayer(deckId, layerId, { param: v })"
            />
            <Knob
              :model-value="layer.wet"
              :min="0"
              :max="1"
              :default-value="0.5"
              label="WET"
              :size="30"
              :color="meta.color"
              :disabled="fxNone"
              tooltip="Wet / dry mix of the layer effect"
              @update:model-value="(v) => dj.setGrooveLayer(deckId, layerId, { wet: v })"
            />
          </div>
        </div>
        <div class="sync-col">
          <span class="sync-label">SYNC</span>
          <select class="sync-select" :value="layer.syncBeats" :disabled="fxNone || layer.effect === 'filter'" data-tip="Beat-synchronised rate for gate / trans / echo / roll" @change="setSync">
            <option v-for="d in DIVS" :key="d" :value="d">{{ d }} beat{{ d === '1' ? '' : 's' }}</option>
          </select>
          <span class="sync-hint tiny muted">{{ layer.syncBeats === '1' ? '1 beat' : layer.syncBeats + (layer.syncBeats.includes('/') ? '' : ' beats') }}</span>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.layer { display: flex; flex-direction: column; gap: 5px; padding: 6px 8px 6px; border-radius: 9px; border: 1px solid var(--line); background: linear-gradient(180deg, color-mix(in srgb, var(--layer-color) 7%, rgba(18, 26, 42, 0.8)), rgba(8, 12, 20, 0.75)); min-width: 0; transition: opacity 0.15s, border-color 0.15s; }
.layer.muted { opacity: 0.62; }
.layer.fxOn { border-color: color-mix(in srgb, var(--layer-color) 40%, var(--line)); }
.layer-head { display: flex; align-items: center; gap: 6px; min-width: 0; }
.layer-dot { width: 9px; height: 9px; border-radius: 3px; background: var(--layer-color); box-shadow: 0 0 10px var(--layer-color); flex: 0 0 auto; }
.layer-name { font-size: 12px; font-weight: 800; letter-spacing: 0.1em; text-transform: uppercase; color: var(--text-0); }
.layer-tag { font-size: 8.5px; font-weight: 800; padding: 1px 5px; border-radius: 4px; letter-spacing: 0.06em; background: rgba(255, 255, 255, 0.07); color: var(--text-2); text-transform: uppercase; }
.layer-tag.swap { background: rgba(255, 176, 32, 0.18); color: var(--amber); }
.layer-tag.fx { background: color-mix(in srgb, var(--layer-color) 16%, transparent); color: var(--layer-color); }
.layer-tag.fx.on { background: color-mix(in srgb, var(--layer-color) 32%, transparent); border: 1px solid color-mix(in srgb, var(--layer-color) 55%, transparent); }
.pill.on { color: var(--layer-color); border-color: color-mix(in srgb, var(--layer-color) 60%, transparent); background: color-mix(in srgb, var(--layer-color) 18%, transparent); }
.pill { height: 19px; padding: 0 7px; border-radius: 5px; font-size: 9px; font-weight: 800; border: 1px solid var(--line); color: var(--text-2); background: rgba(255, 255, 255, 0.03); letter-spacing: 0.05em; }
.reset { width: 20px; height: 20px; border-radius: 5px; border: 1px solid var(--line); color: var(--text-2); display: inline-flex; align-items: center; justify-content: center; background: rgba(255, 255, 255, 0.03); }
.reset:hover { color: var(--text-0); border-color: var(--line-strong); }
.layer-body { display: flex; align-items: center; gap: 9px; min-width: 0; }
.act-wrap { flex: 0 0 auto; width: 16px; display: flex; justify-content: center; }
.act-wrap canvas { display: block; }
.knobs { display: flex; align-items: flex-start; gap: 9px; flex: 1 1 auto; min-width: 0; }
.fx-col { display: flex; flex-direction: column; align-items: center; gap: 4px; min-width: 0; flex: 1 1 auto; }
.fx-select { height: 23px; font-size: 10.5px; font-weight: 600; padding: 0 5px; width: 100%; max-width: 132px; background: rgba(6, 10, 18, 0.8); }
.fx-knobs { display: flex; gap: 6px; }
.sync-col { display: flex; flex-direction: column; align-items: center; gap: 3px; flex: 0 0 auto; }
.sync-label { font-size: 8.5px; font-weight: 800; letter-spacing: 0.08em; color: var(--text-2); }
.sync-select { height: 23px; font-size: 10.5px; padding: 0 4px; background: rgba(6, 10, 18, 0.8); max-width: 82px; }
.sync-select:disabled { opacity: 0.4; }
.sync-hint { white-space: nowrap; }
</style>
