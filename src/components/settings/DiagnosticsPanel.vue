<script setup lang="ts">
import { computed, ref } from 'vue'
import { getDj } from '@/app/dj'
import { getMidiService } from '@/midi/midi-service'
import { assetStore } from '@/services/db'

const dj = getDj()
const system = dj.systemStore
const midi = dj.midiStore
const d = computed(() => system.audio.diagnostics)
const copied = ref(false)
const storageInfo = ref<{ usageMb: number; quotaMb: number } | null>(null)

const refreshStorage = async () => {
  try {
    if (navigator.storage?.estimate) {
      const est = await navigator.storage.estimate()
      storageInfo.value = { usageMb: (est.usage ?? 0) / 1048576, quotaMb: (est.quota ?? 0) / 1048576 }
    }
  } catch { /* ignore */ }
}
void refreshStorage()

const yes = (b: boolean | undefined) => (b ? 'yes' : 'no')
const fmt = (v: number | null | undefined, suffix = '', digits = 1) => (v === null || v === undefined ? 'n/a' : `${v.toFixed(digits)}${suffix}`)

const snapshot = computed(() => ({
  engine: d.value,
  audio: { ...system.audio, devices: system.audio.devices.length, diagnostics: undefined },
  midi: {
    supported: midi.supported,
    permission: midi.permission,
    simulated: midi.simulated,
    inputs: midi.inputs.map((i) => `${i.name} (${i.state})`),
    outputs: midi.outputs.map((i) => `${i.name} (${i.state})`),
    latency: midi.latency,
    logEntries: midi.log.length,
    overrides: midi.overrides.length,
  },
  library: { tracks: dj.libraryStore.tracks.length, analyzed: dj.libraryStore.analyzedCount, assetBackend: assetStore.backend },
  decks: dj.deckStore.decks.map((deck) => ({ deck: deck.id, loaded: deck.loaded, playing: deck.playing, loadTimeMs: deck.loadTimeMs, bpm: deck.bpm })),
  settings: { layout: system.settings.layout, sampleRatePreference: system.settings.audio.sampleRatePreference, latencyHint: system.settings.audio.latencyHint },
}))

const copy = async () => {
  try {
    await navigator.clipboard.writeText(JSON.stringify(snapshot.value, null, 2))
    copied.value = true
    setTimeout(() => (copied.value = false), 1800)
  } catch (err) {
    system.toast(`Clipboard unavailable: ${String(err)}`, 'warning', 2000)
  }
}
void getMidiService
</script>

