<script setup lang="ts">
import { computed } from 'vue'
import type { MixerChannelState, ScFxType } from '@/types'
import { getDj } from '@/app/dj'
import { SC_FX_LABELS, SC_FX_TYPES } from '@/stores/defaults'
import { isScFxChannelActive, isScFxGlobalActive } from '@/audio/fx/fx-state'

const dj = getDj()
const mixer = computed(() => dj.mixerStore.mixer)
const globalOn = computed(() => dj.systemStore.settings.colorFxGlobalEnabled)
const globalType = computed(() => dj.systemStore.settings.colorFxGlobalType)
const globalLed = computed(() => isScFxGlobalActive(globalOn.value))
const isChannelActive = (ch: MixerChannelState) => isScFxChannelActive(globalOn.value, ch)

const FX_DESC: Record<ScFxType, string> = {
  filter: 'Bipolar resonant filter: left = LPF sweep, right = HPF sweep, centre = bypass',
  dubEcho: 'Dub echo send with low-cut feedback and tempo-synced delay',
  noise: 'White-noise riser added to the channel',
  sweep: 'LFO flanger sweep (depth follows the Color knob)',
  crush: 'Bit crusher (bit depth + sample-rate reduction)',
  pitch: 'Pitch-down (up to 7 semitones) granular pitch shifter',
  space: 'Reverb send (decay grows with the Color knob)',
}

const setGlobalType = (t: ScFxType) => {
  dj.systemStore.settings.colorFxGlobalType = t
  for (const ch of mixer.value.channels) ch.colorFxType = t
  dj.applyAllScFxToEngine()
  void dj.persistSettings()
}
const pctOf = (v: number) => Math.round(Math.abs(v - 0.5) * 200)
</script>

<template>
  <section class="scfx panel">
    <div class="panel-head">
      <span class="panel-title">Sound Color FX</span>
      <button
        class="onoff"
        :class="{ on: globalLed, blink: globalLed }"
        :aria-pressed="globalLed"
        data-sc-global
        :data-active="globalLed ? 'true' : 'false'"
        data-tip="SOUND COLOR FX ON/OFF (hardware F2) — SHIFT + F2 cycles the effect on all channels. Blinking = ON, off = bypassed."
        @click="dj.setScFxGlobalEnabled(!globalOn)"
      >
        <span class="dot" :class="globalLed ? 'ok' : ''" />
        {{ globalOn ? 'ACTIVE' : 'BYPASSED' }}
      </button>
      <span class="grow" />
      <span class="hint tiny muted">COLOR knobs on the mixer strips · hardware F1 knobs</span>
    </div>
    <div class="sc-body">
      <div class="sc-chips">
        <button
          v-for="t in SC_FX_TYPES"
          :key="t"
          class="sc-chip"
          :class="{ on: globalType === t }"
          :data-tip="`${SC_FX_LABELS[t]} — ${FX_DESC[t]}`"
          @click="setGlobalType(t)"
        >
          {{ SC_FX_LABELS[t] }}
        </button>
      </div>
      <div class="sc-channels">
        <div
          v-for="(ch, i) in mixer.channels"
          :key="i"
          class="sc-ch"
          :class="{ on: isChannelActive(ch), off: !ch.colorFxEnabled }"
          :data-sc-channel="i"
          :data-sc-active="isChannelActive(ch) ? 'true' : 'false'"
        >
          <div class="sc-ch-head">
            <button
              class="sc-ch-enable"
              :class="{ on: isChannelActive(ch), blink: isChannelActive(ch), armed: ch.colorFxEnabled }"
              :aria-pressed="ch.colorFxEnabled"
              :data-tip="`Channel ${i + 1} Sound Color FX enable: ${ch.colorFxEnabled ? 'ON' : 'OFF'} — click to toggle this channel only`"
              @click="dj.setScFxChannelEnabled(i, !ch.colorFxEnabled)"
            >
              <span class="sc-ch-led" :class="{ on: isChannelActive(ch) }" />
              CH{{ i + 1 }}
            </button>
            <button
              class="sc-ch-type"
              :class="{ on: isChannelActive(ch), blink: isChannelActive(ch) }"
              :data-tip="`Per-channel Sound Color FX: ${SC_FX_LABELS[ch.colorFxType]} (click to cycle) — blinks while this channel is processing`"
              @click="dj.setScFxType(i, SC_FX_TYPES[(SC_FX_TYPES.indexOf(ch.colorFxType) + 1) % SC_FX_TYPES.length])"
            >
              {{ SC_FX_LABELS[ch.colorFxType] }}
            </button>
          </div>
          <div class="sc-bar" :data-tip="`Color knob: ${pctOf(ch.colorFx)}% (centre = off)`">
            <div class="sc-bar-center" />
            <div class="sc-bar-fill" :style="ch.colorFx >= 0.5 ? { left: '50%', width: `${(ch.colorFx - 0.5) * 100}%` } : { right: '50%', width: `${(0.5 - ch.colorFx) * 100}%` }" />
          </div>
        </div>
      </div>
    </div>
  </section>
