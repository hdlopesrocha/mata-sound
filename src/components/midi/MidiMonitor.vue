<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import { getDj } from '@/app/dj'
import type { MidiLogEntry } from '@/types'
import { describeMidiType } from '@/midi/parsers/midi-messages'

const dj = getDj()
const midi = dj.midiStore
const direction = ref<'all' | 'in' | 'out'>('all')
const search = ref('')
const pinned = ref(true)
const listRef = ref<HTMLDivElement | null>(null)

const filtered = computed<MidiLogEntry[]>(() => {
  const q = search.value.trim().toLowerCase()
  return midi.log.filter((l) => {
    if (direction.value !== 'all' && l.direction !== direction.value) return false
    if (!q) return true
    return (
      l.hex.toLowerCase().includes(q) ||
      l.summary.toLowerCase().includes(q) ||
      (l.controlName ?? '').toLowerCase().includes(q) ||
      (l.action ?? '').toLowerCase().includes(q) ||
      (l.deviceName ?? '').toLowerCase().includes(q)
    )
  })
})
const shown = computed(() => filtered.value.slice(-400))

watch(
  () => midi.log.length,
  async () => {
    if (!pinned.value) return
    await nextTick()
    if (listRef.value) listRef.value.scrollTop = listRef.value.scrollHeight
  },
)

const fmtTime = (ts: number) => {
  const d = new Date(ts)
  return `${d.toTimeString().slice(0, 8)}.${d.getMilliseconds().toString().padStart(3, '0')}`
}
const inCount = computed(() => midi.log.filter((l) => l.direction === 'in').length)

const exportLog = () => {
  const data = {
    exportedAt: new Date().toISOString(),
    deviceProfile: 'AlphaTheta DDJ-GRV6 (official profile)',
    note: 'MIDI monitor log exported from MATA Sound. direction "in" = controller → app, "out" = app → controller.',
    entries: filtered.value.map((l) => ({
      time: new Date(l.timestamp).toISOString(),
      direction: l.direction,
      device: l.deviceName,
      hex: l.hex,
      type: l.type,
      channel: l.channel === null ? null : l.channel + 1,
      data1: l.number,
      value: l.value,
      recognizedControl: l.controlName ?? null,
      mappedAction: l.action ?? null,
    })),
  }
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = `mata-sound-midi-log-${Date.now()}.json`
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 2000)
  dj.systemStore.toast(`Exported ${filtered.value.length} log entries`, 'success', 2000)
}
</script>