<template>
  <div class="diag">
    <div class="row gap-8">
      <span class="tiny muted">Live diagnostics refresh every 500 ms. Measurements are browser-reported; latency cannot be guaranteed by a fixed number.</span>
      <span class="grow" />
      <button class="btn sm" @click="copy">{{ copied ? 'Copied ✓' : 'Copy diagnostics JSON' }}</button>
    </div>
    <div class="cards">
      <div class="card">
        <div class="card-title">Audio engine</div>
        <div class="kv"><span>Context state</span><b class="mono">{{ d?.contextState ?? '—' }}</b></div>
        <div class="kv"><span>Sample rate</span><b class="mono">{{ d?.sampleRate ? d.sampleRate + ' Hz' : '—' }}</b></div>
        <div class="kv"><span>baseLatency (processing)</span><b class="mono">{{ fmt(d?.baseLatencyMs, ' ms', 2) }}</b></div>
        <div class="kv"><span>outputLatency</span><b class="mono">{{ fmt(d?.outputLatencyMs, ' ms', 2) }}</b></div>
        <div class="kv"><span>Render load avg (AudioRenderCapacity)</span><b class="mono">{{ d?.renderLoadAvg != null ? (d.renderLoadAvg * 100).toFixed(2) + '%' : 'n/a (API unavailable)' }}</b></div>
        <div class="kv"><span>Render load peak</span><b class="mono">{{ d?.renderLoadPeak != null ? (d.renderLoadPeak * 100).toFixed(2) + '%' : 'n/a' }}</b></div>
        <div class="kv"><span>Underrun ratio</span><b class="mono">{{ d?.underrunRatio != null ? (d.underrunRatio * 100).toFixed(3) + '%' : 'not observable in this browser' }}</b></div>
        <div class="kv"><span>Limiter gain reduction</span><b class="mono">{{ fmt(d?.limiterReductionDb, ' dB', 2) }}</b></div>
        <div class="kv"><span>Last track load (PCM → worklet)</span><b class="mono">{{ d?.lastLoadTimeMs != null ? d.lastLoadTimeMs + ' ms' : 'n/a' }}</b></div>
        <div class="kv"><span>Cross-origin isolated</span><b class="mono">{{ yes(d?.crossOriginIsolated) }}</b></div>
        <div class="kv"><span>SharedArrayBuffer available</span><b class="mono">{{ yes(d?.sharedArrayBuffer) }}</b></div>
      </div>
      <div class="card">
        <div class="card-title">Output routing support</div>
        <div class="kv"><span>AudioContext.setSinkId()</span><b class="mono">{{ yes(d?.setSinkIdSupported) }}</b></div>
        <div class="kv"><span>HTMLMediaElement.setSinkId()</span><b class="mono">{{ yes(d?.mediaElementSinkSupported) }}</b></div>
        <div class="kv"><span>Master sink</span><b class="mono ellipsis">{{ system.settings.audio.masterSinkId || 'default' }}</b></div>
        <div class="kv"><span>Headphone mode</span><b class="mono">{{ system.settings.audio.headphoneMode }}</b></div>
        <div class="kv"><span>Headphone routed</span><b class="mono">{{ yes(dj.engine.output?.isHeadphoneRouted) }}</b></div>
        <div class="kv"><span>Booth routed</span><b class="mono">{{ yes(dj.engine.output?.isBoothRouted) }}</b></div>
        <div class="card-title" style="margin-top: 10px">MIDI</div>
        <div class="kv"><span>Web MIDI</span><b class="mono">{{ midi.permission }}</b></div>
        <div class="kv"><span>Inputs / outputs</span><b class="mono">{{ midi.inputs.length }} / {{ midi.outputs.length }}</b></div>
        <div class="kv"><span>Simulated device</span><b class="mono">{{ yes(midi.simulated) }}</b></div>
        <div class="kv"><span>MIDI → action latency (last / avg / max)</span><b class="mono">{{ midi.latency.lastMs.toFixed(2) }} / {{ midi.latency.avgMs.toFixed(2) }} / {{ midi.latency.maxMs.toFixed(2) }} ms</b></div>
        <div class="kv"><span>Feedback messages sent</span><b class="mono">{{ midi.feedbackCount }}</b></div>
        <div class="kv"><span>Mapping overrides</span><b class="mono">{{ midi.overrides.length }}</b></div>
      </div>
      <div class="card">
        <div class="card-title">Library &amp; storage</div>
        <div class="kv"><span>Asset backend</span><b class="mono">{{ assetStore.backend === 'opfs' ? 'OPFS (Origin Private File System)' : 'IndexedDB' }}</b></div>
        <div class="kv"><span>Tracks</span><b class="mono">{{ dj.libraryStore.tracks.length }} ({{ dj.libraryStore.analyzedCount }} analysed)</b></div>
        <div class="kv"><span>Playlists / smart playlists</span><b class="mono">{{ dj.libraryStore.playlists.length }} / {{ dj.libraryStore.smartPlaylists.length }}</b></div>
        <div class="kv"><span>History entries</span><b class="mono">{{ dj.libraryStore.history.length }}</b></div>
        <div class="kv"><span>Storage estimate</span><b class="mono">{{ storageInfo ? storageInfo.usageMb.toFixed(1) + ' MB used / ' + storageInfo.quotaMb.toFixed(0) + ' MB quota' : 'n/a' }}</b></div>
        <div class="card-title" style="margin-top: 10px">Decks</div>
        <div v-for="deck in dj.deckStore.decks" :key="deck.id" class="kv">
          <span>Deck {{ 'ABCD'[deck.id] }}</span>
          <b class="mono">{{ deck.loaded ? (deck.playing ? 'playing' : 'paused') : 'empty' }} · {{ deck.loadTimeMs ? deck.loadTimeMs + ' ms load' : '—' }} · {{ deck.bpm ? deck.bpm.toFixed(2) + ' BPM' : '—' }}</b>
        </div>
        <div class="kv"><span>Engine sample rate / hint</span><b class="mono">{{ system.settings.audio.sampleRatePreference ?? 'auto' }} / {{ system.settings.audio.latencyHint }}</b></div>
      </div>
    </div>
    <div class="note tiny muted">
      Audio callback underruns are only directly observable where the browser implements AudioRenderCapacity (Chromium). Where it is unavailable the app reports
      per-worklet processing load in each deck's status and keeps the UI meters running without touching the audio thread. Fixed latency values are never promised.
    </div>
  </div>
</template>

<style scoped>
.diag { display: flex; flex-direction: column; gap: 10px; }
.cards { display: grid; grid-template-columns: repeat(auto-fit, minmax(290px, 1fr)); gap: 10px; }
.card { padding: 11px 12px; border-radius: 9px; border: 1px solid var(--line); background: rgba(255, 255, 255, 0.028); display: flex; flex-direction: column; gap: 4px; min-width: 0; }
.card-title { font-size: 10px; font-weight: 800; letter-spacing: 0.1em; text-transform: uppercase; color: var(--accent); margin-bottom: 3px; }
.kv { display: flex; justify-content: space-between; gap: 10px; font-size: 11px; padding: 2px 0; border-bottom: 1px dashed rgba(120, 150, 200, 0.09); }
.kv span { color: var(--text-2); flex: 0 0 auto; }
.kv b { font-weight: 600; text-align: right; min-width: 0; overflow: hidden; text-overflow: ellipsis; }
.note { line-height: 1.5; }
</style>
