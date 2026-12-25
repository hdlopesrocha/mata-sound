// Worklet modules are authored as self-contained .js files and loaded by URL so
// they run unchanged in dev, production builds and AudioWorkletGlobalScope.
import deckUrl from '../worklets/deck-processor.js?url'
import grooveUrl from '../worklets/groove-processor.js?url'
import fxUrl from '../worklets/fx-processor.js?url'
import limiterUrl from '../worklets/limiter-processor.js?url'
import recorderUrl from '../worklets/recorder-processor.js?url'

export const WORKLET_URLS = {
  deck: deckUrl,
  groove: grooveUrl,
  fx: fxUrl,
  limiter: limiterUrl,
  recorder: recorderUrl,
} as const

export type WorkletName = keyof typeof WORKLET_URLS
