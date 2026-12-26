import type { BeatFxState, FxRoute, GrooveLayerState, MixerChannelState } from '@/types'

/**
 * Pure, UI-independent effect / LED state rules shared by the controller, the
 * Vue components and the MIDI LED feedback loop. Keeping these rules in one
 * place guarantees that a LED can only be ON (blinking) when the corresponding
 * audio-processing state is actually enabled.
 */

/** LedFeedback ticks every 80 ms; 4 ticks on / 4 ticks off = 640 ms blink period. */
export const LED_BLINK_HALF_PERIOD_TICKS = 4

/**
 * Blinking-LED convention: ON = blinking, OFF = steady off.
 * Returns whether the lamp should be lit during the current hardware tick.
 */
export function ledBlinkOn(active: boolean, tick: number, halfPeriodTicks = LED_BLINK_HALF_PERIOD_TICKS): boolean {
  if (!active) return false
  if (halfPeriodTicks <= 0) return true
  const phase = Math.floor(Math.max(0, tick) / halfPeriodTicks)
  return phase % 2 === 0
}

/* ------------------------------------------------------------------ */
/* Beat FX (single hardware-style unit routed to one destination)      */
/* ------------------------------------------------------------------ */

export function isBeatFxActive(fx: Pick<BeatFxState, 'active'>): boolean {
  return !!fx.active
}

export function isBeatFxEffectActive(fx: Pick<BeatFxState, 'active' | 'effect'>, effect: string): boolean {
  return !!fx.active && fx.effect === effect
}

export function isBeatFxRouteActive(fx: Pick<BeatFxState, 'active' | 'route'>, route: FxRoute): boolean {
  return !!fx.active && fx.route === route
}

/** Release FX (tail only) is only a real function while the Beat FX unit itself is active. */
export function isBeatFxReleaseActive(fx: Pick<BeatFxState, 'active'>, releaseHold: boolean): boolean {
  return !!fx.active && !!releaseHold
}

/* ------------------------------------------------------------------ */
/* Sound Color FX (global on/off + independent per-channel strips)     */
/* ------------------------------------------------------------------ */

export function isScFxGlobalActive(globalEnabled: boolean): boolean {
  return !!globalEnabled
}

/** Channel strip is armed for Sound Color FX (global on + channel enabled). */
export function isScFxChannelArmed(
  globalEnabled: boolean,
  ch: Pick<MixerChannelState, 'colorFxEnabled'>,
): boolean {
  return !!globalEnabled && !!ch.colorFxEnabled
}

/**
 * The channel is actually processing audio: armed, knob away from centre and
 * wet gain above the worklet's 0.004 threshold (value = (knob - 0.5) × 2 → knob > ±0.002).
 */
export function isScFxChannelActive(
  globalEnabled: boolean,
  ch: Pick<MixerChannelState, 'colorFxEnabled' | 'colorFx'>,
): boolean {
  if (!isScFxChannelArmed(globalEnabled, ch)) return false
  return Math.abs(ch.colorFx - 0.5) > 0.002
}

/* ------------------------------------------------------------------ */
/* Pad FX (independent momentary unit per deck)                        */
/* ------------------------------------------------------------------ */

export function activePadFxOf(activePadFx: readonly number[], deckId: number): number {
  return activePadFx[deckId] ?? -1
}

export function isPadFxPadActive(activePadFx: readonly number[], deckId: number, pad: number): boolean {
  return activePadFxOf(activePadFx, deckId) === pad
}

/* ------------------------------------------------------------------ */
/* Groove Circuit (independent per-deck layer engine)                  */
/* ------------------------------------------------------------------ */

export function isGrooveLayerAudible(layer: Pick<GrooveLayerState, 'enabled'>, swapped: boolean): boolean {
  return !!layer.enabled && !swapped
}

export function isGrooveLayerEffectActive(
  layer: Pick<GrooveLayerState, 'enabled' | 'effect' | 'wet'>,
  swapped: boolean,
): boolean {
  return isGrooveLayerAudible(layer, swapped) && layer.effect !== 'none' && layer.wet > 0.0001
}

/* ------------------------------------------------------------------ */
/* Loop LEDs                                                           */
/* ------------------------------------------------------------------ */

/** Loop IN and OUT LEDs blink together while any loop is actively playing; off otherwise. */
export function isLoopLedActive(loop: { active: boolean }): boolean {
  return !!loop.active
}
