<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import type { DeckId } from '@/types'
import { DECK_COLORS, DECK_LABELS } from '@/types'
import { getDj } from '@/app/dj'
import Knob from '@/components/common/Knob.vue'

const dj = getDj()
const store = dj.grooveStore
const target = computed(() => store.targetDeck)
const gs = computed(() => store.decks[target.value])
const targetDeck = computed(() => dj.deckStore.decks[target.value])

const gainDisplay = computed(() => `${Math.round((gs.value.drumGainKnob / 0.5) * 100)}%`)

function selectTarget(deck: DeckId): void {
  dj.setFocusedDeck(deck)
}

const ROLL_BEATS = [1 / 8, 1 / 4, 1 / 2, 1]
const ROLL_LABELS = ['1/8', '1/4', '1/2', '1']

/* ------------------------------------------------------------ DRUM SWAP slots */
const slotLabel = (i: number): string => {
  const id = gs.value.drumSlotLoopIds[i]
  const loop = store.loopById(id)
  return loop ? loop.name : 'EMPTY SLOT'
}
const assignSlot = (i: number, e: Event) => {
  const value = (e.target as HTMLSelectElement).value
  dj.assignGrooveDrumSlot(target.value, i, value || null)
}
const pressSwap = (i: number) => {
  if (!gs.value.drumSlotLoopIds[i]) {
    dj.toggleGrooveDrumSwap(target.value, i)
    return
  }
  dj.grooveDrumSwap(target.value, i)
}

/* ------------------------------------------------------------ CAPTURE */
const captureStatusText = computed(() => {
  const g = gs.value
  if (g.captureStatus === 'error') return g.captureError || 'CAPTURE FAILED'
  if (g.captureStatus === 'capturing') return 'CAPTURING DRUMS…'
  if (g.captureStatus === 'success') return `CAPTURED ${g.captureBars} BAR${g.captureBars > 1 ? 'S' : ''} · STORED`
  if (g.captureActive) return 'LOOPING CAPTURED DRUMS'
  return 'PRESS CAPTURE TO EXTRACT DRUMS'
})
const onCapture = () => dj.grooveCapture(target.value)
const onCaptureLength = () => dj.grooveCaptureLength(target.value)
const setCaptureTarget = (e: Event) => {
  const v = (e.target as HTMLSelectElement).value
  dj.setGrooveCaptureTargetSlot(target.value, v === 'auto' ? null : Number(v))
}

/* ------------------------------------------------------------ DRUM ROLL (4 momentary sections) */
const activeRoll = ref(-1)
let rollPointerId: number | null = null
let rollMouseDown = false

const startRoll = (i: number, e: PointerEvent) => {
  if (e.button !== 0) return
  if (activeRoll.value >= 0) return
  const el = e.currentTarget as HTMLElement | null
  if (el && typeof el.setPointerCapture === 'function') {
    try { el.setPointerCapture(e.pointerId) } catch { /* ignore */ }
  }
  activeRoll.value = i
  rollPointerId = typeof e.pointerId === 'number' ? e.pointerId : 0
  dj.grooveDrumRoll(target.value, i, true)
}
const stopRoll = () => {
  if (activeRoll.value < 0) return
  dj.grooveDrumRoll(target.value, activeRoll.value, false)
  activeRoll.value = -1
  rollPointerId = null
  rollMouseDown = false
}
const onRollPointerUp = (e: PointerEvent) => {
  if (rollPointerId === null) return
  const id = typeof e.pointerId === 'number' ? e.pointerId : 0
  if (id !== rollPointerId) return
  stopRoll()
}
const onRollCancel = () => stopRoll()
const onRollMouseDown = (i: number, e: MouseEvent) => {
  if (e.button !== 0 || activeRoll.value >= 0) return
  rollMouseDown = true
  activeRoll.value = i
  dj.grooveDrumRoll(target.value, i, true)
}
const onRollMouseUp = () => {
  if (rollMouseDown || activeRoll.value >= 0) stopRoll()
}
const onRollKeyDown = (i: number, e: KeyboardEvent) => {
  if (e.key !== 'Enter' && e.key !== ' ' && e.key !== 'Spacebar') return
  e.preventDefault()
  if (e.repeat || activeRoll.value >= 0) return
  activeRoll.value = i
  dj.grooveDrumRoll(target.value, i, true)
}
const onRollKeyUp = (e: KeyboardEvent) => {
  if (e.key !== 'Enter' && e.key !== ' ' && e.key !== 'Spacebar') return
  e.preventDefault()
  if (activeRoll.value >= 0) stopRoll()
}
const onWindowPointerUp = (e: PointerEvent) => {
  if (rollPointerId === null) return
  const id = typeof e.pointerId === 'number' ? e.pointerId : 0
  if (id === rollPointerId) stopRoll()
}
const onWindowMouseUp = () => {
  if (rollMouseDown) stopRoll()
}
const onWindowBlur = () => {
  stopRoll()
  stopRelease()
}

