<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from 'vue'
import { getAudioEngine } from '@/audio/engine/audio-engine'
import type { MeterLevels } from '@/types'

/**
 * Canvas VU meter: polls the audio engine's plain meter snapshot in its own
 * requestAnimationFrame loop (never through Vue reactivity).
 */
const props = withDefaults(
  defineProps<{
    kind: 'ch0' | 'ch1' | 'ch2' | 'ch3' | 'master' | 'headphones' | 'booth'
    width?: number
    height?: number
    segments?: number
    showPeak?: boolean
  }>(),
  { width: 14, height: 110, segments: 18, showPeak: true },
)

const canvasRef = ref<HTMLCanvasElement | null>(null)
let raf = 0
let disposed = false

const selectMeter = (): MeterLevels | null => {
  const eng = getAudioEngine()
  if (!eng.initialized) return null
  const m = eng.meters
  switch (props.kind) {
    case 'ch0': return m.channels[0] ?? null
    case 'ch1': return m.channels[1] ?? null
    case 'ch2': return m.channels[2] ?? null
    case 'ch3': return m.channels[3] ?? null
    case 'master': return m.master
    case 'headphones': return m.headphones
    case 'booth': return m.booth
  }
}

const ampToSeg = (amp: number, segs: number): number => {
  if (amp <= 0.0005) return 0
  // -54 dB .. +3 dB mapped across the segment ladder
  const db = 20 * Math.log10(amp)
  const n = ((db + 54) / 57) * segs
  return Math.max(0, Math.min(segs, Math.round(n)))
}

const draw = () => {
  if (disposed) return
  raf = requestAnimationFrame(draw)
  const canvas = canvasRef.value
  if (!canvas) return
  const dpr = Math.min(2, window.devicePixelRatio || 1)
  const w = props.width
  const h = props.height
  if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
    canvas.width = Math.round(w * dpr)
    canvas.height = Math.round(h * dpr)
  }
  const ctx = canvas.getContext('2d')
  if (!ctx) return
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
  ctx.clearRect(0, 0, w, h)
  const meter = selectMeter()
  const segs = props.segments
  const gap = 2
  const segH = (h - gap * (segs - 1)) / segs
  const peakSeg = meter ? ampToSeg(meter.peak, segs) : 0
  const rmsSeg = meter ? ampToSeg(meter.rms * 1.6, segs) : 0
  const holdSeg = meter ? ampToSeg(meter.hold ?? 0, segs) : 0
  const clip = !!meter?.clip
  for (let i = 0; i < segs; i++) {
    const y = h - (i + 1) * segH - i * gap
    const t = i / (segs - 1)
    // colour ramp: green → yellow → orange → red
    const lit = i < peakSeg
    let color: string
    if (t > 0.9) color = lit ? '#ff4d5a' : 'rgba(255,77,90,0.16)'
    else if (t > 0.74) color = lit ? '#ffb020' : 'rgba(255,176,32,0.13)'
    else if (t > 0.5) color = lit ? '#c8e84a' : 'rgba(200,232,74,0.1)'
    else color = lit ? '#39e58c' : 'rgba(57,229,140,0.1)'
    ctx.fillStyle = color
    if (lit && i >= segs - 3) ctx.fillStyle = '#ff5a66'
    ctx.globalAlpha = lit ? 1 : 1
    const xPad = 1
    ctx.beginPath()
    ctx.roundRect(xPad, y, w - xPad * 2, segH, 1.5)
    ctx.fill()
    if (lit && i < rmsSeg) {
      ctx.fillStyle = 'rgba(255,255,255,0.22)'
      ctx.fill()
    }
  }
  if (props.showPeak && meter && holdSeg > 0) {
    const y = h - holdSeg * (segH + gap) + 0.5
    ctx.fillStyle = clip ? '#ff4d5a' : '#eaf6ff'
    ctx.fillRect(0, Math.max(0, Math.min(h - 2, y)), w, 2)
  }
  if (clip) {
    ctx.fillStyle = 'rgba(255,77,90,0.25)'
    ctx.fillRect(0, 0, w, h)
  }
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
  <canvas ref="canvasRef" class="meter" :style="{ width: `${width}px`, height: `${height}px` }" />
</template>

<style scoped>
.meter { display: block; border-radius: 4px; background: rgba(3, 6, 11, 0.75); border: 1px solid var(--line); }
</style>
