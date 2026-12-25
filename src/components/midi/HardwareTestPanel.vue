<script setup lang="ts">
import { computed, onBeforeUnmount, reactive, ref, watch } from 'vue'
import { getDj } from '@/app/dj'
import { getMidiService } from '@/midi/midi-service'

const dj = getDj()
const midi = dj.midiStore
const service = getMidiService()

interface TestStep {
  id: string
  label: string
  detail: string
  type: 'note' | 'cc'
  channel: number // 0-based
  number: number
  /** Optional action that must also be mapped for extra confidence. */
  action?: string
}

/** Expected messages straight from the official DDJ-GRV6 MIDI message list. */
const STEPS: TestStep[] = [
  { id: 'play', label: 'DECK 1 · PLAY/PAUSE', detail: 'Note 11 · ch 1', type: 'note', channel: 0, number: 11, action: 'deck.playPause' },
  { id: 'cue', label: 'DECK 1 · CUE', detail: 'Note 12 · ch 1', type: 'note', channel: 0, number: 12, action: 'deck.cue' },
  { id: 'shift', label: 'DECK 1 · SHIFT', detail: 'Note 63 · ch 1', type: 'note', channel: 0, number: 63, action: 'internal.shift' },
  { id: 'sync', label: 'DECK 1 · BEAT SYNC', detail: 'Note 88 · ch 1', type: 'note', channel: 0, number: 88, action: 'deck.sync' },
  { id: 'keysync', label: 'DECK 1 · KEY SYNC', detail: 'Note 101 · ch 1', type: 'note', channel: 0, number: 101, action: 'deck.keySync' },
  { id: 'jog-touch', label: 'DECK 1 · JOG platter touch', detail: 'Note 54 · ch 1', type: 'note', channel: 0, number: 54, action: 'jog.touch' },
  { id: 'jog-ring', label: 'DECK 1 · JOG rotate (vinyl on)', detail: 'CC 34 · ch 1', type: 'cc', channel: 0, number: 34, action: 'jog.platter' },
  { id: 'tempo', label: 'DECK 1 · TEMPO fader', detail: 'CC 0 (MSB) · ch 1', type: 'cc', channel: 0, number: 0, action: 'deck.tempo' },
  { id: 'eqhi', label: 'MIXER CH 1 · EQ HI', detail: 'CC 7 · ch 1', type: 'cc', channel: 0, number: 7, action: 'mixer.eqHigh' },
  { id: 'chcue2', label: 'MIXER CH 2 · CH CUE', detail: 'Note 84 · ch 2', type: 'note', channel: 1, number: 84, action: 'mixer.channelCue' },
  { id: 'pad-hc', label: 'DECK 2 · PAD 1 (Hot Cue mode)', detail: 'Note 0 · ch 9 (pad ch)', type: 'note', channel: 8, number: 0, action: 'pad.press' },
  { id: 'pad-bj', label: 'DECK 2 · BEAT JUMP MODE button', detail: 'Note 32 · ch 2', type: 'note', channel: 1, number: 32, action: 'pad.mode' },
  { id: 'gc-swap', label: 'GROOVE · DRUM SWAP 1', detail: 'Note 0 · ch 1', type: 'note', channel: 0, number: 0, action: 'groove.drumSwap' },
  { id: 'gc-roll', label: 'GROOVE · DRUM ROLL 1', detail: 'Note 4 · ch 1', type: 'note', channel: 0, number: 4, action: 'groove.drumRoll' },
  { id: 'gc-release', label: 'GROOVE · DRUM RELEASE', detail: 'Note 36 · ch 1', type: 'note', channel: 0, number: 36, action: 'groove.drumRelease' },
  { id: 'gc-gain', label: 'GROOVE · GAIN knob', detail: 'CC 18 · ch 1', type: 'cc', channel: 0, number: 18, action: 'groove.gain' },
  { id: 'crossfader', label: 'MIXER · CROSSFADER', detail: 'CC 31 · ch 7', type: 'cc', channel: 6, number: 31, action: 'mixer.crossfader' },
  { id: 'chfader', label: 'MIXER CH 1 · CHANNEL FADER', detail: 'CC 19 · ch 1', type: 'cc', channel: 0, number: 19, action: 'mixer.channelFader' },
  { id: 'master', label: 'MIXER · MASTER LEVEL', detail: 'CC 8 · ch 7', type: 'cc', channel: 6, number: 8, action: 'mixer.masterLevel' },
  { id: 'hpmix', label: 'MIXER · HEADPHONES MIX', detail: 'CC 12 · ch 7', type: 'cc', channel: 6, number: 12, action: 'mixer.headphoneMix' },
  { id: 'scfx', label: 'EFFECT · SOUND COLOR FX CH 1 knob', detail: 'CC 23 · ch 7', type: 'cc', channel: 6, number: 23, action: 'scfx.knob' },
  { id: 'fxsel', label: 'EFFECT · BEAT FX SELECT (ECHO)', detail: 'Note 33 · ch 5', type: 'note', channel: 4, number: 33, action: 'beatfx.selectHardware' },
  { id: 'fxroute', label: 'EFFECT · BEAT FX CH SELECT MST', detail: 'Note 20 · ch 5', type: 'note', channel: 4, number: 20, action: 'beatfx.route' },
  { id: 'fxdepth', label: 'EFFECT · LEVEL/DEPTH knob', detail: 'CC 2 · ch 5', type: 'cc', channel: 4, number: 2, action: 'beatfx.levelDepth' },
  { id: 'fxon', label: 'EFFECT · BEAT FX ON/OFF', detail: 'Note 71 · ch 5', type: 'note', channel: 4, number: 71, action: 'beatfx.toggle' },
  { id: 'rotary', label: 'BROWSE · SMART ROTARY rotate', detail: 'CC 64 · ch 7', type: 'cc', channel: 6, number: 64, action: 'browse.rotate' },
  { id: 'load1', label: 'BROWSE · LOAD 1', detail: 'Note 70 · ch 7', type: 'note', channel: 6, number: 70, action: 'library.loadToDeck' },
  { id: 'deck3', label: 'DECK 3 select button', detail: 'Note 114 · ch 3', type: 'note', channel: 2, number: 114, action: 'deck.sideSelect' },
]

