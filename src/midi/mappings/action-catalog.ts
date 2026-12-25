/** Data-driven catalog of application actions that MIDI controls can be mapped to. */

export interface ActionDefinition {
  id: string
  label: string
  category: 'Browse' | 'Deck' | 'Groove Circuit' | 'Mixer' | 'Effects' | 'Pads' | 'Ignored/Internal'
  description: string
  /** Momentary actions care about press and release. */
  momentary?: boolean
}

export const ACTION_CATALOG: ActionDefinition[] = [
  // Browse / global
  { id: 'browse.rotate', label: 'Library: scroll selection', category: 'Browse', description: 'Rotate through the library track list (SHIFT: zoom waveform).', momentary: true },
  { id: 'browse.tiltUp', label: 'Library: move selection up', category: 'Browse', description: 'Tilt the Smart Rotary Selector forward.', momentary: true },
  { id: 'browse.tiltDown', label: 'Library: move selection down', category: 'Browse', description: 'Tilt the Smart Rotary Selector backward.', momentary: true },
  { id: 'browse.tiltLeft', label: 'Workspace: focus previous deck', category: 'Browse', description: 'Tilt the Smart Rotary Selector left.', momentary: true },
  { id: 'browse.tiltRight', label: 'Workspace: focus next deck', category: 'Browse', description: 'Tilt the Smart Rotary Selector right.', momentary: true },
  { id: 'browse.press', label: 'Library: load selected track to focused deck', category: 'Browse', description: 'Push the Smart Rotary Selector (SHIFT: previous panel).', momentary: true },
  { id: 'browse.discover', label: 'Library: Discover / related tracks', category: 'Browse', description: 'Toggle the related-tracks / Discover panel.' },
  { id: 'browse.back', label: 'Library: previous panel', category: 'Browse', description: 'Switch the library panel / close the active overlay.' },
  { id: 'view.switchLayout', label: 'Workspace: switch layout', category: 'Browse', description: 'Toggle between the Studio and Wide workspace layouts.' },
  { id: 'library.preview', label: 'Library: preview track in headphones', category: 'Browse', description: 'Start/stop pre-listening the selected track on the cue bus.' },
  { id: 'library.loadToDeck', label: 'Library: load selected track to deck', category: 'Browse', description: 'Load the selected track onto the target deck (SHIFT: load and play).' },
  // Deck
  { id: 'deck.playPause', label: 'Deck: play / pause', category: 'Deck', description: 'Toggle playback.' },
  { id: 'deck.censor', label: 'Deck: censor (reverse)', category: 'Deck', description: 'Reverse playback while held (SHIFT + PLAY/PAUSE).', momentary: true },
  { id: 'deck.cue', label: 'Deck: cue', category: 'Deck', description: 'CDJ-style cue: pause & return to cue point, or set cue point / preview while held.', momentary: true },
  { id: 'deck.backToStart', label: 'Deck: back to start & stop', category: 'Deck', description: 'Jump to the beginning and stop (SHIFT + CUE).' },
  { id: 'jog.platter', label: 'Jog: platter (scratch / pitch bend)', category: 'Deck', description: 'Vinyl-on: scratch; vinyl-off: pitch bend.', momentary: true },
  { id: 'jog.wheel', label: 'Jog: wheel side (pitch bend / search)', category: 'Deck', description: 'Pitch bend while playing; search while paused.', momentary: true },
  { id: 'jog.search', label: 'Jog: search (fast seek)', category: 'Deck', description: 'Shift + jog: fast track search.', momentary: true },
  { id: 'jog.touch', label: 'Jog: platter touch', category: 'Deck', description: 'Platter touch sensor (scratch / fast search while held).', momentary: true },
  { id: 'deck.slipToggle', label: 'Deck: slip mode', category: 'Deck', description: 'Toggle slip mode.' },
  { id: 'deck.vinylToggle', label: 'Deck: vinyl mode', category: 'Deck', description: 'Toggle vinyl (scratch) mode (SHIFT + SLIP).' },
  { id: 'deck.quantizeToggle', label: 'Deck: quantize', category: 'Deck', description: 'Toggle beat quantization.' },
  { id: 'deck.tapTempo', label: 'Deck: tap tempo (track grid)', category: 'Deck', description: 'Tap the track tempo to correct the beat grid (SHIFT + QUANTIZE).' },
  { id: 'deck.autoLoop4', label: 'Deck: 4-beat auto loop', category: 'Deck', description: 'Start a 4-beat auto loop, or exit the active loop.' },
  { id: 'deck.loopIn', label: 'Deck: loop in', category: 'Deck', description: 'Set loop in point (SHIFT + IN/4BEAT or long press).' },
  { id: 'deck.loopOut', label: 'Deck: loop out', category: 'Deck', description: 'Set loop out point and activate the loop.' },
  { id: 'deck.loopOutAdjust', label: 'Deck: adjust loop out with jog', category: 'Deck', description: 'Toggle jog loop-out adjustment (SHIFT + OUT).' },
  { id: 'deck.reloopExit', label: 'Deck: reloop / exit', category: 'Deck', description: 'Exit the active loop, or reloop the stored loop (SHIFT: reloop & stop).' },
  { id: 'deck.loopCallPrev', label: 'Deck: loop call / previous cue', category: 'Deck', description: 'Halve an active loop, otherwise jump to the previous hot cue.' },
  { id: 'deck.loopCallNext', label: 'Deck: loop call / next cue', category: 'Deck', description: 'Double an active loop, otherwise jump to the next hot cue.' },
  { id: 'deck.loopHalf', label: 'Deck: halve loop', category: 'Deck', description: 'Halve loop length (SHIFT + CUE/LOOP CALL ◀).' },
  { id: 'deck.loopDouble', label: 'Deck: double loop', category: 'Deck', description: 'Double loop length (SHIFT + CUE/LOOP CALL ▶).' },
  { id: 'deck.saveLoopMemory', label: 'Deck: store loop in memory', category: 'Deck', description: 'Store the active loop as a saved loop.' },
  { id: 'deck.recallLoopMemory', label: 'Deck: recall saved loop', category: 'Deck', description: 'Recall the most recently saved loop (SHIFT + MEMORY).' },
  { id: 'deck.keyLockToggle', label: 'Deck: key lock (master tempo)', category: 'Deck', description: 'Toggle key lock.' },
  { id: 'deck.tempoRange', label: 'Deck: tempo range', category: 'Deck', description: 'Cycle tempo range ±6/10/16/25/50% (SHIFT + MASTER TEMPO).' },
  { id: 'deck.tempo', label: 'Deck: tempo / pitch fader', category: 'Deck', description: 'Absolute tempo fader position (14-bit).' },
  { id: 'deck.sync', label: 'Deck: beat sync', category: 'Deck', description: 'Toggle sync with the sync leader.' },
  { id: 'deck.syncMaster', label: 'Deck: set as sync leader', category: 'Deck', description: 'Make this deck the sync leader (SHIFT + BEAT SYNC).' },
  { id: 'deck.keySync', label: 'Deck: key sync', category: 'Deck', description: 'Match the key of the sync leader.' },
  { id: 'deck.keyReset', label: 'Deck: reset key', category: 'Deck', description: 'Reset key shift (SHIFT + KEY SYNC).' },
  { id: 'deck.sideSelect', label: 'Deck: side deck select', category: 'Deck', description: 'DECK button: switch the side to another deck.' },
  { id: 'deck.sideActive', label: 'Deck: side active report', category: 'Deck', description: 'Deck control on report from the controller.' },
  { id: 'deck.sideInactive', label: 'Deck: side inactive report', category: 'Deck', description: 'Deck control off report from the controller.' },
  // Groove Circuit
  { id: 'groove.gain', label: 'Groove Circuit: drums level (GAIN)', category: 'Groove Circuit', description: 'Groove Circuit GAIN knob.' },
  { id: 'groove.drumSwap', label: 'Groove Circuit: DRUM SWAP', category: 'Groove Circuit', description: 'Toggle a layer swap (bank A/B, single or multi mode).' },
  { id: 'groove.swapShift', label: 'Groove Circuit: bank / mode select', category: 'Groove Circuit', description: 'SHIFT + DRUM SWAP: bank A/B and single/multi mode.' },
  { id: 'groove.capture', label: 'Groove Circuit: CAPTURE', category: 'Groove Circuit', description: 'Capture the last bars into the capture buffer.' },
  { id: 'groove.captureLength', label: 'Groove Circuit: capture length', category: 'Groove Circuit', description: 'Cycle capture length 1/2/4/8 bars (SHIFT + CAPTURE).' },
  { id: 'groove.drumRoll', label: 'Groove Circuit: DRUM ROLL', category: 'Groove Circuit', description: 'Beat-synced roll of the drums layer while held.', momentary: true },
  { id: 'groove.drumTrans', label: 'Groove Circuit: DRUM TRANS', category: 'Groove Circuit', description: 'Beat-synced chop (trans) of the drums layer while held.', momentary: true },
  { id: 'groove.drumRelease', label: 'Groove Circuit: DRUM RELEASE', category: 'Groove Circuit', description: 'Mute drums while held and let an echo (SHIFT: reverb) tail ring out.', momentary: true },
  // Mixer
  { id: 'mixer.crossfader', label: 'Mixer: crossfader', category: 'Mixer', description: 'Crossfader position (14-bit).' },
  { id: 'mixer.channelFader', label: 'Mixer: channel fader', category: 'Mixer', description: 'Channel volume fader (14-bit).' },
  { id: 'mixer.trim', label: 'Mixer: trim / gain', category: 'Mixer', description: 'Channel trim knob (-12..+12 dB).' },
  { id: 'mixer.eqHigh', label: 'Mixer: EQ high', category: 'Mixer', description: 'High EQ knob.' },
  { id: 'mixer.eqMid', label: 'Mixer: EQ mid', category: 'Mixer', description: 'Mid EQ knob.' },
  { id: 'mixer.eqLow', label: 'Mixer: EQ low', category: 'Mixer', description: 'Low EQ knob.' },
  { id: 'mixer.channelCue', label: 'Mixer: channel cue (PFL)', category: 'Mixer', description: 'Toggle headphone cue for the channel (SHIFT: exclusive cue).' },
  { id: 'mixer.masterLevel', label: 'Mixer: master level', category: 'Mixer', description: 'Master output level knob.' },
  { id: 'mixer.masterCue', label: 'Mixer: master cue', category: 'Mixer', description: 'Send master signal to headphones.' },
  { id: 'mixer.boothLevel', label: 'Mixer: booth level', category: 'Mixer', description: 'Booth output level knob.' },
  { id: 'mixer.monoStereo', label: 'Mixer: mono / stereo', category: 'Mixer', description: 'Switch master output between stereo and mono.' },
  { id: 'mixer.headphoneLevel', label: 'Mixer: headphone level', category: 'Mixer', description: 'Headphone output volume.' },
  { id: 'mixer.headphoneMix', label: 'Mixer: headphone mix', category: 'Mixer', description: 'Blend between cue (PFL) and master in headphones.' },
  { id: 'mixer.micLevel', label: 'Mixer: mic level', category: 'Mixer', description: 'Microphone input gain (microphone input must be enabled in Audio Setup).' },
  // Effects
  { id: 'scfx.knob', label: 'Sound Color FX: knob', category: 'Effects', description: 'Sound Color FX knob for a channel (center = off).' },
  { id: 'scfx.toggle', label: 'Sound Color FX: on / off', category: 'Effects', description: 'Enable/disable Sound Color FX processing.' },
  { id: 'scfx.nextType', label: 'Sound Color FX: next effect', category: 'Effects', description: 'Cycle the Sound Color FX type (SHIFT + SOUND COLOR FX).' },
  { id: 'beatfx.toggle', label: 'Beat FX: on / off', category: 'Effects', description: 'Toggle the Beat FX unit.' },
  { id: 'beatfx.releaseHold', label: 'Beat FX: release (tail only)', category: 'Effects', description: 'Stop feeding the effect while held so the tail rings out (SHIFT + BEAT FX ON/OFF).', momentary: true },
  { id: 'beatfx.selectHardware', label: 'Beat FX: select effect (hardware selector)', category: 'Effects', description: 'Select one of the 14 hardware selector effects.' },
  { id: 'beatfx.route', label: 'Beat FX: channel select', category: 'Effects', description: 'Route Beat FX to CH1-4, sampler (SP) or master (MST).' },
  { id: 'beatfx.levelDepth', label: 'Beat FX: level / depth', category: 'Effects', description: 'Beat FX level/depth knob.' },
  { id: 'beatfx.beatLeft', label: 'Beat FX: beat length ◀ (halve)', category: 'Effects', description: 'Halve the effect beat length (SHIFT: AUTO / 1 beat).' },
  { id: 'beatfx.beatRight', label: 'Beat FX: beat length ▶ (double)', category: 'Effects', description: 'Double the effect beat length (SHIFT: tap tempo).' },
  // Pads
  { id: 'pad.press', label: 'Pads: trigger pad', category: 'Pads', description: 'Performance pad press/release (mode and pad index are carried by the message).', momentary: true },
  { id: 'pad.mode', label: 'Pads: select pad mode', category: 'Pads', description: 'Switch pad mode for the deck.' },
  { id: 'pad.modeLongPress', label: 'Pads: mode long press', category: 'Pads', description: 'Long press of SAMPLER MODE (cycles extended pad modes).' },
  // Ignored / internal
  { id: 'internal.shift', label: 'Internal: SHIFT state', category: 'Ignored/Internal', description: 'Tracks the SHIFT button state per deck side.' },
  { id: 'internal.noop', label: 'Internal: no action', category: 'Ignored/Internal', description: 'Recognised message without an action.' },
  { id: 'ignored.faderStart', label: 'Not implemented: fader start message', category: 'Ignored/Internal', description: 'Fader start messages from the official list are recognised but do not trigger playback.' },
  { id: 'feedback.channelMeter', label: 'Feedback only: channel meter', category: 'Ignored/Internal', description: 'MIDI-OUT only: channel level meter LEDs.' },
  { id: 'feedback.beatIndicator', label: 'Feedback only: beat indicator', category: 'Ignored/Internal', description: 'MIDI-OUT only: Beat FX beat length LEDs.' },
  { id: 'feedback.loadIllumination', label: 'Feedback only: LOAD LED', category: 'Ignored/Internal', description: 'MIDI-OUT only: LOAD button illumination.' },
  { id: 'feedback.jogIndicator', label: 'Feedback only: jog ring', category: 'Ignored/Internal', description: 'MIDI-OUT only: jog wheel ring indicator.' },
]

const ACTION_MAP = new Map(ACTION_CATALOG.map((a) => [a.id, a]))

export function getActionDefinition(id: string): ActionDefinition | undefined {
  return ACTION_MAP.get(id)
}

export function actionLabel(id: string): string {
  return ACTION_MAP.get(id)?.label ?? id
}
