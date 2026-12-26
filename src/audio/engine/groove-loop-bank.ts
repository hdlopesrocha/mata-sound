/**
 * Reusable captured drum-loop PCM storage (main thread only).
 *
 * The audio worklets own their playback copies; this bank keeps the canonical
 * stereo Float32 buffers so a captured loop can be assigned to any DRUM SWAP
 * slot on any deck without re-capturing it. Memory is bounded by MAX_LOOPS.
 */
export interface GrooveLoopBuffer {
  id: string
  left: Float32Array
  right: Float32Array
  sampleRate: number
  beats: number
  /** Beat duration in seconds at capture time (used to tempo-resample on playback). */
  captureBeatSec: number
  durationSec: number
}

export const MAX_GROOVE_LOOPS = 12

class GrooveLoopBank {
  private loops = new Map<string, GrooveLoopBuffer>()

  add(loop: GrooveLoopBuffer): void {
    this.loops.set(loop.id, loop)
    while (this.loops.size > MAX_GROOVE_LOOPS) {
      const oldest = this.loops.keys().next().value as string | undefined
      if (oldest === undefined) break
      this.loops.delete(oldest)
    }
  }

  get(id: string | null | undefined): GrooveLoopBuffer | undefined {
    return id ? this.loops.get(id) : undefined
  }

  has(id: string | null | undefined): boolean {
    return !!id && this.loops.has(id)
  }

  remove(id: string): void {
    this.loops.delete(id)
  }

  clear(): void {
    this.loops.clear()
  }

  get size(): number {
    return this.loops.size
  }

  /** Oldest-to-newest ids currently stored (for eviction sync with the Pinia metadata list). */
  ids(): string[] {
    return Array.from(this.loops.keys())
  }
}

export const grooveLoopBank = new GrooveLoopBank()
