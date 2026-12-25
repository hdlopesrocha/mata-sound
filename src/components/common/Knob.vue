<script setup lang="ts">
import { computed, ref } from 'vue'

/**
 * Rotary control: drag vertically (or horizontally) to change the value, mouse
 * wheel for fine steps, double-click to reset. Supports unipolar / bipolar arcs.
 */
const props = withDefaults(
  defineProps<{
    modelValue: number
    min?: number
    max?: number
    defaultValue?: number
    bipolar?: boolean
    label?: string
    display?: string
    size?: number
    color?: string
    disabled?: boolean
    tooltip?: string
    step?: number
    fineStep?: number
    arc?: boolean
  }>(),
  {
    min: 0,
    max: 1,
    defaultValue: undefined,
    bipolar: false,
    label: '',
    display: '',
    size: 40,
    color: 'var(--accent)',
    disabled: false,
    tooltip: '',
    step: undefined,
    fineStep: undefined,
    arc: true,
  },
)

const emit = defineEmits<{ (e: 'update:modelValue', value: number): void; (e: 'change', value: number): void }>()

const dragging = ref(false)
let startY = 0
let startX = 0
let startValue = 0

const norm = computed(() => {
  const range = props.max - props.min || 1
  return Math.min(1, Math.max(0, (props.modelValue - props.min) / range))
})

const size = computed(() => props.size)
const r = computed(() => size.value / 2 - 3)
const cx = computed(() => size.value / 2)
const cy = computed(() => size.value / 2)

// Arc from -135° (min) to +135° (max) — 270° sweep
const START = (-225 * Math.PI) / 180
const SWEEP = (270 * Math.PI) / 180
const polar = (angle: number, radius: number) => `${(cx.value + Math.cos(angle) * radius).toFixed(2)} ${(cy.value + Math.sin(angle) * radius).toFixed(2)}`
const arcPath = (fromNorm: number, toNorm: number) => {
  const a0 = START + SWEEP * fromNorm
  const a1 = START + SWEEP * toNorm
  const large = Math.abs(a1 - a0) > Math.PI ? 1 : 0
  const sweepFlag = a1 >= a0 ? 1 : 0
  const rr = r.value
  return `M ${polar(a0, rr)} A ${rr} ${rr} 0 ${large} ${sweepFlag} ${polar(a1, rr)}`
}

const trackPath = computed(() => arcPath(0, 1))
const valuePath = computed(() => {
  if (props.bipolar) {
    const center = Math.min(1, Math.max(0, (0 - props.min) / (props.max - props.min || 1)))
    const n = norm.value
    if (Math.abs(n - center) < 0.002) return ''
    return arcPath(Math.min(center, n), Math.max(center, n))
  }
  if (norm.value <= 0.001) return ''
  return arcPath(0, norm.value)
})
const pointerAngle = computed(() => START + SWEEP * norm.value)
const pointerInner = computed(() => r.value * (props.arc ? 0.32 : 0.15))
const pointerOuter = computed(() => r.value * (props.arc ? 0.86 : 0.78))

const setValue = (v: number) => {
  if (props.disabled) return
  const clamped = Math.min(props.max, Math.max(props.min, v))
  if (clamped !== props.modelValue) {
    emit('update:modelValue', clamped)
    emit('change', clamped)
  }
}

