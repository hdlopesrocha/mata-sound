<script setup lang="ts">
import { computed, onMounted, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { getDj } from '@/app/dj'
import { getMidiService } from '@/midi/midi-service'
import { GRV6_PROFILE } from '@/midi/mappings/grv6-profile'
import MidiMappingEditor from '@/components/midi/MidiMappingEditor.vue'
import MidiMonitor from '@/components/midi/MidiMonitor.vue'
import HardwareTestPanel from '@/components/midi/HardwareTestPanel.vue'
import DiagnosticsPanel from '@/components/settings/DiagnosticsPanel.vue'
import Icon from '@/components/common/Icon.vue'
import { formatDb } from '@/utils/audio-math'

const dj = getDj()
const route = useRoute()
const router = useRouter()
const system = dj.systemStore
const midi = dj.midiStore
const service = getMidiService()

type TabId = 'audio' | 'midi' | 'mapping' | 'monitor' | 'hardware' | 'diagnostics' | 'shortcuts' | 'about'
const TABS: Array<{ id: TabId; label: string; icon: string }> = [
  { id: 'audio', label: 'Audio', icon: 'speaker' },
  { id: 'midi', label: 'Controller', icon: 'usb' },
  { id: 'mapping', label: 'Mapping Editor', icon: 'settings' },
  { id: 'monitor', label: 'MIDI Monitor', icon: 'wave' },
  { id: 'hardware', label: 'Hardware Test', icon: 'pads' },
  { id: 'diagnostics', label: 'Diagnostics', icon: 'fx' },
  { id: 'shortcuts', label: 'Shortcuts', icon: 'key' },
  { id: 'about', label: 'About', icon: 'library' },
]
const tab = computed<TabId>(() => {
  const t = route.params.tab as string | undefined
  return (TABS.some((x) => x.id === t) ? t : 'audio') as TabId
})
const setTab = (id: TabId) => void router.replace(`/settings/${id}`)
const back = () => void router.push('/')

const outputs = computed(() => system.audio.devices.filter((d) => d.kind === 'audiooutput'))
const settings = computed(() => system.settings)
const persist = () => void dj.persistSettings()

const onMidiSelect = () => {
  settings.value.externalMidiInputId = midi.selectedInputId
  settings.value.externalMidiOutputId = midi.selectedOutputId
  persist()
}
const selectSim = (on: boolean) => service.setSimulated(on)
const retry = () => void service.retryAccess()

const audioSummary = computed(() => system.audio.diagnostics)
const openWizard = () => (system.audioWizardOpen = true)
const openMidiWizard = () => (system.midiWizardOpen = true)

const SHORTCUTS: Array<[string, string]> = [
  ['F1 – F4', 'Focus deck A / B / C / D'],
  ['Space', 'Play / pause focused deck'],
  ['C (hold)', 'CUE: during playback pause & return to the main cue · while paused/stopped set & save the main cue at the current position and preview while held (release pauses there, Play continues playback) · after a Hot Cue, CUE always returns to the original main cue without overwriting it'],
  ['Shift + C', 'SET CUE: manually store the main cue at the current position (quantized when Quantize is ON) — independent of Hot Cues'],
  ['1–8 (Hot Cue)', 'Hot Cues A–H: empty pad saves · assigned pad jumps & plays · SHIFT-click/right-click deletes · never changes the main CUE'],
  ['S', 'Beat Sync focused deck'],
  ['L', '4-beat auto loop toggle'],
  ['Q / K / V', 'Quantize / Key Lock / Vinyl mode toggle'],
  ['P', 'Preview selected library track in headphones'],
  ['← / →', 'Beat jump −4 / +4 beats (SHIFT: ±1)'],
  ['[ / ]', 'Pitch nudge −0.5% / +0.5%'],
  ['−', 'Cycle tempo range'],
  ['1 – 8', 'Pads 1–8 of the focused deck (hold for momentary pads)'],
  ['Esc', 'Stop preview'],
]

onMounted(() => {
  void dj.refreshAudioDevices()
})
watch(
  () => route.params.tab,
  () => {
    if (tab.value === 'monitor') midi.logPaused = false
  },
)

const FORMATS = 'WAV · MP3 · FLAC · AAC/M4A · OGG/Opus (everything the browser can decode)'
</script>

<template>
  <div class="settings">
    <div class="settings-head">
      <button class="btn sm" @click="back"><Icon name="chevronRight" :size="12" style="transform: rotate(180deg)" /> Back to decks</button>
      <div class="sh-title">Settings</div>
      <div class="tabs">
        <button v-for="t in TABS" :key="t.id" class="tab" :class="{ on: tab === t.id }" @click="setTab(t.id)">
          <Icon :name="t.icon" :size="13" /> {{ t.label }}
        </button>
      </div>
    </div>

    <div class="settings-body" :class="{ fill: tab === 'mapping' || tab === 'monitor' }">
      <!-- AUDIO TAB -->
      <div v-if="tab === 'audio'" class="pane two-col">
        <section class="card">
          <div class="card-title">Audio engine</div>
          <p class="text">
            MATA Sound renders everything with the Web Audio API: four deck worklets, per-deck Groove Circuit processors, Pad FX, the mixer graph, Beat FX,
            Sound Color FX, a master limiter, a master recorder and metering. Sample rate and buffer latency are chosen by the browser/OS.
          </p>
          <div class="kv"><span>Context</span><b class="mono">{{ audioSummary?.contextState ?? '—' }} · {{ audioSummary?.sampleRate ?? 0 }} Hz</b></div>
          <div class="kv"><span>baseLatency / outputLatency</span><b class="mono">{{ audioSummary ? audioSummary.baseLatencyMs.toFixed(1) + ' ms / ' + audioSummary.outputLatencyMs.toFixed(1) + ' ms' : '—' }}</b></div>
          <div class="kv"><span>Master output device</span><b class="mono">{{ settings.audio.masterSinkId === 'default' ? 'System default' : outputs.find((d) => d.deviceId === settings.audio.masterSinkId)?.label ?? settings.audio.masterSinkId }}</b></div>
          <div class="kv"><span>Headphone monitoring</span><b class="mono">{{ settings.audio.headphoneMode }} · {{ dj.engine.output?.isHeadphoneRouted ? 'routed' : 'not routed' }}</b></div>
          <div class="row gap-8" style="margin-top: 8px">
            <button class="btn primary" @click="openWizard">Open Audio Setup wizard</button>
            <button class="btn" @click="setTab('diagnostics')">Diagnostics</button>
          </div>
        </section>

        <section class="card">
          <div class="card-title">Workspace &amp; visuals</div>
          <label class="field">
            <span>Workspace layout</span>
            <select v-model="settings.layout" @change="persist">
              <option value="studio">Studio — four decks with central mixer</option>
              <option value="wide">Wide — decks in a row, mixer on the right</option>
            </select>
          </label>
          <label class="field">
            <span>Waveform zoom · {{ settings.waveformZoom.toFixed(2) }}×</span>
            <input v-model.number="settings.waveformZoom" type="range" min="0.5" max="4" step="0.05" />
          </label>
          <label class="field chk"><input v-model="settings.showBeatGrid" type="checkbox" @change="persist" /> Show beat grid on deck waveforms</label>
          <label class="field chk"><input v-model="settings.autoAnalyze" type="checkbox" @change="persist" /> Analyse imported tracks automatically (Web Workers)</label>
          <label class="field chk"><input v-model="settings.showTooltips" type="checkbox" @change="persist" /> Show tooltips</label>
          <p class="text small">Layouts are applied live. The Groove Circuit stays permanently visible in both layouts. Waveform zoom can also be changed with SHIFT + Smart Rotary Selector or the mouse wheel over a waveform.</p>
        </section>

        <section class="card">
          <div class="card-title">Master limiter &amp; recording</div>
          <div class="kv"><span>Limiter</span><b class="mono">{{ dj.mixerStore.mixer.limiterEnabled ? 'on' : 'off' }} · threshold {{ dj.mixerStore.mixer.limiterThresholdDb }} dBFS · GR {{ formatDb(dj.mixerStore.mixer.limiterReductionDb) }}</b></div>
          <p class="text small">
            The limiter sits after the master sum (and Beat FX) and before the master level, booth output and recording tap. It uses instant attack and a
            180 ms release; output is hard-bounded at 0.985 to prevent clipping. Recording captures the post-mixer, post-FX, post-limiter, post-master-level
            stereo signal as 16-bit PCM and exports WAV. The microphone is only included if you explicitly enable it in Audio Setup.
          </p>
          <div class="kv"><span>Last recording</span><b class="mono">{{ system.recording.lastFileName ?? 'none yet' }}{{ system.recording.hasRecording ? ' · ' + (system.recording.lastSizeBytes / 1048576).toFixed(1) + ' MB' : '' }}</b></div>
        </section>

        <section class="card">
          <div class="card-title">Supported audio formats</div>
          <p class="text">{{ FORMATS }}. Tracks are decoded with the browser's decoder, analysed in Web Workers and stored locally — audio files never leave this computer.</p>
        </section>
      </div>

      <!-- MIDI / CONTROLLER TAB -->
      <div v-else-if="tab === 'midi'" class="pane two-col">
        <section class="card">
          <div class="card-title">Web MIDI status</div>
          <div class="kv"><span>Browser support</span><b class="mono">{{ midi.supported ? 'yes' : 'no' }}</b></div>
          <div class="kv"><span>Permission</span><b class="mono">{{ midi.permission }}</b></div>
          <div class="kv"><span>DDJ-GRV6 input</span><b class="mono">{{ midi.grv6Input?.name ?? 'not detected' }}</b></div>
          <div class="kv"><span>DDJ-GRV6 output</span><b class="mono">{{ midi.grv6Output?.name ?? 'not detected' }}</b></div>
          <div v-if="midi.error" class="text small err">{{ midi.error }}</div>
          <div class="row gap-8" style="margin-top: 8px">
            <button class="btn primary" @click="retry">Request / re-scan MIDI access</button>
            <button class="btn" @click="openMidiWizard">Connection wizard</button>
          </div>
        </section>

        <section class="card">
          <div class="card-title">Device selection</div>
          <label class="field">
            <span>MIDI input (controller messages)</span>
            <select v-model="midi.selectedInputId" @change="onMidiSelect">
              <option value="">Auto (prefer DDJ-GRV6)</option>
              <option v-for="d in midi.inputs" :key="d.id" :value="d.id">{{ d.name }}{{ d.isGrv6 ? ' · GRV6' : '' }} · {{ d.state }}</option>
            </select>
          </label>
          <label class="field">
            <span>MIDI output (LED feedback)</span>
            <select v-model="midi.selectedOutputId" @change="onMidiSelect">
              <option value="">Auto (prefer DDJ-GRV6)</option>
              <option v-for="d in midi.outputs" :key="d.id" :value="d.id">{{ d.name }}{{ d.isGrv6 ? ' · GRV6' : '' }} · {{ d.state }}</option>
            </select>
          </label>
          <label class="field chk"><input type="checkbox" :checked="midi.simulated" @change="selectSim(($event.target as HTMLInputElement).checked)" /> Use simulated DDJ-GRV6 (testing without hardware — clearly labelled in the UI)</label>
          <label class="field chk"><input v-model="settings.midiFeedbackEnabled" type="checkbox" @change="persist" /> Send documented LED / level-meter / beat-indicator feedback</label>
          <p class="text small">Multiple MIDI devices can be connected simultaneously; every input is attached and the mapping engine processes all incoming messages. Input/output selection only affects MIDI-OUT feedback routing.</p>
        </section>

        <section class="card">
          <div class="card-title">Official profile</div>
          <div class="kv"><span>Profile</span><b class="mono">{{ GRV6_PROFILE.name }}</b></div>
          <div class="kv"><span>Controls / variants</span><b class="mono">{{ GRV6_PROFILE.counts.controls }} / {{ GRV6_PROFILE.counts.variants }}</b></div>
          <div class="kv"><span>Source</span><b class="mono">List of MIDI messages (E1, 2024)</b></div>
          <p class="text small">
            Channel map: decks 1–4 on MIDI channels 1–4; pads on channels 8/9, 10/11, 12/13, 14/15 (non-shift/shift); effects on channel 5; browse/global
            on channel 7; MIDI-OUT on channel 16 (LOAD and jog indicators) plus echoed LED notes and CC2/CC100 indicators.
          </p>
          <p class="text small">All controls, Shift combinations, LED feedback capability and limitations are listed in <code>docs/MIDI_GRV6.md</code>. The MIDI Mapping Editor lets you inspect, reassign, learn and reset every variant.</p>
          <div class="row gap-8">
            <button class="btn" @click="setTab('mapping')">Open Mapping Editor</button>
            <button class="btn" @click="setTab('monitor')">Open MIDI Monitor</button>
            <button class="btn" @click="setTab('hardware')">Hardware Test Mode</button>
          </div>
        </section>
      </div>

      <MidiMappingEditor v-else-if="tab === 'mapping'" />
      <MidiMonitor v-else-if="tab === 'monitor'" />
      <HardwareTestPanel v-else-if="tab === 'hardware'" />
      <DiagnosticsPanel v-else-if="tab === 'diagnostics'" />

      <!-- SHORTCUTS -->
      <div v-else-if="tab === 'shortcuts'" class="pane two-col">
        <section class="card">
          <div class="card-title">Keyboard shortcuts</div>
          <div v-for="[k, d] in SHORTCUTS" :key="k" class="kv"><span class="kbd">{{ k }}</span><b>{{ d }}</b></div>
        </section>
        <section class="card">
          <div class="card-title">Mouse &amp; touch interactions</div>
          <ul class="list">
            <li>Knobs: drag vertically (SHIFT = fine), mouse wheel = fine steps, double-click = reset.</li>
            <li>Faders: drag the cap, arrow keys when focused, double-click = default position.</li>
            <li>Waveform: click to seek, wheel to zoom; overview strip: click to jump across the track.</li>
            <li>Jog wheel (deck): drag up/down to scratch; hold SHIFT while dragging to search.</li>
            <li>Hot cue pads A–H: click an empty pad to save the current position, click an assigned pad to jump and play, right-click or SHIFT-click to delete. With Quantize ON, placement and triggering snap to the beat grid; each pad has its own colour and is shown on the waveform and overview; all cues are saved per track and restored on reload. Hot cues are completely independent from the main CUE: creating, triggering, modifying or deleting a hot cue never moves or resets the main cue, and CUE always returns to the main cue selected with SET CUE / Shift+C.</li>
            <li>Library rows: click selects, double-click loads to the focused deck; buttons A B C D load directly.</li>
            <li>Drag &amp; drop audio files or folders onto the library panel to import.</li>
          </ul>
        </section>
      </div>

      <!-- ABOUT -->
      <div v-else-if="tab === 'about'" class="pane two-col">
        <section class="card">
          <div class="card-title">MATA Sound 1.0.0</div>
          <p class="text">
            A professional, independent browser DJ workstation built for the AlphaTheta DDJ-GRV6 with Vue 3, TypeScript, Pinia, Web Audio API + AudioWorklet,
            Web Workers, Web MIDI, IndexedDB and OPFS. It does not use or depend on rekordbox or Serato.
          </p>
          <p class="text small">
            Hardware mapping source: <b>{{ GRV6_PROFILE.device.source }}</b> (AlphaTheta, 2024), accessed {{ GRV6_PROFILE.device.accessed }}.
            All MIDI messages in the mapping database were generated from and verified against that document; the single community-observed alias (Smart
            Rotary tilt-right note 0x3E) is explicitly flagged in the mapping editor and documentation.
          </p>
        </section>
        <section class="card">
          <div class="card-title">Implemented vs. not implemented (honest summary)</div>
          <ul class="list">
            <li><b>Implemented:</b> four real-audio decks, mixer with 3-band EQ/filter/crossfader curves/limiter, PFL cue + headphone mix, master + headphone + booth routing (where browser allows), Beat FX (19 real DSP effects), Sound Color FX (7), Groove Circuit (heuristic 4-layer DSP, clearly labelled), performance pads (8 modes), jog scratch/bend/search, key lock (WSOLA), loops, beat jump, quantize, sampler, library import + background analysis (BPM, key, 3-band waveform, beat grid), playlists/smart playlists/favourites/history, preview, recording to WAV, MIDI diagnostics/monitor/mapping editor/hardware test mode.</li>
            <li><b>Not implemented / limits:</b> AI stem separation (only heuristic Spectral DSP is provided; no model is bundled), microphone input unless explicitly enabled, fader-start MIDI messages (recognised but ignored), MIDI-OUT feedback for controls the official list marks “–”, independent headphone monitoring on browsers without setSinkId (split-cue fallback is provided), fixed latency guarantees.</li>
            <li><b>Validation status:</b> automated tests + browser tests + simulated MIDI fixtures pass; <b>physical DDJ-GRV6 hardware validation has not been performed</b> in this environment. See <code>docs/TESTING.md</code> and <code>docs/FEATURES.md</code>.</li>
          </ul>
        </section>
      </div>
    </div>
  </div>
</template>

<style scoped>
.settings { flex: 1 1 auto; min-height: 0; display: flex; flex-direction: column; overflow: hidden; }
.settings-head { display: flex; align-items: center; gap: 10px; padding: 8px 14px; border-bottom: 1px solid var(--line); background: rgba(8, 13, 22, 0.6); flex-wrap: wrap; }
.sh-title { font-size: 14px; font-weight: 800; letter-spacing: 0.06em; }
.tabs { display: flex; gap: 3px; flex-wrap: wrap; }
.tab { display: inline-flex; align-items: center; gap: 5px; height: 27px; padding: 0 10px; border-radius: 6px; border: 1px solid var(--line); background: rgba(255, 255, 255, 0.03); color: var(--text-2); font-size: 11px; font-weight: 700; }
.tab:hover { color: var(--text-0); border-color: var(--line-strong); }
.tab.on { color: var(--accent); border-color: rgba(35, 213, 255, 0.55); background: rgba(35, 213, 255, 0.11); }
.settings-body { flex: 1 1 auto; min-height: 0; overflow-y: auto; padding: 12px 14px 18px; }
.settings-body.fill { overflow: hidden; padding: 10px 14px 12px; display: flex; flex-direction: column; }
.pane.two-col { display: grid; grid-template-columns: repeat(auto-fit, minmax(360px, 1fr)); gap: 10px; align-items: start; }
.card { padding: 12px 14px; border-radius: 10px; border: 1px solid var(--line); background: rgba(255, 255, 255, 0.027); display: flex; flex-direction: column; gap: 6px; min-width: 0; }
.card-title { font-size: 10.5px; font-weight: 800; letter-spacing: 0.1em; text-transform: uppercase; color: var(--accent); margin-bottom: 2px; }
.text { margin: 0; font-size: 12px; color: var(--text-1); line-height: 1.55; }
.text.small { font-size: 11px; color: var(--text-2); }
.text.err { color: #ff9aa3; }
.kv { display: flex; justify-content: space-between; gap: 10px; font-size: 11.5px; padding: 3px 0; border-bottom: 1px dashed rgba(120, 150, 200, 0.09); }
.kv span { color: var(--text-2); flex: 0 0 auto; }
.kv b { font-weight: 600; text-align: right; min-width: 0; overflow-wrap: anywhere; }
.kbd { font-family: var(--mono); font-size: 10.5px; color: var(--text-0) !important; background: rgba(255, 255, 255, 0.05); border: 1px solid var(--line-strong); border-radius: 4px; padding: 1px 6px; }
.field { display: flex; flex-direction: column; gap: 3px; font-size: 11px; color: var(--text-2); }
.field.chk { flex-direction: row; align-items: center; gap: 6px; color: var(--text-1); font-size: 11.5px; }
.field select { height: 27px; }
.field input[type='range'] { accent-color: var(--accent); }
.list { margin: 0; padding-left: 17px; font-size: 11.5px; color: var(--text-1); line-height: 1.65; }
code { font-family: var(--mono); font-size: 10.5px; background: rgba(255, 255, 255, 0.07); padding: 1px 4px; border-radius: 4px; }
</style>