<template>
  <div class="monitor">
    <div class="bar">
      <div class="seg">
        <button v-for="d in (['all', 'in', 'out'] as const)" :key="d" :class="{ on: direction === d }" @click="direction = d">
          {{ d === 'all' ? 'All' : d === 'in' ? 'MIDI IN' : 'MIDI OUT' }}
        </button>
      </div>
      <input v-model="search" type="search" placeholder="Filter hex, control, action…" class="search" />
      <span class="grow" />
      <span class="stat mono">IN {{ inCount }} · TOTAL {{ midi.log.length }}</span>
      <span class="stat mono" data-tip="Time between receiving a Web MIDI message and dispatching the mapped application action">LATENCY avg {{ midi.latency.avgMs.toFixed(2) }} ms · max {{ midi.latency.maxMs.toFixed(2) }} ms</span>
      <button class="btn xs" :class="{ active: midi.logPaused }" @click="midi.logPaused = !midi.logPaused">{{ midi.logPaused ? 'Resume' : 'Pause' }}</button>
      <button class="btn xs" :class="{ active: pinned }" data-tip="Auto-scroll to newest message" @click="pinned = !pinned">Follow</button>
      <button class="btn xs" @click="exportLog">Export JSON</button>
      <button class="btn xs danger" @click="midi.clearLog()">Clear</button>
    </div>
    <div class="hint tiny muted">
      Live monitor of real Web MIDI messages and MIDI-OUT feedback. Input: controller → app. Output: app → controller (only documented LED / meter / indicator messages).
      <template v-if="midi.simulated"> The simulated DDJ-GRV6 is active — messages tagged <b>simulated</b> are generated in-app, not by hardware.</template>
    </div>
    <div ref="listRef" class="table-wrap scroll-y">
      <table class="mono-table">
        <thead>
          <tr>
            <th class="w-time">Time</th>
            <th class="w-dir">Dir</th>
            <th class="w-dev">Device</th>
            <th class="w-hex">Raw bytes</th>
            <th class="w-type">Message</th>
            <th class="w-ctl">Recognised control</th>
            <th>Mapped application action</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="l in shown" :key="l.id" :class="[l.direction, { sim: l.deviceName.includes('simulated') }]">
            <td class="w-time">{{ fmtTime(l.timestamp) }}</td>
            <td class="w-dir"><span class="dir-chip" :class="l.direction">{{ l.direction === 'in' ? 'IN' : 'OUT' }}</span></td>
            <td class="w-dev ellipsis" :title="l.deviceName">{{ l.deviceName }}</td>
            <td class="w-hex hex">{{ l.hex }}</td>
            <td class="w-type">{{ describeMidiType(l.type) }}<template v-if="l.channel !== null"> · ch{{ l.channel + 1 }}</template><template v-if="l.number !== null"> · {{ l.type === 'cc' ? 'CC' : '#' }}{{ l.number }}</template> · {{ l.value }}</td>
            <td class="w-ctl ellipsis">{{ l.controlName ?? '—' }}</td>
            <td class="ellipsis">{{ l.action ?? '—' }}</td>
          </tr>
        </tbody>
      </table>
      <div v-if="shown.length === 0" class="empty tiny muted">
        No MIDI messages yet. Connect a DDJ-GRV6 (or enable the simulated device in the MIDI tab) and move a control — every message will appear here with its raw bytes, the recognised hardware control and the mapped application action.
      </div>
    </div>
  </div>
</template>

<style scoped>
.monitor { display: flex; flex-direction: column; gap: 8px; min-height: 0; height: 100%; }
.bar { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
.seg { display: flex; gap: 2px; padding: 2px; border-radius: 6px; background: rgba(4, 8, 14, 0.6); border: 1px solid var(--line); }
.seg button { height: 22px; padding: 0 9px; border-radius: 4px; font-size: 10px; font-weight: 800; color: var(--text-2); }
.seg button.on { background: rgba(35, 213, 255, 0.15); color: var(--accent); }
.search { width: 220px; height: 26px; }
.stat { font-size: 10px; color: var(--text-2); white-space: nowrap; }
.hint { line-height: 1.4; }
.table-wrap { flex: 1 1 auto; min-height: 200px; overflow: auto; border: 1px solid var(--line); border-radius: 8px; background: rgba(4, 7, 12, 0.65); }
.mono-table { width: 100%; border-collapse: collapse; font-family: var(--mono); font-size: 10.5px; table-layout: fixed; }
.mono-table th { position: sticky; top: 0; z-index: 2; text-align: left; padding: 6px 7px; font-family: var(--font); font-size: 9px; font-weight: 800; letter-spacing: 0.08em; text-transform: uppercase; color: var(--text-3); background: rgba(10, 15, 25, 0.98); border-bottom: 1px solid var(--line); white-space: nowrap; }
.mono-table td { padding: 3px 7px; border-bottom: 1px solid rgba(120, 150, 200, 0.06); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.w-time { width: 88px; color: var(--text-2); }
.w-dir { width: 46px; }
.w-dev { width: 140px; color: var(--text-2); }
.w-hex { width: 100px; color: #bfe9ff; }
.w-type { width: 190px; color: var(--text-1); }
.w-ctl { width: 150px; color: var(--text-0); }
.dir-chip { display: inline-block; padding: 1px 5px; border-radius: 3px; font-size: 9px; font-weight: 800; }
.dir-chip.in { background: rgba(35, 213, 255, 0.16); color: var(--accent); }
.dir-chip.out { background: rgba(57, 229, 140, 0.14); color: var(--green); }
tr.out td { color: #9fdcbd; }
tr.sim td { background: rgba(255, 176, 32, 0.035); }
.empty { padding: 26px 18px; text-align: center; line-height: 1.6; font-family: var(--font); font-size: 12px; }
</style>
