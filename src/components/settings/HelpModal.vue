<script setup lang="ts">
import { computed } from 'vue'
import { getDj } from '@/app/dj'
import Modal from '@/components/common/Modal.vue'

const dj = getDj()
const open = computed({
  get: () => dj.systemStore.helpOpen,
  set: (v: boolean) => (dj.systemStore.helpOpen = v),
})
const SHORTCUTS: Array<[string, string]> = [
  ['F1 – F4', 'Focus deck A / B / C / D'],
  ['Space', 'Play / pause the focused deck'],
  ['C (hold)', 'CUE: during playback → pause & return to the main cue · while paused/stopped → set & save the main cue at the current position and preview while held (release pauses at the main cue) · after a Hot Cue, CUE always returns to the original main cue without overwriting it · PLAY while holding continues normal playback'],
  ['Shift + C', 'SET CUE: manually store the main cue at the current position (snapped to the beat grid when Quantize is on) — independent of the Hot Cues'],
  ['1–8 (Hot Cue)', 'Hot Cues A–H: empty pad saves the position · assigned pad jumps & plays · SHIFT-click deletes · Quantize snaps placement and triggering · creating/using/deleting Hot Cues never changes the main CUE'],
  ['S', 'Beat Sync the focused deck'],
  ['L', '4-beat auto loop toggle'],
  ['Q', 'Quantize toggle'],
  ['K', 'Key Lock (Master Tempo) toggle'],
  ['V', 'Vinyl mode toggle'],
  ['P', 'Preview selected library track in headphones'],
  ['← / →', 'Beat jump −4 / +4 beats (SHIFT: ±1 beat)'],
  ['[ / ]', 'Nudge pitch −0.5% / +0.5%'],
  ['−', 'Cycle tempo range'],
  ['1 – 8', 'Trigger performance pads 1–8 in the current pad mode (hold for momentary pads)'],
  ['Esc', 'Stop library preview'],
]
</script>

<template>
  <Modal v-model:open="open" title="Help & Shortcuts" sub="MATA Sound 1.0 · AlphaTheta DDJ-GRV6 workstation" width="720px">
    <div class="help">
      <div class="section-title">Keyboard shortcuts (focused deck)</div>
      <div class="sc-grid">
        <div v-for="[k, d] in SHORTCUTS" :key="k" class="sc-row">
          <span class="kbd">{{ k }}</span>
          <span class="sc-desc">{{ d }}</span>
        </div>
      </div>
      <div class="section-title">Hardware quick reference (DDJ-GRV6)</div>
      <ul class="hw-list">
        <li><b>DECK 1/2/3/4</b> choose which deck each side controls — messages arrive on that deck's MIDI channel.</li>
        <li><b>SHIFT + PLAY</b> censor (reverse while held) · <b>SHIFT + CUE</b> back to start &amp; stop.</li>
        <li><b>Jog</b>: touch + rotate = scratch in vinyl mode, bend otherwise · <b>SHIFT + jog</b> = fast search.</li>
        <li><b>IN/4 BEAT</b> 4-beat auto loop · long press or SHIFT = loop in · <b>OUT</b> = loop out · <b>RELOOP/EXIT</b> · SHIFT = reloop &amp; stop. Cue points and loops are independent: setting/returning to a cue never enables a loop.</li>
        <li><b>CUE/LOOP CALL ◀ ▶</b> halve/double loop or jump to previous/next hot cue (SHIFT = halve / double).</li>
        <li><b>GROOVE CIRCUIT</b>: DRUM SWAP 1–4 mute/replace layers; SHIFT + 1/2/3/4 = Bank A / Bank B / Single / Multi; DRUM ROLL 1–4 hold = roll (SHIFT = trans); DRUM RELEASE = echo tail (SHIFT = reverb); CAPTURE grabs the last bars and loops them.</li>
        <li><b>Pads</b>: P9–P12 select Hot Cue / Stems / Beat Jump / Sampler; SHIFT selects Keyboard / Pad FX / Beat Loop / Key Shift. Pad notes encode the active mode automatically.</li>
        <li><b>BEAT FX</b>: SELECT chooses one of 14 effects · CH SELECT routes CH1–4 / SP / MST · ON/OFF · BEAT ◀ ▶ change length (SHIFT+▶ = tap tempo, SHIFT+◀ = auto) · SHIFT+ON/OFF = release tail.</li>
        <li><b>SOUND COLOR FX</b>: COLOR knobs 1–4 · F2 toggles all Color FX · SHIFT+F2 cycles the effect on all channels.</li>
      </ul>
      <div class="section-title">Honest notes</div>
      <ul class="hw-list">
        <li>Groove Circuit runs in <b>Spectral DSP (heuristic)</b> mode: a real-time complementary band/centre split. It is <b>not</b> AI stem separation and the UI labels it so.</li>
        <li>Controls without MIDI-OUT in the official message list (e.g. RELOOP/EXIT, SHIFT, DRUM RELEASE) cannot be lit from software; the app state stays correct.</li>
        <li>Hardware behaviour has been implemented from AlphaTheta's official MIDI message list and validated with recorded MIDI fixtures + a simulator; physical DDJ-GRV6 validation is still required (see docs/TESTING.md).</li>
      </ul>
    </div>
  </Modal>
</template>

<style scoped>
.help { display: flex; flex-direction: column; gap: 9px; font-size: 12px; }
.section-title { font-size: 10px; font-weight: 800; letter-spacing: 0.1em; text-transform: uppercase; color: var(--accent); margin-top: 4px; }
.sc-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 4px 12px; }
.sc-row { display: flex; align-items: baseline; gap: 8px; padding: 3px 0; }
.kbd { flex: 0 0 auto; font-family: var(--mono); font-size: 10.5px; font-weight: 700; padding: 2px 6px; border-radius: 4px; border: 1px solid var(--line-strong); background: rgba(255, 255, 255, 0.05); color: var(--text-0); white-space: nowrap; }
.sc-desc { color: var(--text-1); font-size: 11.5px; line-height: 1.4; }
.hw-list { margin: 0; padding-left: 17px; color: var(--text-1); font-size: 11.5px; line-height: 1.6; }
.hw-list b { color: var(--text-0); }
</style>
