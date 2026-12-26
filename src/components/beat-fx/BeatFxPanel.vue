<script setup lang="ts">
import { computed } from 'vue'
import type { BeatDivision, BeatFxId, FxRoute } from '@/types'
import { getDj } from '@/app/dj'
import Knob from '@/components/common/Knob.vue'
import { FX_INFO, BEAT_FX_ORDER as EFFECT_ORDER, HARDWARE_FX_EFFECTS as HARDWARE_ONLY } from './fx-info'
import { isBeatFxActive, isBeatFxEffectActive, isBeatFxReleaseActive, isBeatFxRouteActive } from '@/audio/fx/fx-state'

const dj = getDj()
const fx = computed(() => dj.fxStore.beat)
const fxActive = computed(() => isBeatFxActive(fx.value))
const releaseActive = computed(() => isBeatFxReleaseActive(fx.value, dj.fxStore.releaseHold))
const effectActive = (id: BeatFxId) => isBeatFxEffectActive(fx.value, id)
const routeActive = (id: FxRoute) => isBeatFxRouteActive(fx.value, id)

const DIVS: BeatDivision[] = ['1/16', '1/8', '1/4', '1/2', '3/4', '1', '2', '4', '8', '16', '32']
const ROUTES: Array<{ id: FxRoute; label: string; tip: string }> = [
  { id: 'ch1', label: 'CH1', tip: 'Route Beat FX to channel 1 (post-fader)' },
  { id: 'ch2', label: 'CH2', tip: 'Route Beat FX to channel 2 (post-fader)' },
  { id: 'ch3', label: 'CH3', tip: 'Route Beat FX to channel 3 (post-fader)' },
  { id: 'ch4', label: 'CH4', tip: 'Route Beat FX to channel 4 (post-fader)' },
  { id: 'sampler', label: 'SP', tip: 'Route Beat FX to the sampler bus (hardware: SP / SAMPLER)' },
  { id: 'master', label: 'MST', tip: 'Route Beat FX to the master mix (hardware: MST / MASTER)' },
]

const info = computed(() => FX_INFO[fx.value.effect])
const hwIndex = computed(() => HARDWARE_ONLY.indexOf(fx.value.effect))
const isHardwareEffect = computed(() => hwIndex.value >= 0)
const beatDots = computed(() => {
  const ph = fx.value.beatPhase
  return [0, 1, 2, 3].map((i) => i === Math.floor(ph * 4) % 4)
})

const pct = (v: number) => `${Math.round(v * 100)}%`
const setParam = (key: 'wet' | 'depth' | 'time' | 'feedback', v: number) => dj.setBeatFxParam(key, v)
</script>