/* ------------------------------------------------------------ DRUM RELEASE + LOCK */
const releaseActive = computed(() => gs.value.drumRelease !== 0)
const releaseLocked = computed(() => gs.value.drumReleaseLock)
const releaseMode = computed(() => gs.value.drumReleaseMode)
let releasePointerId: number | null = null
let releaseHeld = false
let releaseMouseDown = false
let lastReleasePointerAt = -1e9
const nowMs = () => (typeof performance !== 'undefined' ? performance.now() : Date.now())

const startRelease = (e: PointerEvent) => {
  if (e.button !== 0) return
  lastReleasePointerAt = nowMs()
  if (releaseLocked.value) {
    // While latched, pressing DRUM RELEASE toggles the locked effect off.
    if (releaseActive.value) dj.setGrooveReleaseLock(target.value, false)
    else dj.setGrooveReleaseLock(target.value, true)
    return
  }
  const el = e.currentTarget as HTMLElement | null
  if (el && typeof el.setPointerCapture === 'function') {
    try { el.setPointerCapture(e.pointerId) } catch { /* ignore */ }
  }
  releaseHeld = true
  releasePointerId = typeof e.pointerId === 'number' ? e.pointerId : 0
  dj.grooveDrumRelease(target.value, releaseMode.value, true)
}
const stopRelease = () => {
  if (!releaseHeld) return
  releaseHeld = false
  releasePointerId = null
  releaseMouseDown = false
  if (!releaseLocked.value) dj.grooveDrumRelease(target.value, releaseMode.value, false)
}
const onReleasePointerUp = (e: PointerEvent) => {
  if (releasePointerId === null) return
  const id = typeof e.pointerId === 'number' ? e.pointerId : 0
  if (id !== releasePointerId) return
  stopRelease()
}
const onReleaseMouseDown = (e: MouseEvent) => {
  if (e.button !== 0 || releaseHeld || releasePointerId !== null) return
  if (nowMs() - lastReleasePointerAt < 120) return
  lastReleasePointerAt = nowMs()
  if (releaseLocked.value) {
    if (releaseActive.value) dj.setGrooveReleaseLock(target.value, false)
    else dj.setGrooveReleaseLock(target.value, true)
    return
  }
  releaseMouseDown = true
  releaseHeld = true
  dj.grooveDrumRelease(target.value, releaseMode.value, true)
}
const onReleaseMouseUp = () => {
  if (!releaseMouseDown) return
  lastReleasePointerAt = nowMs()
  stopRelease()
}
const onReleaseClick = () => {
  if (nowMs() - lastReleasePointerAt < 500) return
  if (releaseActive.value) {
    if (releaseLocked.value) dj.setGrooveReleaseLock(target.value, false)
    else dj.grooveDrumRelease(target.value, releaseMode.value, false)
  } else {
    dj.grooveDrumRelease(target.value, releaseMode.value, true)
  }
}
let releaseKeyHeld = false
const onReleaseKeyDown = (e: KeyboardEvent) => {
  if (e.key !== 'Enter' && e.key !== ' ' && e.key !== 'Spacebar') return
  e.preventDefault()
  if (e.repeat) return
  lastReleasePointerAt = nowMs()
  if (releaseLocked.value) {
    if (releaseActive.value) dj.setGrooveReleaseLock(target.value, false)
    else dj.setGrooveReleaseLock(target.value, true)
    return
  }
  releaseKeyHeld = true
  dj.grooveDrumRelease(target.value, releaseMode.value, true)
}
const onReleaseKeyUp = (e: KeyboardEvent) => {
  if (e.key !== 'Enter' && e.key !== ' ' && e.key !== 'Spacebar') return
  e.preventDefault()
  if (!releaseKeyHeld) return
  releaseKeyHeld = false
  lastReleasePointerAt = nowMs()
  if (!releaseLocked.value) dj.grooveDrumRelease(target.value, releaseMode.value, false)
}
const toggleLock = () => dj.setGrooveReleaseLock(target.value, !releaseLocked.value)
const toggleReleaseMode = () => dj.setGrooveReleaseMode(target.value, releaseMode.value === 1 ? 2 : 1)

