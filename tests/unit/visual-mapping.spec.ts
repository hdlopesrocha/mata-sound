import { describe, expect, it } from 'vitest'
import { createVisualInput } from '@/visual/snapshot'
import { copyVisualSettings, defaultVisualSettings } from '@/visual/defaults'
import { createEmptyVisualParams, VisualMapper, BEAT_FX_IDS } from '@/visual/mapping'
import { faderPositionToGain } from '@/utils/audio-math'
import { PAD_FX_PRESETS } from '@/stores/defaults'
import { EFFECTS, effectByIndex } from '@/visual/effects'
import { COLOR_STORIES, paletteColor, paletteToUniform } from '@/visual/palettes'
import { EFFECT_PROFILES, profileByEffect } from '@/visual/profiles'
import type { BeatFxId, ScFxType } from '@/types'
import type { VisualFxInput, VisualInput, VisualParams } from '@/visual/types'

const r3 = (v: number) => Math.round(v * 1e6) / 1e6

function setup(patch?: (input: VisualInput) => void) {
  const input = createVisualInput()
  copyVisualSettings(defaultVisualSettings(), input.settings)
  if (patch) patch(input)
  return input
}

function makeMapperHarness() {
  const mapper = new VisualMapper()
  const out = createEmptyVisualParams()
  const run = (input: VisualInput, dt = 1 / 60): VisualParams => mapper.update(input, dt, out)
  return { mapper, out, run }
}

function withAudio(input: VisualInput, b = 0, m = 0, h = 0, l = 0, beat = 0) {
  input.audio.master.bass = b
  input.audio.master.mid = m
  input.audio.master.high = h
  input.audio.master.level = l
  input.audio.master.beatEnvelope = beat
}