<template>
  <section class="beatfx panel">
    <div class="panel-head">
      <span class="panel-title">Beat FX</span>
      <button
        class="onoff"
        :class="{ on: fxActive, blink: fxActive }"
        :aria-pressed="fxActive"
        data-fx-toggle
        :data-fx-active="fxActive ? 'true' : 'false'"
        data-tip="BEAT FX ON/OFF (hardware: BEAT FX ON/OFF). Blinking = ON, off = disabled. SHIFT + ON/OFF on hardware = Release FX (tail only)"
        @click="dj.toggleBeatFx()"
      >
        <span class="dot" :class="fxActive ? 'err' : ''" />
        {{ fxActive ? 'ON' : 'OFF' }}
      </button>
      <button
        class="release"
        :class="{ on: releaseActive, blink: releaseActive }"
        :disabled="!fxActive"
        :aria-pressed="releaseActive"
        data-fx-release
        :data-release-active="releaseActive ? 'true' : 'false'"
        data-tip="RELEASE FX — stop feeding the effect while its tail rings out (hardware: hold SHIFT + BEAT FX ON/OFF). Click to toggle."
        @click="dj.toggleBeatFxRelease()"
      >
        <span class="dot" :class="releaseActive ? 'err' : ''" />
        RELEASE
      </button>
      <div class="beat-lights" data-tip="Master beat clock indicator (tempo-synced to the sync leader, or tap tempo with SHIFT + BEAT ▶ on hardware)">
        <span v-for="(on, i) in beatDots" :key="i" class="bl" :class="{ on: on && fxActive }" />
        <span class="bpm mono">{{ fx.bpm.toFixed(1) }} BPM</span>
      </div>
      <span class="grow" />
      <span class="kind-chip" :class="info.kind">{{ info.kind === 'send' ? 'SEND / PARALLEL' : 'INSERT' }}</span>
    </div>
    <div class="fx-body">
      <div class="fx-left">
        <div class="fx-current">
          <div class="fx-name">{{ info.label }}</div>
          <div class="fx-desc">{{ info.desc }}</div>
        </div>
        <div class="fx-grid">
          <button
            v-for="id in EFFECT_ORDER"
            :key="id"
            class="fx-cell"
            :class="{ selected: fx.effect === id, on: effectActive(id), blink: effectActive(id), hw: HARDWARE_ONLY.includes(id) }"
            :data-effect="id"
            :data-active="effectActive(id) ? 'true' : 'false'"
            :aria-pressed="effectActive(id)"
            :data-tip="`${FX_INFO[id].label} — ${FX_INFO[id].desc}. Click to select and activate; click the active effect again to turn Beat FX off.${HARDWARE_ONLY.includes(id) ? ' · selectable from the hardware BEAT FX SELECT knob' : ' · software-only effect (not on the hardware selector)'}`"
            @click="dj.toggleBeatFxEffect(id)"
          >
            {{ FX_INFO[id].short }}
          </button>
        </div>
        <div class="fx-row">
          <span class="row-label">BEAT</span>
          <button class="step" data-tip="Halve beat length (hardware BEAT ◀)" @click="dj.beatLengthLeft(false)">◀</button>
          <div class="divs">
            <button
              v-for="d in DIVS"
              :key="d"
              class="div-btn mono"
              :class="{ on: fx.beats === d }"
              :data-tip="`Effect length: ${d} beat${d === '1' ? '' : 's'} · indicator code 0x${(({ '1/4': 3, '1/2': 4, '3/4': 33, '1': 5, '2': 6, '4': 7, '8': 8, '16': 9, '32': 10 } as Record<string, number>)[d] ?? 0).toString(16).toUpperCase().padStart(2, '0')}`"
              @click="dj.setBeatFxBeats(d)"
            >
              {{ d }}
            </button>
          </div>
          <button class="step" data-tip="Double beat length (hardware BEAT ▶ · SHIFT = tap tempo)" @click="dj.beatLengthRight(false)">▶</button>
          <button class="step wide" data-tip="Tap the master clock tempo (hardware SHIFT + BEAT ▶)" @click="dj.tapBeatClock()">TAP</button>
        </div>
        <div class="fx-row">
          <span class="row-label">ROUTE</span>
          <div class="routes">
            <button
              v-for="r in ROUTES"
              :key="r.id"
              class="route-btn"
              :class="{ selected: fx.route === r.id, on: routeActive(r.id), blink: routeActive(r.id) }"
              :data-route="r.id"
              :data-active="routeActive(r.id) ? 'true' : 'false'"
              :data-tip="`${r.tip}. Blinks while Beat FX is actively processing this destination.`"
              @click="dj.setBeatFxRoute(r.id)"
            >
              {{ r.label }}
            </button>
          </div>
        </div>
      </div>
      <div class="fx-right">
        <Knob
          :model-value="fx.levelDepth"
          :min="0"
          :max="1"
          :default-value="0.5"
          label="LEVEL/DEPTH"
          :size="54"
          color="var(--accent)"
          :display="pct(fx.levelDepth)"
          tooltip="LEVEL/DEPTH (hardware F7 knob): primary effect intensity — filter sweep, echo level, drive, roll depth…"
          @update:model-value="(v) => dj.setBeatFxLevelDepthPosition(v)"
        />
        <div class="mini-knobs">
          <Knob :model-value="fx.wet" :min="0" :max="1" :default-value="0.6" label="WET" :size="34" color="#ff5aa5" :display="pct(fx.wet)" tooltip="Wet / dry balance of the effect" @update:model-value="(v) => setParam('wet', v)" />
          <Knob :model-value="fx.depth" :min="0" :max="1" :default-value="0.5" label="DEPTH" :size="34" color="#ff5aa5" :display="pct(fx.depth)" tooltip="Effect-specific depth: reverb damping, trans smoothing, phaser depth, distortion edge" @update:model-value="(v) => setParam('depth', v)" />
          <Knob :model-value="fx.time" :min="0" :max="1" :default-value="0.5" label="TIME" :size="34" color="#ff5aa5" :display="pct(fx.time)" tooltip="Time multiplier / LFO rate: echo delay ×(0.5…1.5), flanger & phaser rate" @update:model-value="(v) => setParam('time', v)" />
          <Knob :model-value="fx.feedback" :min="0" :max="1" :default-value="0.5" label="FDBK" :size="34" color="#ff5aa5" :display="pct(fx.feedback)" tooltip="Feedback / decay amount for echo, delay, reverb, flanger, phaser, helix & spiral" @update:model-value="(v) => setParam('feedback', v)" />
        </div>
        <div class="hw-sel-note" :class="{ off: !isHardwareEffect }">
          {{ isHardwareEffect ? `HW SELECT POS ${hwIndex + 1}/14` : 'SOFTWARE ONLY — not on hardware selector' }}
        </div>
      </div>
    </div>
  </section>
</template>

