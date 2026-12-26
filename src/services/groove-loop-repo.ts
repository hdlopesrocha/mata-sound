/** Persistent storage for captured Groove Circuit drum loops (IndexedDB). */

import type { GrooveLoopMeta } from '@/types'
import type { GrooveLoopBuffer } from '@/audio/engine/groove-loop-bank'
import { idbClear, idbDelete, idbGetAll, idbPut, kvGet, kvSet, STORES } from './db'

export interface GrooveLoopRecord extends GrooveLoopBuffer {
  id: string
  meta: GrooveLoopMeta
}

export interface GrooveLoopsStateRecord {
  /** Oldest-to-newest loop ids in the reusable bank. */
  order: string[]
  /** Per deck: the loop id assigned to each DRUM SWAP slot (0..3). */
  drumSlotLoopIds: Array<Array<string | null>>
  /** Per deck: selected CAPTURE length in bars. */
  captureBars: number[]
  /** Per deck: CAPTURE target slot (null = AUTO). */
  captureTargetSlots: Array<number | null>
}

const GROOVE_LOOPS_STATE_KEY = 'groove-loops-state'

export async function saveGrooveLoopRecord(meta: GrooveLoopMeta, loop: GrooveLoopBuffer): Promise<void> {
  await idbPut<GrooveLoopRecord>(STORES.grooveLoops, {
    id: loop.id,
    meta,
    left: loop.left,
    right: loop.right,
    sampleRate: loop.sampleRate,
    beats: loop.beats,
    captureBeatSec: loop.captureBeatSec,
    durationSec: loop.durationSec,
  }).catch((err) => console.warn('[groove-loops] save failed', err))
}

export async function deleteGrooveLoopRecord(id: string): Promise<void> {
  await idbDelete(STORES.grooveLoops, id).catch(() => undefined)
}

export async function clearGrooveLoopRecords(): Promise<void> {
  await idbClear(STORES.grooveLoops).catch((err) => console.warn('[groove-loops] clear failed', err))
}

export async function loadGrooveLoopRecords(): Promise<GrooveLoopRecord[]> {
  return idbGetAll<GrooveLoopRecord>(STORES.grooveLoops).catch(() => [] as GrooveLoopRecord[])
}

export async function loadGrooveLoopsState(): Promise<GrooveLoopsStateRecord | null> {
  return kvGet<GrooveLoopsStateRecord | null>(GROOVE_LOOPS_STATE_KEY, null)
}

export async function saveGrooveLoopsState(state: GrooveLoopsStateRecord): Promise<void> {
  await kvSet(GROOVE_LOOPS_STATE_KEY, state)
}
