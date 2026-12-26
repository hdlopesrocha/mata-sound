import type { HotCue, OverviewPeaks, WaveformPeaks } from '@/types'
import { HOT_CUE_LABELS } from '@/stores/defaults'

export interface WaveformDrawOptions {
  peaks: WaveformPeaks | null
  overview?: OverviewPeaks | null
  duration: number
  positionSec: number
  bpm: number
  firstBeat: number
  beatsPerBar: number
  zoom: number
  accent: string
  hotCues: Array<HotCue | null>
  cuePoint: number
  loop: { active: boolean; start: number; end: number; pendingIn: number | null; auto?: boolean }
  showGrid: boolean
  vinylTouched?: boolean
  emptyLabel?: string
}

const BASE_WINDOW_SEC = 14
const PAD_TOP = 18
const PAD_BOTTOM = 8

function clamp255(v: number): number {
  return v < 0 ? 0 : v > 255 ? 255 : v | 0
}

/** Blend multi-band peaks into an RGB waveform colour (low = orange/red, mid = green/yellow, high = cyan). */
function bandColour(low: number, mid: number, high: number, gain = 1): [number, number, number] {
  const l = (low / 255) * gain
  const m = (mid / 255) * gain
  const h = (high / 255) * gain
  const r = clamp255(255 * (l * 0.95 + m * 0.72 + h * 0.1))
  const g = clamp255(255 * (l * 0.32 + m * 0.85 + h * 0.62))
  const b = clamp255(255 * (l * 0.12 + m * 0.22 + h * 0.98))
  return [r, g, b]
}

interface PeakSample {
  low: number
  mid: number
  high: number
}

function aggregateColumns(
  peaks: WaveformPeaks,
  colStart: number,
  colEnd: number,
  out: PeakSample,
): boolean {
  const total = peaks.low.length
  const from = Math.max(0, Math.floor(colStart))
  const to = Math.min(total, Math.max(from + 1, Math.ceil(colEnd)))
  if (from >= total) {
    out.low = out.mid = out.high = 0
    return false
  }
  let l = 0
  let m = 0
  let h = 0
  for (let c = from; c < to; c++) {
    if (peaks.low[c] > l) l = peaks.low[c]
    if (peaks.mid[c] > m) m = peaks.mid[c]
    if (peaks.high[c] > h) h = peaks.high[c]
  }
  out.low = l
  out.mid = m
  out.high = h
  return true
}

/**
 * Draw the scrolling, beat-synchronised deck waveform from REAL multi-band peak
 * data. The playhead stays at the centre and the waveform scrolls using the
 * actual interpolated audio position (never CSS animation).
 */
