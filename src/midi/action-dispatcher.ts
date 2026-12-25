import type { MidiActionEvent } from '@/types'
import { clamp } from '@/utils/audio-math'
import { getDj } from '@/app/dj'

/**
 * Translates mapped MIDI action events (from the official DDJ-GRV6 profile)
 * into DJ controller operations. All state changes go through the same DjController
 * methods used by the on-screen UI, so hardware and interface stay in sync.
 */
export class MidiActionDispatcher {
  /** Jog loop-out adjust mode per deck (D8 + SHIFT toggle). */
  private loopAdjustOut = [false, false, false, false]
  /** Last stem pad press time (not needed for logic, kept for debouncing hardware bounce). */

  dispatch(ev: MidiActionEvent): void {
    const dj = getDj()
    const deck = ev.deck as 0 | 1 | 2 | 3
    const pressed = ev.pressed
    switch (ev.action) {
      /* ---------------- browse / global */
      case 'browse.rotate': {
        const delta = ev.delta ?? 0
        if (ev.shift) {
          // SHIFT + rotary: waveform zoom
          const s = dj.systemStore.settings
          s.waveformZoom = clamp(s.waveformZoom + delta * 0.05, 0.5, 4)
        } else {
          const sens = dj.systemStore.settings.encoderSensitivity || 1
          const step = dj.systemStore.settings.browseAcceleration && Math.abs(delta) >= 4 ? Math.sign(delta) * 2 : delta
          dj.scrollLibrary(Math.round(step * sens) || Math.sign(delta))
        }
        return
      }
      case 'browse.tiltUp':
        if (pressed) dj.scrollLibrary(-1)
        return
      case 'browse.tiltDown':
        if (pressed) dj.scrollLibrary(1)
        return
      case 'browse.tiltLeft':
        if (pressed) dj.focusDeckRelative(-1)
        return
      case 'browse.tiltRight':
        if (pressed) dj.focusDeckRelative(1)
        return
      case 'browse.press':
        if (pressed) {
          if (ev.shift) dj.libraryStore.cyclePanel(-1)
          else dj.loadSelectedToDeck(dj.deckStore.focusedDeck)
        }
        return
      case 'browse.discover':
        if (pressed) dj.libraryStore.discoverOpen = !dj.libraryStore.discoverOpen
        return
      case 'browse.back':
        if (pressed) {
          if (dj.libraryStore.discoverOpen) dj.libraryStore.discoverOpen = false
          else dj.libraryStore.cyclePanel(-1)
        }
        return
      case 'view.switchLayout':
        if (pressed) {
          const s = dj.systemStore.settings
          s.layout = s.layout === 'studio' ? 'wide' : 'studio'
        }
        return
      case 'library.preview':
        if (pressed) void dj.togglePreview()
        return
      case 'library.loadToDeck':
        if (pressed && ev.deck !== null) void dj.loadSelectedToDeck(deck, ev.shift)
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
        if (pressed) dj.autoLoopToggle(deck, 4)
        return
      case 'deck.loopIn':
        if (pressed) dj.loopIn(deck)
        return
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
      case 'groove.drumRelease':
        dj.grooveDrumRelease(deck, ev.padIndex === 1 ? 2 : 1, pressed)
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