onMounted(() => {
  window.addEventListener('pointerup', onWindowPointerUp)
  window.addEventListener('pointercancel', onWindowPointerUp)
  window.addEventListener('mouseup', onWindowMouseUp)
  window.addEventListener('blur', onWindowBlur)
})
onBeforeUnmount(() => {
  window.removeEventListener('pointerup', onWindowPointerUp)
  window.removeEventListener('pointercancel', onWindowPointerUp)
  window.removeEventListener('mouseup', onWindowMouseUp)
  window.removeEventListener('blur', onWindowBlur)
  stopRoll()
  stopRelease()
})

const targetLoaded = computed(() => targetDeck.value.loaded)
const capturedCount = computed(() => store.capturedLoops.length)
</script>

<template>
  <section class="groove-top panel" data-grv6-groove>
    <header class="sec-head">
      <div class="sec-title">
        <span class="sec-led" :class="{ on: targetLoaded }" />
        <span class="upper">GROOVE CIRCUIT</span>
        <span class="sec-sub">DRUM LOOP REPLACEMENT · SPECTRAL DSP (HEURISTIC, NOT AI STEMS)</span>
      </div>
      <div class="deck-tabs">
        <button
          v-for="d in ([0, 1, 2, 3] as DeckId[])"
          :key="d"
          class="deck-tab"
          :class="{ on: target === d }"
          :style="{ '--tab-color': DECK_COLORS[d] }"
          :data-groove-deck="d"
          :data-tip="`Groove Circuit target deck ${DECK_LABELS[d]}${dj.deck(d).playing ? ' (playing)' : ''}`"
          @click="selectTarget(d)"
        >
          {{ DECK_LABELS[d] }}
        </button>
      </div>
      <span class="target-name ellipsis" :title="targetDeck.title">
        {{ targetLoaded ? targetDeck.title : 'NO TRACK' }}
      </span>
      <span class="captured-chip" :class="{ on: capturedCount > 0 }" data-captured-count :data-tip="`${capturedCount} captured drum loop${capturedCount === 1 ? '' : 's'} in the reusable bank — saved to this browser (max 12) and restored after reload`">
        LOOPS {{ capturedCount }}
      </span>
      <button
        v-if="capturedCount > 0"
        class="mini danger"
        data-groove-clear-loops
        data-tip="Remove all captured loops from the bank and saved storage, and detach them from DRUM SWAP slots on every deck"
        @click="dj.clearGrooveCapturedLoops()"
      >
        CLEAR
      </button>
    </header>

    <div class="groove-body">
      <!-- GAIN -->
      <div class="g-cell gain-cell" data-groove-gain-cell>
        <div class="cell-label">GAIN</div>
        <Knob
          :model-value="gs.drumGainKnob"
          :min="0"
          :max="1"
          :default-value="0.5"
          label=""
          :size="46"
          color="#ffb020"
          :display="gainDisplay"
          :tooltip="`Groove Circuit drum/loop GAIN — centre = 100% (unity), fully left = 0%, fully right = 200%. Affects the Groove Circuit drum path only, never deck or master volume.`"
          data-groove-gain
          @update:model-value="(v) => dj.setGrooveGainKnob(target, v)"
        />
        <div class="cell-sub">DRUM LEVEL</div>
      </div>

      <!-- DRUM SWAP 1..4 -->
      <div class="swap-cells">
        <div
          v-for="i in 4"
          :key="i"
          class="swap-cell"
          :class="{ active: gs.activeDrumSlot === i - 1, assigned: !!gs.drumSlotLoopIds[i - 1] }"
          :data-swap-slot="i - 1"
          :data-swap-assigned="gs.drumSlotLoopIds[i - 1] ? 'true' : 'false'"
          :data-swap-active="gs.activeDrumSlot === i - 1 ? 'true' : 'false'"
        >
          <button
            class="hw-btn swap-btn"
            :class="{ on: gs.activeDrumSlot === i - 1, blink: gs.activeDrumSlot === i - 1, empty: !gs.drumSlotLoopIds[i - 1] }"
            :disabled="!gs.drumSlotLoopIds[i - 1]"
            :aria-pressed="gs.activeDrumSlot === i - 1"
            :data-drum-swap="i - 1"
            :data-swap-active="gs.activeDrumSlot === i - 1 ? 'true' : 'false'"
            :data-tip="gs.drumSlotLoopIds[i - 1] ? `DRUM SWAP ${i} — replace the track's percussion with the assigned captured loop (beat/BPM synced). Click again for original drums.` : `DRUM SWAP ${i} — no loop assigned. Capture drums with CAPTURE, then assign a loop in the select below.`"
            @click="pressSwap(i - 1)"
          >
            <span class="led" :class="{ on: gs.activeDrumSlot === i - 1 }" />
            <span>DRUM SWAP {{ i }}</span>
          </button>
          <select
            class="slot-select"
            :value="gs.drumSlotLoopIds[i - 1] ?? ''"
            :data-slot-assign="i - 1"
            :data-tip="`Assign a captured drum loop to DRUM SWAP ${i}`"
            @change="assignSlot(i - 1, $event)"
          >
            <option value="">— empty —</option>
            <option v-for="l in store.capturedLoops" :key="l.id" :value="l.id">{{ l.name }}</option>
          </select>
          <span class="slot-name ellipsis" :title="slotLabel(i - 1)">{{ slotLabel(i - 1) }}</span>
        </div>
      </div>

      <!-- CAPTURE -->
      <div class="cap-cell" :class="{ active: gs.captureActive, error: gs.captureStatus === 'error', success: gs.captureStatus === 'success' }">
        <div class="cell-label">CAPTURE DRUMS</div>
        <button
          class="hw-btn cap-btn"
          :class="{ on: gs.captureActive, blink: gs.captureActive }"
          :disabled="!targetLoaded"
          :aria-pressed="gs.captureActive"
          data-groove-capture
          :data-capture-active="gs.captureActive ? 'true' : 'false'"
          :data-capture-status="gs.captureStatus"
          data-tip="CAPTURE — extract the last bars of the drums/percussion layer (aligned to the bar grid) into a reusable captured loop and loop it in place. Press again to stop the preview loop."
          @click="onCapture"
        >
          <span class="led" :class="{ on: gs.captureActive || gs.captureStatus === 'success' }" />
          <span>{{ gs.captureActive ? 'STOP CAPTURE' : 'CAPTURE' }}</span>
        </button>
        <div class="cap-row">
          <button class="mini" data-groove-capture-length data-tip="Capture length in bars (cycles 1 → 2 → 4 → 8)" @click="onCaptureLength">
            {{ gs.captureBars }} BAR{{ gs.captureBars > 1 ? 'S' : '' }}
          </button>
          <select class="slot-select" :value="gs.captureTargetSlot === null ? 'auto' : String(gs.captureTargetSlot)" data-groove-capture-target data-tip="Where a newly captured loop is automatically assigned" @change="setCaptureTarget">
            <option value="auto">AUTO SLOT</option>
            <option value="0">→ SWAP 1</option>
            <option value="1">→ SWAP 2</option>
            <option value="2">→ SWAP 3</option>
            <option value="3">→ SWAP 4</option>
          </select>
        </div>
        <div class="cap-status ellipsis" :class="gs.captureStatus" data-capture-message :title="`${captureStatusText} — captured loops are saved to this browser and restored with their DRUM SWAP slots after reload`">{{ captureStatusText }}</div>
      </div>

      <!-- DRUM ROLL 1..4 -->
      <div class="roll-cell">
        <div class="cell-label">DRUM ROLL</div>
        <div class="roll-grid">
          <button
            v-for="(beats, i) in ROLL_BEATS"
            :key="i"
            class="hw-btn roll-btn"
            :class="{ on: activeRoll === i || Math.abs(gs.drumRollBeats - beats) < 1e-6, blink: activeRoll === i || Math.abs(gs.drumRollBeats - beats) < 1e-6 }"
            :aria-pressed="activeRoll === i"
            :data-drum-roll="i"
            :data-roll-beats="beats"
            :data-tip="`DRUM ROLL ${i + 1} — hold to repeat the Groove Circuit drums at ${ROLL_LABELS[i]} beat, synced to the deck BPM; release returns smoothly to live drums`"
            @pointerdown="startRoll(i, $event)"
            @pointerup="onRollPointerUp"
            @pointercancel="onRollCancel"
            @lostpointercapture="onRollCancel"
            @mousedown="onRollMouseDown(i, $event)"
            @mouseup="onRollMouseUp"
            @keydown="onRollKeyDown(i, $event)"
            @keyup="onRollKeyUp"
            @contextmenu.prevent
          >
            <span class="led" :class="{ on: activeRoll === i || Math.abs(gs.drumRollBeats - beats) < 1e-6 }" />
            <span>{{ ROLL_LABELS[i] }}</span>
          </button>
        </div>
        <div class="cell-sub">HOLD · {{ targetDeck.bpm ? targetDeck.bpm.toFixed(1) + ' BPM' : '— BPM' }}</div>
      </div>

      <!-- DRUM RELEASE + LOCK -->
      <div class="release-cell" :class="{ active: releaseActive, locked: releaseLocked }">
        <div class="cell-label">DRUM RELEASE</div>
        <div class="release-row">
          <button
            class="hw-btn release-btn"
            :class="{ on: releaseActive, blink: releaseActive && !releaseLocked, locked: releaseLocked }"
            :aria-pressed="releaseActive"
            data-groove-release
            :data-release-active="releaseActive ? 'true' : 'false'"
            :data-release-locked="releaseLocked ? 'true' : 'false'"
            data-tip="DRUM RELEASE — hold for a smooth echo/reverb release on the Groove Circuit drums only. Hold ≥ 650 ms (hardware too) to latch DRUM RELEASE LOCK; press again while locked to unlock."
            @pointerdown="startRelease"
            @pointerup="onReleasePointerUp"
            @pointercancel="stopRelease"
            @lostpointercapture="stopRelease"
            @mousedown="onReleaseMouseDown"
            @mouseup="onReleaseMouseUp"
            @click="onReleaseClick"
            @keydown="onReleaseKeyDown"
            @keyup="onReleaseKeyUp"
          >
            <span class="led" :class="{ on: releaseActive }" />
            <span>RELEASE</span>
          </button>
          <button
            class="hw-btn lock-btn"
            :class="{ locked: releaseLocked, on: releaseLocked }"
            :aria-pressed="releaseLocked"
            data-groove-release-lock
            :data-lock-active="releaseLocked ? 'true' : 'false'"
            data-tip="LOCK — latch DRUM RELEASE on (distinct locked LED) so it stays active after release; press again to unlock and return smoothly to normal drums. Keyboard: Shift+L; hardware: hold DRUM RELEASE ≥ 650 ms."
            @click="toggleLock"
          >
            <span class="lock-led" :class="{ on: releaseLocked, blink: releaseLocked && releaseActive }" />
            <span>{{ releaseLocked ? 'LOCKED' : 'LOCK' }}</span>
          </button>
        </div>
        <div class="release-foot">
          <button class="mini mode-chip" data-groove-release-mode data-tip="DRUM RELEASE character: Echo or Reverb (hardware SHIFT + DRUM RELEASE selects Reverb)" @click="toggleReleaseMode">
            {{ releaseMode === 2 ? 'REVERB' : 'ECHO' }}
          </button>
          <span class="cell-sub">{{ releaseLocked ? (releaseActive ? 'LATCHED' : 'LOCK ARMED') : releaseActive ? 'HOLD ACTIVE' : 'HOLD OR LOCK' }}</span>
        </div>
      </div>
    </div>
  </section>