export function drawWaveform(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  opts: WaveformDrawOptions,
): void {
  ctx.clearRect(0, 0, width, height)
  // Backdrop
  const bg = ctx.createLinearGradient(0, 0, 0, height)
  bg.addColorStop(0, 'rgba(6, 10, 18, 0.92)')
  bg.addColorStop(1, 'rgba(10, 16, 27, 0.96)')
  ctx.fillStyle = bg
  ctx.fillRect(0, 0, width, height)

  const peaks = opts.peaks
  if (!peaks || opts.duration <= 0) {
    ctx.fillStyle = 'rgba(140, 165, 200, 0.5)'
    ctx.font = '600 11px Inter, system-ui, sans-serif'
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.fillText(opts.emptyLabel ?? 'Load a track to view its real waveform', width / 2, height / 2)
    return
  }

  const visibleSec = BASE_WINDOW_SEC / Math.max(0.25, opts.zoom)
  const playheadX = width / 2
  const centerSec = opts.positionSec
  const winStart = centerSec - (playheadX / width) * visibleSec
  const pxPerSec = width / visibleSec
  const timeToX = (t: number) => (t - winStart) * pxPerSec
  const colRate = peaks.columnRate
  const midY = PAD_TOP + (height - PAD_TOP - PAD_BOTTOM) * 0.52
  const halfH = (height - PAD_TOP - PAD_BOTTOM) * 0.46

  // --- Beat grid (drawn behind the waveform)
  if (opts.showGrid && opts.bpm > 0) {
    const beatDur = 60 / opts.bpm
    const beatsPerBar = opts.beatsPerBar || 4
    const firstIdx = Math.floor((winStart - opts.firstBeat) / beatDur) - 1
    const lastIdx = Math.ceil((winStart + visibleSec - opts.firstBeat) / beatDur) + 1
    for (let b = firstIdx; b <= lastIdx; b++) {
      const t = opts.firstBeat + b * beatDur
      if (t < 0 || t > opts.duration) continue
      const x = timeToX(t)
      if (x < -2 || x > width + 2) continue
      const isBar = ((b % beatsPerBar) + beatsPerBar) % beatsPerBar === 0
      ctx.fillStyle = isBar ? 'rgba(170, 220, 255, 0.26)' : 'rgba(130, 170, 220, 0.11)'
      ctx.fillRect(x, PAD_TOP - (isBar ? 6 : 3), isBar ? 1.5 : 1, height - PAD_TOP + 2)
      // subdivisions when zoomed in
      if (opts.zoom >= 2) {
        for (let sub = 1; sub < 4; sub++) {
          const xs = timeToX(t + (beatDur * sub) / 4)
          ctx.fillStyle = 'rgba(120, 160, 210, 0.06)'
          ctx.fillRect(xs, midY - halfH, 1, halfH * 2)
        }
      }
    }
  }

  // --- Loop region / pending loop-in
  const loop = opts.loop
  if (loop.active && loop.end > loop.start) {
    const x0 = timeToX(loop.start)
    const x1 = timeToX(loop.end)
    if (x1 > 0 && x0 < width) {
      const g = ctx.createLinearGradient(x0, 0, x1, 0)
      g.addColorStop(0, 'rgba(255, 176, 32, 0.2)')
      g.addColorStop(1, 'rgba(255, 176, 32, 0.08)')
      ctx.fillStyle = g
      ctx.fillRect(Math.max(0, x0), PAD_TOP - 10, Math.min(width, x1) - Math.max(0, x0), height - PAD_TOP + 10)
      ctx.fillStyle = '#ffb020'
      ctx.fillRect(x0 - 1, PAD_TOP - 10, 2, height - PAD_TOP + 10)
      ctx.fillRect(x1 - 1, PAD_TOP - 10, 2, height - PAD_TOP + 10)
      ctx.font = '700 9px Inter, system-ui, sans-serif'
      ctx.textAlign = 'left'
      ctx.textBaseline = 'top'
      ctx.fillText(loop.auto ? 'AUTO LOOP' : 'LOOP', Math.max(4, Math.min(width - 60, x0 + 4)), PAD_TOP - 9)
    }
  }
  if (loop.pendingIn !== null) {
    // Pending manual IN: marker + label only (no shaded loop region until OUT is pressed).
    const x = timeToX(loop.pendingIn)
    ctx.fillStyle = 'rgba(255, 176, 32, 0.9)'
    ctx.fillRect(x - 1, PAD_TOP - 8, 2, height - PAD_TOP + 8)
    if (x >= -20 && x <= width + 20) {
      ctx.font = '700 9px Inter, system-ui, sans-serif'
      ctx.textAlign = 'left'
      ctx.textBaseline = 'top'
      ctx.fillText('IN', Math.max(4, Math.min(width - 16, x + 4)), PAD_TOP - 9)
    }
  }

  // --- Waveform (real peaks, aggregated per pixel column)
  const sample: PeakSample = { low: 0, mid: 0, high: 0 }
  const colsPerPx = (colRate / Math.max(1, pxPerSec))
  // Limit the number of drawn columns on very zoomed-out views by stepping pixels 1px (vectorised line)
  for (let x = 0; x < width; x++) {
    const t = winStart + x / pxPerSec
    if (t < 0 || t > opts.duration) continue
    const colStart = t * colRate
    const colEnd = colStart + Math.max(colsPerPx, 0.25)
    const ok = aggregateColumns(peaks, colStart, colEnd, sample)
    if (!ok) continue
    const amp = Math.max(sample.low, sample.mid, sample.high) / 255
    if (amp <= 0.004) continue
    const [r, g, b] = bandColour(sample.low, sample.mid, sample.high)
    const yTop = midY - amp * halfH
    const yBot = midY + amp * halfH
    const played = t < centerSec
    // Played part slightly tinted with the deck accent, upcoming part full colour.
    ctx.fillStyle = played ? `rgba(${r},${g},${b},0.78)` : `rgb(${r},${g},${b})`
    ctx.fillRect(x, yTop, 1.15, yBot - yTop)
    if (played) {
      ctx.fillStyle = 'rgba(255,255,255,0.07)'
      ctx.fillRect(x, yTop, 1.15, yBot - yTop)
    }
  }

  // centre line
  ctx.fillStyle = 'rgba(160, 200, 245, 0.12)'
  ctx.fillRect(0, midY - 0.5, width, 1)

  // --- Hot cue markers (A–H, each with its own colour)
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  for (let i = 0; i < opts.hotCues.length; i++) {
    const cue = opts.hotCues[i]
    if (!cue) continue
    const x = timeToX(cue.position)
    if (x < -14 || x > width + 14) continue
    ctx.fillStyle = cue.color
    ctx.fillRect(x - 0.85, PAD_TOP - 8, 1.7, height - PAD_TOP + 6)
    ctx.beginPath()
    ctx.roundRect(x - 8, 1, 16, 13, 3)
    ctx.fill()
    ctx.fillStyle = '#061018'
    ctx.font = '800 9px Inter, system-ui, sans-serif'
    ctx.fillText(HOT_CUE_LABELS[i] ?? String(i + 1), x, 8.5)
  }

  // --- Main cue point marker
  if (opts.cuePoint >= 0 && opts.cuePoint <= opts.duration) {
    const x = timeToX(opts.cuePoint)
    if (x >= -16 && x <= width + 16) {
      ctx.fillStyle = '#ffd34d'
      ctx.fillRect(x - 0.85, PAD_TOP - 4, 1.7, height - PAD_TOP + 4)
      ctx.beginPath()
      ctx.roundRect(x - 12, 1, 24, 13, 3)
      ctx.fill()
      ctx.beginPath()
      ctx.moveTo(x - 4, 14)
      ctx.lineTo(x + 4, 14)
      ctx.lineTo(x, PAD_TOP - 1)
      ctx.closePath()
      ctx.fill()
      ctx.fillStyle = '#1b1400'
      ctx.font = '800 8px Inter, system-ui, sans-serif'
      ctx.fillText('CUE', x, 8)
    }
  }

  // --- Playhead
  const glow = ctx.createLinearGradient(playheadX - 8, 0, playheadX + 8, 0)
  glow.addColorStop(0, 'rgba(255,255,255,0)')
  glow.addColorStop(0.5, opts.vinylTouched ? 'rgba(255, 176, 32, 0.35)' : 'rgba(255,255,255,0.22)')
  glow.addColorStop(1, 'rgba(255,255,255,0)')
  ctx.fillStyle = glow
  ctx.fillRect(playheadX - 8, 0, 16, height)
  ctx.fillStyle = opts.vinylTouched ? '#ffb020' : '#ffffff'
  ctx.fillRect(playheadX - 1, 0, 2, height)
  ctx.beginPath()
  ctx.moveTo(playheadX - 6, 0)
  ctx.lineTo(playheadX + 6, 0)
  ctx.lineTo(playheadX, 8)
  ctx.closePath()
  ctx.fill()

  // Track edges (before start / after end shading)
  const startX = timeToX(0)
  if (startX > 0) {
    ctx.fillStyle = 'rgba(4, 7, 12, 0.55)'
    ctx.fillRect(0, 0, Math.min(width, startX), height)
  }
  const endX = timeToX(opts.duration)
  if (endX < width) {
    ctx.fillStyle = 'rgba(4, 7, 12, 0.55)'
    ctx.fillRect(Math.max(0, endX), 0, width - Math.max(0, endX), height)
  }
  void opts.accent
}