interface Result {
  done: boolean
  at: number
  hex: string
  passed: boolean
}

const results = reactive<Record<string, Result>>({})
for (const s of STEPS) results[s.id] = { done: false, at: 0, hex: '', passed: false }
let lastSeenId = midi.logSeq
let running = false
let cancelRun = false
const simulating = ref(false)
const listening = ref(true)
const allowedSimulated = ref(true)

const reset = () => {
  for (const s of STEPS) results[s.id] = { done: false, at: 0, hex: '', passed: false }
  lastSeenId = midi.logSeq
}
watch(
  () => midi.logSeq,
  () => {
    if (!listening.value) return
    const fresh = midi.log.filter((l) => l.id > lastSeenId && l.direction === 'in')
    lastSeenId = midi.logSeq
    for (const entry of fresh) {
      if (entry.deviceName.includes('simulated') && !allowedSimulated.value) continue
      for (const step of STEPS) {
        if (results[step.id].done) continue
        const typeOk = step.type === 'note' ? entry.type === 'noteon' && entry.value > 0 : entry.type === 'cc'
        if (typeOk && entry.channel === step.channel && entry.number === step.number) {
          results[step.id] = {
            done: true,
            at: Date.now(),
            hex: entry.hex,
            passed: !step.action || (entry.action ?? '').length > 0,
          }
        }
      }
    }
  },
  { flush: 'post' },
)

const passedCount = computed(() => STEPS.filter((s) => results[s.id].done && results[s.id].passed).length)
const nextStep = computed(() => STEPS.find((s) => !results[s.id].done) ?? null)
const allDone = computed(() => passedCount.value === STEPS.length)

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms))

/** Emit the expected messages through the clearly-labelled simulated device. */
const runSimulated = async () => {
  if (running) return
  if (!midi.simulated) service.setSimulated(true)
  simulating.value = true
  cancelRun = false
  running = true
  reset()
  midi.logPaused = false
  await sleep(120)
  for (const step of STEPS) {
    if (cancelRun) break
    if (step.type === 'note') {
      service.sim.inject([0x90 | step.channel, step.number, 0x7f])
      await sleep(45)
      service.sim.inject([0x90 | step.channel, step.number, 0x00])
    } else {
      service.sim.inject([0xb0 | step.channel, step.number, 0x40])
    }
    await sleep(70)
  }
  running = false
  simulating.value = false
  if (!cancelRun && passedCount.value === STEPS.length) {
    dj.systemStore.toast('Simulated test sequence complete: all expected messages recognised', 'success', 3200)
  }
}
const stopRun = () => {
  cancelRun = true
}
onBeforeUnmount(() => {
  cancelRun = true
})
const fmtTime = (ts: number) => (ts ? new Date(ts).toTimeString().slice(0, 8) : '')
</script>

