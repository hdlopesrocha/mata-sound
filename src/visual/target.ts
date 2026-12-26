import type { VisualInput, VisualParams } from './types'
import { clampLoopBeats, loopPhase, emptyReplayTarget, type ReplayTarget } from './replay'

/**
 * Resolve which transport loop / roll should drive the visual replay for a frame.
 * Priority: deck loop / slip-loop roll (from the real audio worklet telemetry) >
 * Beat FX Roll > Pad FX Roll. Phase is computed from audio loop timestamps or the
 * continuous beat grid, never from the rAF clock, so replay stays in sync.
 */
export class ReplayResolver {
  private fxStartBeat = 0
  private fxWasActive = false
  private padStartBeat = 0
  private padWasActive = false
  private padKey = ''

  reset(): void {
    this.fxWasActive = false
    this.padWasActive = false
    this.padKey = ''
  }

  resolve(input: VisualInput, live: VisualParams, weights: number[], signature: number, out: ReplayTarget): ReplayTarget {
    out.active = false
    out.kind = 'none'
    out.key = ''
    out.deck = -1
    out.startSec = 0
    out.endSec = 0
    out.beats = 0
    out.phase = 0
    out.slip = false
    out.auto = false
    out.durationSec = 0
    out.rate = 1
    out.signature = signature

    const source = input.settings.source
    let deckIndex = -1
    let isRoll = false

    if (source === 'master') {
      let bestScore = -1
      for (let i = 0; i < 4; i++) {
        const d = input.decks[i]
        if (!d) continue
        const w = Math.max(0, weights[i] ?? 0)
        if (d.loop.rollActive && d.loop.rollEnd - d.loop.rollStart > 1e-4) {
          const score = 10 + w
          if (score > bestScore) {
            bestScore = score
            deckIndex = i
            isRoll = true
          }
        }
      }
      if (deckIndex < 0) {
        for (let i = 0; i < 4; i++) {
          const d = input.decks[i]
          if (!d) continue
          const w = Math.max(0, weights[i] ?? 0)
          if (d.loop.active && d.loop.end - d.loop.start > 1e-4) {
            const score = w + (d.playing ? 0.05 : 0)
            if (score > bestScore) {
              bestScore = score
              deckIndex = i
              isRoll = false
            }
          }
        }
      }
    } else {
      const d = input.decks[source]
      if (d) {
        if (d.loop.rollActive && d.loop.rollEnd - d.loop.rollStart > 1e-4) {
          deckIndex = source
          isRoll = true
        } else if (d.loop.active && d.loop.end - d.loop.start > 1e-4) {
          deckIndex = source
          isRoll = false
        }
      }
    }

    if (deckIndex >= 0) {
      const d = input.decks[deckIndex]
      const bpm = d.bpm > 0 ? d.bpm : 120
      if (isRoll) {
        const start = d.loop.rollStart
        const end = d.loop.rollEnd
        const len = end - start
        if (len > 1e-4) {
          out.active = true
          out.kind = 'deck-roll'
          out.key = `deck:${deckIndex}:roll`
          out.deck = deckIndex
          out.startSec = start
          out.endSec = end
          out.beats = clampLoopBeats((len / (60 / bpm)) || 1 / 4)
          out.phase = loopPhase(d.positionSec, start, end)
          out.slip = true
          out.auto = false
          out.durationSec = len
          out.rate = d.rate > 0.05 ? d.rate : 1
          return out
        }
      } else {
        const start = d.loop.start
        const end = d.loop.end
        const len = end - start
        if (len > 1e-4) {
          out.active = true
          out.kind = 'deck-loop'
          out.key = `deck:${deckIndex}:loop`
          out.deck = deckIndex
          out.startSec = start
          out.endSec = end
          out.beats = clampLoopBeats(d.loop.beats > 0 ? d.loop.beats : (len / (60 / bpm)) || 4)
          out.phase = loopPhase(d.positionSec, start, end)
          out.slip = d.loop.slip
          out.auto = d.loop.auto
          out.durationSec = len
          out.rate = d.rate > 0.05 ? d.rate : 1
          return out
        }
      }
    }

    // Beat FX Roll (real audio roll: history period capped at 1.5 s like fx-processor).
    const beatPos = input.fx.beatPosition
    const fxRoll = !!live.beatFx.rollActive && live.beatFx.feeding && live.beatFx.routeWeight > 0
    if (fxRoll) {
      if (!this.fxWasActive) {
        this.fxWasActive = true
        this.fxStartBeat = beatPos
      }
      const bpm = input.fx.bpm > 0 ? input.fx.bpm : 120
      const beatSec = Math.max(0.01, live.beatFx.beatSec)
      const segSec = Math.min(1.5, beatSec)
      const elapsedSec = Math.max(0, (beatPos - this.fxStartBeat) * (60 / bpm))
      out.active = true
      out.kind = 'fx-roll'
      out.key = 'fx-roll'
      out.deck = source === 'master' ? -1 : source
      out.startSec = 0
      out.endSec = segSec
      out.beats = live.beatFx.beats
      out.phase = (elapsedSec / segSec) % 1
      out.durationSec = segSec
      return out
    }
    this.fxWasActive = false

    // Pad FX Roll (active preset on the selected deck).
    const padRoll = !!live.padFx.rollActive && live.padFx.feeding && live.padFx.routeWeight > 0 && live.padFx.activeDeck >= 0
    if (padRoll) {
      const key = `pad:${live.padFx.activeDeck}:${live.padFx.presetId}`
      if (!this.padWasActive || this.padKey !== key) {
        this.padWasActive = true
        this.padKey = key
        this.padStartBeat = beatPos
      }
      const deck = input.decks[live.padFx.activeDeck]
      const bpm = deck && deck.bpm > 0 ? deck.bpm * (1 + deck.pitch / 100) : (input.fx.bpm > 0 ? input.fx.bpm : 120)
      const beatSec = Math.max(0.01, live.padFx.beatSec)
      const segSec = Math.min(1.5, beatSec)
      const elapsedSec = Math.max(0, (beatPos - this.padStartBeat) * (60 / bpm))
      out.active = true
      out.kind = 'pad-roll'
      out.key = `pad-roll:${live.padFx.activeDeck}`
      out.deck = live.padFx.activeDeck
      out.endSec = segSec
      out.beats = live.padFx.beats
      out.phase = (elapsedSec / segSec) % 1
      out.durationSec = segSec
      return out
    }
    this.padWasActive = false
    return out
  }
}

export { emptyReplayTarget }
