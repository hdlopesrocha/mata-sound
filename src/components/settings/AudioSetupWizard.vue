<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { getDj } from '@/app/dj'
import Modal from '@/components/common/Modal.vue'

const dj = getDj()
const system = dj.systemStore
const open = computed({
  get: () => system.audioWizardOpen,
  set: (v: boolean) => (system.audioWizardOpen = v),
})
const step = ref(0)
const STEPS = ['Engine & latency', 'Output devices', 'Routing & monitoring', 'Microphone (optional)', 'Test & finish']

const diag = computed(() => system.audio.diagnostics)
const routing = computed(() => system.settings.audio)
const outputs = computed(() => system.audio.devices.filter((d) => d.kind === 'audiooutput'))
const inputs = computed(() => system.audio.devices.filter((d) => d.kind === 'audioinput'))
const support = computed(() => dj.engine.getRoutingSupport())

const latencyHint = ref(routing.value.latencyHint)
const sampleRate = ref<number | null>(routing.value.sampleRatePreference)
const masterSinkId = ref(routing.value.masterSinkId)
const headphoneMode = ref(routing.value.headphoneMode)
const headphoneSinkId = ref(routing.value.headphoneSinkId)
const boothSinkId = ref(routing.value.boothSinkId)
const micDeviceId = ref('')
const restarting = ref(false)
const testTarget = ref('')

watch(open, (v) => {
  if (v) {
    step.value = 0
    latencyHint.value = routing.value.latencyHint
    sampleRate.value = routing.value.sampleRatePreference
    masterSinkId.value = routing.value.masterSinkId
    headphoneMode.value = routing.value.headphoneMode
    headphoneSinkId.value = routing.value.headphoneSinkId
    boothSinkId.value = routing.value.boothSinkId
    void dj.refreshAudioDevices()
  }
})

const fmtMs = (v: number) => `${v.toFixed(1)} ms`
const hz = computed(() => (system.audio.sampleRate ? `${(system.audio.sampleRate / 1000).toFixed(2)} kHz` : '—'))

const applyEngine = async () => {
  restarting.value = true
  try {
    await dj.restartAudioEngine({ sampleRate: sampleRate.value, latencyHint: latencyHint.value })
    system.toast('Audio engine restarted with the new configuration', 'success', 2400)
  } catch (err) {
    system.toast(`Restart failed: ${String(err)}`, 'error', 4000)
  } finally {
    restarting.value = false
  }
  void dj.refreshAudioDevices()
}

const applyRouting = async () => {
  await dj.applyAudioRouting({
    ...routing.value,
    masterSinkId: masterSinkId.value,
    headphoneMode: headphoneMode.value,
    headphoneSinkId: headphoneSinkId.value,
    boothSinkId: boothSinkId.value,
  })
  system.toast('Output routing applied', 'success', 2000)
}

/** Play a short 440 Hz test tone on the chosen output path (master L/R, master centre or headphones/cue). */
const playTone = async (target: 'left' | 'right' | 'master' | 'cue') => {
  const ok = await dj.engine.ensureStarted()
  const ctx = dj.engine.ctx
  const output = dj.engine.output
  if (!ok || !ctx || !output) {
    system.toast('Audio engine is not running', 'warning', 1800)
    return
  }
  testTarget.value = target
  const osc = ctx.createOscillator()
  const gain = ctx.createGain()
  osc.type = 'sine'
  osc.frequency.value = 440
  gain.gain.value = 0.0001
  const now = ctx.currentTime
  gain.gain.exponentialRampToValueAtTime(0.18, now + 0.03)
  gain.gain.setValueAtTime(0.18, now + 0.55)
  gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.75)
  if (target === 'left' || target === 'right') {
    const panner = ctx.createStereoPanner()
    panner.pan.value = target === 'left' ? -1 : 1
    osc.connect(gain).connect(panner).connect(output.masterIn)
  } else if (target === 'master') {
    osc.connect(gain).connect(output.masterIn)
  } else {
    osc.connect(gain).connect(output.cueIn)
  }
  osc.start(now)
  osc.stop(now + 0.8)
  osc.onended = () => {
    if (testTarget.value === target) testTarget.value = ''
  }
}