export interface OverviewDrawOptions {
  overview: OverviewPeaks | null
  duration: number
  positionSec: number
  visibleSec: number
  accent: string
  hotCues: Array<HotCue | null>
  loop: { active: boolean; start: number; end: number; pendingIn: number | null; auto?: boolean }
  cuePoint: number
}

/** Full-track overview strip with the visible viewport window, playhead and markers. */
export function drawOverview(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  opts: OverviewDrawOptions,
): void {
  ctx.clearRect(0, 0, width, height)
  ctx.fillStyle = 'rgba(5, 9, 16, 0.9)'
  ctx.fillRect(0, 0, width, height)
  const ov = opts.overview
  if (!ov || opts.duration <= 0 || ov.low.length === 0) {
    return
  }
  const midY = height * 0.56
  const half = height * 0.42
  const cols = ov.low.length
  const pxPerCol = cols / width
  const sample: PeakSample = { low: 0, mid: 0, high: 0 }
  const colOf = (t: number) => (t / opts.duration) * cols
  // Waveform
  for (let x = 0; x < width; x++) {
    const c0 = x * pxPerCol
    const c1 = c0 + Math.max(pxPerCol, 0.5)
    const a = Math.max(0, Math.floor(c0))
    const b = Math.min(cols, Math.max(a + 1, Math.ceil(c1)))
    let l = 0
    let m = 0
    let h = 0
    for (let c = a; c < b; c++) {
      if (ov.low[c] > l) l = ov.low[c]
      if (ov.mid[c] > m) m = ov.mid[c]
      if (ov.high[c] > h) h = ov.high[c]
    }
    sample.low = l
    sample.mid = m
    sample.high = h
    const amp = Math.max(l, m, h) / 255
    if (amp <= 0.01) continue
    const [cr, cg, cb] = bandColour(l, m, h, 0.95)
    const t = (x / width) * opts.duration
    ctx.fillStyle = t <= opts.positionSec ? `rgba(${cr},${cg},${cb},0.55)` : `rgb(${cr},${cg},${cb})`
    ctx.fillRect(x, midY - amp * half, 1.1, amp * half * 2)
  }
  // Viewport window
  const viewW = Math.min(1, opts.visibleSec / opts.duration) * width
  const viewCenter = (opts.positionSec / opts.duration) * width
  const vx0 = Math.max(0, Math.min(width - viewW, viewCenter - viewW / 2))
  ctx.strokeStyle = 'rgba(255,255,255,0.45)'
  ctx.lineWidth = 1
  ctx.strokeRect(vx0 + 0.5, 0.5, Math.max(2, viewW - 1), height - 1)
  ctx.fillStyle = 'rgba(255,255,255,0.05)'
  ctx.fillRect(vx0, 0, viewW, height)
  // Loop
  if (opts.loop.active && opts.loop.end > opts.loop.start) {
    const x0 = (opts.loop.start / opts.duration) * width
    const x1 = (opts.loop.end / opts.duration) * width
    ctx.fillStyle = 'rgba(255,176,32,0.25)'
    ctx.fillRect(x0, 0, Math.max(1.5, x1 - x0), height)
    ctx.fillStyle = '#ffb020'
    ctx.fillRect(x0, 0, 1.5, height)
    ctx.fillRect(x1 - 1.5, 0, 1.5, height)
  } else if (opts.loop.pendingIn !== null) {
    // Pending manual IN point (not yet an active loop).
    const x = (opts.loop.pendingIn / opts.duration) * width
    ctx.fillStyle = '#ffb020'
    ctx.fillRect(x - 1, 0, 2, height)
    ctx.fillStyle = 'rgba(255, 176, 32, 0.35)'
    ctx.fillRect(x - 3, 0, 6, 3)
  }
  // Hot cues (all eight markers visible on the overview strip)
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  for (let i = 0; i < opts.hotCues.length; i++) {
    const cue = opts.hotCues[i]
    if (!cue) continue
    const x = (cue.position / opts.duration) * width
    ctx.fillStyle = cue.color
    ctx.fillRect(x - 1, 0, 2, 6)
    ctx.fillRect(x - 0.5, 6, 1, height - 6)
    if (x > 5 && x < width - 5) {
      ctx.beginPath()
      ctx.roundRect(x - 5, 1, 10, 10, 2)
      ctx.fill()
      ctx.fillStyle = '#061018'
      ctx.font = '800 7.5px Inter, system-ui, sans-serif'
      ctx.fillText(HOT_CUE_LABELS[i] ?? String(i + 1), x, 6)
    }
  }
  // Cue point
  if (opts.cuePoint > 0) {
    const x = (opts.cuePoint / opts.duration) * width
    ctx.fillStyle = '#ffd34d'
    ctx.fillRect(x - 0.75, 0, 1.5, height)
  }
  // Playhead
  const px = (opts.positionSec / opts.duration) * width
  ctx.fillStyle = '#ffffff'
  ctx.fillRect(px - 1, 0, 2, height)
  void opts.accent
  void colOf
  void sample
}

export const WAVEFORM_BASE_WINDOW_SEC = BASE_WINDOW_SEC
