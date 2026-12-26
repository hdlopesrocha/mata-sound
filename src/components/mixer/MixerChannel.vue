<script setup lang="ts">
import { computed } from 'vue'
import type { ChannelAssign } from '@/types'
import { DECK_COLORS } from '@/types'
import { getDj } from '@/app/dj'
import { SC_FX_LABELS, SC_FX_TYPES } from '@/stores/defaults'
import { eqPositionToDb, formatDb, trimPositionToDb } from '@/utils/audio-math'
import { isScFxChannelActive } from '@/audio/fx/fx-state'
import Knob from '@/components/common/Knob.vue'
import Fader from '@/components/common/Fader.vue'
import MeterBar from '@/components/common/MeterBar.vue'

const props = defineProps<{ channel: number }>()
const dj = getDj()
const ch = computed(() => dj.mixerStore.mixer.channels[props.channel])
const deckColor = computed(() => DECK_COLORS[props.channel])
const kind = computed(() => (`ch${props.channel}` as 'ch0' | 'ch1' | 'ch2' | 'ch3'))

const trimPos = computed({
  get: () => (ch.value.trimDb + 12) / 24,
  set: (v: number) => dj.setTrim(props.channel, v),
})
const eqHigh = computed({
  get: () => ch.value.eqHigh,
  set: (v: number) => dj.setEq(props.channel, 'high', v),
})
const eqMid = computed({
  get: () => ch.value.eqMid,
  set: (v: number) => dj.setEq(props.channel, 'mid', v),
})
const eqLow = computed({
  get: () => ch.value.eqLow,
  set: (v: number) => dj.setEq(props.channel, 'low', v),
})
const filter = computed({
  get: () => ch.value.filter,
  set: (v: number) => dj.setChannelFilter(props.channel, v),
})
const scKnob = computed({
  get: () => ch.value.colorFx,
  set: (v: number) => dj.setScFxKnobPosition(props.channel, v),
})
const fader = computed({
  get: () => ch.value.fader,
  set: (v: number) => dj.setChannelFader(props.channel, v),
})

const cycleAssign = () => {
  const order: ChannelAssign[] = ['A', 'B', 'THRU']
  const next = order[(order.indexOf(ch.value.assign) + 1) % order.length]
  dj.setChannelAssign(props.channel, next)
}
const cycleScType = (dir = 1) => {
  const idx = SC_FX_TYPES.indexOf(ch.value.colorFxType)
  const next = SC_FX_TYPES[(idx + dir + SC_FX_TYPES.length) % SC_FX_TYPES.length]
  dj.setScFxType(props.channel, next)
}

const assignLabel = computed(() => (ch.value.assign === 'THRU' ? 'THR' : ch.value.assign))
const assignTip = computed(() =>
  ch.value.assign === 'THRU'
    ? 'Crossfader assignment: THRU (bypasses the crossfader) — click to cycle'
    : `Crossfader assignment: side ${ch.value.assign} — click to cycle A → B → THRU`,
)
const scGlobalOn = computed(() => dj.systemStore.settings.colorFxGlobalEnabled)
const scActive = computed(() => isScFxChannelActive(scGlobalOn.value, ch.value))
const trimTip = computed(() => `TRIM ${formatDb(ch.value.trimDb)} — drag to adjust · double-click resets to 0 dB`)
void eqPositionToDb
void trimPositionToDb
</script>

