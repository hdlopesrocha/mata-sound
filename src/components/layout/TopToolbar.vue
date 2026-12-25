<script setup lang="ts">
import { computed, onMounted } from 'vue'
import { useRouter } from 'vue-router'
import { getDj } from '@/app/dj'
import { getMidiService } from '@/midi/midi-service'
import { formatTime } from '@/utils/audio-math'
import Icon from '@/components/common/Icon.vue'

const dj = getDj()
const router = useRouter()
const system = dj.systemStore
const midi = dj.midiStore
const rec = computed(() => system.recording)

const now = computed(() => system.clockNow)
const midiActive = computed(() => now.value - midi.activityAt < 170 && midi.activityAt > 0)

const audioRunning = computed(() => system.audio.running)
const audioLabel = computed(() => {
  if (!system.audio.initialized) return 'AUDIO STARTING…'
  if (!audioRunning.value) return 'AUDIO SUSPENDED — CLICK TO RESUME'
  const sr = system.audio.sampleRate
  return `AUDIO ${sr ? (sr / 1000).toFixed(1) + ' kHz' : 'RUNNING'}`
})

const resumeAudio = async () => {
  const ok = await dj.engine.ensureStarted()
  if (!ok) system.toast('Could not resume audio — click again or check the selected output device', 'warning', 2600)
}

const midiChip = computed(() => {
  if (!midi.supported) return { text: 'WEB MIDI UNSUPPORTED', cls: 'err', tip: 'This browser does not support the Web MIDI API. Use a Chromium-based desktop browser.' }
  if (midi.simulated && (!midi.grv6Input || midi.grv6Input.id === 'sim-grv6')) {
    return { text: 'SIMULATED DDJ-GRV6', cls: 'warn', tip: 'Simulated controller active for testing — connect a real DDJ-GRV6 for live hardware control.' + (midi.permission === 'denied' ? ' Web MIDI permission is currently denied (open the wizard to retry).' : '') }
  }
  if (midi.permission === 'denied') return { text: 'MIDI PERMISSION DENIED', cls: 'err', tip: 'Web MIDI permission was denied. Click to open the MIDI connection wizard and retry. ' + (midi.error || '') }
  if (midi.grv6Input) return { text: 'DDJ-GRV6 CONNECTED', cls: 'ok', tip: `Connected to ${midi.grv6Input.name}. Output: ${midi.grv6Output ? midi.grv6Output.name : 'not available (LED feedback disabled)'}` }
  if (midi.anyInputConnected) return { text: midi.activeInput?.name?.slice(0, 18).toUpperCase() ?? 'MIDI DEVICE', cls: 'warn', tip: 'A MIDI device is connected but it is not recognised as a DDJ-GRV6. Use the MIDI wizard to select it or open the mapping editor.' }
  return { text: 'DDJ-GRV6 NOT CONNECTED', cls: '', tip: 'Connect the DDJ-GRV6 by USB and click to open the connection wizard.' }
})

const openMidi = () => {
  if (midi.permission === 'denied' || (!midi.grv6Input && midi.supported)) system.midiWizardOpen = true
  else void router.push('/settings/midi')
}

const outputs = computed(() => system.audio.devices.filter((d) => d.kind === 'audiooutput'))
const currentSink = computed({
  get: () => system.settings.audio.masterSinkId,
  set: (v: string) => {
    void dj.applyAudioRouting({ ...system.settings.audio, masterSinkId: v })
  },
})

const cpuText = computed(() => {
  const d = system.audio.diagnostics
  if (!d) return '—'
  const load = d.renderLoadAvg
  return load !== null && load !== undefined ? `${Math.round(load * 100)}%` : 'OK'
})
const cpuTip = computed(() => {
  const d = system.audio.diagnostics
  if (!d) return 'Audio engine diagnostics'
  return `Audio engine: ${d.contextState}\nSample rate: ${d.sampleRate} Hz\nbaseLatency: ${d.baseLatencyMs.toFixed(1)} ms · outputLatency: ${d.outputLatencyMs.toFixed(1)} ms\nRender load avg: ${d.renderLoadAvg !== null ? (d.renderLoadAvg * 100).toFixed(1) + '%' : 'n/a'} · peak ${d.renderLoadPeak !== null ? (d.renderLoadPeak * 100).toFixed(1) + '%' : 'n/a'}\nUnderruns: ${d.underrunRatio !== null ? (d.underrunRatio * 100).toFixed(2) + '%' : 'not observable in this browser'}\nLimiter reduction: ${d.limiterReductionDb.toFixed(1)} dB`
})
const cpuLevel = computed(() => {
  const load = system.audio.diagnostics?.renderLoadAvg
  if (load === null || load === undefined) return 'ok'
  return load > 0.75 ? 'err' : load > 0.45 ? 'warn' : 'ok'
})

const startRec = () => void dj.startRecording()
const pauseRec = () => dj.pauseRecording()
const resumeRec = () => dj.resumeRecording()
const stopRec = () => dj.stopRecording()
const exportRec = () => {
  const name = dj.exportRecording()
  if (name) system.toast(`Exported ${name}`, 'success', 2200)
}

