import type { MidiActionEvent } from '@/types'
import { DECK_LABELS } from '@/types'
import { clamp } from '@/utils/audio-math'
import { getDj } from '@/app/dj'
import { MidiLoopInRouter } from '@/audio/decks/loop-gesture'

/**
 * Translates mapped MIDI action events (from the official DDJ-GRV6 profile)
 * into DJ controller operations. All state changes go through the same DjController
 * methods used by the on-screen UI, so hardware and interface stay in sync.
 */
export class MidiActionDispatcher {
  /** Jog loop-out adjust mode per deck (D8 + SHIFT toggle). */
  private loopAdjustOut = [false, false, false, false]
  /** Hardware DRUM RELEASE hold-to-LOCK gesture state (holding ≥ 650 ms latches the release). */
  private releaseLockTimers: Array<ReturnType<typeof setTimeout> | null> = [null, null, null, null]
  private releaseHoldStarted = [false, false, false, false]
  private static readonly RELEASE_LOCK_HOLD_MS = 650
  /** Hardware IN/4 BEAT press-duration detector (short press = manual IN, 3 s hold = 4-beat auto loop). */
  private readonly loopInRouter = new MidiLoopInRouter({
    capturePosition: (deck) => {
      const dj = getDj()
      return dj.deck(deck).loaded ? dj.exactPosition(deck) : null
    },
    onShortPress: (deck, position) => {
      const dj = getDj()
      if (dj.deck(deck).loaded) dj.loopIn(deck, position)
    },
    onLongPress: (deck, position) => {
      const dj = getDj()
      if (dj.deck(deck).loaded) dj.startAutoLoop(deck, 4, position)
    },
  })

  /** Cancel a pending hardware IN gesture (called when the deck is unloaded / replaced). */
  cancelLoopInGesture(deck?: number): void {
    if (deck === undefined) this.loopInRouter.cancelAll()
    else this.loopInRouter.cancel(deck)
  }

