<script setup lang="ts">
import { computed, ref } from 'vue'
import { useRouter } from 'vue-router'
import { getDj } from '@/app/dj'
import { getMidiService } from '@/midi/midi-service'
import { GRV6_PROFILE } from '@/midi/mappings/grv6-profile'
import Modal from '@/components/common/Modal.vue'
import Icon from '@/components/common/Icon.vue'

const dj = getDj()
const router = useRouter()
const midi = dj.midiStore
const service = getMidiService()
const open = computed({
  get: () => dj.systemStore.midiWizardOpen,
  set: (v: boolean) => (dj.systemStore.midiWizardOpen = v),
})
const busy = ref(false)

const requestAccess = async () => {
  busy.value = true
  const ok = await service.retryAccess()
  busy.value = false
  if (ok) dj.systemStore.toast('Web MIDI access granted', 'success', 2000)
}

const toggleSim = () => service.setSimulated(!midi.simulated)

const goMonitor = () => {
  open.value = false
  void router.push('/settings/monitor')
}
const goMapping = () => {
  open.value = false
  void router.push('/settings/mapping')
}
</script>

<template>
  <Modal v-model:open="open" title="DDJ-GRV6 Connection" sub="Web MIDI device discovery · permissions · simulated device" width="700px">
    <div class="mw">
      <div class="status-card" :class="midi.permission === 'granted' ? 'ok' : midi.permission === 'denied' ? 'err' : midi.permission === 'unavailable' ? 'err' : 'warn'">
        <div class="sc-title">
          <span class="dot" :class="midi.permission === 'granted' ? 'ok' : midi.permission === 'unknown' ? 'warn' : 'err'" />
          Web MIDI: {{ midi.permission === 'granted' ? 'access granted' : midi.permission === 'denied' ? 'permission denied' : midi.permission === 'unavailable' ? 'not supported' : 'permission required' }}
          <span v-if="midi.grv6Input" class="chip ok">DDJ-GRV6 detected</span>
          <span v-else-if="midi.permission === 'granted'" class="chip warn">DDJ-GRV6 not found</span>
        </div>
        <div v-if="midi.error" class="sc-err">{{ midi.error }}</div>
        <div v-if="midi.permission === 'denied'" class="sc-help">
          The browser blocked MIDI access. Click the lock / site-settings icon in the address bar, allow “MIDI devices” for this site, then retry.
          Web MIDI requires a secure context (<code>https://</code> or <code>http://localhost</code>).
        </div>
        <div v-if="midi.permission === 'unavailable'" class="sc-help">
          Web MIDI is not available in this browser. Use a Chromium-based desktop browser (Chrome, Edge, Opera, Brave). Firefox and Safari do not expose
          the Web MIDI API here, so the DDJ-GRV6 cannot be used with them.
        </div>
        <div class="sc-actions">
          <button class="btn primary" :disabled="busy || !midi.supported" @click="requestAccess">{{ busy ? 'Requesting…' : midi.permission === 'granted' ? 'Re-scan MIDI devices' : 'Allow MIDI access' }}</button>
          <button class="btn" :class="{ active: midi.simulated }" @click="toggleSim">
            {{ midi.simulated ? 'Disconnect simulated DDJ-GRV6' : 'Use simulated DDJ-GRV6 (testing only)' }}
          </button>
        </div>
      </div>

      <ol class="checklist">
        <li>Connect the DDJ-GRV6 to your computer with a USB cable and power it on.</li>
        <li>Close rekordbox / Serato / other DJ software so the controller is not driven by another application.</li>
        <li>Allow MIDI access when the browser asks. The controller appears as <code>DDJ-GRV6</code> (or <code>USB MIDI Device</code> on some systems).</li>
        <li>Any time you reconnect the USB cable, the app re-attaches automatically via MIDI state-change events.</li>
      </ol>

      <div class="cols">
        <div class="col">
          <div class="col-title">MIDI inputs ({{ midi.inputs.length }})</div>
          <div v-for="d in midi.inputs" :key="d.id" class="dev-row" :class="{ grv: d.isGrv6 && d.state === 'connected' }">
            <span class="dot" :class="d.state === 'connected' ? (d.isGrv6 ? 'ok' : 'accent') : 'err'" />
            <div class="grow">
              <div class="ellipsis"><b>{{ d.name }}</b> <span v-if="d.isGrv6" class="grv-tag">GRV6</span></div>
              <div class="tiny muted ellipsis">{{ d.manufacturer || 'Unknown vendor' }} · {{ d.state }} · {{ d.connection }}</div>
            </div>
          </div>
          <div v-if="midi.inputs.length === 0" class="tiny muted">No MIDI inputs — connect the controller or enable the simulated device.</div>
        </div>
        <div class="col">
          <div class="col-title">MIDI outputs ({{ midi.outputs.length }})</div>
          <div v-for="d in midi.outputs" :key="d.id" class="dev-row" :class="{ grv: d.isGrv6 && d.state === 'connected' }">
            <span class="dot" :class="d.state === 'connected' ? (d.isGrv6 ? 'ok' : 'accent') : 'err'" />
            <div class="grow">
              <div class="ellipsis"><b>{{ d.name }}</b> <span v-if="d.isGrv6" class="grv-tag">GRV6</span></div>
              <div class="tiny muted ellipsis">{{ d.manufacturer || 'Unknown vendor' }} · {{ d.state }}</div>
            </div>
          </div>
          <div v-if="midi.outputs.length === 0" class="tiny muted">No MIDI outputs — LED feedback needs a MIDI output port.</div>
        </div>
      </div>

      <div class="profile">
        <div class="col-title">Active profile: {{ GRV6_PROFILE.name }}</div>
        <div class="tiny muted">
          {{ GRV6_PROFILE.counts.controls }} controls · {{ GRV6_PROFILE.counts.variants }} message variants · generated from: {{ GRV6_PROFILE.device.source }}.
          Feedback is sent only for controls documented as MIDI-OUT in the official list.
        </div>
      </div>

      <div class="row gap-8">
        <button class="btn" @click="goMapping"><Icon name="settings" :size="13" /> MIDI Mapping Editor</button>
        <button class="btn" @click="goMonitor"><Icon name="wave" :size="13" /> MIDI Monitor</button>
        <span class="grow" />
        <span class="tiny muted">Messages received: {{ midi.log.filter((l) => l.direction === 'in').length }} in log</span>
      </div>
    </div>
  </Modal>
</template>

<style scoped>
.mw { display: flex; flex-direction: column; gap: 12px; font-size: 12px; }
.status-card { padding: 11px 12px; border-radius: 9px; border: 1px solid var(--line); background: rgba(255, 255, 255, 0.03); display: flex; flex-direction: column; gap: 7px; }
.status-card.ok { border-color: rgba(57, 229, 140, 0.35); }
.status-card.warn { border-color: rgba(255, 176, 32, 0.4); background: rgba(255, 176, 32, 0.05); }
.status-card.err { border-color: rgba(255, 77, 90, 0.45); background: rgba(255, 77, 90, 0.05); }
.sc-title { display: flex; align-items: center; gap: 7px; font-weight: 700; flex-wrap: wrap; }
.sc-err { color: #ff9aa3; font-size: 11.5px; }
.sc-help { color: var(--text-1); font-size: 11.5px; line-height: 1.5; }
.sc-actions { display: flex; gap: 8px; flex-wrap: wrap; }
.checklist { margin: 0; padding-left: 18px; color: var(--text-1); line-height: 1.65; font-size: 11.5px; }
code { font-family: var(--mono); font-size: 10.5px; background: rgba(255, 255, 255, 0.07); padding: 1px 4px; border-radius: 4px; }
.cols { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; }
.col { display: flex; flex-direction: column; gap: 4px; }
.col-title { font-size: 9.5px; font-weight: 800; letter-spacing: 0.09em; text-transform: uppercase; color: var(--text-3); margin-bottom: 2px; }
.dev-row { display: flex; align-items: center; gap: 7px; padding: 5px 7px; border-radius: 6px; background: rgba(255, 255, 255, 0.025); border: 1px solid transparent; }
.dev-row.grv { border-color: rgba(57, 229, 140, 0.3); background: rgba(57, 229, 140, 0.05); }
.grv-tag { font-size: 8.5px; font-weight: 800; color: #041018; background: var(--green); padding: 1px 4px; border-radius: 3px; margin-left: 4px; }
.profile { padding: 8px 10px; border-radius: 8px; background: rgba(35, 213, 255, 0.05); border: 1px solid rgba(35, 213, 255, 0.15); }
</style>
