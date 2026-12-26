import { defineStore } from 'pinia'
import type { DeckId, GrooveDeckState, GrooveLoopMeta } from '@/types'
import { defaultGrooveDeckState } from './defaults'

export const useGrooveStore = defineStore('groove', {
  state: () => ({
    decks: [0, 1, 2, 3].map(() => defaultGrooveDeckState()) as GrooveDeckState[],
    /** Captured drum loops available for assignment to any DRUM SWAP slot (metadata only; PCM in grooveLoopBank). */
    capturedLoops: [] as GrooveLoopMeta[],
    /** Deck shown/edited in the Groove Circuit panel (follows the focused deck by default). */
    targetDeck: 0 as DeckId,
    /** Whether the hardware drum swap layer mapping is explained in the panel. */
    lastActionMessage: '' as string,
  }),
  getters: {
    target: (state): GrooveDeckState => state.decks[state.targetDeck],
    loopById: (state) => (id: string | null | undefined): GrooveLoopMeta | undefined =>
      id ? state.capturedLoops.find((l) => l.id === id) : undefined,
  },
})