  dispatch(ev: MidiActionEvent): void {
    const dj = getDj()
    const deck = ev.deck as 0 | 1 | 2 | 3
    const pressed = ev.pressed
    switch (ev.action) {
      /* ---------------- browse / global */
      case 'browse.rotate': {
        dj.browseRotate(ev.delta ?? 0, ev.shift)
        return
      }
      case 'browse.tiltUp':
        if (pressed) dj.browseMove(-1)
        return
      case 'browse.tiltDown':
        if (pressed) dj.browseMove(1)
        return
      case 'browse.tiltLeft':
        if (pressed) {
          if (ev.shift) dj.focusDeckRelative(-1)
          else dj.browseBack()
        }
        return
      case 'browse.tiltRight':
        if (pressed) {
          if (ev.shift) dj.focusDeckRelative(1)
          else dj.browseEnter()
        }
        return
      case 'browse.press':
        if (pressed) {
          if (ev.shift) dj.cycleBrowseView(-1)
          else dj.browsePress()
        }
        return
      case 'browse.discover':
        if (pressed) dj.toggleDiscover()
        return
      case 'browse.back':
        if (pressed) dj.browseBack()
        return
      case 'view.switchLayout':
        if (pressed) {
          if (ev.shift) {
            const s = dj.systemStore.settings
            s.layout = s.layout === 'studio' ? 'wide' : 'studio'
          } else {
            dj.cycleBrowseView()
          }
        }
        return
      case 'library.preview':
        if (pressed) {
          if (ev.shift) void dj.togglePreviewPause()
          else void dj.togglePreview()
        }
        return
      case 'library.loadToDeck':
        if (pressed && ev.deck !== null) void dj.browseLoad(deck, { play: ev.shift })
        return

      /* ---------------- deck transport */
      case 'deck.playPause':
        if (pressed) void dj.togglePlay(deck)
        return
      case 'deck.censor':
        dj.censor(deck, pressed)
        return
      case 'deck.cue':
        if (pressed) dj.cuePress(deck)
        else dj.cueRelease(deck)
        return
      case 'deck.backToStart':
        if (pressed) dj.backToStart(deck)
        return

      /* ---------------- jog */
      case 'jog.platter': {
        const delta = ev.delta ?? 0
        if (delta === 0) return
        const cc = ev.message.number
        const vinylOnMessage = cc === 34
        if (this.loopAdjustOut[deck] && pressed) {
          dj.adjustLoopEnd(deck, delta * 0.01)
          return
        }
        dj.jogPlatter(deck, delta, vinylOnMessage)
        return
      }
      case 'jog.wheel': {
        const delta = ev.delta ?? 0
        if (delta !== 0) dj.jogWheel(deck, delta)
        return
      }
      case 'jog.search': {
        const delta = ev.delta ?? 0
        if (delta === 0) return
        if (this.loopAdjustOut[deck]) {
          dj.adjustLoopEnd(deck, delta * 0.02)
          return
        }
        dj.jogSearch(deck, delta)
        return
      }
      case 'jog.touch': {
        // Note 103 is SHIFT + platter touch (fast search); the physical shift state
        // is also tracked via note 63 on the deck channel.
        const shift = ev.shift || ev.message.number === 103
        dj.jogTouch(deck, pressed, shift)
        return
      }
      case 'deck.slipToggle':
        if (pressed) dj.toggleSlip(deck)
        return
      case 'deck.vinylToggle':
        if (pressed) dj.toggleVinyl(deck)
        return
      case 'deck.quantizeToggle':
        if (pressed) dj.toggleQuantize(deck)
        return
      case 'deck.tapTempo':
        if (pressed) dj.tapTempoTrack(deck)
        return

      /* ---------------- loops */
      case 'deck.autoLoop4':
        // Kept for custom mappings / bindings that explicitly request an immediate 4-beat loop.
        if (pressed) dj.autoLoopToggle(deck, 4)
        return
      case 'deck.loopIn': {
        // Hardware D7 IN/4 BEAT (note 16): short press selects manual IN, 3-second hold starts
        // the automatic 4-beat loop. Note 20 is the firmware's long-press companion and only
        // keeps the note-16 gesture alive; SHIFT + IN/4 BEAT (note 76) is an immediate manual IN.
        const isNote = ev.message?.type !== 'cc'
        const noteNumber = isNote ? ev.message?.number : null
        if (ev.controlId === 'D7' && noteNumber === 16) {
          if (pressed) this.loopInRouter.press(deck)
          else this.loopInRouter.release(deck)
          return
        }
        if (ev.controlId === 'D7' && noteNumber === 20) {
          if (pressed) this.loopInRouter.holdAliasPress(deck)
          else this.loopInRouter.holdAliasRelease(deck)
          return
        }
        if (pressed) {
          // SHIFT + IN/4 BEAT (or any custom binding): immediate manual IN point; cancel any
          // in-flight primary gesture so a later release cannot overwrite it.
          this.loopInRouter.cancel(deck)
          dj.loopIn(deck)
        }
        return
      }
      case 'deck.loopOut':
        if (pressed) dj.loopOut(deck)
        return
      case 'deck.loopOutAdjust':
        if (pressed) {
          this.loopAdjustOut[deck] = !this.loopAdjustOut[deck]
          dj.systemStore.toast(
            this.loopAdjustOut[deck] ? `Deck ${'ABCD'[deck]}: loop-out adjust active — move the jog wheel` : `Deck ${'ABCD'[deck]}: loop-out adjust off`,
            'info',
            1600,
          )
        }
        return
      case 'deck.reloopExit':
        if (pressed) dj.reloopExit(deck, ev.shift)
        return
      case 'deck.loopCallPrev':
        if (pressed) dj.loopCallPrev(deck)
        return
      case 'deck.loopCallNext':
        if (pressed) dj.loopCallNext(deck)
        return
      case 'deck.loopHalf':
        if (pressed) dj.halveLoop(deck)
        return
      case 'deck.loopDouble':
        if (pressed) dj.doubleLoop(deck)
        return
      case 'deck.saveLoopMemory':
        if (pressed) dj.saveLoopMemory(deck)
        return
      case 'deck.recallLoopMemory':
        if (pressed) dj.recallLoopMemory(deck)
        return

      /* ---------------- pitch / sync / key */
      case 'deck.keyLockToggle':
        if (pressed) dj.toggleKeyLock(deck)
        return
      case 'deck.tempoRange':
        if (pressed) dj.cycleTempoRange(deck)
        return
      case 'deck.tempo':
        dj.setTempoFader(deck, ev.value)
        return
      case 'deck.sync':
        if (pressed) dj.toggleSync(deck)
        return
      case 'deck.syncMaster':
        if (pressed) dj.setSyncMaster(deck)
        return
      case 'deck.keySync':
        if (pressed) dj.keySync(deck)
        return
      case 'deck.keyReset':
        if (pressed) dj.keyReset(deck)
        return

      /* ---------------- DECK buttons / side selection */
      case 'deck.sideSelect': {
        const side = deck % 2
        if (pressed) {
          dj.deckStore.sideDecks[side] = deck
          dj.midiStore.sideDecks[side] = deck
          if (dj.deckStore.focusedDeck % 2 === side) {
            dj.setFocusedDeck(deck)
            this.loopAdjustOut[deck] = false
          }
        }
        return
      }
      case 'deck.sideActive': {
        if (pressed) {
          const side = deck % 2
          dj.deckStore.sideDecks[side] = deck
          dj.midiStore.sideDecks[side] = deck
        }
        return
      }
      case 'deck.sideInactive':
        return

      /* ---------------- Groove Circuit */
      case 'groove.gain':
        dj.setGrooveGainKnob(deck, ev.value, true)
        return
      case 'groove.drumSwap':
        if (pressed && ev.padIndex !== undefined) dj.grooveDrumSwap(deck, ev.padIndex)
        return
      case 'groove.swapShift':
        if (pressed && ev.padIndex !== undefined) dj.grooveSwapShift(deck, ev.padIndex)
        return
      case 'groove.capture':
        if (pressed) dj.grooveCapture(deck)
        return
      case 'groove.captureLength':
        if (pressed) dj.grooveCaptureLength(deck)
        return
      case 'groove.drumRoll':
        if (ev.padIndex !== undefined) dj.grooveDrumRoll(deck, ev.padIndex, pressed)
        return
      case 'groove.drumTrans':
        if (ev.padIndex !== undefined) dj.grooveDrumTrans(deck, ev.padIndex, pressed)
        return
      case 'groove.drumRelease': {
        const mode = ev.padIndex === 1 ? 2 : 1
        if (pressed) {
          if (this.releaseLockTimers[deck]) {
            clearTimeout(this.releaseLockTimers[deck]!)
            this.releaseLockTimers[deck] = null
          }
          if (dj.grooveStore.decks[deck].drumReleaseLock) {
            // Pressing DRUM RELEASE while latched releases the lock (matches on-screen behaviour).
            dj.setGrooveReleaseLock(deck, false)
            this.releaseHoldStarted[deck] = false
            return
          }
          dj.grooveDrumRelease(deck, mode, true)
          this.releaseHoldStarted[deck] = true
          // No dedicated hardware LOCK message exists: holding DRUM RELEASE latches LOCK.
          this.releaseLockTimers[deck] = setTimeout(() => {
            this.releaseLockTimers[deck] = null
            if (!this.releaseHoldStarted[deck]) return
            dj.setGrooveReleaseLock(deck, true)
            dj.systemStore.toast(
              `Deck ${DECK_LABELS[deck]}: DRUM RELEASE LOCK latched (hold gesture)`,
              'info',
              1500,
            )
          }, MidiActionDispatcher.RELEASE_LOCK_HOLD_MS)
          return
        }
        if (this.releaseLockTimers[deck]) {
          clearTimeout(this.releaseLockTimers[deck]!)
          this.releaseLockTimers[deck] = null
        }
        if (this.releaseHoldStarted[deck]) {
          this.releaseHoldStarted[deck] = false
          dj.grooveDrumRelease(deck, mode, false)
        }
        return
      }
      case 'groove.releaseLock':
        if (pressed) dj.setGrooveReleaseLock(deck)
        return

      /* ---------------- mixer */
      case 'mixer.crossfader':
        dj.setCrossfader(ev.value / 16383)
        return
      case 'mixer.channelFader':
        dj.setChannelFader(deck, ev.value / 16383)
        return
      case 'mixer.trim':
        dj.setTrim(deck, ev.value / 16383)
        return
      case 'mixer.eqHigh':
        dj.setEq(deck, 'high', ev.value / 16383)
        return
      case 'mixer.eqMid':
        dj.setEq(deck, 'mid', ev.value / 16383)
        return
      case 'mixer.eqLow':
        dj.setEq(deck, 'low', ev.value / 16383)
        return
      case 'mixer.channelCue':
        if (pressed) dj.toggleChannelCue(deck, ev.shift)
        return
      case 'mixer.masterLevel':
        dj.setMasterLevel(ev.value / 16383)
        return
      case 'mixer.boothLevel':
        dj.setBoothLevel(ev.value / 16383)
        return
      case 'mixer.headphoneLevel':
        dj.setHeadphoneLevel(ev.value / 16383)
        return
      case 'mixer.headphoneMix':
        dj.setHeadphoneMix(ev.value / 16383)
        return
      case 'mixer.masterCue':
        if (pressed) dj.toggleMasterCue()
        return
      case 'mixer.monoStereo':
        // Official list: STEREO = 0x00, MONO = 0x7F
        dj.setMono(pressed && ev.value >= 64)
        return
      case 'mixer.micLevel':
        dj.setMicLevel(ev.value / 16383)
        return

      /* ---------------- effects */
      case 'scfx.knob':
        if (ev.deck !== null) dj.setScFxKnob(ev.deck, ev.value)
        return
      case 'scfx.toggle':
        if (pressed) dj.setScFxGlobalEnabled(!dj.systemStore.settings.colorFxGlobalEnabled)
        return
      case 'scfx.nextType':
        if (pressed) dj.cycleScFxGlobalType()
        return
      case 'beatfx.toggle':
        if (pressed) dj.toggleBeatFx()
        return
      case 'beatfx.releaseHold':
        dj.setBeatFxReleaseHold(pressed)
        return
      case 'beatfx.selectHardware':
        if (pressed && ev.padIndex !== undefined) dj.selectHardwareFx(ev.padIndex)
        return
      case 'beatfx.route':
        if (pressed && ev.padIndex !== undefined) dj.selectHardwareFxRoute(ev.padIndex)
        return
      case 'beatfx.levelDepth':
        dj.setBeatFxLevelDepth(ev.value)
        return
      case 'beatfx.beatLeft':
        if (pressed) dj.beatLengthLeft(ev.shift)
        return
      case 'beatfx.beatRight':
        if (pressed) dj.beatLengthRight(ev.shift)
        return

      /* ---------------- pads */
      case 'pad.press':
        if (ev.padMode === undefined || ev.padIndex === undefined) return
        if (pressed) {
          const velocity = dj.systemStore.settings.padFxVelocity ? clamp(ev.value / 127, 0, 1) : 1
          dj.padPress(deck, ev.padMode, ev.padIndex, ev.shift, velocity || 1)
        } else {
          dj.padRelease(deck, ev.padMode, ev.padIndex, ev.shift)
        }
        return
      case 'pad.mode':
        if (pressed && ev.padMode !== undefined) dj.setPadModeHardwareIndex(deck, ev.padMode)
        return
      case 'pad.modeLongPress':
        if (pressed) dj.padModeLongPress(deck)
        return
      default:
        // ignored.* / feedback.* / internal.* intentionally have no dispatcher action
        return
    }
  }
}
