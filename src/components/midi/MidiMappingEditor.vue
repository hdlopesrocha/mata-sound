<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { getDj } from '@/app/dj'
import { getMidiService } from '@/midi/midi-service'
import { GRV6_PROFILE, variantSignature } from '@/midi/mappings/grv6-profile'
import { ACTION_CATALOG, actionLabel } from '@/midi/mappings/action-catalog'
import { flattenProfile, overrideIdFor, type FlatVariant } from '@/midi/mapping-engine'
import type { HardwareSection, MidiMappingOverride } from '@/types'

const dj = getDj()
const service = getMidiService()
const midi = dj.midiStore
const settings = dj.systemStore.settings

const flat = flattenProfile()
const section = ref<'all' | HardwareSection>('all')
const search = ref('')
const shiftFilter = ref<'all' | 'normal' | 'shift'>('all')
const onlyCustom = ref(false)
const limit = ref(160)
const selectedId = ref<string>(flat[0]?.id ?? '')
const pendingAction = ref('')
const importError = ref('')
const importInput = ref<HTMLInputElement | null>(null)

const overrideMap = computed(() => {
  const m = new Map<string, MidiMappingOverride>()
  for (const o of midi.overrides) m.set(o.id, o)
  return m
})
const learnedOverrides = computed(() => midi.overrides.filter((o) => o.learned))

const enriched = computed(() => {
  return flat.map((f) => {
    const ov = overrideMap.value.get(overrideIdFor(f.control, f.variant))
    return {
      ...f,
      ov,
      effectiveAction: ov?.action ?? f.variant.action,
      disabled: !!ov && !ov.enabled,
      customised: !!ov && (ov.action !== f.variant.action || !ov.enabled),
    }
  })
})

const filtered = computed(() => {
  const q = search.value.trim().toLowerCase()
  return enriched.value.filter((f) => {
    if (section.value !== 'all' && f.control.section !== section.value) return false
    if (shiftFilter.value === 'normal' && f.variant.shift) return false
    if (shiftFilter.value === 'shift' && !f.variant.shift) return false
    if (onlyCustom.value && !f.customised) return false
    if (!q) return true
    const sig = variantSignature(f.variant)
    return (
      f.control.id.toLowerCase().includes(q) ||
      f.control.name.toLowerCase().includes(q) ||
      f.control.fig.toLowerCase().includes(q) ||
      (f.variant.description ?? '').toLowerCase().includes(q) ||
      (f.variant.condition ?? '').toLowerCase().includes(q) ||
      f.effectiveAction.toLowerCase().includes(q) ||
      actionLabel(f.effectiveAction).toLowerCase().includes(q) ||
      sig.includes(q)
    )
  })
})
const shown = computed(() => filtered.value.slice(0, limit.value))

const selected = computed(() => enriched.value.find((f) => f.id === selectedId.value) ?? null)
const selectedOfficial = computed<FlatVariant | null>(() => flat.find((f) => f.id === selectedId.value) ?? null)

watch(selectedId, () => {
  const s = selected.value
  pendingAction.value = s ? s.effectiveAction : ''
})
watch(
  () => selected.value?.effectiveAction,
  (v) => {
    if (v) pendingAction.value = v
  },
)

const SECTIONS: Array<{ id: 'all' | HardwareSection; label: string }> = [
  { id: 'all', label: 'All sections' },
  { id: 'browse', label: 'Browse' },
  { id: 'deck', label: 'Deck' },
  { id: 'groove-circuit', label: 'Groove Circuit' },
  { id: 'mixer', label: 'Mixer' },
  { id: 'effect', label: 'Effects' },
  { id: 'pads', label: 'Pads' },
  { id: 'illumination', label: 'MIDI-OUT' },
]

const actionGroups = computed(() => {
  const groups = new Map<string, typeof ACTION_CATALOG>()
  for (const a of ACTION_CATALOG) {
    if (a.id.startsWith('feedback.')) continue
    const arr = groups.get(a.category) ?? []
    arr.push(a)
    groups.set(a.category, arr)
  }
  return Array.from(groups.entries())
})