const toggleFullscreen = async () => {
  try {
    if (!document.fullscreenElement) await document.documentElement.requestFullscreen()
    else await document.exitFullscreen()
  } catch (err) {
    system.toast(`Fullscreen unavailable: ${String(err)}`, 'warning', 2400)
  }
}
const syncFullscreen = () => {
  system.fullscreen = !!document.fullscreenElement
}

onMounted(() => {
  void dj.refreshAudioDevices()
  document.addEventListener('fullscreenchange', syncFullscreen)
  syncFullscreen()
})
void getMidiService
</script>

<template>
  <header class="topbar">
    <div class="brand" @click="router.push('/')">
      <div class="brand-mark"><Icon name="groove" :size="16" /></div>
      <div class="brand-text">
        <div class="brand-name">MATA<span>SOUND</span></div>
        <div class="brand-sub">DDJ-GRV6 DJ WORKSTATION</div>
      </div>
    </div>

    <div class="status-group">
      <button class="status-chip" :class="audioRunning ? 'ok' : 'warn'" :data-tip="audioRunning ? 'Web Audio engine running' : 'Click to resume the AudioContext'" @click="resumeAudio">
        <span class="dot" :class="audioRunning ? 'ok' : 'warn'" />
        <span class="ellipsis">{{ audioLabel }}</span>
      </button>
      <span class="status-chip" :class="midiActive ? 'midi-live' : ''" data-tip="MIDI activity — lights up on every incoming message">
        <span class="midi-led" :class="{ on: midiActive }" /> MIDI
      </span>
      <button class="status-chip" :class="midiChip.cls" :data-tip="midiChip.tip" @click="openMidi">
        <Icon name="usb" :size="12" />
        <span class="ellipsis">{{ midiChip.text }}</span>
      </button>
    </div>

    <div class="status-group">
      <span class="tool-label">OUT</span>
      <select v-model="currentSink" class="sink-select" data-tip="Master output device (AudioContext.setSinkId where supported)">
        <option value="default">System default</option>
        <option v-for="d in outputs" :key="d.deviceId" :value="d.deviceId">{{ d.label }}</option>
        <option v-if="currentSink !== 'default' && !outputs.some((d) => d.deviceId === currentSink)" :value="currentSink">Selected device</option>
      </select>
      <span class="status-chip mono" data-tip="Actual AudioContext sample rate">{{ system.audio.sampleRate ? (system.audio.sampleRate / 1000).toFixed(1) + ' kHz' : '— kHz' }}</span>
      <span class="status-chip" :class="cpuLevel" :data-tip="cpuTip">
        <span class="dot" :class="cpuLevel" /> ENGINE {{ cpuText }}
      </span>
    </div>

    <div class="status-group rec-group">
      <button
        v-if="rec.status === 'idle'"
        class="rec-btn"
        data-tip="Record the actual master output (post mixer, effects, limiter & master level) to WAV"
        @click="startRec"
      >
        <span class="rec-dot" /> REC
      </button>
      <template v-else>
        <button class="rec-btn on" :class="{ paused: rec.status === 'paused' }" :data-tip="rec.status === 'recording' ? 'Pause recording' : 'Resume recording'" @click="rec.status === 'recording' ? pauseRec() : resumeRec()">
          <span class="rec-dot" /> {{ rec.status === 'recording' ? 'REC' : 'PAUSED' }}
        </button>
        <button class="rec-btn" data-tip="Stop recording and finalise the WAV buffer" @click="stopRec"><Icon name="stop" :size="11" /> STOP</button>
      </template>
      <span class="rec-time mono" :class="{ live: rec.status === 'recording' }">{{ formatTime(rec.durationSec, true) }}</span>
      <button v-if="rec.hasRecording && rec.status === 'idle'" class="btn xs success" data-tip="Download the last recording as a 16-bit 44.1/48 kHz WAV file" @click="exportRec">
        <Icon name="download" :size="11" /> WAV
      </button>
    </div>

    <span class="grow" />

    <div class="tool-buttons">
      <button class="tb" data-tip="Audio Setup wizard: devices, sample rate, headphone routing, latency & tests" @click="system.audioWizardOpen = true">
        <Icon name="speaker" :size="15" /><span>Audio</span>
      </button>
      <button class="tb" data-tip="MIDI connection wizard & controller settings" @click="system.midiWizardOpen = true">
        <Icon name="usb" :size="15" /><span>MIDI</span>
      </button>
      <button class="tb" data-tip="Keyboard shortcuts & help" @click="system.helpOpen = true">
        <span class="q">?</span><span>Help</span>
      </button>
      <button class="tb" :class="{ active: $route.path.startsWith('/settings') }" data-tip="Settings: audio, mapping editor, MIDI monitor, diagnostics" @click="router.push('/settings')">
        <Icon name="settings" :size="15" /><span>Settings</span>
      </button>
      <button class="tb icon-only" :data-tip="system.fullscreen ? 'Exit fullscreen' : 'Fullscreen'" @click="toggleFullscreen">
        <Icon name="fullscreen" :size="15" />
      </button>
    </div>
  </header>
