<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, watch } from 'vue'
import type { DeckId } from '@/types'
import { getAudioEngine } from '@/audio/engine/audio-engine'
import { getDj } from '@/app/dj'
import { clamp } from '@/utils/audio-math'
import { drawWaveform, WAVEFORM_BASE_WINDOW_SEC } from './WaveformRenderer'

/** Scrolling real-time deck waveform. Draws in its own rAF loop from engine telemetry. */
const props = defineProps<{ deckId: DeckId }>()

const wrapRef = ref<HTMLDivElement | null>(null)
const canvasRef = ref<HTMLCanvasElement | null>(null)
let raf = 0
let disposed = false
let width = 320
let height = 96
let dpr = 1
let ro: ResizeObserver | null = null

const resize = () => {
  const wrap = wrapRef.value
  const canvas = canvasRef.value
  if (!wrap || !canvas) return
  width = Math.max(40, wrap.clientWidth)
  height = Math.max(40, wrap.clientHeight)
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
  const analysis = deck.analysis
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
  drawWaveform(ctx, width, height, {
    peaks: analysis?.waveform ?? null,
    duration: deck.duration,
    positionSec: tel?.loaded ? getAudioEngine().decks[props.deckId].currentPositionSec() : 0,
    bpm: deck.bpm,
    firstBeat: deck.grid?.firstBeat ?? 0,
    beatsPerBar: deck.grid?.beatsPerBar ?? 4,
    zoom: dj.systemStore.settings.waveformZoom,
    accent: `var(--deck-${'abcd'[props.deckId]})`,
    hotCues: deck.hotCues,
    cuePoint: deck.cuePoint,
    loop: {
      active: deck.loop.active,
      start: deck.loop.start,
      end: deck.loop.end,
      pendingIn: deck.loop.pendingIn,
      auto: deck.loop.auto,
    },
    showGrid: dj.systemStore.settings.showBeatGrid,
    vinylTouched: !!tel?.scratchActive,
    emptyLabel: deck.loading ? 'Decoding audio…' : 'Load a track from the library to see its real waveform',
  })
}

const onPointerDown = (e: PointerEvent) => {
  const dj = getDj()
  const deck = dj.deck(props.deckId)
  const canvas = canvasRef.value
  if (!deck.loaded || !canvas) return
  const rect = canvas.getBoundingClientRect()
  const zoom = dj.systemStore.settings.waveformZoom
  const visibleSec = WAVEFORM_BASE_WINDOW_SEC / zoom
  const pos = getAudioEngine().decks[props.deckId].currentPositionSec()
  const offsetSec = ((e.clientX - rect.left - rect.width / 2) / rect.width) * visibleSec
  const target = clamp(pos + offsetSec, 0, Math.max(0, deck.duration - 0.01))
  dj.seekDeck(props.deckId, target)
}

const onWheel = (e: WheelEvent) => {
  e.preventDefault()
  const s = getDj().systemStore.settings
  s.waveformZoom = clamp(s.waveformZoom + (e.deltaY < 0 ? 0.15 : -0.15), 0.5, 4)
}

watch(() => props.deckId, () => resize())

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
  <div ref="wrapRef" class="wave-wrap" data-tip="Click to seek · scroll to zoom · scroll-wheel on the waveform" data-tip-pos="bottom">
    <canvas ref="canvasRef" class="wave-canvas" @pointerdown="onPointerDown" @wheel.prevent="onWheel" />
  </div>
</template>

<style scoped>
.wave-wrap { position: relative; flex: 1 1 auto; min-height: 56px; border-radius: 8px; overflow: hidden; border: 1px solid var(--line); background: #05090f; }
.wave-canvas { display: block; cursor: crosshair; }
</style>