const enableMic = async () => {
  const ok = await dj.enableMicrophone(micDeviceId.value || undefined)
  if (ok) void dj.refreshAudioDevices()
}
const disableMic = () => dj.disableMicrophone()

const NEXT = () => (step.value = Math.min(STEPS.length - 1, step.value + 1))
const PREV = () => (step.value = Math.max(0, step.value - 1))
const finish = () => {
  open.value = false
  system.toast('Audio setup saved', 'success', 2000)
}
</script>

<template>
  <Modal v-model:open="open" title="Audio Setup" sub="Devices · sample rate · routing · monitoring · tests" width="760px">
    <div class="wizard">
      <div class="steps">
        <button v-for="(s, i) in STEPS" :key="s" class="step-btn" :class="{ on: step === i, done: i < step }" @click="step = i">
          <span class="step-num">{{ i + 1 }}</span>{{ s }}
        </button>
      </div>

      <!-- Step 0: Engine -->
      <div v-if="step === 0" class="step-body">
        <div class="kv-grid">
          <div><span class="k">Context state</span><span class="v mono" :class="system.audio.running ? 'ok' : 'warn'">{{ diag?.contextState ?? '—' }}</span></div>
          <div><span class="k">Sample rate (actual)</span><span class="v mono">{{ hz }}</span></div>
          <div><span class="k">baseLatency</span><span class="v mono">{{ diag ? fmtMs(diag.baseLatencyMs) : '—' }}</span></div>
          <div><span class="k">outputLatency</span><span class="v mono">{{ diag ? fmtMs(diag.outputLatencyMs) : '—' }}</span></div>
          <div><span class="k">Render load (avg)</span><span class="v mono">{{ diag?.renderLoadAvg != null ? (diag.renderLoadAvg * 100).toFixed(1) + '%' : 'n/a' }}</span></div>
          <div><span class="k">Underruns</span><span class="v mono">{{ diag?.underrunRatio != null ? (diag.underrunRatio * 100).toFixed(2) + '%' : 'not observable here' }}</span></div>
        </div>
        <p class="note">
          Latency is decided by the browser, operating system and audio driver. <b>baseLatency</b> is the processing latency reported by the Web Audio
          engine; the buffer size itself is not configurable from a web page. Use the latency hint below to tell the browser whether stability or
          responsiveness matters more.
        </p>
        <div class="form-row">
          <label>Latency hint</label>
          <select v-model="latencyHint">
            <option value="interactive">interactive (lowest latency, default)</option>
            <option value="balanced">balanced</option>
            <option value="playback">playback (most stable, higher latency)</option>
          </select>
          <label>Sample rate</label>
          <select v-model="sampleRate">
            <option :value="null">Automatic (device default)</option>
            <option :value="44100">44 100 Hz</option>
            <option :value="48000">48 000 Hz</option>
            <option :value="96000">96 000 Hz</option>
          </select>
          <button class="btn primary" :disabled="restarting" @click="applyEngine">
            {{ restarting ? 'Restarting…' : 'Apply & restart engine' }}
          </button>
        </div>
        <p class="note warn">
          Changing sample rate or latency hint restarts the AudioContext. Loaded decks are reloaded from your local library and restored to their
          previous positions; recordings in progress stop.
        </p>
        <div class="test-row">
          <span class="tiny muted">Master test tone:</span>
          <button class="btn sm" :class="{ active: testTarget === 'left' }" @click="playTone('left')">Left</button>
          <button class="btn sm" :class="{ active: testTarget === 'right' }" @click="playTone('right')">Right</button>
          <button class="btn sm" :class="{ active: testTarget === 'master' }" @click="playTone('master')">Centre</button>
          <button class="btn sm" :class="{ active: testTarget === 'cue' }" @click="playTone('cue')">Headphone bus</button>
        </div>
      </div>

      <!-- Step 1: Devices -->
      <div v-else-if="step === 1" class="step-body">
        <div class="form-row">
          <label>Master output device</label>
          <select v-model="masterSinkId">
            <option value="default">System default output</option>
            <option v-for="d in outputs" :key="d.deviceId" :value="d.deviceId">{{ d.label }}</option>
          </select>
          <button class="btn sm" @click="dj.refreshAudioDevices()">Refresh list</button>
        </div>
        <p class="note">
          Master output selection uses <code>AudioContext.setSinkId()</code> ({{ support.contextSetSinkId ? 'supported in this browser' : 'not supported here' }}).
          Device labels are only visible after the browser has granted media-device permission (starting the audio engine is usually enough).
        </p>
        <div class="form-row">
          <label>Booth output device</label>
          <select v-model="boothSinkId">
            <option value="">Off (no booth output)</option>
            <option value="default">System default output</option>
            <option v-for="d in outputs" :key="d.deviceId" :value="d.deviceId">{{ d.label }}</option>
          </select>
        </div>
        <p class="note">
          Booth is a separate stereo stream with its own BOOTH level knob (independent from MASTER LEVEL).
          Routing a second/third device uses hidden media elements with <code>HTMLMediaElement.setSinkId()</code>
          ({{ support.mediaElementSetSinkId ? 'supported' : 'not supported in this browser' }}).
        </p>
        <div class="dev-list">
          <div v-for="d in system.audio.devices" :key="d.deviceId + d.kind" class="dev-row">
            <span class="chip" :class="d.kind === 'audiooutput' ? 'on' : ''">{{ d.kind === 'audiooutput' ? 'OUT' : 'IN' }}</span>
            <span class="ellipsis">{{ d.label }}</span>
            <span class="tiny muted mono">{{ d.deviceId.slice(0, 12) }}</span>
          </div>
          <div v-if="system.audio.devices.length === 0" class="tiny muted">No devices reported yet — click “Refresh list”. On some browsers labels stay hidden until microphone permission is granted once.</div>
        </div>
      </div>

      <!-- Step 2: Routing -->
      <div v-else-if="step === 2" class="step-body">
        <div class="radio-cards">
          <label class="radio-card" :class="{ on: headphoneMode === 'separate' }">
            <input v-model="headphoneMode" type="radio" value="separate" />
            <div>
              <div class="rc-title">Separate headphone device</div>
              <div class="rc-desc">Cue (PFL) mix is bridged to a second output device through a media-element stream. Requires <code>HTMLMediaElement.setSinkId()</code> (Chromium desktop). The extra bridge may add a small, fixed latency.</div>
            </div>
          </label>
          <label class="radio-card" :class="{ on: headphoneMode === 'split' }">
            <input v-model="headphoneMode" type="radio" value="split" />
            <div>
              <div class="rc-title">Split stereo cue (single device)</div>
              <div class="rc-desc">Master is sent to the <b>left</b> channel and the headphone cue mix to the <b>right</b> channel of the master output (mono each). Works with any stereo output; use a splitter cable to feed headphones and amplifier. Master becomes mono in this mode.</div>
            </div>
          </label>
          <label class="radio-card" :class="{ on: headphoneMode === 'off' }">
            <input v-model="headphoneMode" type="radio" value="off" />
            <div>
              <div class="rc-title">Off — no headphone monitoring</div>
              <div class="rc-desc">The cue bus is not routed anywhere. Channel CUE buttons, master cue and library preview have no audible effect.</div>
            </div>
          </label>
        </div>
        <div v-if="headphoneMode === 'separate'" class="form-row">
          <label>Headphone device</label>
          <select v-model="headphoneSinkId">
            <option value="">— choose a device —</option>
            <option value="default">System default output</option>
            <option v-for="d in outputs" :key="d.deviceId" :value="d.deviceId">{{ d.label }}</option>
          </select>
        </div>
        <div class="test-row">
          <span class="tiny muted">Headphone test tone (cue bus):</span>
          <button class="btn sm" :class="{ active: testTarget === 'cue' }" @click="playTone('cue')">Play on headphone bus</button>
          <span class="tiny muted">Routing support: ctx.setSinkId {{ support.contextSetSinkId ? '✓' : '✗' }} · element.setSinkId {{ support.mediaElementSetSinkId ? '✓' : '✗' }}</span>
        </div>
        <button class="btn primary" @click="applyRouting">Apply routing</button>
        <p class="note">
          Note: independent headphone monitoring cannot work on a single stereo output unless split-cue is used. Browsers do not expose raw ASIO /
          WASAPI multi-channel devices to web pages; a multi-channel audio interface can be used through its separate output devices when the OS exposes them.
        </p>
      </div>

      <!-- Step 3: Mic -->
      <div v-else-if="step === 3" class="step-body">
        <p class="note">
          The DDJ-GRV6 MIC LEVEL knob (CC5/37 on channel 7) controls the microphone gain. The microphone is <b>off by default</b> and is never recorded
          unless you enable it here: once enabled, it is mixed into the master output (post-mix, pre-limiter) like a hardware mixer's mic input.
        </p>
        <div class="form-row">
          <label>Microphone input</label>
          <select v-model="micDeviceId" :disabled="dj.mixerStore.micEnabled">
            <option value="">Default input device</option>
            <option v-for="d in inputs" :key="d.deviceId" :value="d.deviceId">{{ d.label }}</option>
          </select>
          <button v-if="!dj.mixerStore.micEnabled" class="btn" @click="enableMic">Enable microphone</button>
          <button v-else class="btn danger" @click="disableMic">Disable microphone</button>
        </div>
        <div class="tiny" :class="dj.mixerStore.micEnabled ? 'ok-text' : 'muted'">
          Microphone: {{ dj.mixerStore.micEnabled ? 'ENABLED — signal is mixed into master and will be recorded' : 'disabled' }} · MIC LEVEL knob {{ Math.round(dj.mixerStore.mixer.micLevel * 100) }}%
        </div>
      </div>

      <!-- Step 4: Finish -->
      <div v-else class="step-body">
        <div class="kv-grid">
          <div><span class="k">Engine</span><span class="v mono">{{ system.audio.running ? 'running' : system.audio.ctxState }}</span></div>
          <div><span class="k">Sample rate</span><span class="v mono">{{ hz }}</span></div>
          <div><span class="k">Master output</span><span class="v">{{ masterSinkId === 'default' ? 'System default' : outputs.find((d) => d.deviceId === masterSinkId)?.label ?? masterSinkId }}</span></div>
          <div><span class="k">Headphones</span><span class="v">{{ headphoneMode === 'separate' ? 'Separate device' : headphoneMode === 'split' ? 'Split stereo (L master / R cue)' : 'Off' }}</span></div>
          <div><span class="k">Booth</span><span class="v">{{ boothSinkId ? (boothSinkId === 'default' ? 'System default' : outputs.find((d) => d.deviceId === boothSinkId)?.label ?? boothSinkId) : 'Off' }}</span></div>
          <div><span class="k">Headphone routed</span><span class="v mono" :class="dj.engine.output?.isHeadphoneRouted ? 'ok' : 'warn'">{{ dj.engine.output?.isHeadphoneRouted ? 'yes' : 'no' }}</span></div>
        </div>
        <div class="test-row">
          <span class="tiny muted">Quick tests:</span>
          <button class="btn sm" :class="{ active: testTarget === 'left' }" @click="playTone('left')">Master L</button>
          <button class="btn sm" :class="{ active: testTarget === 'right' }" @click="playTone('right')">Master R</button>
          <button class="btn sm" :class="{ active: testTarget === 'cue' }" @click="playTone('cue')">Cue / headphones</button>
        </div>
        <p class="note">
          Remember to raise the channel faders, release the crossfader and turn up MASTER LEVEL, then press play — then verify the master VU meters move.
          Detailed latency, render-load and underrun diagnostics are available in Settings → Diagnostics.
        </p>
      </div>
    </div>
    <template #footer>
      <button class="btn" :disabled="step === 0" @click="PREV">Back</button>
      <button v-if="step < STEPS.length - 1" class="btn primary" @click="NEXT">Next</button>
      <button v-else class="btn primary" @click="finish">Done</button>
    </template>
  </Modal>
