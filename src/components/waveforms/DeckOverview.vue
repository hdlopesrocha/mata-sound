<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from 'vue'
import type { DeckId } from '@/types'
import { getAudioEngine } from '@/audio/engine/audio-engine'
import { getDj } from '@/app/dj'
import { clamp } from '@/utils/audio-math'
import { drawOverview, WAVEFORM_BASE_WINDOW_SEC } from './WaveformRenderer'

/** Full-track overview strip with viewport window and playhead. */
const props = defineProps<{ deckId: DeckId }>()

const wrapRef = ref<HTMLDivElement | null>(null)
const canvasRef = ref<HTMLCanvasElement | null>(null)
let raf = 0
let disposed = false
let width = 320
let height = 26
let dpr = 1
let ro: ResizeObserver | null = null

const resize = () => {
  const wrap = wrapRef.value
  const canvas = canvasRef.value
  if (!wrap || !canvas) return
  width = Math.max(40, wrap.clientWidth)
  height = Math.max(18, wrap.clientHeight)
  dpr = Math.min(2, window.devicePixelRatio || 1)
  canvas.width = Math.round(width * dpr)
  canvas.height = Math.round(height * dpr)
  canvas.style.width = `${width}px`
  canvas.style.height = `${height}px`
}

const render = () => {
  if (disposed) return
  raf = requestAnimationFrame(render)
  const canvas = canvasRef.value
  if (!canvas) return
  const ctx = canvas.getContext('2d')
  if (!ctx) return
  const dj = getDj()
  const deck = dj.deck(props.deckId)
  const tel = getAudioEngine().telemetry[props.deckId]
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
  drawOverview(ctx, width, height, {
    overview: deck.analysis?.overview ?? null,
    duration: deck.duration,
    positionSec: tel?.loaded ? getAudioEngine().decks[props.deckId].currentPositionSec() : 0,
    visibleSec: WAVEFORM_BASE_WINDOW_SEC / dj.systemStore.settings.waveformZoom,
    accent: `var(--deck-${'abcd'[props.deckId]})`,
    hotCues: deck.hotCues,
    loop: { active: deck.loop.active, start: deck.loop.start, end: deck.loop.end, pendingIn: deck.loop.pendingIn, auto: deck.loop.auto },
    cuePoint: deck.cuePoint,
  })
}

const onClick = (e: PointerEvent) => {
  const dj = getDj()
  const deck = dj.deck(props.deckId)
  const canvas = canvasRef.value
  if (!deck.loaded || !canvas) return
  const rect = canvas.getBoundingClientRect()
  const t = clamp(((e.clientX - rect.left) / rect.width) * deck.duration, 0, Math.max(0, deck.duration - 0.01))
  dj.seekDeck(props.deckId, t)
}

onMounted(() => {
  resize()
  if (wrapRef.value && typeof ResizeObserver !== 'undefined') {
    ro = new ResizeObserver(() => resize())
    ro.observe(wrapRef.value)
  }
  raf = requestAnimationFrame(render)
})
onBeforeUnmount(() => {
  disposed = true
  cancelAnimationFrame(raf)
  ro?.disconnect()
})
</script>

<template>
  <div ref="wrapRef" class="ov-wrap" data-tip="Track overview — click to jump">
    <canvas ref="canvasRef" class="ov-canvas" @pointerdown="onClick" />
  </div>
</template>

<style scoped>
.ov-wrap { height: 24px; flex: 1 1 auto; min-width: 0; border-radius: 6px; overflow: hidden; border: 1px solid var(--line); background: #05090f; }
.ov-canvas { display: block; cursor: pointer; }
</style>
