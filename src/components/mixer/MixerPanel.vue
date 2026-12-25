<script setup lang="ts">
import { computed } from 'vue'
import type { CrossfaderCurve } from '@/types'
import { getDj } from '@/app/dj'
import { outputLevelToGain } from '@/audio/mixer/mixer-math'
import { formatDb, gainToDb } from '@/utils/audio-math'
import MixerChannel from './MixerChannel.vue'
import Knob from '@/components/common/Knob.vue'
import Fader from '@/components/common/Fader.vue'
import MeterBar from '@/components/common/MeterBar.vue'

const dj = getDj()
const mixer = computed(() => dj.mixerStore.mixer)

const master = computed({
  get: () => mixer.value.masterLevel,
  set: (v: number) => dj.setMasterLevel(v),
})
const booth = computed({
  get: () => mixer.value.boothLevel,
  set: (v: number) => dj.setBoothLevel(v),
})
const phones = computed({
  get: () => mixer.value.headphoneLevel,
  set: (v: number) => dj.setHeadphoneLevel(v),
})
const crossfader = computed({
  get: () => mixer.value.crossfader,
  set: (v: number) => dj.setCrossfader(v),
})
const phoneMix = computed({
  get: () => mixer.value.headphoneMix,
  set: (v: number) => dj.setHeadphoneMix(v),
})

const curves: Array<{ id: CrossfaderCurve; label: string; tip: string }> = [
  { id: 'smooth', label: 'SMOOTH', tip: 'Constant-power crossfader curve (≈ -3 dB at centre)' },
  { id: 'linear', label: 'LINEAR', tip: 'Linear crossfader curve' },
  { id: 'sharp', label: 'SHARP', tip: 'Cut curve: both channels are silent at centre and open quickly' },
]

const masterDb = (v: number) => gainToDb(outputLevelToGain(v))
const limiterActive = computed(() => mixer.value.limiterEnabled)
const reduction = computed(() => mixer.value.limiterReductionDb)
const phonesTip = computed(() => {
  const out = dj.engine.output
  if (!out) return 'Headphone output'
  if (out.isHeadphoneRouted) return out.headphoneMode === 'split' ? 'Headphone monitoring: split-cue (R channel)' : 'Headphone monitoring: separate output'
  return 'Headphone monitoring not routed — open Audio Setup (toolbar speaker icon)'
})
</script>

<template>
  <section class="mixer panel">
    <div class="panel-head">
      <span class="panel-title">Mixer</span>
      <span class="chip" :class="phonesTip.includes('not routed') ? 'warn' : 'ok'" :data-tip="phonesTip">
        <span class="dot" :class="phonesTip.includes('not routed') ? 'warn' : 'ok'" />PHONES
      </span>
      <span class="chip" :class="reduction < -0.2 ? 'warn' : ''" data-tip="Master limiter — prevents clipping; shows gain reduction">
        LIMITER {{ reduction < -0.2 ? formatDb(reduction) : 'OK' }}
      </span>
    </div>
    <div class="mixer-body">
      <div class="strips">
        <MixerChannel v-for="i in 4" :key="i" :channel="i - 1" />
      </div>
      <div class="master-col">
        <div class="master-head">MASTER</div>
        <div class="master-top">
          <Knob
            v-model="master"
            :min="0"
            :max="1"
            :default-value="0.8"
            label="LEVEL"
            :size="42"
            color="#23d5ff"
            :display="formatDb(masterDb(master))"
            tooltip="MASTER LEVEL — double-click resets to 80%"
          />
          <div class="master-meter" data-tip="Master output VU (post-limiter, post master level)">
            <MeterBar kind="master" :width="12" :height="96" :segments="20" />
            <span class="tiny muted">OUT</span>
          </div>
        </div>
        <div class="master-knobs">
          <Knob
            v-model="booth"
            :min="0"
            :max="1"
            :default-value="0.8"
            label="BOOTH"
            :size="30"
            color="#b07bff"
            :display="formatDb(masterDb(booth))"
            tooltip="BOOTH LEVEL — routed in Audio Setup (requires a configured booth output device)"
          />
          <Knob
            v-model="phones"
            :min="0"
            :max="1"
            :default-value="0.6"
            label="PHONES"
            :size="30"
            color="#ffb020"
            :display="formatDb(masterDb(phones))"
            :tooltip="phonesTip"
          />
          <div class="phone-meter" :data-tip="phonesTip">
            <MeterBar kind="headphones" :width="8" :height="52" :segments="12" />
          </div>
        </div>
        <div class="master-toggles">
          <button class="mini" :class="{ on: dj.mixerStore.mono }" data-tip="MONO / STEREO master switch (hardware MONO/STEREO)" @click="dj.setMono(!dj.mixerStore.mono)">
            {{ dj.mixerStore.mono ? 'MONO' : 'STEREO' }}
          </button>
          <button class="mini" :class="{ on: limiterActive }" data-tip="Master limiter on/off" @click="dj.setLimiter(!limiterActive, mixer.limiterThresholdDb)">
            LIMIT
          </button>
        </div>
      </div>
    </div>
    <div class="mixer-foot">
      <div class="xf-group">
        <span class="xf-side a">A</span>
        <Fader
          v-model="crossfader"
          :vertical="false"
          :length="150"
          :thickness="26"
          :default-value="0.5"
          bipolar
          color="#23d5ff"
          tooltip="Crossfader — double-click to centre"
        />
        <span class="xf-side b">B</span>
      </div>
      <div class="curve-group">
        <button
          v-for="c in curves"
          :key="c.id"
          class="mini"
          :class="{ on: mixer.crossfaderCurve === c.id }"
          :data-tip="c.tip"
          @click="dj.setCrossfaderCurve(c.id)"
        >
          {{ c.label }}
        </button>
        <button class="mini" :class="{ on: mixer.crossfaderReverse }" data-tip="Crossfader reverse (A ↔ B)" @click="dj.setCrossfaderReverse(!mixer.crossfaderReverse)">
          REV
        </button>
      </div>
      <div class="hp-mix">
        <Fader
          v-model="phoneMix"
          :vertical="false"
          :length="84"
          :thickness="22"
          :default-value="0"
          color="#ffb020"
          label="CUE ⟷ MST"
          tooltip="Headphone mix: left = CUE (PFL) only · right = MASTER only · double-click = full cue"
        />
        <button class="mini" :class="{ on: mixer.masterCue }" data-tip="MASTER CUE — add the master signal to headphones" @click="dj.toggleMasterCue()">
          M.CUE
        </button>
      </div>
    </div>
  </section>
