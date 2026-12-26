import type { DjController } from '@/app/dj'
import { HARDWARE_PAD_MODES } from '@/types'
import { TEMPO_RANGES } from '@/types'

const KEY_SHIFT_PAD_OFFSETS = [-4, -3, -2, -1, 1, 2, 3, 4]

/**
 * Keyboard shortcuts for the on-screen workstation (complements the DDJ-GRV6).
 * They act on the focused deck (F1–F4 or clicking a deck) and never fire while
 * typing in inputs.
 */
export function installKeyboardShortcuts(dj: DjController): () => void {
  const heldPads = new Set<string>()

  const isTyping = (target: EventTarget | null): boolean => {
    if (!(target instanceof HTMLElement)) return false
    const tag = target.tagName
    return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable
  }

  const onKeyDown = (e: KeyboardEvent) => {
    if (isTyping(e.target)) return
    const deck = dj.deckStore.focusedDeck
    const d = dj.deck(deck)
    if (e.key === 'F1' || e.key === 'F2' || e.key === 'F3' || e.key === 'F4') {
      e.preventDefault()
      dj.setFocusedDeck((Number(e.key.slice(1)) - 1) as 0 | 1 | 2 | 3)
      return
    }
    if (e.code === 'Space') {
      e.preventDefault()
      if (!e.repeat) void dj.togglePlay(deck)
      return
    }
    if (e.code === 'KeyC') {
      e.preventDefault()
      if (!e.repeat) {
        if (e.shiftKey) dj.setCueAtPlayhead(deck)
        else dj.cuePress(deck)
      }
      return
    }
    if (e.code === 'KeyS' && !e.shiftKey && !e.ctrlKey && !e.metaKey) {
      if (!e.repeat) dj.toggleSync(deck)
      return
    }
    if (e.code === 'KeyL') {
      if (e.shiftKey) {
        if (!e.repeat) dj.setGrooveReleaseLock(deck)
      } else if (!e.repeat) {
        dj.autoLoopToggle(deck, 4)
      }
      return
    }
    if (e.code === 'KeyK') {
      if (!e.repeat) dj.toggleKeyLock(deck)
      return
    }
    if (e.code === 'KeyQ') {
      if (!e.repeat) dj.toggleQuantize(deck)
      return
    }
    if (e.code === 'KeyV') {
      if (!e.repeat) dj.toggleVinyl(deck)
      return
    }
    if (e.code === 'KeyP') {
      if (!e.repeat) void dj.togglePreview()
      return
    }
    if (e.code === 'ArrowLeft' || e.code === 'ArrowRight') {
      if (e.ctrlKey || e.metaKey || e.altKey) return
      e.preventDefault()
      const dir = e.code === 'ArrowLeft' ? -1 : 1
      dj.beatJump(deck, dir * (e.shiftKey ? 1 : d.beatJumpBeats || 4))
      return
    }
    if (e.code === 'BracketLeft' || e.code === 'BracketRight') {
      if (!e.repeat) dj.setPitch(deck, dj.deck(deck).pitch + (e.code === 'BracketLeft' ? -0.5 : 0.5))
      return
    }
    if (e.code === 'Minus' || e.code === 'Equal') {
      if (!e.repeat) {
        const range = d.tempoRange
        const idx = TEMPO_RANGES.indexOf(range)
        void idx
        dj.cycleTempoRange(deck)
      }
      return
    }
    if (/^Digit[1-8]$/.test(e.code)) {
      const pad = Number(e.code.slice(5)) - 1
      const key = `${deck}:${pad}`
      if (heldPads.has(key)) return
      heldPads.add(key)
      const modeIdx = HARDWARE_PAD_MODES.indexOf(d.padMode)
      dj.padPress(deck, modeIdx, pad, e.shiftKey, 1)
      return
    }
    if (e.code === 'Escape') {
      dj.stopPreview()
    }
  }

  const onKeyUp = (e: KeyboardEvent) => {
    if (isTyping(e.target)) return
    const deck = dj.deckStore.focusedDeck
    if (e.code === 'KeyC') {
      dj.cueRelease(deck)
    }
    if (/^Digit[1-8]$/.test(e.code)) {
      const pad = Number(e.code.slice(5)) - 1
      const key = `${deck}:${pad}`
      if (heldPads.has(key)) {
        heldPads.delete(key)
        const modeIdx = HARDWARE_PAD_MODES.indexOf(dj.deck(deck).padMode)
        dj.padRelease(deck, modeIdx, pad, e.shiftKey)
      }
    }
  }

  window.addEventListener('keydown', onKeyDown)
  window.addEventListener('keyup', onKeyUp)
  void KEY_SHIFT_PAD_OFFSETS
  return () => {
    window.removeEventListener('keydown', onKeyDown)
    window.removeEventListener('keyup', onKeyUp)
  }
}
