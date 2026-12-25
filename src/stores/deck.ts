import { defineStore } from 'pinia'
import type { DeckId, DeckState } from '@/types'
import { defaultDeckState } from './defaults'

export const useDeckStore = defineStore('decks', {
  state: () => ({
    decks: [0, 1, 2, 3].map((i) => defaultDeckState(i as DeckId)) as DeckState[],
    /** Deck targeted by the performance pads / Groove Circuit panel / keyboard shortcuts. */
    focusedDeck: 0 as DeckId,
    /** Which deck each controller side (0 = left, 1 = right) currently controls. */
    sideDecks: [0, 1] as [DeckId, DeckId],
  }),
  getters: {
    focused: (state): DeckState => state.decks[state.focusedDeck],
    anyPlaying: (state): boolean => state.decks.some((d) => d.playing),
    playingCount: (state): number => state.decks.filter((d) => d.playing).length,
  },
  actions: {
    resetDeck(id: DeckId): void {
      // Preserve per-deck user settings and pad mode across track unloads
      const prev = this.decks[id]
      const next = defaultDeckState(id)
      next.pitch = 0
      next.keyLock = prev.keyLock
      next.vinylMode = prev.vinylMode
      next.slipMode = prev.slipMode
      next.quantize = prev.quantize
      next.tempoRange = prev.tempoRange
      next.padMode = prev.padMode
      next.beatJumpBeats = prev.beatJumpBeats
      next.autoLoopBeats = prev.autoLoopBeats
      this.decks[id] = next
    },
    setFocusedDeck(id: DeckId): void {
      this.focusedDeck = id
    },
  },
})