const channelsText = (channels: number[]) => channels.map((c) => c + 1).join(', ')
const sigText = (v: FlatVariant['variant']) => {
  const base = `${v.type === 'note' ? 'Note' : 'CC'} ${v.number}${v.lsbNumber !== undefined ? ` (+LSB ${v.lsbNumber})` : ''}`
  return `${base} · ch ${channelsText(v.channels)}`
}

const applyAction = async () => {
  const s = selectedOfficial.value
  if (!s) return
  const sig = variantSignature(s.variant)
  if (pendingAction.value === s.variant.action) {
    // back to official: remove action override if it exists
    const id = overrideIdFor(s.control, s.variant)
    if (overrideMap.value.has(id)) await service.removeOverride(id)
    dj.systemStore.toast('Variant restored to the official action', 'info', 1800)
  } else {
    await service.assignActionToVariant(s.control.id, sig, pendingAction.value)
    dj.systemStore.toast(`Mapped ${s.control.name} → ${actionLabel(pendingAction.value)}`, 'success', 2000)
  }
}
const learn = () => {
  const s = selectedOfficial.value
  if (!s) return
  const action = pendingAction.value || s.variant.action
  service.beginLearn(s.control.id, variantSignature(s.variant), action)
}
const toggleDisable = async () => {
  const s = selectedOfficial.value
  const sel = selected.value
  if (!s || !sel) return
  const sig = variantSignature(s.variant)
  if (sel.disabled) {
    const ov = overrideMap.value.get(overrideIdFor(s.control, s.variant))
    if (ov) await service.setOverrideEnabled(ov.id, true)
  } else {
    await service.disableVariant(s.control.id, sig, s.variant.action)
  }
}
const resetControl = async () => {
  const s = selectedOfficial.value
  if (!s) return
  await service.resetControl(s.control.id)
  dj.systemStore.toast(`Reset ${s.control.name} to the official GRV6 profile`, 'success', 2000)
}
const removeOverride = async (id: string) => {
  await service.removeOverride(id)
}
const resetAll = async () => {
  if (!window.confirm('Reset ALL MIDI mappings to the official DDJ-GRV6 profile? Custom actions and learned bindings will be removed.')) return
  await service.resetAllOverrides()
  dj.systemStore.toast('All mappings reset to the official profile', 'success', 2400)
}
const exportJson = () => {
  const blob = new Blob([service.exportOverridesJson()], { type: 'application/json' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = 'mata-sound-midi-mapping.json'
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 2000)
  dj.systemStore.toast('Mapping file exported', 'success', 1800)
}
const importJson = async (e: Event) => {
  const input = e.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ''
  if (!file) return
  importError.value = ''
  try {
    const n = await service.importOverridesJson(await file.text())
    dj.systemStore.toast(`Imported ${n} custom mapping entries`, 'success', 2400)
  } catch (err) {
    importError.value = `Import failed: ${err instanceof Error ? err.message : String(err)}`
  }
}

const onBehaviorChange = () => {
  dj.applyScratchConfig()
  void dj.persistSettings()
}
</script>

<template>
  <div class="editor">
    <div class="editor-top">
      <div class="row gap-6 wrap">
        <select v-model="section" class="sel">
          <option v-for="s in SECTIONS" :key="s.id" :value="s.id">{{ s.label }}</option>
        </select>
        <select v-model="shiftFilter" class="sel">
          <option value="all">SHIFT: all</option>
          <option value="normal">Without SHIFT</option>
          <option value="shift">With SHIFT</option>
        </select>
        <input v-model="search" type="search" placeholder="Search control, note/CC, action…" class="search" />
        <label class="tiny row gap-4"><input v-model="onlyCustom" type="checkbox" /> Only customised</label>
        <span class="grow" />
        <span class="tiny muted">{{ filtered.length }} / {{ enriched.length }} variants · {{ midi.overrides.length }} overrides</span>
        <button class="btn xs" @click="exportJson">Export JSON</button>
        <button class="btn xs" @click="importInput?.click()">Import JSON</button>
        <button class="btn xs danger" :disabled="midi.overrides.length === 0" @click="resetAll">Reset to official GRV6 profile</button>
        <input ref="importInput" type="file" accept="application/json,.json" hidden @change="importJson" />
      </div>
      <div v-if="importError" class="err tiny">{{ importError }}</div>
    </div>

    <div class="editor-body">
      <!-- Left: variants -->
      <div class="variant-list scroll-y">
        <button
          v-for="f in shown"
          :key="f.id"
          class="variant-row"
          :class="{ on: selectedId === f.id, disabled: f.disabled, custom: f.customised }"
          @click="selectedId = f.id"
        >
          <span class="v-fig">{{ f.control.fig }}</span>
          <span class="v-main">
            <span class="v-name ellipsis">{{ f.control.name }}<span v-if="f.variant.shift" class="v-shift">SHIFT</span><span v-if="f.disabled" class="v-off">DISABLED</span></span>
            <span class="v-desc ellipsis">{{ f.variant.condition ? f.variant.condition + ' · ' : '' }}{{ f.variant.description ?? f.control.physical }}</span>
          </span>
          <span class="v-msg mono">{{ sigText(f.variant) }}</span>
          <span class="v-action ellipsis" :class="{ custom: f.customised }">{{ actionLabel(f.effectiveAction) }}</span>
        </button>
        <div v-if="filtered.length > limit" class="more-row">
          <button class="btn sm" @click="limit += 200">Show more ({{ filtered.length - limit }} remaining)</button>
        </div>
        <div v-if="filtered.length === 0" class="tiny muted pad">No variants match this filter.</div>
      </div>

      <!-- Right: detail + behaviour -->
      <div class="detail scroll-y">
        <template v-if="selected && selectedOfficial">
          <div class="d-head">
            <div class="d-fig">{{ selected.control.fig }}</div>
            <div class="grow">
              <div class="d-title">{{ selected.control.name }}<span v-if="selected.variant.shift" class="v-shift">SHIFT variant</span></div>
              <div class="tiny muted">{{ selected.control.physical }}</div>
            </div>
          </div>
          <div class="d-grid">
            <div><span class="k">Message</span><span class="v mono">{{ sigText(selected.variant) }}</span></div>
            <div><span class="k">Interaction</span><span class="v">{{ selected.variant.interaction }} / {{ selected.variant.transform }}</span></div>
            <div><span class="k">Official action</span><span class="v">{{ actionLabel(selected.variant.action) }}</span></div>
            <div><span class="k">Feedback</span><span class="v" :class="selected.variant.feedback ? 'ok' : 'warn'">{{ selected.variant.feedback ? 'documented MIDI-OUT: ' + (selected.variant.feedback.type === 'note' ? 'Note ' : 'CC ') + selected.variant.feedback.number + ' · ' + selected.variant.feedback.note : 'none — no MIDI-OUT in the official list' }}</span></div>
          </div>
          <div v-if="selected.variant.condition || selected.variant.description" class="d-note">{{ selected.variant.condition ? selected.variant.condition + ' — ' : '' }}{{ selected.variant.description }}</div>
          <div v-if="selected.control.notes" class="d-note dim">{{ selected.control.notes }}</div>

          <div class="d-edit">
            <label class="tiny upper muted">Application action</label>
            <select v-model="pendingAction" class="action-select">
              <optgroup v-for="[cat, acts] in actionGroups" :key="cat" :label="cat">
                <option v-for="a in acts" :key="a.id" :value="a.id">{{ a.label }}</option>
              </optgroup>
            </select>
            <div class="tiny muted">{{ ACTION_CATALOG.find((a) => a.id === pendingAction)?.description }}</div>
            <div class="row gap-6 wrap">
              <button class="btn sm primary" :disabled="pendingAction === selectedOfficial.variant.action && !selected.ov" @click="applyAction">Apply action</button>
              <button class="btn sm" :class="{ on: midi.learn.active }" data-tip="Capture the next MIDI message as an extra binding for this action (official mapping stays intact)" @click="learn">Learn MIDI…</button>
              <button class="btn sm" :class="{ success: selected.disabled }" @click="toggleDisable">{{ selected.disabled ? 'Enable variant' : 'Disable variant' }}</button>
              <button class="btn sm" @click="resetControl">Reset control</button>
            </div>
            <div v-if="midi.learn.active" class="learn-box">
              <span class="dot err" style="animation: pulse 0.8s infinite" />
              Waiting for a MIDI message to learn for <b>{{ actionLabel(midi.learn.action) }}</b>… (use any knob, fader, note or pad; SHIFT must be held on the controller while sending if you want a Shift binding)
              <button class="btn xs" @click="service.cancelLearn()">Cancel</button>
            </div>
          </div>

          <div v-if="learnedOverrides.length > 0" class="learned">
            <div class="tiny upper muted">Learned custom bindings ({{ learnedOverrides.length }})</div>
            <div v-for="o in learnedOverrides" :key="o.id" class="learned-row">
              <span class="mono tiny">{{ o.learned?.type === 'cc' ? 'CC' : 'Note' }} {{ o.learned?.number }} · ch {{ (o.learned?.channel ?? 0) + 1 }}{{ o.learned?.shift ? ' · SHIFT' : '' }}</span>
              <span class="ellipsis grow">→ {{ actionLabel(o.action) }} <span class="muted tiny">({{ o.controlId }})</span></span>
              <button class="btn xs danger" @click="removeOverride(o.id)">Delete</button>
            </div>
          </div>
        </template>
        <div v-else class="tiny muted pad">Select a control variant on the left to view and edit its mapping.</div>

        <div class="behaviour">
          <div class="tiny upper muted">Jog wheel &amp; controller behaviour (applies immediately)</div>
          <div class="beh-grid">
            <label>Jog ticks per turn<input v-model.number="settings.jogTicksPerTurn" type="number" min="120" max="2880" step="60" @change="onBehaviorChange" /></label>
            <label>Scratch seconds per turn<input v-model.number="settings.jogScratchSecondsPerTurn" type="number" min="0.5" max="4" step="0.1" @change="onBehaviorChange" /></label>
            <label>Bend range (± %)<input v-model.number="settings.jogBendRangePercent" type="number" min="1" max="25" step="1" @change="onBehaviorChange" /></label>
            <label>Search speed scale<input v-model.number="settings.jogSearchScale" type="number" min="5" max="120" step="5" @change="onBehaviorChange" /></label>
            <label>Encoder sensitivity<input v-model.number="settings.encoderSensitivity" type="number" min="0.25" max="3" step="0.25" @change="onBehaviorChange" /></label>
            <label class="chk"><input v-model="settings.browseAcceleration" type="checkbox" @change="onBehaviorChange" /> Fast-spin acceleration for library browsing</label>
            <label class="chk"><input v-model="settings.padFxVelocity" type="checkbox" @change="onBehaviorChange" /> Use pad velocity for Pad FX / sample level</label>
            <label class="chk"><input v-model="settings.midiFeedbackEnabled" type="checkbox" @change="onBehaviorChange" /> Send documented LED / meter feedback to the controller</label>
          </div>
          <div class="tiny muted">
            Defaults: 720 ticks/revolution and 1.8 s per revolution reproduce a 33⅓ RPM record feel. Profile: {{ GRV6_PROFILE.name }} ({{ GRV6_PROFILE.counts.controls }} controls, {{ GRV6_PROFILE.counts.variants }} variants).
          </div>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.editor { display: flex; flex-direction: column; gap: 8px; height: 100%; min-height: 0; }
.editor-top { display: flex; flex-direction: column; gap: 5px; }
.wrap { flex-wrap: wrap; }
.sel { height: 26px; font-size: 11px; }
.search { width: 220px; height: 26px; }
.err { color: #ff9aa3; }
.editor-body { display: grid; grid-template-columns: minmax(0, 1.45fr) minmax(320px, 1fr); gap: 10px; flex: 1 1 auto; min-height: 0; }
.variant-list { border: 1px solid var(--line); border-radius: 8px; background: rgba(4, 7, 12, 0.6); overflow-y: auto; min-height: 0; }
.variant-row { display: grid; grid-template-columns: 46px minmax(0, 1.3fr) minmax(140px, 0.9fr) minmax(0, 1fr); align-items: center; gap: 7px; width: 100%; text-align: left; padding: 5px 8px; border-bottom: 1px solid rgba(120, 150, 200, 0.07); color: var(--text-1); }
.variant-row:hover { background: rgba(120, 160, 220, 0.07); }
.variant-row.on { background: rgba(35, 213, 255, 0.11); }
.variant-row.disabled { opacity: 0.5; }
.variant-row.disabled .v-name { text-decoration: line-through; }
.v-fig { font-family: var(--mono); font-size: 10px; font-weight: 700; color: var(--accent); }
.v-main { min-width: 0; display: flex; flex-direction: column; }
.v-name { font-size: 11.5px; font-weight: 700; color: var(--text-0); display: flex; align-items: center; gap: 4px; }
.v-desc { font-size: 10px; color: var(--text-2); }
.v-msg { font-size: 9.5px; color: var(--text-2); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.v-action { font-size: 10.5px; color: var(--text-1); }
.v-action.custom { color: var(--amber); }
.v-shift { font-size: 8px; font-weight: 800; color: #041018; background: var(--amber); border-radius: 3px; padding: 0 4px; margin-left: 4px; }
.v-off { font-size: 8px; font-weight: 800; color: #fff; background: var(--red); border-radius: 3px; padding: 0 4px; margin-left: 4px; }
.more-row { display: flex; justify-content: center; padding: 8px; }
.pad { padding: 14px; }
.detail { display: flex; flex-direction: column; gap: 9px; border: 1px solid var(--line); border-radius: 8px; background: rgba(4, 7, 12, 0.55); padding: 10px; overflow-y: auto; min-height: 0; }
.d-head { display: flex; gap: 9px; align-items: center; }
.d-fig { flex: 0 0 auto; min-width: 42px; height: 32px; padding: 0 8px; border-radius: 7px; display: inline-flex; align-items: center; justify-content: center; font-family: var(--mono); font-weight: 800; font-size: 12px; color: #041018; background: linear-gradient(180deg, #6fe4ff, #1aa7d6); }
.d-title { font-size: 14px; font-weight: 800; display: flex; align-items: center; gap: 6px; }
.d-grid { display: grid; grid-template-columns: 1fr; gap: 4px; }
.d-grid > div { display: flex; justify-content: space-between; gap: 10px; padding: 4px 7px; border-radius: 5px; background: rgba(255, 255, 255, 0.03); font-size: 11px; }
.d-grid .k { color: var(--text-2); flex: 0 0 auto; }
.d-grid .v { text-align: right; font-weight: 600; min-width: 0; }
.d-grid .v.ok { color: var(--green); }
.d-grid .v.warn { color: var(--amber); }
.d-note { font-size: 11px; color: var(--text-1); line-height: 1.45; padding: 6px 8px; border-radius: 6px; background: rgba(35, 213, 255, 0.05); border: 1px solid rgba(35, 213, 255, 0.14); }
.d-note.dim { background: rgba(255, 255, 255, 0.025); border-color: var(--line); color: var(--text-2); }
.d-edit { display: flex; flex-direction: column; gap: 5px; padding-top: 4px; border-top: 1px solid var(--line); }
.action-select { width: 100%; height: 28px; font-size: 11.5px; }
.learn-box { display: flex; align-items: center; gap: 7px; flex-wrap: wrap; padding: 6px 8px; border-radius: 6px; background: rgba(255, 77, 90, 0.1); border: 1px solid rgba(255, 77, 90, 0.4); font-size: 11px; color: #ffc7cc; }
.learned { display: flex; flex-direction: column; gap: 4px; padding-top: 6px; border-top: 1px solid var(--line); }
.learned-row { display: flex; align-items: center; gap: 6px; padding: 3px 6px; border-radius: 5px; background: rgba(255, 176, 32, 0.07); font-size: 11px; }
.behaviour { margin-top: auto; display: flex; flex-direction: column; gap: 6px; padding-top: 8px; border-top: 1px solid var(--line); }
.beh-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 5px 8px; }
.beh-grid label { display: flex; flex-direction: column; gap: 2px; font-size: 10px; color: var(--text-2); }
.beh-grid label.chk { flex-direction: row; align-items: center; gap: 5px; font-size: 10.5px; color: var(--text-1); grid-column: span 2; }
.beh-grid input[type='number'] { height: 24px; font-size: 11px; }
</style>
