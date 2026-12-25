import { defineStore } from 'pinia'
import type { DeckId, GrooveDeckState } from '@/types'
import { defaultGrooveDeckState } from './defaults'

export const useGrooveStore = defineStore('groove', {
  state: () => ({
    decks: [0, 1, 2, 3].map(() => defaultGrooveDeckState()) as GrooveDeckState[],
    /** Deck shown/edited in the Groove Circuit panel (follows the focused deck by default). */
    targetDeck: 0 as DeckId,
    /** Whether the hardware drum swap layer mapping is explained in the panel. */
    lastActionMessage: '' as string,
  }),
  getters: {
    target: (state): GrooveDeckState => state.decks[state.targetDeck],
  },
})
