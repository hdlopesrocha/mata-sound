<script setup lang="ts">
import { computed, ref } from 'vue'

/** Linear fader (vertical or horizontal) with pointer drag; double-click resets. */
const props = withDefaults(
  defineProps<{
    modelValue: number
    vertical?: boolean
    label?: string
    display?: string
    defaultValue?: number
    color?: string
    length?: number
    thickness?: number
    disabled?: boolean
    tooltip?: string
    bipolar?: boolean
    showRail?: boolean
  }>(),
  {
    vertical: true,
    label: '',
    display: '',
    defaultValue: undefined,
    color: 'var(--accent)',
    length: 110,
    thickness: 26,
    disabled: false,
    tooltip: '',
    bipolar: false,
    showRail: true,
  },
)
const emit = defineEmits<{ (e: 'update:modelValue', value: number): void; (e: 'change', value: number): void }>()

const trackRef = ref<HTMLElement | null>(null)
const dragging = ref(false)

const clamp01 = (v: number) => Math.min(1, Math.max(0, v))
const value = computed(() => clamp01(props.modelValue))
const pct = computed(() => value.value * 100)

const setValue = (v: number) => {
  if (props.disabled) return
  const c = Math.round(clamp01(v) * 1000) / 1000
  if (c !== props.modelValue) {
    emit('update:modelValue', c)
    emit('change', c)
  }
}

const updateFromEvent = (e: PointerEvent) => {
  const el = trackRef.value
  if (!el) return
  const rect = el.getBoundingClientRect()
  if (props.vertical) {
    const pad = 8
    const y = e.clientY - rect.top - pad
    const usable = rect.height - pad * 2
    setValue(1 - y / usable)
  } else {
    const pad = 8
    const x = e.clientX - rect.left - pad
    const usable = rect.width - pad * 2
    setValue(x / usable)
  }
}

const onPointerDown = (e: PointerEvent) => {
  if (props.disabled || e.button !== 0) return
  dragging.value = true
  ;(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId)
  updateFromEvent(e)
  e.preventDefault()
}
const onPointerMove = (e: PointerEvent) => {
  if (dragging.value) updateFromEvent(e)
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
  else if (props.bipolar) setValue(0.5)
}
const onKeyDown = (e: KeyboardEvent) => {
  if (props.disabled) return
  if (e.key === 'ArrowUp' || e.key === 'ArrowRight') {
    setValue(value.value + (e.shiftKey ? 0.05 : 0.01))
    e.preventDefault()
  } else if (e.key === 'ArrowDown' || e.key === 'ArrowLeft') {
    setValue(value.value - (e.shiftKey ? 0.05 : 0.01))
    e.preventDefault()
  }
}
</script>

<template>
  <div class="fader-wrap" :class="{ vertical, horizontal: !vertical, disabled }" :data-tip="tooltip || undefined">
    <div v-if="label && vertical" class="fader-label ellipsis">{{ label }}</div>
    <div
      ref="trackRef"
      class="fader-track"
      :class="{ dragging }"
      :style="
        vertical
          ? { width: `${thickness}px`, height: `${length}px`, '--fader-color': color }
          : { width: `${length}px`, height: `${thickness}px`, '--fader-color': color }
      "
      tabindex="0"
      role="slider"
      :aria-valuenow="modelValue"
      aria-valuemin="0"
      aria-valuemax="1"
      @pointerdown="onPointerDown"
      @pointermove="onPointerMove"
      @pointerup="onPointerUp"
      @pointercancel="onPointerUp"
      @dblclick="onDblClick"
      @keydown="onKeyDown"
    >
      <div v-if="showRail" class="rail" :class="{ vertical, horizontal: !vertical }">
        <div v-if="bipolar" class="rail-center" />
        <div class="rail-fill" :style="vertical ? { height: `${pct}%` } : { width: `${pct}%` }" />
      </div>
      <div class="cap" :class="{ vertical, horizontal: !vertical }" :style="vertical ? { bottom: `calc(${pct}% - 0px)` } : { left: `${pct}%` }">
        <span class="cap-line" />
      </div>
    </div>
    <div v-if="display" class="fader-value mono">{{ display }}</div>
    <div v-if="label && !vertical" class="fader-label ellipsis">{{ label }}</div>
  </div>
</template>

<style scoped>
.fader-wrap { display: flex; flex-direction: column; align-items: center; gap: 3px; flex: 0 0 auto; }
.fader-wrap.horizontal { flex-direction: column; }
.fader-label { font-size: 9px; font-weight: 700; letter-spacing: 0.08em; text-transform: uppercase; color: var(--text-2); max-width: 74px; text-align: center; }
.fader-value { font-size: 9.5px; color: var(--text-1); }
.fader-track { position: relative; cursor: pointer; touch-action: none; outline: none; border-radius: 8px; }
.fader-track:focus-visible { box-shadow: 0 0 0 2px rgba(35, 213, 255, 0.45); }
.fader-wrap.disabled { opacity: 0.45; pointer-events: none; }
.rail { position: absolute; background: rgba(4, 8, 14, 0.85); border: 1px solid var(--line); border-radius: 6px; overflow: hidden; box-shadow: inset 0 2px 6px rgba(0, 0, 0, 0.6); }
.rail.vertical { left: 50%; top: 10px; bottom: 10px; width: 6px; transform: translateX(-50%); }
.rail.horizontal { top: 50%; left: 10px; right: 10px; height: 6px; transform: translateY(-50%); }
.rail-fill { position: absolute; background: linear-gradient(180deg, var(--fader-color), rgba(35, 213, 255, 0.35)); }
.rail.vertical .rail-fill { bottom: 0; left: 0; right: 0; }
.rail.horizontal .rail-fill { left: 0; top: 0; bottom: 0; background: linear-gradient(90deg, rgba(35, 213, 255, 0.35), var(--fader-color)); }
.rail-center { position: absolute; background: rgba(255, 255, 255, 0.35); }
.rail.vertical .rail-center { left: -1px; right: -1px; top: 50%; height: 1px; }
.rail.horizontal .rail-center { top: -1px; bottom: -1px; left: 50%; width: 1px; }
.cap {
  position: absolute;
  background: linear-gradient(180deg, #4a5d7c 0%, #263650 45%, #17233a 100%);
  border: 1px solid rgba(170, 205, 250, 0.35);
  border-radius: 5px;
  box-shadow: 0 3px 8px rgba(0, 0, 0, 0.65), inset 0 1px 0 rgba(255, 255, 255, 0.25);
  pointer-events: none;
}
.cap.vertical { left: 50%; width: 22px; height: 15px; transform: translate(-50%, 50%); display: flex; align-items: center; justify-content: center; }
.cap.horizontal { top: 50%; width: 15px; height: 22px; transform: translate(-50%, -50%); display: flex; align-items: center; justify-content: center; }
.cap.vertical .cap-line { width: 14px; height: 2px; background: var(--fader-color); border-radius: 2px; box-shadow: 0 0 8px var(--fader-color); }
.cap.horizontal .cap-line { width: 2px; height: 14px; background: var(--fader-color); border-radius: 2px; box-shadow: 0 0 8px var(--fader-color); }
.fader-track.dragging .cap, .fader-track:hover .cap { border-color: var(--fader-color); }
</style>