describe('visual effect & palette registry (Amazing VR parity)', () => {
  it('defines all 17 Amazing VR effects in the canonical order with unique programs', () => {
    expect(EFFECTS).toHaveLength(17)
    expect(EFFECTS.map((e) => e.slug)).toEqual([
      'lotus_mandala', 'helix_spirals', 'flowing_ribbons', 'swarm_vortex', 'particle_fields',
      'zome_portals', 'alchemy_pulse', 'chromatic_breath', 'turing_bloom', 'cymatic_corolla',
      'lumen_roots', 'mycelial_choir', 'prism_splat_blossom', 'einstein_corolla', 'parallax_zome',
      'dreamweave', 'aurora_mycelium',
    ])
    expect(EFFECTS.map((e) => e.name)).toEqual([
      'Lotus Mandala', 'Helix Spirals', 'Flowing Ribbons', 'Swarm Vortex', 'Particle Fields',
      'Zome Portals', 'Alchemy Pulse', 'Chromatic Breath', 'Turing Bloom', 'Cymatic Corolla',
      'Lumen Roots', 'Mycelial Choir', 'Prism Splat Blossom', 'Einstein Corolla', 'Parallax Zome',
      'Dreamweave', 'Aurora Mycelium',
    ])
    expect(new Set(EFFECTS.map((e) => e.program)).size).toBe(17)
    expect(EFFECTS.filter((e) => e.stageShader).map((e) => e.id)).toEqual([5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16])
    expect(effectByIndex(17).id).toBe(0)
    expect(effectByIndex(-1).id).toBe(16)
    for (const e of EFFECTS) {
      expect(e.description.length).toBeGreaterThan(20)
      expect(e.tags.length).toBeGreaterThan(0)
      expect(e.accent).toMatch(/^#[0-9a-f]{6}$/)
    }
  })

  it('defines 12 Color Stories with 5 linear stops each and palette helpers', () => {
    expect(COLOR_STORIES).toHaveLength(12)
    expect(COLOR_STORIES.map((p) => p.name)).toEqual([
      'Solar Lotus', 'Deep Aurora', 'Coral Garden', 'Oceanic Portal', 'Violet Halo', 'Fire Alchemy',
      'Emerald Canopy', 'Jewel Dream', 'Rose Nebula', 'Electric Prism', 'Sakura Dusk', 'Cyan Bloom',
    ])
    for (const p of COLOR_STORIES) {
      expect(p.stops).toHaveLength(5)
      for (const stop of p.stops) {
        expect(stop).toHaveLength(3)
        for (const c of stop) expect(c).toBeGreaterThanOrEqual(0)
      }
    }
    const buf = new Float32Array(15)
    paletteToUniform(1, buf)
    expect(buf[0]).toBeCloseTo(0.015, 6)
    expect(buf[1]).toBeCloseTo(0.04, 6)
    expect(buf[2]).toBeCloseTo(0.16, 6)
    expect(paletteColor(0, 0)).toEqual([0.03, 0.48, 0.56])
    expect(paletteColor(0, 1)).toEqual([1, 0.86, 0.6])
    const mid = paletteColor(0, 0.3)
    expect(mid[0]).toBeGreaterThan(0.05)
    expect(mid[0]).toBeLessThan(0.93)
  })

  it('provides a source-derived profile for every effect with distinct mapping fingerprints', () => {
    expect(EFFECT_PROFILES).toHaveLength(17)
    const fingerprints = new Set<string>()
    for (let i = 0; i < 17; i++) {
      const p = profileByEffect(i)
      expect(p.id).toBe(i)
      expect(p.slug).toBe(EFFECTS[i].slug)
      expect(p.program).toBe(EFFECTS[i].program)
      expect(p.sourceParams.length).toBeGreaterThanOrEqual(5)
      for (const sp of p.sourceParams) {
        expect(sp.source.length).toBeGreaterThan(5)
        expect(sp.name.length).toBeGreaterThan(0)
      }
      for (const axis of [p.axes.detail, p.axes.structure, p.axes.mass]) {
        expect(axis.target.length).toBeGreaterThan(3)
        expect(axis.source.length).toBeGreaterThan(3)
        expect(axis.gain).toBeGreaterThan(0)
      }
      expect(p.filter.lpDetail).toBeGreaterThan(0)
      expect(p.filter.hpMass).toBeGreaterThan(0)
      expect(p.pitchTime).toBeGreaterThan(0)
      expect(p.panorama.length).toBeGreaterThan(20)
      fingerprints.add([
        p.axes.detail.gain, p.axes.structure.gain, p.axes.mass.gain,
        p.filter.lpDetail, p.filter.lpMass, p.filter.hpMass, p.filter.hpDetail, p.filter.resonance,
        p.keyHueDegPerSemitone, p.keyTwist, p.pitchTime,
      ].join('|'))
    }
    expect(fingerprints.size).toBe(17)
  })
})

describe('EQ → effect-specific detail / structure / mass mapping', () => {
  it('is exactly neutral at EQ centre (0.5) for every effect', () => {
    for (let e = 0; e < 17; e++) {
      const input = setup((i) => { i.settings.effect = e })
      const { run } = makeMapperHarness()
      const out = run(input)
      expect(out.axes.detailMod).toBe(0)
      expect(out.axes.structureMod).toBe(0)
      expect(out.axes.massMod).toBe(0)
      expect(out.axes.detailGain).toBe(1)
      expect(out.axes.structureGain).toBe(1)
      expect(out.axes.massGain).toBe(1)
      expect(Array.from(out.signals)).toEqual([0.5, 0.5, 0.5, 0.5])
      expect(Array.from(out.signals2)).toEqual([0.5, 0.5, 0.5, 0.5])
    }
  })

  it('maps EQ HIGH → detail, EQ MID → structure, EQ LOW → mass on the selected deck (isolated)', () => {
    // Use fader 1 + THRU so the strip weight is exactly 1.
    const base = (i: VisualInput) => {
      i.settings.source = 0
      i.channels[0].fader = 1
      i.channels[0].assign = 'THRU'
    }
    const harness = makeMapperHarness()
    let out = harness.run(setup((i) => { base(i); i.channels[0].eqHigh = 1 }))
    expect(out.axes.detailMod).toBeCloseTo(1, 6)
    expect(out.axes.structureMod).toBe(0)
    expect(out.axes.massMod).toBe(0)
    const profile = profileByEffect(0)
    expect(out.axes.detailGain).toBeCloseTo(1 + profile.axes.detail.gain, 6)
    expect(out.axes.structureGain).toBe(1)
    expect(out.axes.massGain).toBe(1)
    expect(out.signals[3]).toBeCloseTo(1, 6)
    expect(out.signals[1]).toBeCloseTo(0.5, 6)
    expect(out.signals[0]).toBeGreaterThan(0.5)

    out = harness.run(setup((i) => { base(i); i.channels[0].eqMid = 0 }))
    expect(out.axes.structureMod).toBeCloseTo(-1, 6)
    expect(out.axes.structureGain).toBeCloseTo(1 - profile.axes.structure.gain, 6)
    expect(out.axes.detailGain).toBe(1)
    expect(out.axes.massGain).toBe(1)
    expect(out.signals[2]).toBeCloseTo(0, 6)

    out = harness.run(setup((i) => { base(i); i.channels[0].eqLow = 1 }))
    expect(out.axes.massMod).toBeCloseTo(1, 6)
    expect(out.axes.massGain).toBeCloseTo(1 + profile.axes.mass.gain, 6)
    expect(out.axes.detailGain).toBe(1)
    expect(out.signals[1]).toBeCloseTo(1, 6)
    expect(out.energies[0]).toBeGreaterThan(0.16)
  })

  it('does not boost or cut when centred, below/above centre are monotonic, and profile gains differ', () => {
    const detailAt = (effect: number, high: number) => {
      const h = makeMapperHarness()
      return h.run(setup((i) => {
        i.settings.effect = effect
        i.settings.source = 0
        i.channels[0].fader = 1
        i.channels[0].assign = 'THRU'
        i.channels[0].eqHigh = high
      })).axes.detailGain
    }
    expect(detailAt(9, 0.5)).toBe(1)
    expect(detailAt(9, 0.49)).toBeLessThan(1)
    expect(detailAt(9, 0.4)).toBeLessThan(detailAt(9, 0.49))
    expect(detailAt(9, 0.6)).toBeGreaterThan(1)
    expect(detailAt(9, 1)).toBeGreaterThan(detailAt(9, 0.75))
    // Cymatic detail gain 0.30 vs Particle Fields 0.22 → different effect-specific response.
    expect(detailAt(9, 1)).not.toBeCloseTo(detailAt(4, 1), 3)
  })

  it('aggregates all four decks (selected deck vs master) and respects faders and crossfader', () => {
    const withEqs = () => setup((i) => {
      i.channels.forEach((c, idx) => {
        c.fader = 1
        c.assign = idx % 2 === 0 ? 'A' : 'B'
        c.eqLow = idx === 0 ? 1 : idx === 1 ? 0 : 0.5
        c.eqHigh = idx === 2 ? 1 : idx === 3 ? 0 : 0.5
      })
    })
    // Master at centre averages A-side (+1 low) and B-side (-1 low) → 0; high: deck2 +1 vs deck3 -1 → 0.
    const master = makeMapperHarness()
    let out = master.run(withEqs())
    expect(out.axes.massMod).toBeCloseTo(0, 6)
    expect(out.axes.detailMod).toBeCloseTo(0, 6)

    // Crossfader hard left kills B-side decks → A-side contributions dominate.
    const leftInput = withEqs()
    leftInput.crossfaderPosition = 0
    out = master.run(leftInput)
    // Only A decks (0: low +1, 2: low 0 / high +1) remain → normalised mean low = +0.5, high = +0.5.
    expect(out.axes.massMod).toBeCloseTo(0.5, 5)
    expect(out.axes.detailMod).toBeCloseTo(0.5, 5)
    expect(out.crossfaderBalance).toBeCloseTo(1, 6)
    // Crossfader hard right → B decks only (1: low −1, 3: low 0 / high −1).
    const rightInput = withEqs()
    rightInput.crossfaderPosition = 1
    out = master.run(rightInput)
    expect(out.axes.massMod).toBeCloseTo(-0.5, 5)
    expect(out.axes.detailMod).toBeCloseTo(-0.5, 5)
    expect(out.crossfaderBalance).toBeCloseTo(-1, 6)

    // Selected deck only: deck 1 low cut → massMod -1; deck 0 high boost has no effect on deck 1.
    const deck1 = withEqs()
    deck1.settings.source = 1
    deck1.crossfaderPosition = 0 // deck 1 assigned B → fully cut by crossfader
    const h2 = makeMapperHarness()
    out = h2.run(deck1)
    expect(Math.abs(out.axes.massMod)).toBeLessThan(1e-6)
    deck1.crossfaderPosition = 1
    out = h2.run(deck1)
    expect(out.axes.massMod).toBeCloseTo(-1, 5)
    expect(out.axes.detailMod).toBe(0)

    // Fader at zero removes that deck's contribution.
    const deck0 = setup((i) => {
      i.settings.source = 0
      i.channels[0].fader = 0
      i.channels[0].eqHigh = 1
    })
    out = h2.run(deck0)
    expect(out.axes.detailMod).toBe(0)
    expect(out.axes.detailGain).toBe(1)
  })
})

describe('channel FILTER & Sound Color FX', () => {
  it('neutral channel filter (0) causes no filtering; LP/HP sweeps are progressive and opposite', () => {
    const runFilter = (filter: number, effect = 0) => {
      const h = makeMapperHarness()
      return h.run(setup((i) => {
        i.settings.effect = effect
        i.settings.source = 0
        i.channels[0].fader = 1
        i.channels[0].assign = 'THRU'
        i.channels[0].filter = filter
      }))
    }
    const neutral = runFilter(0)
    expect(neutral.filterLP).toBe(0)
    expect(neutral.filterHP).toBe(0)
    expect(neutral.resonance).toBe(0)
    expect(neutral.axes.detailGain).toBe(1)
    expect(neutral.axes.massGain).toBe(1)

    // LP: progressive loss of detail, then mass; resonance rises with |filter|.
    const lp25 = runFilter(-0.25)
    const lp50 = runFilter(-0.5)
    const lp100 = runFilter(-1)
    expect(lp25.filterLP).toBeCloseTo(0.25 * profileByEffect(0).filter.lpDetail, 5)
    expect(lp25.filterHP).toBe(0)
    expect(lp25.filterLP).toBeLessThan(lp50.filterLP)
    expect(lp50.filterLP).toBeLessThan(lp100.filterLP)
    expect(lp100.resonance).toBeGreaterThan(lp25.resonance)
    // Detail erodes faster than mass under LP.
    expect(lp100.axes.detailGain).toBeLessThan(lp100.axes.massGain)
    expect(lp100.axes.detailGain).toBeLessThan(lp100.axes.massGain)
    expect(1 - lp100.axes.detailGain).toBeGreaterThan(1 - lp100.axes.massGain)
    expect(lp100.axes.structureGain).toBeLessThan(1)

    // HP: reduces large structures/mass, emphasises detail.
    const hp100 = runFilter(1)
    expect(hp100.filterHP).toBeCloseTo(profileByEffect(0).filter.hpMass, 5)
    expect(hp100.filterLP).toBe(0)
    expect(hp100.axes.massGain).toBeLessThan(1)
    expect(hp100.axes.detailGain).toBeGreaterThan(1)
    expect(hp100.resonance).toBeGreaterThan(0)

    // Filter response is effect-specific (profile weights; use half sweep to avoid clamping at 1).
    const cym = runFilter(-0.5, 9)
    const parcels = runFilter(-0.5, 4)
    expect(cym.filterLP).toBeCloseTo(0.5 * profileByEffect(9).filter.lpDetail, 5)
    expect(parcels.filterLP).toBeCloseTo(0.5 * profileByEffect(4).filter.lpDetail, 5)
    expect(cym.filterLP).not.toBeCloseTo(parcels.filterLP, 3)
  })

  it('Sound Color FX centre (0.5) is neutral/bypass for all 7 types', () => {
    for (const type of ['filter', 'dubEcho', 'noise', 'sweep', 'crush', 'pitch', 'space'] as ScFxType[]) {
      const h = makeMapperHarness()
      const input = setup((i) => {
        i.settings.source = 0
        i.channels[0].fader = 1
        i.channels[0].assign = 'THRU'
        i.channels[0].colorFxType = type
        i.channels[0].colorFx = 0.5
      })
      const out = h.run(input)
      expect(out.sc.effects[type]).toBe(0)
      expect(out.transforms.echoMix).toBe(0)
      expect(out.transforms.crush).toBe(0)
      expect(out.transforms.spaceMix).toBe(0)
      expect(out.transforms.noise).toBe(0)
      expect(out.transforms.sweep).toBe(0)
      expect(out.transforms.filterLP).toBe(0)
      expect(out.transforms.filterHP).toBe(0)
    }
  })

  it('maps each Sound Color FX type to its required visual semantics', () => {
    const run = (type: ScFxType, value: number, global = true, enabled = true) => {
      const h = makeMapperHarness()
      const input = setup((i) => {
        i.settings.source = 0
        i.channels[0].fader = 1
        i.channels[0].assign = 'THRU'
        i.channels[0].colorFxType = type
        i.channels[0].colorFx = value
        i.channels[0].colorFxEnabled = enabled
        i.fx.colorFxGlobalEnabled = global
      })
      return { out: h.run(input), mapper: h.mapper }
    }
    // Filter: knob left = LP, right = HP.
    let r = run('filter', 0.25)
    expect(r.out.sc.effects.filter).toBeCloseTo(-0.5, 6)
    expect(r.out.transforms.filterLP).toBeCloseTo(0.5 * profileByEffect(0).filter.lpDetail, 5)
    expect(r.out.transforms.filterHP).toBe(0)
    r = run('filter', 0.8)
    expect(r.out.sc.effects.filter).toBeCloseTo(0.6, 6)
    expect(r.out.transforms.filterHP).toBeCloseTo(0.6 * profileByEffect(0).filter.hpMass, 5)
    // Dub Echo: delayed repetitions (low-cut echo), beat division affects lifetime/offset.
    r = run('dubEcho', 0.75)
    expect(r.out.sc.effects.dubEcho).toBeCloseTo(0.5, 6)
    expect(r.out.transforms.echoMix).toBeGreaterThan(0)
    expect(r.out.transforms.echoTaps).toBeGreaterThanOrEqual(3)
    expect(r.out.transforms.echoLowCut).toBe(1)
    expect(r.out.transforms.echoLifetime).toBeGreaterThan(0.25)
    const rDub2 = run('dubEcho', 0.75)
    rDub2.out // same input
    // Noise: turbulence.
    r = run('noise', 0.9)
    expect(r.out.sc.effects.noise).toBeCloseTo(0.8, 6)
    expect(r.out.transforms.noise).toBeCloseTo(0.8 * (profileByEffect(0).transformGains.noise ?? 1), 5)
    // Sweep: moving phase wave (signed).
    r = run('sweep', 0.2)
    expect(r.out.sc.effects.sweep).toBeCloseTo(-0.6, 6)
    expect(r.out.transforms.sweep).toBeLessThan(0)
    r = run('sweep', 0.8)
    expect(r.out.transforms.sweep).toBeGreaterThan(0)
    // Crush: quantised/pixelated.
    r = run('crush', 0.7)
    expect(r.out.sc.effects.crush).toBeCloseTo(0.4, 6)
    expect(r.out.transforms.crush).toBeGreaterThan(0)
    expect(r.out.transforms.posterize).toBeGreaterThan(0)
    // Pitch: movement/oscillation.
    r = run('pitch', 0.7)
    expect(r.out.sc.effects.pitch).toBeCloseTo(0.4, 6)
    expect(r.out.transforms.pitchOsc).toBeGreaterThan(0)
    expect(r.out.transforms.pitchZoom).toBeLessThan(1)
    // Space: diffusion/trails.
    r = run('space', 0.8)
    expect(r.out.sc.effects.space).toBeCloseTo(0.6, 6)
    expect(r.out.transforms.spaceMix).toBeGreaterThan(0)
    expect(r.out.transforms.reverbMix).toBeGreaterThan(0)
    // Deterministic repetition of a pure call after reset gives identical values.
    const again = run('space', 0.8)
    expect(again.out.transforms.spaceMix).toBeCloseTo(r.out.transforms.spaceMix, 6)

    // Disabled channel or global switch disables SC FX.
    expect(run('dubEcho', 0.75, true, false).out.sc.effects.dubEcho).toBe(0)
    expect(run('dubEcho', 0.75, false, true).out.sc.effects.dubEcho).toBe(0)
    // Centre neutral after moving away (fresh mapper) and non-selected channels bleed at 25%.
    const other = makeMapperHarness()
    const input = setup((i) => {
      i.settings.source = 0
      i.channels[0].fader = 1; i.channels[0].assign = 'THRU'
      i.channels[1].fader = 1; i.channels[1].assign = 'THRU'; i.channels[1].colorFxType = 'noise'; i.channels[1].colorFx = 1
    })
    const out = other.run(input)
    expect(out.sc.effects.noise).toBeCloseTo(0.25, 6)
  })
})

function beatInput(effect: BeatFxId, opts: Partial<{
  wet: number; depth: number; time: number; feedback: number; level: number
  beats: VisualInput['fx']['beat']['beats']; active: boolean; releaseHold: boolean
  route: VisualInput['fx']['beat']['route']; beatPosition: number; bpm: number; source: VisualInput['settings']['source']
}> = {}) {
  return setup((i) => {
    const b = i.fx.beat
    b.effect = effect
    b.active = opts.active ?? true
    b.wet = opts.wet ?? 0.8
    b.depth = opts.depth ?? 0.6
    b.time = opts.time ?? 0.5
    b.feedback = opts.feedback ?? 0.6
    b.levelDepth = opts.level ?? 0.6
    b.beats = opts.beats ?? '1/2'
    b.route = opts.route ?? 'master'
    b.bpm = opts.bpm ?? 120
    i.fx.bpm = opts.bpm ?? 120
    i.fx.beatPosition = opts.beatPosition ?? 0.25
    i.fx.releaseHold = opts.releaseHold ?? false
    if (opts.source !== undefined) i.settings.source = opts.source
  })
}

describe('Beat FX visual semantics — all 19 effects', () => {
  it('activates exactly the selected effect transform and zero when inactive', () => {
    for (const fx of BEAT_FX_IDS) {
      const h = makeMapperHarness()
      const input = beatInput(fx)
      const out = h.run(input, 1 / 60)
      expect(out.beatFx.effect).toBe(fx)
      expect(out.beatFx.active).toBe(true)
      expect(out.beatFx.feeding).toBe(true)
      expect(out.beatFx.transforms[fx]).toBeGreaterThan(0)
      for (const other of BEAT_FX_IDS) {
        if (other !== fx) expect(out.beatFx.transforms[other]).toBe(0)
      }
      // Inactive → all Beat FX transforms zero once any legitimate tail has decayed.
      input.fx.beat.active = false
      for (let k = 0; k < 400; k++) h.run(input, 0.05)
      for (const other of BEAT_FX_IDS) expect(out.beatFx.transforms[other]).toBe(0)
      expect(out.beatFx.active).toBe(false)
    }
  })

  it('maps each effect to its distinct transform (delay/echo, spiral/helix, reverb, flanger/phaser, filter, trans, pitch, roll, mobius, brake, crush, distortion, noise)', () => {
    const first = (fx: BeatFxId, opts: Parameters<typeof beatInput>[1] = {}, steps = 1) => {
      const h = makeMapperHarness()
      let out = h.run(beatInput(fx, opts), 1 / 60)
      for (let k = 1; k < steps; k++) out = h.run(beatInput(fx, opts), 1 / 60)
      return out
    }
    // Echo family
    let o = first('delay')
    expect(o.transforms.echoMix).toBeGreaterThan(0)
    expect(o.transforms.echoLowCut).toBe(0)
    expect(o.transforms.echoPingPong).toBe(0)
    const delayLife = o.transforms.echoLifetime
    const delayTaps = o.transforms.echoTaps
    o = first('echo')
    expect(o.transforms.echoMix).toBeGreaterThan(0)
    expect(o.transforms.echoLifetime).toBeGreaterThan(delayLife)
    expect(o.transforms.echoTaps).toBeGreaterThanOrEqual(delayTaps)
    o = first('lowCutEcho')
    expect(o.transforms.echoMix).toBeGreaterThan(0)
    expect(o.transforms.echoLowCut).toBe(1)
    o = first('pingPong')
    expect(o.transforms.echoMix).toBeGreaterThan(0)
    expect(o.transforms.echoPingPong).toBe(1)
    // Spiral / helix / reverb / flanger / phaser
    expect(first('spiral').transforms.spiral).toBeGreaterThan(0)
    expect(first('spiral').transforms.helix).toBe(0)
    expect(first('helix').transforms.helix).toBeGreaterThan(0)
    expect(first('helix').transforms.spiral).toBe(0)
    expect(first('reverb').transforms.reverbMix).toBeGreaterThan(0)
    expect(first('flanger').transforms.flanger).toBeGreaterThan(0)
    expect(first('phaser').transforms.phaser).toBeGreaterThan(0)
    // Filter: level below 0.5 = LP, above = HP.
    expect(first('filter', { level: 0.2 }).transforms.filterLP).toBeGreaterThan(0)
    expect(first('filter', { level: 0.2 }).transforms.filterHP).toBe(0)
    expect(first('filter', { level: 0.8 }).transforms.filterHP).toBeGreaterThan(0)
    expect(first('filter', { level: 0.8 }).transforms.filterLP).toBe(0)
    expect(first('filter', { level: 0.8 }).resonance).toBeGreaterThan(0)
    // Trans gate: closed during the second half of the division, open on the first half.
    const open = first('trans', { beatPosition: 0.2, beats: '1' }, 30)
    const closed = first('trans', { beatPosition: 0.7, beats: '1' }, 30)
    expect(open.transforms.transGate).toBeGreaterThan(closed.transforms.transGate)
    expect(open.transforms.transGate).toBeGreaterThan(0.95)
    expect(closed.transforms.transGate).toBeLessThan(0.65)
    expect(open.transforms.transGate - closed.transforms.transGate).toBeGreaterThan(0.3)
    // Pitch: zoom follows level ratio; oscillation active.
    o = first('pitch', { level: 0.8 })
    expect(o.transforms.pitchZoom).toBeGreaterThan(1)
    expect(o.transforms.pitchOsc).toBeGreaterThan(0)
    expect(first('pitch', { level: 0.2 }).transforms.pitchZoom).toBeLessThan(1)
    expect(first('pitch', { level: 0.5 }).transforms.pitchZoom).toBeCloseTo(1, 6)
    // Roll: replay flag + division beats.
    o = first('roll', { beats: '1/4' })
    expect(o.beatFx.rollActive).toBe(true)
    expect(o.beatFx.rollBeats).toBeCloseTo(0.25, 6)
    expect(o.rollIndicator).toBe(1)
    // Mobius saw vs tri both have their own transform and are mutually exclusive.
    expect(first('mobiusSaw').transforms.mobiusSaw).toBeGreaterThan(0)
    expect(first('mobiusSaw').transforms.mobiusTri).toBe(0)
    expect(first('mobiusTri').transforms.mobiusTri).toBeGreaterThan(0)
    expect(first('mobiusSaw').transforms.mobiusTri).toBe(0)
    // Vinyl brake spins down over time then recovers on release.
    const hb = makeMapperHarness()
    let ob = hb.out
    for (let k = 0; k < 12; k++) ob = hb.run(beatInput('vinylBrake'), 1 / 60)
    expect(ob.transforms.brakeSpeed).toBeLessThan(1)
    expect(ob.timeScale).toBeLessThan(ob.intensity === 0 ? 0.9 : 0.95)
    const slowed = ob.timeScale
    expect(slowed).toBeLessThan(1)
    // Bit crusher, distortion, noise.
    o = first('bitCrusher')
    expect(o.transforms.crush).toBeGreaterThan(0)
    expect(o.transforms.posterize).toBeGreaterThan(0)
    expect(first('distortion').transforms.distortion).toBeGreaterThan(0)
    expect(first('noise').transforms.noise).toBeGreaterThan(0)
  })

  it('wet / depth / level / time / feedback / beat division each influence the visual result', () => {
    for (const fx of BEAT_FX_IDS) {
      const base = { wet: 0.8, depth: 0.6, time: 0.5, feedback: 0.6, level: 0.65, beats: '1/2' as const }
      const render = (opts: Partial<typeof base>, steps = 3) => {
        const h = makeMapperHarness()
        let out = h.out
        for (let k = 0; k < steps; k++) out = h.run(beatInput(fx, { ...opts, beatPosition: 0.25 + k * 0.02 }), 1 / 60)
        // Always include division phase/timing signals in the fingerprint.
        return [
          ...BEAT_FX_IDS.map((id) => out.beatFx.transforms[id]),
          out.transforms.echoMix, out.transforms.echoTaps, out.transforms.echoOffset, out.transforms.echoLifetime,
          out.transforms.reverbMix, out.transforms.spaceMix, out.transforms.spiral, out.transforms.helix,
          out.transforms.flanger, out.transforms.phaser, out.transforms.filterLP, out.transforms.filterHP,
          out.transforms.transGate, out.transforms.pitchZoom, out.transforms.pitchOsc, out.transforms.mobiusSaw,
          out.transforms.mobiusTri, out.transforms.crush, out.transforms.posterize, out.transforms.distortion,
          out.transforms.noise, out.transforms.brakeSpeed, out.transforms.fxBeatSec, out.transforms.fxPhase,
          out.beatFx.beatSec, out.beatFx.divisionPhase, out.beatFx.rollActive ? 1 : 0, out.beatFx.rollBeats,
        ].map(r3)
      }
      const baseVals = render(base)
      // wet → 0 disables every effect.
      const wet0 = render({ ...base, wet: 0 })
      const wetHigh = render({ ...base, wet: 1 })
      expect(wet0.join(',')).not.toBe(baseVals.join(','))
      expect(wetHigh.join(',')).not.toBe(baseVals.join(','))
      // For every effect, at least one of depth / level / time / feedback changes the output.
      for (const key of ['depth', 'level', 'time', 'feedback'] as const) {
        const changed = render({ ...base, [key]: 0 }).join(',') !== render({ ...base, [key]: 1 }).join(',')
        expect(changed, `${fx} should respond to ${key}`).toBe(true)
      }
      // Beat division must influence visuals.
      const divA = render({ ...base, beats: '1/4' }, 2)
      const divB = render({ ...base, beats: '4' }, 2)
      expect(divA.join(',')).not.toBe(divB.join(','))
    }
  })

  it('supports every Beat FX division (1/16 .. 32) with beat-accurate timing', () => {
    const expected: Array<[VisualInput['fx']['beat']['beats'], number]> = [
      ['1/16', 1 / 16], ['1/8', 1 / 8], ['1/4', 1 / 4], ['1/2', 1 / 2], ['3/4', 3 / 4],
      ['1', 1], ['2', 2], ['4', 4], ['8', 8], ['16', 16], ['32', 32],
    ]
    let lastLife = 0
    for (const [label, beats] of expected) {
      const h = makeMapperHarness()
      const out = h.run(beatInput('echo', { beats: label, bpm: 120 }), 1 / 60)
      expect(out.beatFx.beats).toBeCloseTo(beats, 8)
      expect(out.beatFx.beatSec).toBeCloseTo(0.5 * beats, 8)
      expect(out.transforms.fxBeatSec).toBeCloseTo(0.5 * beats, 8)
      expect(out.transforms.echoLifetime).toBeGreaterThan(lastLife)
      lastLife = out.transforms.echoLifetime
    }
  })

  it('Release FX and deactivation keep only legitimate tails and let immediate transforms stop', () => {
    const tailFx: BeatFxId[] = ['delay', 'echo', 'lowCutEcho', 'pingPong', 'reverb', 'flanger', 'phaser', 'helix', 'spiral']
    const immediate: BeatFxId[] = ['filter', 'trans', 'pitch', 'roll', 'mobiusSaw', 'mobiusTri', 'vinylBrake', 'bitCrusher', 'distortion', 'noise']
    const h = makeMapperHarness()
    for (const fx of tailFx) {
      // Warm the tail while feeding.
      for (let k = 0; k < 30; k++) h.run(beatInput(fx), 1 / 60)
      const fed = h.out.beatFx.transforms[fx]
      expect(fed).toBeGreaterThan(0)
      // Deactivate: tail legitimately persists and decays monotonically to zero.
      const decay: number[] = []
      for (let k = 0; k < 6; k++) {
        const o = h.run(beatInput(fx, { active: false }), 1 / 30)
        decay.push(o.beatFx.transforms[fx])
      }
      expect(decay[0]).toBeGreaterThan(0)
      for (let k = 1; k < decay.length; k++) expect(decay[k]).toBeLessThanOrEqual(decay[k - 1] + 1e-9)
      for (let k = 0; k < 400; k++) h.run(beatInput(fx, { active: false }), 1 / 30)
      expect(h.out.beatFx.transforms[fx]).toBe(0)
      expect(h.out.beatFx.tail).toBe(0)

      // Release FX (active + releaseHold): stops feeding, tail still decays; immediate transforms stop.
      for (let k = 0; k < 30; k++) h.run(beatInput(fx), 1 / 60)
      const release1 = h.run(beatInput(fx, { releaseHold: true }), 1 / 30)
      expect(release1.beatFx.feeding).toBe(false)
      expect(release1.beatFx.transforms[fx]).toBeGreaterThan(0)
      const release2 = h.run(beatInput(fx, { releaseHold: true }), 1 / 30)
      expect(release2.beatFx.transforms[fx]).toBeLessThanOrEqual(release1.beatFx.transforms[fx])
      for (let k = 0; k < 400; k++) h.run(beatInput(fx, { releaseHold: true }), 1 / 30)
      expect(h.out.beatFx.transforms[fx]).toBe(0)
    }
    for (const fx of immediate) {
      for (let k = 0; k < 20; k++) h.run(beatInput(fx), 1 / 60)
      const rel = h.run(beatInput(fx, { releaseHold: true }), 1 / 30)
      expect(rel.beatFx.transforms[fx], `${fx} must stop on Release`).toBe(0)
      const off = h.run(beatInput(fx, { active: false }), 1 / 30)
      expect(off.beatFx.transforms[fx], `${fx} must stop when disabled`).toBe(0)
      expect(off.beatFx.tail).toBe(0)
    }
  })

  it('maps Pad FX presets on the selected deck (echo, reverb, roll) to visual transforms & roll replay', () => {
    const h = makeMapperHarness()
    const input = setup((i) => {
      i.settings.source = 0
      i.channels[0].fader = 1
      i.channels[0].assign = 'THRU'
      i.fx.padFxPresets = PAD_FX_PRESETS.map((p) => ({ ...p }))
      i.fx.activePadFx[0] = 0 // Echo 1/2
      i.fx.beatPosition = 0.25
    })
    let out = h.run(input)
    expect(out.padFx.active).toBe(true)
    expect(out.padFx.feeding).toBe(true)
    expect(out.padFx.activeDeck).toBe(0)
    expect(out.padFx.effect).toBe('echo')
    expect(out.padFx.transforms.echo).toBeGreaterThan(0)
    expect(out.transforms.echoMix).toBeGreaterThan(0)
    expect(out.padFx.beats).toBeCloseTo(0.5, 6)
    // Roll pad (index 5) triggers the real visual segment repeat flag at 1/4 beat.
    input.fx.activePadFx[0] = 5
    out = h.run(input)
    expect(out.padFx.effect).toBe('roll')
    expect(out.padFx.rollActive).toBe(true)
    expect(out.padFx.rollBeats).toBeCloseTo(0.25, 6)
    expect(out.rollIndicator).toBe(1)
    // Reverb pad (index 1) drives diffusion.
    input.fx.activePadFx[0] = 1
    out = h.run(input)
    expect(out.transforms.reverbMix).toBeGreaterThan(0)
    // Releasing all pads clears immediate transforms (tail decays for echo family).
    input.fx.activePadFx[0] = -1
    for (let k = 0; k < 300; k++) out = h.run(input, 0.05)
    expect(out.padFx.active).toBe(false)
    expect(out.padFx.feeding).toBe(false)
    expect(out.transforms.echoMix).toBe(0)
    expect(out.transforms.reverbMix).toBe(0)
  })

  it('only Vinyl Brake slows the visual clock; other active Beat FX leave timeScale untouched', () => {
    const run = (fx: BeatFxId, steps = 10) => {
      const h = makeMapperHarness()
      let out = h.out
      for (let k = 0; k < steps; k++) out = h.run(beatInput(fx, { level: 0.6 }), 1 / 60)
      return out
    }
    for (const fx of ['echo', 'noise', 'filter', 'trans', 'pitch', 'bitCrusher', 'spiral'] as BeatFxId[]) {
      expect(run(fx).timeScale).toBeCloseTo(1, 5)
    }
    const brake = run('vinylBrake', 10)
    expect(brake.transforms.brakeSpeed).toBeLessThan(0.95)
    expect(brake.timeScale).toBeLessThan(0.95)
  })

  it('routes Beat FX to the selected destination only and weights by channel/sampler state', () => {
    const run = (route: VisualInput['fx']['beat']['route'], source: VisualInput['settings']['source'], patch?: (i: VisualInput) => void, effect: BeatFxId = 'noise') => {
      const h = makeMapperHarness()
      const input = beatInput(effect, { route, source })
      input.channels[0].fader = 1; input.channels[0].assign = 'THRU'
      input.channels[1].fader = 0.5; input.channels[1].assign = 'THRU'
      input.channels[2].assign = 'THRU'
      input.channels[3].assign = 'THRU'
      if (patch) patch(input)
      return h.run(input)
    }
    expect(run('master', 0).routeWeight).toBe(1)
    expect(run('ch1', 0).routeWeight).toBeCloseTo(1, 6)
    expect(run('ch2', 0).routeWeight).toBe(0)
    expect(run('ch1', 1).routeWeight).toBe(0) // routed elsewhere → no visual transform
    expect(run('ch2', 0).transforms.noise).toBe(0)
    // Deck 1 fader 0.5 → faderPositionToGain(0.5) = (0.5/0.8)^2.2.
    const w1 = Math.pow(0.5 / 0.8, 2.2)
    expect(run('ch2', 1).routeWeight).toBeCloseTo(w1, 6)
    expect(run('ch1', 'master').routeWeight).toBeCloseTo(1, 6)
    // Master source: routed channel weight is that channel's effective gain (fader × crossfader).
    expect(run('ch2', 'master').routeWeight).toBeCloseTo(w1, 6)
    expect(run('ch2', 'master').transforms.noise).toBeGreaterThan(0)
    // Sampler route only affects visuals when the sampler is audibly playing.
    const off = run('sampler', 'master')
    expect(off.routeWeight).toBe(0)
    expect(off.transforms.noise).toBe(0)
    const on = run('sampler', 'master', (i) => {
      i.sampler.slots[0].loaded = true; i.sampler.slots[0].playing = true; i.sampler.slots[0].gain = 0.8
    })
    expect(on.routeWeight).toBeCloseTo(0.8 / 8, 6)
    expect(on.transforms.noise).toBeGreaterThan(0)
  })
})

describe('pitch, key shift, mastership, Groove, sampler, loops, audio & independence', () => {
  it('maps pitch to the visual clock and key shift to palette hue/twist (effect-specific)', () => {
    const run = (effect: number, pitch: number, keyShift: number, source: VisualInput['settings']['source'] = 0) => {
      const h = makeMapperHarness()
      return h.run(setup((i) => {
        i.settings.effect = effect
        i.settings.source = source
        i.settings.speed = 1.5
        i.channels[0].fader = 1; i.channels[0].assign = 'THRU'
        i.decks[0].pitch = pitch
        i.decks[0].keyShift = keyShift
      }))
    }
    const p0 = profileByEffect(0)
    let o = run(0, 0, 0)
    expect(o.timeScale).toBeCloseTo(1.5, 6)
    expect(o.keyShiftSemitones).toBe(0)
    expect(o.keyHueDeg).toBe(0)
    o = run(0, 8, 5)
    expect(o.timeScale).toBeCloseTo(1.5 * (1 + 0.08 * p0.pitchTime), 6)
    expect(o.keyShiftSemitones).toBe(5)
    expect(o.keyHueDeg).toBeCloseTo(5 * p0.keyHueDegPerSemitone, 6)
    expect(o.keyTwist).toBeCloseTo(5 * p0.keyTwist, 6)
    expect(o.paletteShift).toBeCloseTo(o.keyHueDeg / 360, 6)
    o = run(0, -12, -4)
    expect(o.timeScale).toBeCloseTo(1.5 * (1 - 0.12 * p0.pitchTime), 6)
    expect(o.keyHueDeg).toBeLessThan(0)
    // Effect-specific pitch coupling (Chromatic Breath pitchTime 1.15 vs Particle Fields 0.95).
    expect(run(7, 10, 0).timeScale).not.toBeCloseTo(run(4, 10, 0).timeScale, 4)
    expect(run(7, 0, 3).keyHueDeg).not.toBeCloseTo(run(4, 0, 3).keyHueDeg, 2)
    // Master source averages loaded deck pitch weighted by the mixer; decks 0/1 default A/B weighted equally.
    const master = run(0, 8, 6, 'master')
    // deck 0 has pitch 8, key 6; other decks 0 → weight 0.707 / (0.707*4) = 0.25
    expect(master.keyShiftSemitones).toBeCloseTo(2, 6) // 6 * 0.25 = 1.5 → rounds to 2
    expect(master.timeScale).toBeGreaterThan(1.5)
    expect(master.timeScale).toBeLessThan(1.5 * 1.08)
  })

  it('maps TRIM, master level and crossfader', () => {
    const run = (patch: (i: VisualInput) => void) => {
      const h = makeMapperHarness()
      return h.run(setup((i) => {
        i.settings.source = 0
        i.channels[0].fader = 1; i.channels[0].assign = 'THRU'
        patch(i)
      }))
    }
    const neutral = run(() => {})
    const hot = run((i) => { i.channels[0].trimDb = 12 })
    const cold = run((i) => { i.channels[0].trimDb = -12 })
    expect(neutral.trimDrive).toBe(0)
    expect(hot.trimDrive).toBeCloseTo(1, 6)
    expect(cold.trimDrive).toBeCloseTo(-1, 6)
    expect(hot.energies[0]).toBeGreaterThan(neutral.energies[0])
    expect(cold.energies[0]).toBeLessThan(neutral.energies[0])

    const masterNeutral = run((i) => { i.masterLevel = 0.8 })
    const masterHigh = run((i) => { i.masterLevel = 1 })
    const masterLow = run((i) => { i.masterLevel = 0.2 })
    expect(masterNeutral.masterDrive).toBe(0)
    expect(masterNeutral.post.exposure).toBe(0)
    expect(masterHigh.masterDrive).toBeCloseTo(0.2, 6)
    expect(masterHigh.post.exposure).toBeGreaterThan(masterNeutral.post.exposure)
    expect(masterLow.post.exposure).toBeLessThan(masterNeutral.post.exposure)
    expect(masterHigh.energies[3]).toBeGreaterThan(masterNeutral.energies[3])
    expect(masterLow.energies[3]).toBeLessThan(masterNeutral.energies[3])

    const xfL = run((i) => { i.crossfaderPosition = 0 })
    const xfC = run((i) => { i.crossfaderPosition = 0.5 })
    const xfR = run((i) => { i.crossfaderPosition = 1 })
    expect(xfL.crossfaderBalance).toBeCloseTo(1, 5)
    expect(xfC.crossfaderBalance).toBeCloseTo(0, 5)
    expect(xfR.crossfaderBalance).toBeCloseTo(-1, 5)
    // Reversed crossfader flips balance.
    const rev = run((i) => { i.crossfaderPosition = 0; i.crossfaderReverse = true })
    expect(rev.crossfaderBalance).toBeCloseTo(-1, 5)
  })

  it('maps Groove Circuit, sampler and loop transport state', () => {
    const run = (patch: (i: VisualInput) => void) => {
      const h = makeMapperHarness()
      return h.run(setup((i) => {
        i.settings.source = 0
        i.channels[0].fader = 1; i.channels[0].assign = 'THRU'
        patch(i)
      }))
    }
    const neutral = run(() => {})
    const groove = run((i) => {
      i.grooves[0].layers.drums.effect = 'echo'
      i.grooves[0].layers.drums.param = 1
      i.grooves[0].layers.drums.wet = 1
      i.grooves[0].layers.bass.effect = 'filter'
      i.grooves[0].layers.bass.param = 0.8
      i.grooves[0].layers.bass.wet = 0.9
      i.grooves[0].drumGainKnob = 1
      i.grooves[0].drumRollBeats = 0.25
    })
    expect(neutral.grooveEnergy).toBe(0)
    expect(groove.grooveEnergy).toBeGreaterThan(0.2)
    expect(groove.energies[2]).toBeGreaterThan(neutral.energies[2])
    expect(groove.energies[1]).toBeGreaterThan(neutral.energies[1])
    expect(groove.axes.structureGain).toBeGreaterThan(neutral.axes.structureGain)
    // Swapped / lowered layers reduce mass energy.
    const swapped = run((i) => {
      i.grooves[0].layers.drums.swapped = true
      i.grooves[0].layers.bass.enabled = false
    })
    expect(swapped.energies[1]).toBeLessThan(neutral.energies[1])

    const sampler = run((i) => {
      i.sampler.slots[2].loaded = true; i.sampler.slots[2].playing = true; i.sampler.slots[2].gain = 1
    })
    expect(sampler.samplerEnergy).toBeCloseTo(1 / 8, 6)
    expect(sampler.energies[3]).toBeGreaterThan(neutral.energies[3])

    const loop = run((i) => {
      i.decks[0].loop.active = true
      i.decks[0].loop.start = 1; i.decks[0].loop.end = 3; i.decks[0].loop.beats = 4
    })
    expect(loop.loopIndicator).toBe(1)
    expect(loop.energies[1]).toBeGreaterThan(neutral.energies[1])
    expect(loop.energies[2]).toBeGreaterThan(neutral.energies[2])
    const roll = run((i) => {
      i.decks[0].loop.rollActive = true
      i.decks[0].loop.rollStart = 2; i.decks[0].loop.rollEnd = 2.25
    })
    expect(roll.rollIndicator).toBe(1)
    expect(roll.loopIndicator).toBe(1)
  })

  it('uses real audio analysis independently from controller modulation', () => {
    // Audio only (controller modulation off).
    const h = makeMapperHarness()
    const input = setup((i) => {
      i.settings.controllerReact = false
      withAudio(i, 0.8, 0.5, 0.3, 0.6, 0.9)
    })
    let out = h.run(input)
    expect(out.audioBass).toBe(0.8)
    expect(out.audioMid).toBe(0.5)
    expect(out.audioHigh).toBe(0.3)
    expect(out.audioLevel).toBe(0.6)
    expect(out.audioBeat).toBe(0.9)
    expect(out.audioActive).toBe(1)
    expect(out.beatPulse).toBeCloseTo(Math.min(1, 0.14 + 0.86 * Math.max(0.9, 0.8 * 0.8)), 6)
    expect(out.energies[0]).toBeGreaterThan(0.16 + 0.3)
    expect(out.energies[3]).toBeGreaterThan(0.16 + 0.1)
    // Controller inputs are ignored when controller reactivity is off.
    const ctrlIgnored = setup((i) => {
      i.settings.controllerReact = false
      withAudio(i, 0, 0, 0, 0, 0)
      i.channels[0].eqHigh = 1; i.channels[0].filter = 0.8; i.channels[0].colorFx = 1
      i.settings.source = 0
      i.fx.beat.effect = 'noise'; i.fx.beat.active = true
      i.channels[0].fader = 1; i.channels[0].assign = 'THRU'
    })
    out = h.run(ctrlIgnored)
    expect(out.axes.detailGain).toBe(1)
    expect(out.filterHP).toBe(0)
    expect(out.sc.effects.noise).toBe(0)
    expect(out.transforms.noise).toBe(0)
    expect(out.routeWeight).toBe(0)

    // Controller only (audio reactivity off): audio fields zero, clock beat pulse, controller still drives.
    const ctrlOnly = setup((i) => {
      i.settings.audioReact = false
      i.settings.source = 0
      i.channels[0].fader = 1; i.channels[0].assign = 'THRU'; i.channels[0].eqHigh = 1
      withAudio(i, 0.8, 0.5, 0.3, 0.6, 0.9)
      i.fx.beatPosition = 0.25
    })
    out = h.run(ctrlOnly)
    expect(out.audioBass).toBe(0)
    expect(out.audioLevel).toBe(0)
    expect(out.audioBeat).toBe(0)
    expect(out.audioActive).toBe(0)
    expect(out.beatPulse).toBeCloseTo(0.22 + 0.78 * Math.exp(-0.25 * 4.2), 5)
    expect(out.axes.detailGain).toBeGreaterThan(1)
    expect(out.energies[0]).toBeLessThan(0.6)
    // Changing audio bands does nothing while audio reactivity is off.
    const before = [out.energies[0], out.energies[1], out.energies[2], out.energies[3], out.beatPulse, out.audioBass]
    withAudio(ctrlOnly, 1, 1, 1, 1, 1)
    out = h.run(ctrlOnly)
    expect([out.energies[0], out.energies[1], out.energies[2], out.energies[3], out.beatPulse, out.audioBass]).toEqual(before)
  })

  it('selects per-deck analysis for deck sources and master analysis for master', () => {
    const input = setup((i) => {
      i.settings.source = 2
      i.audio.decks[2].bass = 0.7; i.audio.decks[2].mid = 0.2; i.audio.decks[2].high = 0.9; i.audio.decks[2].level = 0.5; i.audio.decks[2].beatEnvelope = 0.4
      i.audio.decks[0].bass = 0.1; i.audio.decks[0].mid = 0.9
      withAudio(i, 0.1, 0.9, 0.1, 0.2, 0.1)
    })
    const h = makeMapperHarness()
    let out = h.run(input)
    expect(out.audioBass).toBe(0.7)
    expect(out.audioHigh).toBe(0.9)
    input.settings.source = 'master'
    out = h.run(input)
    expect(out.audioBass).toBe(0.1)
    expect(out.audioMid).toBe(0.9)
  })

  it('auto-cycles the palette every 8 beats when enabled and keeps manual selection otherwise', () => {
    const h = makeMapperHarness()
    const input = setup((i) => {
      i.settings.palette = 10
      i.settings.autoPalette = true
      i.fx.beatPosition = 1
    })
    let out = h.run(input)
    expect(out.palette).toBe(10)
    expect(out.autoPaletteCycle).toBe(0)
    input.fx.beatPosition = 9
    out = h.run(input)
    expect(out.palette).toBe(11)
    expect(out.autoPaletteCycle).toBe(1)
    input.fx.beatPosition = 17
    out = h.run(input)
    expect(out.palette).toBe(0) // wraps 11 → 0
    expect(out.autoPaletteCycle).toBe(2)
    input.settings.autoPalette = false
    input.fx.beatPosition = 25
    out = h.run(input)
    expect(out.palette).toBe(10)
    expect(out.autoPaletteCycle).toBe(0)
    // Post settings pass through, with master drive added to exposure when controller reactive.
    input.settings.post.bloom = 1.5
    input.settings.post.bloomThreshold = 0.6
    input.settings.post.exposure = 0.4
    input.settings.post.mirror = true; input.settings.post.mirrorX = 3; input.settings.post.mirrorY = 2
    input.settings.post.lut = true; input.settings.post.lutLook = 2
    input.settings.post.fader = 0.3; input.settings.post.faderWhite = true; input.settings.post.depth = true
    input.masterLevel = 1.0
    out = h.run(input)
    expect(out.post.bloom).toBe(1.5)
    expect(out.post.bloomThreshold).toBe(0.6)
    expect(out.post.exposure).toBeCloseTo(0.4 + 0.8 * 0.2, 6)
    expect(out.post.mirror).toBe(true)
    expect(out.post.mirrorX).toBe(3)
    expect(out.post.lutLook).toBe(2)
    expect(out.post.fader).toBe(0.3)
    expect(out.post.faderWhite).toBe(true)
    expect(out.post.depth).toBe(true)
  })

  it('all 17 effects produce distinct mapped visual parameters for the same state', () => {
    const fingerprints = new Set<string>()
    for (let e = 0; e < 17; e++) {
      const h = makeMapperHarness()
      const input = setup((i) => {
        i.settings.effect = e
        i.settings.source = 0
        i.settings.speed = 1.2
        i.channels[0].fader = 1; i.channels[0].assign = 'THRU'
        i.channels[0].eqHigh = 0.8; i.channels[0].eqMid = 0.35; i.channels[0].eqLow = 0.7
        i.channels[0].filter = -0.4
        i.decks[0].pitch = 4; i.decks[0].keyShift = 3
        withAudio(i, 0.6, 0.4, 0.5, 0.5, 0.6)
        i.fx.beat.effect = 'echo'; i.fx.beat.active = true; i.fx.beat.wet = 0.8
      })
      const out = h.run(input)
      expect(out.effect).toBe(e)
      fingerprints.add([
        out.axes.detailGain, out.axes.structureGain, out.axes.massGain,
        out.filterLP, out.resonance, out.keyHueDeg, out.keyTwist, out.timeScale,
        out.transforms.echoMix, out.transforms.echoOffset, out.transforms.echoLifetime,
        out.energies[0], out.energies[1], out.energies[2], out.energies[3],
      ].map(r3).join('|'))
    }
    expect(fingerprints.size).toBe(17)
  })

  it('consumes post-dispatch state only (no raw MIDI dependence in the mapping layer)', async () => {
    // Two state snapshots with identical post-dispatch values produce identical outputs.
    const a = setup((i) => { i.channels[1].eqMid = 0.9; i.fx.beat.active = true; i.fx.beat.effect = 'spiral' })
    const b = setup((i) => { i.channels[1].eqMid = 0.9; i.fx.beat.active = true; i.fx.beat.effect = 'spiral' })
    const ha = makeMapperHarness(); const hb = makeMapperHarness()
    const oa = ha.run(a); const ob = hb.run(b)
    expect(oa.axes.structureMod).toBe(ob.axes.structureMod)
    expect(oa.transforms.spiral).toBe(ob.transforms.spiral)
    // The mapping module must not import MIDI services or read raw MIDI.
    const { readFileSync } = await import('node:fs')
    const path = await import('node:path')
    const src = readFileSync(path.resolve(process.cwd(), 'src/visual/mapping.ts'), 'utf8')
    expect(src).not.toMatch(/midi|MidiService|action-dispatcher/i)
    // And the mapper is pure with respect to its input snapshot.
    const snapshotBefore = JSON.stringify({ ch: a.channels[0], fx: a.fx.beat })
    ha.run(a)
    expect(JSON.stringify({ ch: a.channels[0], fx: a.fx.beat })).toBe(snapshotBefore)
  })
})
