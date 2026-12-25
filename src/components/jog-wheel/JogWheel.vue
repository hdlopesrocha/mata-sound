<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import type { DeckId } from '@/types'
import { getAudioEngine } from '@/audio/engine/audio-engine'
import { getDj } from '@/app/dj'
import { DECK_LABELS } from '@/types'

/**
 * Jog wheel visualisation: the ring rotates with the real audio position
 * (one revolution = scratchSecondsPerTurn, 1.8 s at 33⅓ RPM by default).
 * Dragging vertically on it emulates platter touch + rotation for mouse users.
 */
const props = withDefaults(defineProps<{ deckId: DeckId; size?: number }>(), { size: 60 })

const canvasRef = ref<HTMLCanvasElement | null>(null)
const dragging = ref(false)
let raf = 0
let disposed = false
let lastY = 0
let accum = 0

const deck = computed(() => getDj().deck(props.deckId))
const label = computed(() => DECK_LABELS[props.deckId])
const accent = computed(() => `var(--deck-${'abcd'[props.deckId]})`)

const draw = () => {
  if (disposed) return
  raf = requestAnimationFrame(draw)
  const canvas = canvasRef.value
  if (!canvas) return
  const ctx = canvas.getContext('2d')
  if (!ctx) return
  const dpr = Math.min(2, window.devicePixelRatio || 1)
  const s = props.size
  if (canvas.width !== Math.round(s * dpr)) {
    canvas.width = Math.round(s * dpr)
    canvas.height = Math.round(s * dpr)
    canvas.style.width = `${s}px`
    canvas.style.height = `${s}px`
  }
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
  ctx.clearRect(0, 0, s, s)
  const eng = getAudioEngine()
  const dj = getDj()
  const tel = eng.telemetry[props.deckId]
  const d = dj.deck(props.deckId)
  const c = s / 2
  const r = s / 2 - 3
  const pos = tel.loaded ? eng.decks[props.deckId].currentPositionSec() : 0
  const secondsPerTurn = dj.systemStore.settings.jogScratchSecondsPerTurn || 1.8
  const angle = ((pos / secondsPerTurn) * Math.PI * 2) % (Math.PI * 2)
  const accentColor = ['#23d5ff', '#ff8a3d', '#7dff6b', '#c07bff'][props.deckId]

  // outer body
  const grad = ctx.createRadialGradient(c - r * 0.3, c - r * 0.35, r * 0.1, c, c, r)
  grad.addColorStop(0, '#2c3d58')
  grad.addColorStop(0.6, '#172235')
  grad.addColorStop(1, '#0a111c')
  ctx.beginPath()
  ctx.arc(c, c, r, 0, Math.PI * 2)
  ctx.fillStyle = grad
  ctx.fill()
  // ring
  ctx.lineWidth = 2.4
  ctx.strokeStyle = dragging.value || tel.scratchActive ? '#ffb020' : tel.playing ? accentColor : 'rgba(140,170,215,0.35)'
  ctx.beginPath()
  ctx.arc(c, c, r - 1.2, 0, Math.PI * 2)
  ctx.stroke()
  // rotating tick marks
  ctx.save()
  ctx.translate(c, c)
  ctx.rotate(angle)
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * Math.PI * 2
    const r0 = r - (i % 3 === 0 ? 10 : 7)
    const r1 = r - 4
    ctx.strokeStyle = i === 0 ? '#ffffff' : 'rgba(180, 210, 245, 0.4)'
    ctx.lineWidth = i === 0 ? 2 : 1.2
    ctx.beginPath()
    ctx.moveTo(Math.cos(a) * r0, Math.sin(a) * r0)
    ctx.lineTo(Math.cos(a) * r1, Math.sin(a) * r1)
    ctx.stroke()
  }
  ctx.restore()
  // progress ring
  if (tel.durationSec > 0) {
    const p = Math.min(1, pos / tel.durationSec)
    ctx.strokeStyle = accentColor
    ctx.lineWidth = 1.6
    ctx.beginPath()
    ctx.arc(c, c, r, -Math.PI / 2, -Math.PI / 2 + p * Math.PI * 2)
    ctx.stroke()
  }
  // inner cap
  ctx.beginPath()
  ctx.arc(c, c, r * 0.52, 0, Math.PI * 2)
  ctx.fillStyle = '#0c1420'
  ctx.fill()
  ctx.strokeStyle = 'rgba(150, 185, 235, 0.25)'
  ctx.lineWidth = 1
  ctx.stroke()
  ctx.fillStyle = tel.playing ? '#ffffff' : 'rgba(200, 215, 235, 0.75)'
  ctx.font = `800 ${Math.round(s * 0.24)}px Inter, system-ui, sans-serif`
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillText(label.value, c, c - s * 0.06)
  ctx.font = `600 ${Math.max(7, Math.round(s * 0.11))}px Inter, system-ui, sans-serif`
  ctx.fillStyle = d.vinylMode ? accentColor : 'rgba(140,160,190,0.6)'
  ctx.fillText(d.vinylMode ? 'VINYL' : 'CDJ', c, c + s * 0.16)
}

const onDown = (e: PointerEvent) => {
  const d = getDj().deck(props.deckId)
  if (!d.loaded) return
  dragging.value = true
  lastY = e.clientY
  accum = 0
  ;(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId)
  getDj().jogTouch(props.deckId, true, e.shiftKey)
  e.preventDefault()
}
const onMove = (e: PointerEvent) => {
  if (!dragging.value) return
  const dy = e.clientY - lastY
  lastY = e.clientY
  // emulate 720 ticks per revolution: 360 px of drag = 1 revolution
  accum += dy
  const ticks = Math.trunc(accum / 1)
  if (Math.abs(ticks) >= 1) {
    accum -= ticks
    getDj().jogPlatter(props.deckId, Math.max(-64, Math.min(63, ticks)), true)
  }
}
const onUp = (e: PointerEvent) => {
  if (!dragging.value) return
  dragging.value = false
  try {
    ;(e.currentTarget as HTMLElement).releasePointerCapture(e.pointerId)
  } catch { /* ignore */ }
  getDj().jogTouch(props.deckId, false, e.shiftKey)
}

onMounted(() => {
  raf = requestAnimationFrame(draw)
})
onBeforeUnmount(() => {
  disposed = true
  cancelAnimationFrame(raf)
})
</script>

<template>
  <canvas
    ref="canvasRef"
    class="jog"
    :style="{ '--jog-accent': accent }"
    data-tip="Jog wheel — drag up/down to scratch (hold SHIFT to search)"
    data-tip-pos="bottom"
    @pointerdown="onDown"
    @pointermove="onMove"
    @pointerup="onUp"
    @pointercancel="onUp"
  />
</template>

<style scoped>
.jog { display: block; cursor: ns-resize; border-radius: 50%; touch-action: none; flex: 0 0 auto; }
</style>