<template>
  <div class="strip" :class="{ cued: ch.cue, scActive }" :style="{ '--ch-color': deckColor }">
    <div class="strip-head">
      <span class="ch-name">{{ channel + 1 }}</span>
      <button class="assign" :class="ch.assign.toLowerCase()" :data-tip="assignTip" @click="cycleAssign">{{ assignLabel }}</button>
    </div>
    <Knob
      v-model="trimPos"
      :min="0"
      :max="1"
      :default-value="0.5"
      :bipolar="true"
      label="TRIM"
      :size="22"
      :color="deckColor"
      :tooltip="trimTip"
    />
    <div class="eq-stack" role="group" aria-label="3-band EQ">
      <div class="eq-item">
        <span class="eq-name">HI</span>
        <Knob v-model="eqHigh" :min="0" :max="1" :default-value="0.5" :bipolar="true" :size="20" color="#8fd3ff" tooltip="EQ HIGH (±9 dB boost / -26 dB cut) — double-click flat" />
      </div>
      <div class="eq-item">
        <span class="eq-name">MID</span>
        <Knob v-model="eqMid" :min="0" :max="1" :default-value="0.5" :bipolar="true" :size="20" color="#8fd3ff" tooltip="EQ MID (±9 dB / -26 dB) — double-click flat" />
      </div>
      <div class="eq-item">
        <span class="eq-name">LOW</span>
        <Knob v-model="eqLow" :min="0" :max="1" :default-value="0.5" :bipolar="true" :size="20" color="#8fd3ff" tooltip="EQ LOW (±9 dB / -26 dB) — double-click flat" />
      </div>
    </div>
    <div class="fx-row">
      <Knob v-model="filter" :min="-1" :max="1" :default-value="0" :bipolar="true" label="FLT" :size="22" color="#ffb020" tooltip="Channel filter — left: low-pass · right: high-pass · centre: off · double-click resets" />
      <Knob v-model="scKnob" :min="0" :max="1" :default-value="0.5" label="SC" :size="22" color="#ff5aa5" tooltip="Sound Color FX knob (hardware COLOR) — centre = off" />
    </div>
    <button class="sc-type" :class="{ on: scActive, blink: scActive, off: !ch.colorFxEnabled || !scGlobalOn }" :data-sc-active="scActive ? 'true' : 'false'" :data-tip="`Sound Color FX: ${SC_FX_LABELS[ch.colorFxType]} — click cycles the effect (SHIFT + SOUND COLOR FX cycles all channels). Blinks while processing.`" @click="cycleScType(1)" @contextmenu.prevent="cycleScType(-1)">
      {{ SC_FX_LABELS[ch.colorFxType] }}
    </button>
    <div class="fader-row">
      <Fader
        v-model="fader"
        vertical
        :length="58"
        :thickness="24"
        :default-value="0.8"
        :color="deckColor"
        tooltip="Channel fader — double-click to 0 dB (80%)"
      />
      <div class="meter-col">
        <MeterBar :kind="kind" :width="9" :height="58" :segments="12" />
        <button class="cue-btn" :class="{ on: ch.cue }" data-tip="CH CUE (PFL) — SHIFT + CH CUE on hardware = exclusive cue" @click="dj.toggleChannelCue(channel, $event.shiftKey)">
          CUE
        </button>
      </div>
    </div>
  </div>
</template>

<style scoped>
.strip { display: flex; flex-direction: column; align-items: center; gap: 1px; padding: 3px 3px 3px; border-radius: 8px; border: 1px solid var(--line); background: linear-gradient(180deg, rgba(22, 32, 50, 0.55), rgba(9, 14, 24, 0.6)); min-width: 0; }
.strip.cued { border-color: rgba(255, 176, 32, 0.45); }
.strip-head { display: flex; align-items: center; justify-content: space-between; width: 100%; padding: 0 3px; }
.ch-name { font-size: 11px; font-weight: 800; color: var(--ch-color); letter-spacing: 0.06em; }
.assign { font-size: 8.5px; font-weight: 800; height: 16px; padding: 0 5px; border-radius: 4px; border: 1px solid var(--line); background: rgba(255, 255, 255, 0.04); color: var(--text-2); letter-spacing: 0.04em; }
.assign.a { color: #23d5ff; border-color: rgba(35, 213, 255, 0.45); }
.assign.b { color: #ff8a3d; border-color: rgba(255, 138, 61, 0.45); }
.assign.thru { color: var(--violet); border-color: rgba(176, 123, 255, 0.45); }
.eq-stack { display: flex; flex-direction: column; align-items: center; gap: 0; width: 100%; padding: 1px 0; border-radius: 6px; background: rgba(4, 8, 14, 0.35); }
.eq-item { display: flex; align-items: center; justify-content: center; gap: 5px; width: 100%; height: 22px; }
.eq-name { width: 24px; text-align: right; font-size: 8.5px; font-weight: 800; letter-spacing: 0.06em; color: var(--text-2); flex: 0 0 auto; }
.fx-row { display: flex; justify-content: center; gap: 0; width: 100%; }
.sc-type { height: 14px; width: 100%; font-size: 7.8px; font-weight: 800; letter-spacing: 0.03em; border-radius: 4px; border: 1px solid var(--line); background: rgba(255, 255, 255, 0.03); color: var(--text-2); text-transform: uppercase; overflow: hidden; white-space: nowrap; }
.sc-type:hover { color: #ff8fc4; border-color: rgba(255, 90, 165, 0.45); }
.sc-type.on { color: #ff9ccb; border-color: rgba(255, 90, 165, 0.6); background: rgba(255, 90, 165, 0.14); box-shadow: 0 0 8px rgba(255, 90, 165, 0.2); }
.sc-type.off { opacity: 0.5; }
.fader-row { display: flex; align-items: flex-start; justify-content: center; gap: 3px; margin-top: 1px; }
.meter-col { display: flex; flex-direction: column; align-items: center; gap: 2px; }
.cue-btn { width: 26px; height: 16px; border-radius: 4px; font-size: 7.5px; font-weight: 800; letter-spacing: 0.04em; border: 1px solid var(--line); background: rgba(255, 255, 255, 0.03); color: var(--text-2); }
.cue-btn.on { color: #1b1100; background: linear-gradient(180deg, #ffc247, #d98a00); border-color: #ffc247; }
</style>
