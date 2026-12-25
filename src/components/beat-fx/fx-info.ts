import type { BeatFxId } from '@/types'

export const FX_INFO: Record<BeatFxId, { label: string; short: string; kind: 'send' | 'insert'; desc: string }> = {
  delay: { label: 'Delay', short: 'DELAY', kind: 'send', desc: 'Tempo-synced feedback delay (wet added to the routed bus)' },
  echo: { label: 'Echo', short: 'ECHO', kind: 'send', desc: 'Tempo-synced echo with feedback and level/depth' },
  lowCutEcho: { label: 'Low Cut Echo', short: 'LOW CUT', kind: 'send', desc: 'Echo with a 320 Hz low-cut in the feedback path (hardware: LOW CUT ECHO)' },
  spiral: { label: 'Spiral', short: 'SPIRAL', kind: 'send', desc: 'Shimmering pitch-rising feedback (+7 … +12 semitones per repeat)' },
  helix: { label: 'Helix', short: 'HELIX', kind: 'send', desc: 'Pitch-shifted feedback (+5 … +12 semitones per repeat)' },
  reverb: { label: 'Reverb', short: 'REVERB', kind: 'send', desc: 'Algorithmic reverb (6 combs + 3 allpasses per channel); feedback controls decay' },
  flanger: { label: 'Flanger', short: 'FLANGER', kind: 'insert', desc: 'LFO-modulated short delay with feedback' },
  phaser: { label: 'Phaser', short: 'PHASER', kind: 'insert', desc: '6-stage all-pass phaser with LFO sweep' },
  filter: { label: 'Filter', short: 'FILTER', kind: 'insert', desc: 'Level/Depth centre = bypass, left = low-pass sweep, right = high-pass sweep' },
  trans: { label: 'Trans', short: 'TRANS', kind: 'insert', desc: 'Beat-synced trance gate at the selected beat division' },
  pitch: { label: 'Pitch', short: 'PITCH', kind: 'insert', desc: 'Granular pitch shifter: Level/Depth 0 = −12 st, 0.5 = 0, 1 = +12 st' },
  roll: { label: 'Roll', short: 'ROLL', kind: 'insert', desc: 'Beat repeat / roll: loops the last selected beat length while active' },
  mobiusSaw: { label: 'Mobius Saw', short: 'MOBIUS SAW', kind: 'insert', desc: 'Sawtooth-LFO swept band-pass (tempo-synced 4-beat cycle)' },
  mobiusTri: { label: 'Mobius Tri', short: 'MOBIUS TRI', kind: 'insert', desc: 'Triangle-LFO swept band-pass (tempo-synced 4-beat cycle)' },
  pingPong: { label: 'Ping Pong Delay', short: 'PING PONG', kind: 'send', desc: 'Software effect: alternating left/right stereo delay' },
  vinylBrake: { label: 'Vinyl Brake', short: 'VINYL BRAKE', kind: 'insert', desc: 'Software effect: turntable-style spin-down over two beats' },
  bitCrusher: { label: 'Bit Crusher', short: 'BIT CRUSH', kind: 'insert', desc: 'Software effect: bit-depth and sample-rate reduction' },
  distortion: { label: 'Distortion', short: 'DISTORT', kind: 'insert', desc: 'Software effect: tanh waveshaper drive' },
  noise: { label: 'Noise', short: 'NOISE', kind: 'insert', desc: 'Software effect: white-noise riser mixed with the signal' },
}

export const BEAT_FX_ORDER: BeatFxId[] = [
  'delay', 'echo', 'lowCutEcho', 'spiral', 'helix', 'reverb', 'flanger', 'phaser', 'filter', 'trans',
  'pitch', 'roll', 'mobiusSaw', 'mobiusTri', 'pingPong', 'vinylBrake', 'bitCrusher', 'distortion', 'noise',
]

/** The 14 effects reachable from the hardware BEAT FX SELECT knob (notes 32-45). */
export const HARDWARE_FX_EFFECTS: BeatFxId[] = [
  'delay', 'echo', 'lowCutEcho', 'spiral', 'helix', 'reverb', 'flanger', 'phaser', 'filter', 'trans', 'pitch', 'roll', 'mobiusSaw', 'mobiusTri',
]