<template>
  <div class="hwtest">
    <div class="intro">
      <div>
        <b>Hardware integration test mode.</b> Move each control on your DDJ-GRV6 (or run the simulated sequence) and watch the expected official MIDI message
        get recognised, mapped and counted. Passing with the <b>physical controller</b> is what validates the hardware integration — the simulator only proves
        the software path.
      </div>
      <div class="row gap-6 wrap">
        <button class="btn sm primary" :disabled="running" @click="runSimulated">Run simulated test sequence</button>
        <button v-if="running" class="btn sm danger" @click="stopRun">Stop</button>
        <button class="btn sm" @click="reset">Reset</button>
        <button class="btn sm" :class="{ active: midi.simulated }" @click="service.setSimulated(!midi.simulated)">{{ midi.simulated ? 'Disconnect simulator' : 'Connect simulator' }}</button>
        <label class="tiny row gap-4"><input v-model="listening" type="checkbox" /> Listening</label>
        <label class="tiny row gap-4"><input v-model="allowedSimulated" type="checkbox" /> Count simulated messages</label>
      </div>
    </div>

    <div class="progress-row">
      <div class="progress"><div class="fill" :style="{ width: `${(passedCount / STEPS.length) * 100}%` }" /></div>
      <span class="mono">{{ passedCount }} / {{ STEPS.length }} controls recognised</span>
      <span v-if="nextStep" class="next-hint">Next: <b>{{ nextStep.label }}</b> — {{ nextStep.detail }}</span>
      <span v-else class="all-ok">All expected messages recognised ✓ <template v-if="midi.simulated">(simulated device active)</template></span>
    </div>

    <div class="grid">
      <div v-for="s in STEPS" :key="s.id" class="step" :class="{ done: results[s.id].done, fail: results[s.id].done && !results[s.id].passed, next: nextStep?.id === s.id }">
        <span class="dot" :class="results[s.id].done ? (results[s.id].passed ? 'ok' : 'warn') : nextStep?.id === s.id ? 'accent' : ''" />
        <div class="grow">
          <div class="step-label">{{ s.label }}</div>
          <div class="step-detail tiny muted">{{ s.detail }}<template v-if="s.action"> · action: {{ s.action }}</template></div>
        </div>
        <div class="step-result mono tiny">
          <template v-if="results[s.id].done">{{ results[s.id].hex }}<br /><span class="muted">{{ fmtTime(results[s.id].at) }}</span></template>
          <template v-else>waiting</template>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.hwtest { display: flex; flex-direction: column; gap: 10px; }
.intro { display: flex; flex-direction: column; gap: 8px; font-size: 12px; color: var(--text-1); line-height: 1.5; padding: 10px 12px; border-radius: 8px; background: rgba(35, 213, 255, 0.06); border: 1px solid rgba(35, 213, 255, 0.16); }
.wrap { flex-wrap: wrap; }
.progress-row { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; font-size: 11.5px; }
.progress { flex: 0 0 200px; height: 8px; border-radius: 4px; background: rgba(255, 255, 255, 0.08); overflow: hidden; }
.fill { height: 100%; background: linear-gradient(90deg, #23d5ff, #39e58c); transition: width 0.2s; }
.next-hint { color: var(--amber); }
.all-ok { color: var(--green); font-weight: 700; }
.grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(300px, 1fr)); gap: 6px; }
.step { display: flex; align-items: center; gap: 8px; padding: 6px 8px; border-radius: 7px; border: 1px solid var(--line); background: rgba(255, 255, 255, 0.025); }
.step.next { border-color: rgba(35, 213, 255, 0.45); background: rgba(35, 213, 255, 0.06); }
.step.done { border-color: rgba(57, 229, 140, 0.4); background: rgba(57, 229, 140, 0.05); }
.step.fail { border-color: rgba(255, 176, 32, 0.4); }
.step-label { font-size: 11.5px; font-weight: 700; }
.step-detail { line-height: 1.35; }
.step-result { text-align: right; flex: 0 0 auto; line-height: 1.3; color: var(--text-1); }
</style>