</template>

<style scoped>
.scfx { display: flex; flex-direction: column; overflow: hidden; }
.onoff { display: inline-flex; align-items: center; gap: 5px; height: 20px; padding: 0 8px; border-radius: 5px; border: 1px solid var(--line); background: rgba(255, 255, 255, 0.035); font-size: 9px; font-weight: 800; letter-spacing: 0.06em; color: var(--text-2); }
.onoff.on { color: #ffb5da; border-color: rgba(255, 90, 165, 0.55); background: rgba(255, 90, 165, 0.12); }
.hint { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.sc-body { padding: 6px 9px 8px; display: flex; flex-direction: column; gap: 6px; }
.sc-chips { display: grid; grid-template-columns: repeat(7, 1fr); gap: 3px; }
.sc-chip { height: 22px; border-radius: 5px; border: 1px solid var(--line); background: rgba(255, 255, 255, 0.028); color: var(--text-2); font-size: 9px; font-weight: 700; white-space: nowrap; overflow: hidden; padding: 0 2px; }
.sc-chip:hover { color: var(--text-0); border-color: var(--line-strong); }
.sc-chip.on { color: #ffb5da; border-color: rgba(255, 90, 165, 0.55); background: rgba(255, 90, 165, 0.13); }
.sc-channels { display: grid; grid-template-columns: repeat(4, 1fr); gap: 5px; }
.sc-ch { padding: 4px 6px 5px; border-radius: 6px; border: 1px solid var(--line); background: rgba(255, 255, 255, 0.025); min-width: 0; }
.sc-ch.on { border-color: rgba(255, 90, 165, 0.45); }
.sc-ch-head { display: flex; align-items: center; gap: 4px; min-width: 0; }
.sc-ch-enable { display: inline-flex; align-items: center; gap: 3px; flex: 0 0 auto; height: 17px; padding: 0 4px; border-radius: 4px; border: 1px solid var(--line); background: rgba(255, 255, 255, 0.03); font-size: 8px; font-weight: 800; color: var(--text-2); }
.sc-ch-enable.armed { color: var(--text-1); }
.sc-ch-enable.on { color: #ff9ccb; border-color: rgba(255, 90, 165, 0.6); }
.sc-ch-led { width: 5px; height: 5px; border-radius: 50%; background: rgba(130, 160, 200, 0.3); display: inline-block; }
.sc-ch-led.on { background: #ff5aa5; box-shadow: 0 0 6px rgba(255, 90, 165, 0.8); }
.sc-ch.off { opacity: 0.55; }
.sc-ch-type { flex: 1 1 auto; min-width: 0; height: 17px; font-size: 8.5px; font-weight: 700; border-radius: 4px; border: 1px solid var(--line); background: rgba(255, 255, 255, 0.03); color: var(--text-1); overflow: hidden; white-space: nowrap; text-overflow: ellipsis; padding: 0 3px; }
.sc-ch-type.on { color: #ff9ccb; border-color: rgba(255, 90, 165, 0.65); }
.sc-ch-type:hover { color: #ffb5da; border-color: rgba(255, 90, 165, 0.45); }
.sc-bar { position: relative; height: 5px; margin-top: 4px; border-radius: 3px; background: rgba(4, 8, 14, 0.8); overflow: hidden; }
.sc-bar-center { position: absolute; left: 50%; top: 0; bottom: 0; width: 1px; background: rgba(255, 255, 255, 0.3); }
.sc-bar-fill { position: absolute; top: 0; bottom: 0; background: linear-gradient(90deg, #ff5aa5, #ffb5da); border-radius: 3px; }
</style>