const onPointerDown = (e: PointerEvent) => {
  if (props.disabled || e.button !== 0) return
  dragging.value = true
  startY = e.clientY
  startX = e.clientX
  startValue = props.modelValue
  ;(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId)
  e.preventDefault()
}
const onPointerMove = (e: PointerEvent) => {
  if (!dragging.value) return
  const range = props.max - props.min
  const delta = (startY - e.clientY) + (e.clientX - startX) * 0.35
  const sensitivity = e.shiftKey ? 140 : 190
  let next = startValue + (delta / sensitivity) * range
  const s = e.shiftKey ? props.fineStep : props.step
  if (s) next = Math.round(next / s) * s
  setValue(next)
}
const onPointerUp = (e: PointerEvent) => {
  if (!dragging.value) return
  dragging.value = false
  try {
    ;(e.currentTarget as HTMLElement).releasePointerCapture(e.pointerId)
  } catch { /* ignore */ }
}
const onDblClick = () => {
  if (props.defaultValue !== undefined) setValue(props.defaultValue)
  else if (props.bipolar) setValue((props.max + props.min) / 2)
}
const onWheel = (e: WheelEvent) => {
  if (props.disabled) return
  e.preventDefault()
  const range = props.max - props.min
  const stepSize = (props.fineStep ?? range / 100) * (e.shiftKey ? 1 : 1)
  setValue(props.modelValue + (e.deltaY < 0 ? stepSize : -stepSize))
}
</script>

<template>
  <div
    class="knob"
    :class="{ dragging, disabled }"
    :data-tip="tooltip || undefined"
    :style="{ width: `${size}px` }"
    @dblclick="onDblClick"
    @wheel.prevent="onWheel"
  >
    <div
      class="knob-dial"
      :style="{ width: `${size}px`, height: `${size}px`, '--knob-color': color }"
      @pointerdown="onPointerDown"
      @pointermove="onPointerMove"
      @pointerup="onPointerUp"
      @pointercancel="onPointerUp"
    >
      <svg :width="size" :height="size" :viewBox="`0 0 ${size} ${size}`">
        <circle :cx="cx" :cy="cy" :r="r - 4.5" fill="url(#knobGrad)" stroke="rgba(150,185,235,.22)" stroke-width="1" />
        <path v-if="arc" :d="trackPath" fill="none" stroke="rgba(130,160,210,.22)" stroke-width="2.6" stroke-linecap="round" />
        <path v-if="valuePath" :d="valuePath" fill="none" :stroke="color" stroke-width="2.8" stroke-linecap="round" style="filter: drop-shadow(0 0 4px var(--knob-color))" />
        <line
          :x1="cx + Math.cos(pointerAngle) * pointerInner"
          :y1="cy + Math.sin(pointerAngle) * pointerInner"
          :x2="cx + Math.cos(pointerAngle) * pointerOuter"
          :y2="cy + Math.sin(pointerAngle) * pointerOuter"
          :stroke="disabled ? 'rgba(160,180,210,.4)' : '#eaf4ff'"
          stroke-width="2"
          stroke-linecap="round"
        />
        <defs>
          <radialGradient id="knobGrad" cx="38%" cy="30%" r="80%">
            <stop offset="0%" stop-color="#33445f" />
            <stop offset="55%" stop-color="#1a2435" />
            <stop offset="100%" stop-color="#0b111b" />
          </radialGradient>
        </defs>
      </svg>
    </div>
    <div v-if="label" class="knob-label ellipsis">{{ label }}</div>
    <div v-if="display" class="knob-value mono ellipsis">{{ display }}</div>
  </div>
</template>

<style scoped>
.knob { display: flex; flex-direction: column; align-items: center; gap: 2px; flex: 0 0 auto; }
.knob-dial { cursor: ns-resize; border-radius: 50%; touch-action: none; transition: filter 0.12s; }
.knob-dial:hover { filter: brightness(1.12); }
.knob.dragging .knob-dial { filter: brightness(1.2); }
.knob.disabled { opacity: 0.45; }
.knob.disabled .knob-dial { cursor: not-allowed; }
.knob-label { font-size: 9px; font-weight: 700; letter-spacing: 0.06em; text-transform: uppercase; color: var(--text-2); width: max-content; max-width: 120px; text-align: center; white-space: nowrap; }
.knob-value { font-size: 9.5px; color: var(--text-1); width: max-content; max-width: 120px; text-align: center; white-space: nowrap; }
</style>