</template>

<style scoped>
.mixer { display: flex; flex-direction: column; min-width: 0; overflow: hidden; }
.mixer-body { display: flex; gap: 6px; padding: 6px 7px 4px; flex: 1 1 auto; min-height: 0; }
.strips { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 4px; flex: 1 1 auto; min-width: 0; }
.master-col { flex: 0 0 134px; display: flex; flex-direction: column; align-items: center; gap: 4px; padding: 5px 4px 4px; border-radius: 8px; border: 1px solid var(--line); background: linear-gradient(180deg, rgba(26, 38, 60, 0.6), rgba(9, 14, 24, 0.65)); }
.master-head { font-size: 10px; font-weight: 800; letter-spacing: 0.14em; color: var(--accent); }
.master-top { display: flex; align-items: flex-start; gap: 8px; }
.master-meter { display: flex; flex-direction: column; align-items: center; gap: 2px; }
.master-knobs { display: flex; align-items: flex-start; justify-content: center; gap: 6px; width: 100%; }
.master-knobs :deep(.knob) { min-width: 46px; }
.phone-meter { display: flex; align-items: center; margin-top: 4px; margin-left: 4px; }
.master-toggles { display: flex; gap: 4px; margin-top: auto; }
.mini { height: 19px; padding: 0 6px; font-size: 8.5px; font-weight: 800; letter-spacing: 0.05em; border-radius: 5px; border: 1px solid var(--line); background: rgba(255, 255, 255, 0.03); color: var(--text-2); white-space: nowrap; }
.mini:hover { color: var(--text-0); border-color: var(--line-strong); }
.mini.on { color: var(--accent); border-color: rgba(35, 213, 255, 0.55); background: rgba(35, 213, 255, 0.12); }
.mixer-foot { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; padding: 5px 8px 6px; border-top: 1px solid var(--line); background: rgba(5, 9, 16, 0.45); border-radius: 0 0 var(--radius) var(--radius); }
.xf-group { display: flex; align-items: center; gap: 5px; }
.xf-side { font-size: 10px; font-weight: 800; width: 16px; height: 16px; display: inline-flex; align-items: center; justify-content: center; border-radius: 4px; }
.xf-side.a { color: #23d5ff; background: rgba(35, 213, 255, 0.14); }
.xf-side.b { color: #ff8a3d; background: rgba(255, 138, 61, 0.14); }
.curve-group { display: flex; gap: 3px; }
.hp-mix { display: flex; align-items: flex-end; gap: 5px; margin-left: auto; }
</style>