</template>

<style scoped>
.topbar { height: var(--topbar-h); flex: 0 0 var(--topbar-h); display: flex; align-items: center; gap: 12px; padding: 0 12px; background: linear-gradient(180deg, rgba(16, 24, 38, 0.96), rgba(8, 12, 20, 0.96)); border-bottom: 1px solid var(--line); box-shadow: 0 6px 24px rgba(0, 0, 0, 0.35); z-index: 30; overflow: hidden; }
.brand { display: flex; align-items: center; gap: 8px; cursor: pointer; flex: 0 0 auto; }
.brand-mark { width: 30px; height: 30px; border-radius: 8px; display: flex; align-items: center; justify-content: center; color: #041018; background: linear-gradient(135deg, #5be3ff, #23d5ff 45%, #ff5aa5); box-shadow: 0 0 16px rgba(35, 213, 255, 0.35); }
.brand-name { font-size: 14px; font-weight: 900; letter-spacing: 0.12em; line-height: 1; }
.brand-name span { color: var(--accent); margin-left: 4px; font-weight: 500; }
.brand-sub { font-size: 8px; font-weight: 700; letter-spacing: 0.14em; color: var(--text-3); margin-top: 3px; white-space: nowrap; }
.status-group { display: flex; align-items: center; gap: 5px; min-width: 0; flex: 0 1 auto; }
.status-chip { display: inline-flex; align-items: center; gap: 5px; height: 26px; padding: 0 8px; border-radius: 7px; border: 1px solid var(--line); background: rgba(255, 255, 255, 0.03); font-size: 9.5px; font-weight: 800; letter-spacing: 0.06em; color: var(--text-1); white-space: nowrap; max-width: 210px; overflow: hidden; }
.status-chip.ok { border-color: rgba(57, 229, 140, 0.3); color: #a9f5cc; }
.status-chip.warn { border-color: rgba(255, 176, 32, 0.4); color: #ffd489; background: rgba(255, 176, 32, 0.08); }
.status-chip.err { border-color: rgba(255, 77, 90, 0.5); color: #ff9aa3; background: rgba(255, 77, 90, 0.1); }
.status-chip.midi-live { border-color: rgba(35, 213, 255, 0.5); color: var(--accent); }
.midi-led { width: 7px; height: 7px; border-radius: 50%; background: rgba(130, 160, 200, 0.3); transition: background 0.06s, box-shadow 0.06s; }
.midi-led.on { background: var(--accent); box-shadow: 0 0 10px var(--accent), 0 0 3px #fff; }
.tool-label { font-size: 8.5px; font-weight: 800; color: var(--text-3); letter-spacing: 0.1em; }
.sink-select { height: 26px; max-width: 150px; font-size: 10.5px; padding: 0 4px; }
.rec-group { padding: 2px 4px; border-radius: 8px; border: 1px solid var(--line); background: rgba(4, 8, 14, 0.45); }
.rec-btn { display: inline-flex; align-items: center; gap: 5px; height: 22px; padding: 0 8px; border-radius: 5px; border: 1px solid rgba(255, 77, 90, 0.4); color: #ff9aa3; background: rgba(255, 77, 90, 0.08); font-size: 9.5px; font-weight: 800; letter-spacing: 0.07em; }
.rec-btn:hover { background: rgba(255, 77, 90, 0.18); color: #fff; }
.rec-btn.on { background: rgba(255, 77, 90, 0.24); color: #fff; border-color: var(--red); }
.rec-btn.on .rec-dot { animation: pulse 1s infinite; }
.rec-btn.paused { border-color: var(--amber); color: #ffd489; background: rgba(255, 176, 32, 0.14); }
.rec-dot { width: 8px; height: 8px; border-radius: 50%; background: var(--red); box-shadow: 0 0 8px rgba(255, 77, 90, 0.7); }
.rec-time { font-size: 11.5px; color: var(--text-2); min-width: 52px; text-align: center; }
.rec-time.live { color: #ff9aa3; }
.tool-buttons { display: flex; align-items: center; gap: 4px; flex: 0 0 auto; }
.tb { height: 30px; padding: 0 8px; border-radius: 7px; display: inline-flex; align-items: center; gap: 5px; border: 1px solid transparent; color: var(--text-1); font-size: 11px; font-weight: 700; background: rgba(255, 255, 255, 0.03); }
.tb:hover { border-color: var(--line-strong); color: var(--text-0); background: rgba(255, 255, 255, 0.06); }
.tb.active { color: var(--accent); border-color: rgba(35, 213, 255, 0.45); background: rgba(35, 213, 255, 0.1); }
.tb.icon-only { padding: 0 8px; }
.q { width: 15px; height: 15px; border-radius: 50%; border: 1.5px solid currentColor; display: inline-flex; align-items: center; justify-content: center; font-size: 10px; font-weight: 800; }
@media (max-width: 1500px) {
  .brand-sub, .tb span:not(.q) { display: none; }
  .tb { padding: 0 7px; }
}
</style>
