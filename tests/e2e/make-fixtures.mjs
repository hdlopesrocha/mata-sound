// Generates deterministic synthetic WAV fixtures for local integration tests.
import fs from 'node:fs'
import path from 'node:path'

const SR = 44100

function mtof(m) {
  return 440 * Math.pow(2, (m - 69) / 12)
}

function makeTrack({ bpm, seconds, chord, offset = 0.05, seed = 1, name }) {
  const n = Math.round(seconds * SR)
  const L = new Float32Array(n)
  const R = new Float32Array(n)
  let s = seed >>> 0
  const rand = () => {
    s = (s * 1664525 + 1013904223) >>> 0
    return (s / 0xffffffff) * 2 - 1
  }
  const beat = 60 / bpm
  const chordFreqs = chord.map(mtof)
  // Pad: soft triad sines + slight detune
  for (let i = 0; i < n; i++) {
    const t = i / SR
    let pad = 0
    for (let k = 0; k < chordFreqs.length; k++) {
      pad += Math.sin(2 * Math.PI * chordFreqs[k] * t + k) * 0.055
      pad += Math.sin(2 * Math.PI * chordFreqs[k] * 1.003 * t) * 0.03
    }
    // slow swell
    pad *= 0.8 + 0.2 * Math.sin(2 * Math.PI * 0.25 * t)
    L[i] += pad
    R[i] += pad * 0.94
  }
  // Kick + bass + hats + snare-ish clap
  for (let b = 0; offset + b * beat < seconds; b++) {
    const start = Math.round((offset + b * beat) * SR)
    // kick 55 Hz sweep
    for (let i = 0; i < 0.16 * SR && start + i < n; i++) {
      const t = i / SR
      const env = Math.exp(-t / 0.045)
      const f = 120 * Math.exp(-t / 0.03) + 48
      const v = Math.sin(2 * Math.PI * f * t) * env * 0.55
      L[start + i] += v
      R[start + i] += v
    }
    // bass note root-12
    const bs = Math.round((offset + b * beat) * SR)
    const bf = mtof(chord[0] - 12)
    for (let i = 0; i < 0.42 * beat * SR && bs + i < n; i++) {
      const t = i / SR
      const env = Math.min(1, t / 0.01) * Math.exp(-t / (0.35 * beat))
      const v = (Math.sin(2 * Math.PI * bf * t) * 0.8 + Math.sin(4 * Math.PI * bf * t) * 0.18) * env * 0.22
      L[bs + i] += v
      R[bs + i] += v
    }
    // off-beat hat
    const off = Math.round((offset + (b + 0.5) * beat) * SR)
    for (let i = 0; i < 0.05 * SR && off + i < n; i++) {
      const env = Math.exp(-i / (0.012 * SR))
      const v = rand() * env * 0.09
      L[off + i] += v
      R[off + i] += v * 0.85
    }
    // clap on beats 2 and 4
    if (b % 2 === 1) {
      for (let i = 0; i < 0.09 * SR && start + i < n; i++) {
        const env = Math.exp(-i / (0.025 * SR))
        const v = rand() * env * 0.12
        L[start + i] += v
        R[start + i] += v * 1.05
      }
    }
  }
  // Peak normalise to -3 dBFS
  let peak = 0
  for (let i = 0; i < n; i++) peak = Math.max(peak, Math.abs(L[i]), Math.abs(R[i]))
  const g = 0.7 / (peak || 1)
  const data = Buffer.alloc(44 + n * 4)
  data.write('RIFF', 0)
  data.writeUInt32LE(36 + n * 4, 4)
  data.write('WAVE', 8)
  data.write('fmt ', 12)
  data.writeUInt32LE(16, 16)
  data.writeUInt16LE(1, 20)
  data.writeUInt16LE(2, 22)
  data.writeUInt32LE(SR, 24)
  data.writeUInt32LE(SR * 4, 28)
  data.writeUInt16LE(4, 32)
  data.writeUInt16LE(16, 34)
  data.write('data', 36)
  data.writeUInt32LE(n * 4, 40)
  for (let i = 0; i < n; i++) {
    const l = Math.max(-1, Math.min(1, L[i] * g))
    const r = Math.max(-1, Math.min(1, R[i] * g))
    data.writeInt16LE(Math.round(l * 0x7fff), 44 + i * 4)
    data.writeInt16LE(Math.round(r * 0x7fff), 46 + i * 4)
  }
  return { name, data }
}

const outDir = path.join(process.cwd(), 'tests/e2e/fixtures')
fs.mkdirSync(outDir, { recursive: true })
const tracks = [
  makeTrack({ bpm: 128, seconds: 22, chord: [60, 64, 67], seed: 11, name: 'Neon Skyline - C Major Pulse.wav' }),
  makeTrack({ bpm: 124, seconds: 22, chord: [57, 60, 64], seed: 23, name: 'Velvet Circuit - A Minor Drift.wav' }),
  makeTrack({ bpm: 140, seconds: 18, chord: [53, 57, 60], seed: 37, name: 'Hyperdrive - F Major Rush.wav' }),
  makeTrack({ bpm: 100, seconds: 16, chord: [50, 53, 57], seed: 41, name: 'Sunset Tape - D Minor Warmup.wav' }),
]
for (const t of tracks) {
  fs.writeFileSync(path.join(outDir, t.name), t.data)
  console.log('wrote', t.name, t.data.length, 'bytes')
}