<style scoped>
.beatfx { display: flex; flex-direction: column; overflow: hidden; }
.onoff, .release { display: inline-flex; align-items: center; gap: 5px; height: 22px; padding: 0 8px; border-radius: 6px; border: 1px solid var(--line); background: rgba(255, 255, 255, 0.04); font-size: 9px; font-weight: 800; letter-spacing: 0.07em; color: var(--text-2); white-space: nowrap; }
.onoff.on { color: #fff; border-color: rgba(255, 77, 90, 0.65); background: rgba(255, 77, 90, 0.18); box-shadow: 0 0 12px rgba(255, 77, 90, 0.25); }
.release.on { color: #fff; border-color: rgba(255, 176, 32, 0.75); background: rgba(255, 176, 32, 0.2); box-shadow: 0 0 12px rgba(255, 176, 32, 0.28); }
.release:disabled { opacity: 0.35; }
.beat-lights { display: flex; align-items: center; gap: 4px; margin-left: 4px; }
.bl { width: 7px; height: 7px; border-radius: 50%; background: rgba(130, 160, 200, 0.25); transition: background 0.08s, box-shadow 0.08s; }
.bl.on { background: var(--accent); box-shadow: 0 0 8px var(--accent); }
.bpm { font-size: 10px; color: var(--text-2); margin-left: 4px; }
.kind-chip { font-size: 8.5px; font-weight: 800; padding: 2px 6px; border-radius: 4px; letter-spacing: 0.06em; }
.kind-chip.send { color: #8fe9ff; background: rgba(35, 213, 255, 0.12); border: 1px solid rgba(35, 213, 255, 0.35); }
.kind-chip.insert { color: #ffc46b; background: rgba(255, 176, 32, 0.1); border: 1px solid rgba(255, 176, 32, 0.35); }
.fx-body { display: flex; align-items: center; gap: 10px; padding: 8px 10px 9px; flex: 1 1 auto; min-height: 0; }
.fx-left { flex: 1 1 auto; min-width: 0; display: flex; flex-direction: column; gap: 6px; }
.fx-current { min-height: 34px; }
.fx-name { font-size: 15px; font-weight: 800; color: var(--text-0); line-height: 1.1; }
.fx-desc { font-size: 10px; color: var(--text-2); margin-top: 2px; line-height: 1.25; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
.fx-grid { display: grid; grid-template-columns: repeat(5, 1fr); gap: 3px; }
.fx-cell { height: 24px; border-radius: 5px; border: 1px solid var(--line); background: rgba(255, 255, 255, 0.028); color: var(--text-2); font-size: 8.3px; font-weight: 800; letter-spacing: 0.02em; white-space: nowrap; overflow: hidden; padding: 0 2px; position: relative; }
.fx-cell.hw::after { content: ''; position: absolute; top: 2px; right: 2px; width: 3px; height: 3px; border-radius: 50%; background: rgba(35, 213, 255, 0.55); }
.fx-cell:hover { color: var(--text-0); border-color: var(--line-strong); }
.fx-cell.selected { color: var(--accent); border-color: rgba(35, 213, 255, 0.55); background: rgba(35, 213, 255, 0.1); }
.fx-cell.on { color: #041018; background: linear-gradient(180deg, #6fe4ff, #1aa7d6); border-color: #7fe7ff; box-shadow: 0 0 10px rgba(35, 213, 255, 0.3); }
.fx-row { display: flex; align-items: center; gap: 4px; min-width: 0; }
.row-label { font-size: 8.5px; font-weight: 800; letter-spacing: 0.08em; color: var(--text-3); width: 34px; flex: 0 0 auto; }
.step { height: 21px; padding: 0 6px; border-radius: 5px; border: 1px solid var(--line); background: rgba(255, 255, 255, 0.03); color: var(--text-2); font-size: 9px; font-weight: 800; }
.step:hover { color: var(--text-0); border-color: var(--line-strong); }
.step.wide { padding: 0 8px; }
.divs, .routes { display: flex; gap: 2px; flex: 1 1 auto; min-width: 0; flex-wrap: nowrap; overflow: hidden; }
.div-btn, .route-btn { height: 21px; flex: 1 1 0; min-width: 0; padding: 0 2px; border-radius: 5px; border: 1px solid var(--line); background: rgba(255, 255, 255, 0.028); color: var(--text-2); font-size: 8.8px; font-weight: 700; white-space: nowrap; }
.div-btn:hover, .route-btn:hover { color: var(--text-0); border-color: var(--line-strong); }
.div-btn.on, .route-btn.selected { color: var(--amber); border-color: rgba(255, 176, 32, 0.55); background: rgba(255, 176, 32, 0.13); }
.route-btn.selected, .route-btn.on { color: var(--accent); border-color: rgba(35, 213, 255, 0.55); background: rgba(35, 213, 255, 0.12); }
.route-btn.on { box-shadow: 0 0 8px rgba(35, 213, 255, 0.25); }
.fx-right { flex: 0 0 112px; display: flex; flex-direction: column; align-items: center; gap: 5px; padding-left: 8px; border-left: 1px solid var(--line); }
.mini-knobs { display: grid; grid-template-columns: repeat(2, auto); gap: 4px 6px; }
.hw-sel-note { font-size: 8px; font-weight: 700; letter-spacing: 0.04em; color: var(--text-2); text-align: center; line-height: 1.2; }
.hw-sel-note.off { color: var(--amber); }
</style>