</template>

<style scoped>
.wizard { display: flex; flex-direction: column; gap: 12px; }
.steps { display: flex; gap: 4px; flex-wrap: wrap; }
.step-btn { display: inline-flex; align-items: center; gap: 6px; height: 26px; padding: 0 9px; border-radius: 6px; border: 1px solid var(--line); background: rgba(255, 255, 255, 0.03); color: var(--text-2); font-size: 11px; font-weight: 600; }
.step-btn.on { color: var(--accent); border-color: rgba(35, 213, 255, 0.5); background: rgba(35, 213, 255, 0.1); }
.step-btn.done { color: var(--green); }
.step-num { width: 16px; height: 16px; border-radius: 50%; background: rgba(255, 255, 255, 0.08); display: inline-flex; align-items: center; justify-content: center; font-size: 9px; font-weight: 800; }
.step-body { display: flex; flex-direction: column; gap: 11px; font-size: 12px; }
.kv-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 5px 14px; }
.kv-grid > div { display: flex; justify-content: space-between; gap: 8px; padding: 5px 8px; border-radius: 6px; background: rgba(255, 255, 255, 0.03); }
.kv-grid .k { color: var(--text-2); font-size: 11px; }
.kv-grid .v { font-size: 11.5px; font-weight: 600; text-align: right; }
.v.ok, .ok-text { color: var(--green); }
.v.warn { color: var(--amber); }
.note { margin: 0; padding: 8px 10px; border-radius: 7px; background: rgba(35, 213, 255, 0.06); border: 1px solid rgba(35, 213, 255, 0.16); color: var(--text-1); font-size: 11.5px; line-height: 1.5; }
.note.warn { background: rgba(255, 176, 32, 0.07); border-color: rgba(255, 176, 32, 0.25); }
code { font-family: var(--mono); font-size: 10.5px; background: rgba(255, 255, 255, 0.07); padding: 1px 4px; border-radius: 4px; }
.form-row { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.form-row label { font-size: 11px; font-weight: 700; color: var(--text-2); }
.form-row select { min-width: 130px; max-width: 260px; }
.test-row { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
.dev-list { display: flex; flex-direction: column; gap: 3px; max-height: 160px; overflow-y: auto; }
.dev-row { display: flex; align-items: center; gap: 8px; padding: 4px 6px; border-radius: 5px; background: rgba(255, 255, 255, 0.025); font-size: 11.5px; }
.radio-cards { display: flex; flex-direction: column; gap: 6px; }
.radio-card { display: flex; gap: 9px; align-items: flex-start; padding: 9px 10px; border-radius: 8px; border: 1px solid var(--line); background: rgba(255, 255, 255, 0.025); cursor: pointer; }
.radio-card.on { border-color: rgba(35, 213, 255, 0.5); background: rgba(35, 213, 255, 0.07); }
.radio-card input { margin-top: 2px; accent-color: var(--accent); }
.rc-title { font-weight: 700; font-size: 12px; }
.rc-desc { font-size: 11px; color: var(--text-2); line-height: 1.45; margin-top: 2px; }
</style>