</template>

<style scoped>
.groove-top { display: flex; flex-direction: column; overflow: hidden; border-color: rgba(35, 213, 255, 0.22); min-width: 0; }
.groove-top::before { content: ''; position: absolute; inset: -1px; border-radius: var(--radius); pointer-events: none; background: linear-gradient(90deg, rgba(255, 176, 32, 0.24), rgba(255, 61, 139, 0.12), rgba(35, 213, 255, 0.2)); -webkit-mask: linear-gradient(#000 0 0) content-box, linear-gradient(#000 0 0); -webkit-mask-composite: xor; mask-composite: exclude; padding: 1px; }
.sec-head { display: flex; align-items: center; gap: 6px; height: 30px; padding: 0 9px; border-bottom: 1px solid var(--line); background: linear-gradient(180deg, rgba(30, 41, 62, 0.72), rgba(12, 18, 30, 0.5)); flex: 0 0 auto; min-width: 0; }
.sec-title { display: flex; align-items: baseline; gap: 6px; font-size: 11px; font-weight: 800; letter-spacing: 0.14em; color: var(--text-0); white-space: nowrap; flex: 0 0 auto; }
.sec-sub { font-size: 7.8px; font-weight: 700; letter-spacing: 0.06em; color: var(--text-3); }
.sec-led { width: 7px; height: 7px; border-radius: 50%; background: rgba(130, 160, 200, 0.28); align-self: center; flex: 0 0 auto; }
.sec-led.on { background: var(--accent); box-shadow: 0 0 8px var(--accent); }
.deck-tabs { display: flex; gap: 2px; padding: 2px; border-radius: 6px; background: rgba(4, 8, 14, 0.6); border: 1px solid var(--line); flex: 0 0 auto; }
.deck-tab { width: 22px; height: 18px; border-radius: 4px; font-size: 10px; font-weight: 800; color: var(--text-2); }
.deck-tab:hover { color: #fff; }
.deck-tab.on { color: #041018; background: var(--tab-color); box-shadow: 0 0 8px color-mix(in srgb, var(--tab-color) 50%, transparent); }
.target-name { flex: 1 1 auto; min-width: 0; font-size: 10px; color: var(--text-2); white-space: nowrap; }
.captured-chip { font-size: 8.5px; font-weight: 800; letter-spacing: 0.06em; color: var(--text-3); border: 1px solid var(--line); border-radius: 999px; padding: 1px 6px; flex: 0 0 auto; }
.captured-chip.on { color: var(--accent); border-color: rgba(35, 213, 255, 0.45); background: rgba(35, 213, 255, 0.08); }
.mini { height: 20px; padding: 0 6px; font-size: 8.5px; font-weight: 800; letter-spacing: 0.04em; border-radius: 5px; border: 1px solid var(--line); background: rgba(255, 255, 255, 0.03); color: var(--text-2); white-space: nowrap; }
.mini:hover { color: #fff; border-color: var(--line-strong); }
.mini.danger { color: #ff9aa3; border-color: rgba(255, 77, 90, 0.4); }
.groove-body { display: grid; grid-template-columns: 68px minmax(0, 1.45fr) 126px minmax(0, 1fr) 126px; gap: 6px; padding: 6px 8px 7px; align-items: stretch; flex: 1 1 auto; min-height: 0; min-width: 0; }
.cell-label { font-size: 8px; font-weight: 800; letter-spacing: 0.09em; color: var(--text-3); text-transform: uppercase; white-space: nowrap; }
.cell-sub { font-size: 7.6px; font-weight: 700; letter-spacing: 0.04em; color: var(--text-3); white-space: nowrap; text-align: center; }
.g-cell, .swap-cell, .cap-cell, .roll-cell, .release-cell { min-width: 0; }
.gain-cell { display: flex; flex-direction: column; align-items: center; gap: 1px; padding: 2px 3px; border: 1px solid var(--line); border-radius: 7px; background: rgba(4, 8, 14, 0.35); }
.swap-cells { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 4px; min-width: 0; }
.swap-cell { display: flex; flex-direction: column; gap: 2px; padding: 3px; border-radius: 6px; border: 1px solid var(--line); background: rgba(255, 255, 255, 0.02); min-width: 0; }
.swap-cell.assigned { border-color: rgba(35, 213, 255, 0.25); }
.swap-cell.active { border-color: rgba(255, 176, 32, 0.65); background: rgba(255, 176, 32, 0.07); }
.hw-btn { display: inline-flex; align-items: center; justify-content: center; gap: 4px; height: 23px; padding: 0 4px; border-radius: 5px; border: 1px solid var(--line); background: linear-gradient(180deg, #1a2538, #0d1421); color: var(--text-1); font-size: 8.2px; font-weight: 800; letter-spacing: 0.03em; white-space: nowrap; }
.hw-btn:hover:not(:disabled) { border-color: var(--line-strong); color: #fff; }
.hw-btn:active:not(:disabled) { transform: translateY(1px); }
.hw-btn.on { color: var(--amber); border-color: rgba(255, 176, 32, 0.65); background: linear-gradient(180deg, rgba(255, 176, 32, 0.2), rgba(255, 176, 32, 0.06)); }
.hw-btn.empty, .hw-btn:disabled { opacity: 0.42; }
.hw-btn .led { width: 6px; height: 6px; border-radius: 50%; background: rgba(130, 160, 200, 0.28); flex: 0 0 auto; }
.hw-btn .led.on { background: var(--amber); box-shadow: 0 0 7px var(--amber); }
.swap-btn { width: 100%; font-size: 7.6px; letter-spacing: 0.01em; }
.slot-select { height: 20px; width: 100%; font-size: 8px; padding: 0 2px; border-radius: 4px; background: rgba(5, 9, 16, 0.86); color: var(--text-1); min-width: 0; }
.slot-name { font-size: 7.4px; color: var(--text-3); white-space: nowrap; line-height: 1.1; }
.swap-cell.active .slot-name { color: var(--amber); }
.cap-cell { display: flex; flex-direction: column; gap: 3px; padding: 3px 5px; border: 1px solid var(--line); border-radius: 7px; background: rgba(4, 8, 14, 0.35); }
.cap-cell.active { border-color: rgba(255, 77, 90, 0.55); }
.cap-cell.success { border-color: rgba(57, 229, 140, 0.55); }
.cap-cell.error { border-color: rgba(255, 77, 90, 0.65); }
.cap-btn { width: 100%; height: 25px; }
.cap-btn.on { color: #fff; border-color: var(--red); background: rgba(255, 77, 90, 0.24); }
.cap-btn.on .led { background: var(--red); box-shadow: 0 0 7px var(--red); }
.cap-row { display: grid; grid-template-columns: auto minmax(0, 1fr); gap: 3px; align-items: center; }
.cap-row .mini { height: 20px; padding: 0 4px; font-size: 7.8px; }
.cap-status { font-size: 7.4px; font-weight: 700; letter-spacing: 0.02em; color: var(--text-3); white-space: nowrap; }
.cap-status.capturing { color: var(--amber); }
.cap-status.success { color: var(--green); }
.cap-status.error { color: var(--red); }
.roll-cell { display: flex; flex-direction: column; gap: 3px; padding: 3px 4px; border: 1px solid var(--line); border-radius: 7px; background: rgba(4, 8, 14, 0.35); }
.roll-grid { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 3px; flex: 1 1 auto; align-items: stretch; }
.roll-btn { flex-direction: column; height: 100%; min-height: 38px; gap: 2px; padding: 2px; font-size: 8px; }
.roll-btn.on { color: var(--amber); border-color: rgba(255, 176, 32, 0.65); }
.release-cell { display: flex; flex-direction: column; gap: 3px; padding: 3px 5px; border: 1px solid var(--line); border-radius: 7px; background: rgba(4, 8, 14, 0.35); }
.release-cell.active { border-color: rgba(255, 176, 32, 0.55); }
.release-cell.locked { border-color: rgba(176, 123, 255, 0.65); background: rgba(176, 123, 255, 0.08); }
.release-row { display: grid; grid-template-columns: 1fr auto; gap: 3px; }
.release-btn { height: 27px; }
.release-btn.locked { border-color: rgba(176, 123, 255, 0.65); }
.lock-btn { height: 27px; padding: 0 5px; }
.lock-btn.on { color: var(--violet); border-color: rgba(176, 123, 255, 0.7); background: rgba(176, 123, 255, 0.16); }
.lock-led { width: 6px; height: 6px; border-radius: 2px; background: rgba(130, 160, 200, 0.28); }
.lock-led.on { background: var(--violet); box-shadow: 0 0 8px var(--violet); }
.release-foot { display: flex; align-items: center; gap: 4px; min-width: 0; }
.mode-chip { height: 18px; font-size: 7.6px; padding: 0 5px; color: var(--text-1); }
.release-foot .cell-sub { margin-left: auto; }
</style>
