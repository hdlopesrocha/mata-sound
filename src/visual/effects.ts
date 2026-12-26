import type { VisualProgramId } from './types'

export interface EffectDefinition {
  readonly id: number
  readonly slug: string
  readonly name: string
  readonly group: 'core' | 'frontier'
  readonly code: string
  readonly kicker: string
  readonly short: string
  readonly description: string
  readonly tags: readonly string[]
  readonly accent: string
  /** Program / pipeline used by the 2D WebGL2 renderer. */
  readonly program: VisualProgramId
  /** True when the effect is rendered by the adapted Amazing VR stage shader (indices 5..16). */
  readonly stageShader: boolean
}

/**
 * All 17 Amazing VR effects, in the canonical Android app order 0..16.
 * Names, codes, descriptions and palettes are taken from Amazing VR's effects catalogue.
 */
export const EFFECTS: readonly EffectDefinition[] = [
  {
    id: 0,
    slug: 'lotus_mandala',
    name: 'Lotus Mandala',
    group: 'core',
    code: 'CORE 01',
    kicker: 'Mesh particles · Mandala',
    short: 'Four unfolding petal rings, a crystal heart and luminous trails wrapped around a Color Story.',
    description:
      'A 34-petal lotus (13/9/7/5 rings) unfolding in slow counterpoint around a six-crystal heart, with pattern ribbons and masked GPU sprites orbiting against the Zome space backdrop.',
    tags: ['Mesh particles', 'Ribbons', 'GPU sprites', 'Zome sky'],
    accent: '#42f5e6',
    program: 'lotus',
    stageShader: false,
  },
  {
    id: 1,
    slug: 'helix_spirals',
    name: 'Helix Spirals',
    group: 'core',
    code: 'CORE 02',
    kicker: 'Spirals · Trails',
    short: 'Petals, crystals and coiled swarms ride two helices through a knot of flowing ribbons.',
    description:
      'A double-helix sculpture of 52 petals and crystals twisted around the view axis, threaded by three ribbon layers (conical helix, S-curve banner, Lissajous tendril) and three GPU sprite systems.',
    tags: ['Helical flow', 'Ribbons', 'Vector-field sprites'],
    accent: '#ff5cb8',
    program: 'helix',
    stageShader: false,
  },
  {
    id: 2,
    slug: 'flowing_ribbons',
    name: 'Flowing Ribbons',
    group: 'core',
    code: 'CORE 03',
    kicker: 'Pattern Brush · RGB = XYZ',
    short: 'Three tessellated ribbon strips decode RGB-as-XYZ textures through the Color Story palette.',
    description:
      'Three 144-segment ribbon strips sample procedural RGB=XYZ pattern brushes. Channels become palette weights; max(R,G,B) against a beat-modulated threshold is the 1-bit mask.',
    tags: ['Pattern brush', 'RGB=XYZ', '1-bit mask', 'Color Story'],
    accent: '#ffc857',
    program: 'ribbons',
    stageShader: false,
  },
  {
    id: 3,
    slug: 'swarm_vortex',
    name: 'Swarm Vortex',
    group: 'core',
    code: 'CORE 04',
    kicker: 'GPU sprites · Vector fields',
    short: 'Twin vector-field vortices braid hundreds of crisp, additive 1-bit sprites around a bridge stream.',
    description:
      '820 vortex GPU sprites split across mirrored counter-rotating fields, a cross-flow bridge stream and an outer field of slow motes, with 44 petals/crystals caught in the flow.',
    tags: ['GPU swarms', '1-bit masked sprites', 'Vortices'],
    accent: '#6c8cff',
    program: 'swarm',
    stageShader: false,
  },
  {
    id: 4,
    slug: 'particle_fields',
    name: 'Particle Fields',
    group: 'core',
    code: 'CORE 05',
    kicker: 'Near & mid-field',
    short: 'An ambient field of drifting orbs, petals and crystals surrounds the viewer like slow luminous weather.',
    description:
      '380 near/mid-field ambient sprites and 90 larger elemental orbs drifting through the panoramic field, anchored by 44 low-poly petals and crystals.',
    tags: ['Ambient fields', 'Elemental orbs', 'Depth'],
    accent: '#5cc8ff',
    program: 'particles',
    stageShader: false,
  },
  {
    id: 5,
    slug: 'zome_portals',
    name: 'Zome Portals',
    group: 'core',
    code: 'CORE 06',
    kicker: 'Spherical windows · Zomes',
    short: 'Five hexagonal windows open onto separate procedural worlds inside a layered cosmic Zome.',
    description:
      'Five hexagonal portals (ocean at dusk, banded canyon, aurora sky, emerald forest, prismatic cavern) each clip their own live painted world behind a gilded frame with pulsing sigils.',
    tags: ['Zomes', 'Portal worlds', 'Equirect backdrops'],
    accent: '#42f5e6',
    program: 'zome',
    stageShader: true,
  },
  {
    id: 6,
    slug: 'alchemy_pulse',
    name: 'Alchemy Pulse',
    group: 'core',
    code: 'CORE 07',
    kicker: 'Energy · BPM clock',
    short: 'Heat, Mass, Flow and Light feed four elemental arms, a pulsing rosette and a beat-locked crystal ring.',
    description:
      'Four plasma arms, nested plumes and elemental orbs respond to Heat, Mass, Flow and Light energy buffers; a 20-petal rosette, 24 crystals, three ribbon layers and four sprite systems breathe with the beat clock.',
    tags: ['Alchemy', 'Beat LFOs', 'Elemental geometry'],
    accent: '#ff8a4c',
    program: 'alchemy',
    stageShader: true,
  },
  {
    id: 7,
    slug: 'chromatic_breath',
    name: 'Chromatic Breath',
    group: 'frontier',
    code: 'FRONTIER G.1',
    kicker: 'Curl-noise chromofluid',
    short: 'Four dye channels are folded through divergence-free stream-function noise and three bounded vortices.',
    description:
      'Each pixel back-traces five semi-Lagrangian steps through three analytic curl modes and three orbiting vortices, accumulating four pulsing dye bands with a nozzle flare and drifting sparkles.',
    tags: ['Curl noise', 'Chromofluid', 'Semi-Lagrangian'],
    accent: '#ff8a4c',
    program: 'breath',
    stageShader: true,
  },
  {
    id: 8,
    slug: 'turing_bloom',
    name: 'Turing Bloom',
    group: 'frontier',
    code: 'FRONTIER G.2',
    kicker: 'Gray–Scott reaction–diffusion',
    short: 'A living 128² reaction–diffusion field grows coral patterns across 35 embossed petals and an aura.',
    description:
      'Gray–Scott chemistry (D_A = 1, D_B = 0.5, feed 0.0545, kill 0.062) runs on a 128² field and grows coral patterns across a 35-petal corolla (11/9/7/5/3 rings), an eight-lobed aura and a central crystal.',
    tags: ['Reaction–diffusion', 'CPU simulation', 'Embossed material'],
    accent: '#ff5cb8',
    program: 'turing',
    stageShader: true,
  },
  {
    id: 9,
    slug: 'cymatic_corolla',
    name: 'Cymatic Corolla',
    group: 'frontier',
    code: 'FRONTIER G.3',
    kicker: 'Chladni nodal sculpture',
    short: 'Three Chladni modes draw standing-wave flowers in sand-like palette grains on a lacquer disc.',
    description:
      'A lacquer disc vibrates in three Chladni modes — (1,5), (2,5) and (3,6) — weighted by controller signals, energy buffers and audio bands. Granular sand locks onto nodal lines with beat-driven hot ridges.',
    tags: ['Chladni', 'Additive grains', 'Modal mix'],
    accent: '#ffc857',
    program: 'cymatic',
    stageShader: true,
  },
  {
    id: 10,
    slug: 'lumen_roots',
    name: 'Lumen Roots',
    group: 'frontier',
    code: 'FRONTIER G.4',
    kicker: 'Space colonisation',
    short: 'A luminous tree grows incrementally toward seven clusters of unseen attractors and bursts into blossom.',
    description:
      '602 attractors in seven Gaussian canopy clusters drive space colonisation: a pipe-thickened tree of glowing branch ribbons and blossoms is revealed over a 15-second growth loop against mist, light shafts and floor mist.',
    tags: ['Space colonisation', 'Tree geometry', 'Glow lines'],
    accent: '#8b6cff',
    program: 'lumen',
    stageShader: true,
  },
  {
    id: 11,
    slug: 'mycelial_choir',
    name: 'Mycelial Choir',
    group: 'frontier',
    code: 'FRONTIER G.5',
    kicker: 'Physarum transport network',
    short: '16,000 blind agents deposit scent on a 288×162 field until fine webs condense into glowing veins.',
    description:
      'A live Physarum simulation (16,000 agents, 3-point sensing on a 288×162 toroidal trail grid) feeds the stage shader as a three-zone colour ramp with nutrient pulses and four glowing voice orbs.',
    tags: ['Physarum', 'Stigmergy', 'Live texture'],
    accent: '#42f5e6',
    program: 'mycelial',
    stageShader: true,
  },
  {
    id: 12,
    slug: 'prism_splat_blossom',
    name: 'Prism Splat Blossom',
    group: 'frontier',
    code: 'FRONTIER G.6',
    kicker: 'Gaussian splat rosette',
    short: '4,390 anisotropic Gaussian splats are transformed, palette-coloured, depth-sorted and alpha-composited.',
    description:
      'A flower painted with radiance: five petal rings (13/11/9/7/5) carry 85 anisotropic splats each plus bright cores, with 520 emissive sparkles orbiting a depth-sorted, premultiplied-alpha bloom.',
    tags: ['Gaussian splats', 'Depth sorting', 'Radiance'],
    accent: '#ff5cb8',
    program: 'splat',
    stageShader: true,
  },
  {
    id: 13,
    slug: 'einstein_corolla',
    name: 'Einstein Corolla',
    group: 'frontier',
    code: 'FRONTIER G.7',
    kicker: 'Gravitational lensing',
    short: 'A point mass bends a painted mandala sky into rings, shadows, prismatic fringes and a sheared stream.',
    description:
      'An analytic point-mass lens solves β = θ − θ_E² θ / |θ|² with per-channel Einstein radii for chromatic fringes, a black shadow, photon ring, accretion stream and a painted mandala sky.',
    tags: ['Gravitational lens', 'Dispersion', 'Painted sky'],
    accent: '#ffc857',
    program: 'einstein',
    stageShader: true,
  },
  {
    id: 14,
    slug: 'parallax_zome',
    name: 'Parallax Zome',
    group: 'frontier',
    code: 'FRONTIER G.8',
    kicker: 'Light field · Depth layers',
    short: 'Three painted depth layers shear with the view, refocus through a two-tap aperture and replay in an 8-view strip.',
    description:
      'A light-field lake scene built from three explicit depth strata (far sky/lake, mid islands/rosette/ribbons/orbs, near leaves/bokeh) sheared by view motion and replayed in an eight-card parallax filmstrip.',
    tags: ['Light field', 'Refocus', 'Depth layers'],
    accent: '#5cc8ff',
    program: 'parallax',
    stageShader: true,
  },
  {
    id: 15,
    slug: 'dreamweave',
    name: 'Dreamweave',
    group: 'frontier',
    code: 'FRONTIER G.9',
    kicker: 'Procedural style relaxation',
    short: 'A storybook dusk is swirled, palette-transferred and ornamented with irises, stars and edge glow.',
    description:
      'A clean dusk scene (clouds, sun, ridges, lake, tree and blossoms) passes through two swirl/domain-warp iterations and is remapped into the active Color Story with iris rosettes, star flecks and edge-lock glow. Procedural, no neural network.',
    tags: ['Style transfer', 'Swirl warp', 'Procedural'],
    accent: '#ffc857',
    program: 'dreamweave',
    stageShader: true,
  },
  {
    id: 16,
    slug: 'aurora_mycelium',
    name: 'Aurora Mycelium',
    group: 'frontier',
    code: 'FRONTIER G.10',
    kicker: 'Capstone super-brush',
    short: 'Ink, RD aura, a cymatic stage, Physarum veins, a luminous tree and pulse dust share one palette and clock.',
    description:
      'The capstone braids the frontier effects: Chromatic Breath ink, a live Gray–Scott aura, a perspective Chladni stage, a Physarum ground network, a luminous space-colonisation tree, petals, crystals and three sprite layers under one palette and clock.',
    tags: ['Capstone', 'Shared fields', 'Live simulations'],
    accent: '#9b7bff',
    program: 'aurora',
    stageShader: true,
  },
]

export function effectByIndex(index: number): EffectDefinition {
  const i = ((Math.trunc(index) % EFFECTS.length) + EFFECTS.length) % EFFECTS.length
  return EFFECTS[i]
}

export function effectIndexBySlug(slug: string): number {
  const i = EFFECTS.findIndex((e) => e.slug === slug)
  return i >= 0 ? i : 0
}
