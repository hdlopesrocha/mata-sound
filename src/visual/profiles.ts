import type { EffectAxisMapping, EffectProfile, EffectSourceParam, VisualTransformId } from './types'

/**
 * Effect-specific visual parameter profiles derived from the Amazing VR source
 * (Android app indices 0..16). Every numeric constant, target and range below
 * references the actual implementation in:
 *   - app/src/main/cpp/vulkan_renderer.cpp  (buildMeshes / buildRibbons / sprites / splats / tree)
 *   - app/src/main/cpp/effects.cpp          (GrayScott / Physarum / SpaceTree / SplatRosette / patterns)
 *   - shaders/stage.frag, mesh.frag, ribbon.frag, sprite.vert, splat.frag, post.frag
 *
 * The same profile drives the reusable mapping engine:
 *   - EQ HIGH → detail axis (fine detail, particles, edges)
 *   - EQ MID  → structure axis (main structures, deformation, oscillation)
 *   - EQ LOW  → mass axis (large-scale expansion, mass)
 * Neutral EQ centre (0.5) is always exactly 0 modulation; axes gains stay 1.0.
 */

export const TRANSFORM_IDS: VisualTransformId[] = [
  'echo', 'space', 'spiral', 'helix', 'flanger', 'phaser', 'filter', 'trans', 'pitch',
  'mobiusSaw', 'mobiusTri', 'brake', 'crush', 'distortion', 'noise', 'sweep', 'pitchOsc',
]

const DEFAULT_TRANSFORM_GAIN: Record<VisualTransformId, number> = {
  echo: 1, space: 1, spiral: 1, helix: 1, flanger: 1, phaser: 1, filter: 1, trans: 1, pitch: 1,
  mobiusSaw: 1, mobiusTri: 1, brake: 1, crush: 1, distortion: 1, noise: 1, sweep: 1, pitchOsc: 1,
}

const SRC_STAGE = 'shaders/stage.frag'
const SRC_RENDERER = 'app/src/main/cpp/vulkan_renderer.cpp'
const SRC_EFFECTS = 'app/src/main/cpp/effects.cpp'

function param(name: string, value: number | string | readonly unknown[], source: string, range?: string, unit?: string): EffectSourceParam {
  return { name, value, source, range, unit }
}

function axis(target: string, source: string, unit: string, gain: number): EffectAxisMapping {
  return { target, source, unit, gain }
}

interface ProfileSeed {
  id: number
  slug: string
  program: EffectProfile['program']
  sourceParams: EffectSourceParam[]
  axes: { detail: EffectAxisMapping; structure: EffectAxisMapping; mass: EffectAxisMapping }
  filter: EffectProfile['filter']
  audioPath: EffectProfile['audioPath']
  controllerPath: EffectProfile['controllerPath']
  transformGains?: Partial<Record<VisualTransformId, number>>
  pitchTime: number
  keyHueDegPerSemitone: number
  keyTwist: number
  panorama: string
}

function makeProfile(seed: ProfileSeed): EffectProfile {
  return Object.freeze({
    ...seed,
    transformGains: Object.freeze({ ...DEFAULT_TRANSFORM_GAIN, ...(seed.transformGains ?? {}) }),
  })
}

const UBO_AUDIO_PATH: EffectProfile['audioPath'] = {
  bass: 'u.audio.x → bandBass()',
  mid: 'u.audio.y → bandMid()',
  high: 'u.audio.z → bandHigh()',
  level: 'u.audio.w → bandLevel()',
  beat: 'u.audio2.x / u.fx.z → bandBeat() / beatPulse',
}

const UBO_CONTROLLER_PATH: EffectProfile['controllerPath'] = {
  signals: ['u.signals.x overall drive', 'u.signals.y mass (EQ LOW)', 'u.signals.z structure (EQ MID)', 'u.signals.w detail (EQ HIGH)'],
  energies: ['u.energies.x heat', 'u.energies.y mass', 'u.energies.z flow', 'u.energies.w light'],
}

export const EFFECT_PROFILES: readonly EffectProfile[] = [
  makeProfile({
    id: 0,
    slug: 'lotus_mandala',
    program: 'lotus',
    sourceParams: [
      param('petalRings', [13, 9, 7, 5], `${SRC_RENDERER} buildMeshes e=0`, '34 petals'),
      param('ringRadii', [0.28, 0.17, 0.10, 0.05], `${SRC_RENDERER} buildMeshes e=0`, 'world units'),
      param('ringLengths', [1.24, 0.98, 0.78, 0.55], `${SRC_RENDERER} buildMeshes e=0`, '0.55..1.24 * (1+0.24*aBass)'),
      param('ringTilts', [0.10, 0.30, 0.58, 0.88], `${SRC_RENDERER} buildMeshes e=0`, 'rad'),
      param('crystalCount', 6, `${SRC_RENDERER} buildMeshes e=0`, 'orbit radius 0.14*(1+0.35*aBass)'),
      param('ribbonLayers', [1, 2], `${SRC_RENDERER} ribbonMask e=0`, 'masks 0.20 / 0.40'),
      param('spriteDraws', [[3, 190], [0, 60], [2, 90]], `${SRC_RENDERER} recordSprites case 0`, 'variant,count'),
    ],
    axes: {
      detail: axis('petal rim width / crystal size / orbit glow', `${SRC_RENDERER} buildMeshes e=0 (wide 1+0.08*sin+0.12*aHigh, glow +0.35*aHigh, sprite variant 3 size +0.35*aH)`, '× multiplier', 0.28),
      structure: axis('petal tilt / cant / twist (unfold motion)', `${SRC_RENDERER} buildMeshes e=0 (tilt +0.12*aMid*sin(...), cant/twist +0.10..0.20*aMid)`, 'rad', 0.3),
      mass: axis('ring radius, petal length, crystal orbit radius', `${SRC_RENDERER} buildMeshes e=0 (len +0.24*aBass, r0 +0.10*aBass, cr 0.14*(1+0.35*aBass))`, '× multiplier', 0.32),
    },
    filter: { lpDetail: 1.04, lpMass: 0.84, hpMass: 0.96, hpDetail: 0.96, resonance: 0.98 },
    audioPath: {
      bass: 'len/r0/golden crystal orbit (+aBass)', mid: 'tilt/cant/twist (+aMid)', high: 'wide/glow/crystal size (+aHigh)',
      level: 'sprite pulse (+aLv via sprites)', beat: 'glow +0.22*beat, crystal scale +beat',
    },
    controllerPath: {
      signals: ['u.signals.x overall drive', 'u.signals.y mass axis (ring radius)', 'u.signals.z structure axis (petal fold)', 'u.signals.w detail axis (sparkle/rim)'],
      energies: ['u.energies.x heat (crystal pulse)', 'u.energies.y mass (ring energy)', 'u.energies.z flow (ribbon swirl)', 'u.energies.w light (HDR petal boost)'],
    },
    transformGains: { echo: 1.05, space: 0.95, spiral: 1.15, helix: 1.1, flanger: 1.0, phaser: 1.0, filter: 1.0, trans: 1.0, pitch: 1.05, crush: 0.9, noise: 0.85, sweep: 1.0 },
    pitchTime: 1.0,
    keyHueDegPerSemitone: 9,
    keyTwist: 0.05,
    panorama: '34-petal mandala stays circular and centred; orbit sprites, fireflies and ribbon layers spread across the full panorama width (variants 3/0/2 span ±spanX).',
  }),
  makeProfile({
    id: 1,
    slug: 'helix_spirals',
    program: 'helix',
    sourceParams: [
      param('helixPetals', 52, `${SRC_RENDERER} buildMeshes e=1`, 'every 3rd is a petal, rest crystals'),
      param('helixRadius', 0.94, `${SRC_RENDERER} buildMeshes e=1`, '0.94 + 0.16*sin(fi*0.37+T*0.3)'),
      param('helixPitch', 1.45, `${SRC_RENDERER} buildMeshes e=1`, 'z = -3.25 + 1.45*(1+0.20*aHigh)*cos(...)'),
      param('ribbonLayers', [0, 1, 2], `${SRC_RENDERER} ribbonMask e=1`, 'masks 0.62 / 0.42 / 0.55'),
      param('ribbonSegments', 144, `${SRC_RENDERER} buildRibbons`, 'per layer'),
      param('spriteDraws', [[0, 360], [5, 190], [2, 100]], `${SRC_RENDERER} recordSprites case 1`, 'variant,count'),
    ],
    axes: {
      detail: axis('crystal size / helix sprite sparkle', `${SRC_RENDERER} buildMeshes e=1 (s*(1+0.35*aHigh)); sprite.vert variant 0 size*(1+0.35*aH)`, '× multiplier', 0.26),
      structure: axis('helix angular speed / z ripple / ribbon wave', `${SRC_RENDERER} buildMeshes e=1 (angle +0.45*aMid, R sin ripple, z +0.20*aHigh)`, 'phase & rad', 0.34),
      mass: axis('helix radius & petal/crystal spread', `${SRC_RENDERER} buildMeshes e=1 (R*(1+0.28*aBass))`, '× multiplier', 0.3),
    },
    filter: { lpDetail: 1.06, lpMass: 0.82, hpMass: 0.98, hpDetail: 0.97, resonance: 1.0 },
    audioPath: {
      bass: 'helix radius R*(1+0.28*aBass)', mid: 'helix rotation speed (+0.45*aMid) + sprite orbit', high: 'z span/crystal size (+0.20..0.35*aHigh)',
      level: 'ribbon pattern scroll (+0.22*aLv)', beat: 'petal/crystal glow (+0.2..0.4*beat)',
    },
    controllerPath: {
      signals: ['u.signals.x overall drive', 'u.signals.y mass axis (helix radius)', 'u.signals.z structure axis (rotation/shear)', 'u.signals.w detail axis (crystal/sparkle)'],
      energies: ['u.energies.x heat (colour drift)', 'u.energies.y mass (z amplitude)', 'u.energies.z flow (ribbon scroll)', 'u.energies.w light (HDR boost)'],
    },
    transformGains: { helix: 1.3, spiral: 1.2, echo: 0.95, space: 0.9, flanger: 1.05, phaser: 1.05, filter: 0.95, crush: 0.9, distortion: 0.95 },
    pitchTime: 1.0,
    keyHueDegPerSemitone: 11,
    keyTwist: 0.07,
    panorama: '52 helix particles coil around the centre axis; the S-curve banner and Lissajous tendril extend horizontally with aspect; helix sprites span the whole field.',
  }),
  makeProfile({
    id: 2,
    slug: 'flowing_ribbons',
    program: 'ribbons',
    sourceParams: [
      param('ribbonLayers', [0, 1, 2], `${SRC_RENDERER} ribbonMask e=2`, 'masks 0.62 / 0.60 / 0.58'),
      param('segmentsPerLayer', 144, `${SRC_RENDERER} buildRibbons`, '3 layers = 432 quads'),
      param('patternTextures', 3, `${SRC_EFFECTS} generatePatternTexture`, '256×128 RGB=XYZ data'),
      param('maskThreshold', 0.22, `${SRC_STAGE.replace('stage.frag', 'ribbon.frag')} ribbon.frag`, '0.22 - 0.065*aBass + 0.045*aHigh'),
      param('uRepeat', [2.5, 3.2, 2.2], `${SRC_RENDERER} buildRibbons`, 'layer 0/1/2'),
      param('meshParticles', [[30, 20]], `${SRC_RENDERER} buildMeshes e=2`, 'petals, crystals'),
      param('spriteDraws', [[5, 220], [2, 130], [3, 90]], `${SRC_RENDERER} recordSprites case 2`, 'variant,count'),
    ],
    axes: {
      detail: axis('1-bit mask threshold & weave ripple', `${SRC_STAGE.replace('stage.frag', 'ribbon.frag')} ribbon.frag threshold 0.22+0.045*aH, weave +2.2*aH, data pow 1.15`, 'threshold & frequency', 0.25),
      structure: axis('ribbon curve phase / S-banner amplitude', `${SRC_RENDERER} buildRibbons layer 1 y 0.62*(1+0.35*aMid)*sin(5.2s+...), layer 2 Lissajous`, 'rad', 0.32),
      mass: axis('ribbon width & horizontal span', `${SRC_RENDERER} buildRibbons (width*(1+0.30*aBass), banner x ±3.2*(1+0.10*aBass))`, '× multiplier', 0.28),
    },
    filter: { lpDetail: 1.1, lpMass: 0.8, hpMass: 0.94, hpDetail: 1.02, resonance: 0.94 },
    audioPath: {
      bass: 'pattern scroll & width (0.065*aBass mask, width +0.30*aBass)', mid: 'curve wave amplitude (+0.35*aMid)', high: 'weave/mask threshold (+0.045*aH)',
      level: 'pattern scroll +0.30*aLv', beat: 'mask threshold + 0.26*beat brightness',
    },
    controllerPath: {
      signals: ['u.signals.x overall drive', 'u.signals.y mass axis (ribbon width/span)', 'u.signals.z structure axis (wave phase)', 'u.signals.w detail axis (mask/weave)'],
      energies: ['u.energies.x heat (sparkle)', 'u.energies.y mass (pattern span)', 'u.energies.z flow (pattern scroll)', 'u.energies.w light (ribbon HDR boost)'],
    },
    transformGains: { echo: 1.05, space: 1.0, spiral: 0.95, helix: 1.2, flanger: 1.2, phaser: 1.0, filter: 1.05, crush: 1.0, noise: 0.95, sweep: 1.1 },
    pitchTime: 1.05,
    keyHueDegPerSemitone: 12,
    keyTwist: 0.06,
    panorama: 'Three 144-segment ribbons run edge-to-edge; their horizontal amplitudes scale with aspect so the pattern brush fills the panoramic viewport.',
  }),
  makeProfile({
    id: 3,
    slug: 'swarm_vortex',
    program: 'swarm',
    sourceParams: [
      param('vortexSprites', 820, `${SRC_RENDERER} recordSprites case 3`, 'sprite.vert variant 1'),
      param('ambientSprites', 150, `${SRC_RENDERER} recordSprites case 3`, 'variant 2'),
      param('vortexCenters', [-0.92, 0.92], `${SRC_RENDERER} sprite.vert variant 1`, 'x = side*0.92'),
      param('vortexRadius', '0.15..0.89', `${SRC_RENDERER} sprite.vert variant 1`, '0.15 + 0.74*pow(h2,0.78)'),
      param('bridgeThreshold', 0.88, `${SRC_RENDERER} sprite.vert variant 1`, 'h4 > 0.88 → bridge stream'),
      param('meshParticles', 44, `${SRC_RENDERER} buildMeshes e=3`, 'petals/crystals caught in vortices'),
      param('ribbonLayers', [0, 2], `${SRC_RENDERER} ribbonMask e=3`, 'masks 0.36 / 0.32'),
      param('spriteShapes', 6, `${SRC_RENDERER} sprite.frag`, 'petal, star, ring, bokeh, clover, streak'),
    ],
    axes: {
      detail: axis('sprite size, sparkle shape & bridge detail', `${SRC_RENDERER} sprite.vert variant 1 size 0.019+0.044*h4² (1+0.3*aH); shape variety`, '× multiplier', 0.24),
      structure: axis('vortex angular velocity & swirl', `${SRC_RENDERER} sprite.vert variant 1 theta T*(0.55+0.65/(0.45+r)+0.60*aM)*side`, 'rad/s', 0.3),
      mass: axis('vortex radius & twin-centre separation', `${SRC_RENDERER} sprite.vert variant 1 r*(1+0.22*aBass), centre ±0.92`, '× multiplier', 0.32),
    },
    filter: { lpDetail: 1.08, lpMass: 0.8, hpMass: 0.95, hpDetail: 1.0, resonance: 0.96 },
    audioPath: {
      bass: 'vortex radius r*(1+0.22*aBass)', mid: 'angular velocity +0.60*aM', high: 'z spread & sprite size (+0.35..0.45*aH)',
      level: 'sprite brightness (+aLv)', beat: 'crystal scale +0.3*beat, pulse',
    },
    controllerPath: {
      signals: ['u.signals.x overall drive', 'u.signals.y mass axis (vortex radius)', 'u.signals.z structure axis (swirl velocity)', 'u.signals.w detail axis (sprite size/sparkle)'],
      energies: ['u.energies.x heat (vortex energy)', 'u.energies.y mass (bridge flow)', 'u.energies.z flow (swirl speed)', 'u.energies.w light (sprite glow)'],
    },
    transformGains: { echo: 1.0, space: 0.9, spiral: 1.35, helix: 1.2, flanger: 0.95, phaser: 1.05, filter: 1.0, crush: 1.05, noise: 1.1, distortion: 1.1 },
    pitchTime: 1.1,
    keyHueDegPerSemitone: 13,
    keyTwist: 0.08,
    panorama: 'Twin vortices sit at ±0.92 world units around centre; ambient mote field (variant 2, spanX 6.2) and bridge stream fill the full wide viewport, with 44 petals/crystals riding the flow.',
  }),
  makeProfile({
    id: 4,
    slug: 'particle_fields',
    program: 'particles',
    sourceParams: [
      param('fieldSprites', 380, `${SRC_RENDERER} recordSprites case 4`, 'sprite.vert variant 2, spanX 6.2 / spanY 3.4 / spanZ 6.8'),
      param('orbSprites', 90, `${SRC_RENDERER} recordSprites case 4`, 'variant 4, size 0.055+0.13*h4²'),
      param('meshParticles', 44, `${SRC_RENDERER} buildMeshes e=4`, 'x span 4.8*spread, y span 2.5'),
      param('ribbonLayers', [2], `${SRC_RENDERER} ribbonMask e=4`, 'mask 0.28'),
      param('particleDensity', '10..40 per p-unit', `${SRC_RENDERER} sprite.vert variant 2`, 'hash-distributed near/mid field'),
    ],
    axes: {
      detail: axis('mote size, twinkle & fine sprite density', `${SRC_RENDERER} sprite.vert variant 2 size (0.010+0.030*h4²)*(-pz*0.50)*(1+0.55*aH)`, '× multiplier', 0.22),
      structure: axis('drift oscillation & field spanY', `${SRC_RENDERER} sprite.vert variant 2 spanY 3.4*(1+0.16*aM), drift sin(T*0.21)`, 'span & rad', 0.24),
      mass: axis('field spanX & orbit spread', `${SRC_RENDERER} sprite.vert variant 2 spanX 6.2*(1+0.14*aBass); buildMeshes x span 4.8*spread`, 'world span', 0.26),
    },
    filter: { lpDetail: 1.14, lpMass: 0.78, hpMass: 0.92, hpDetail: 1.04, resonance: 0.9 },
    audioPath: {
      bass: 'spanX & bass bob (0.14*aBass); mesh x radius', mid: 'spanY & drift (0.16*aM)', high: 'mote size & z spread (+0.55*aH)',
      level: 'glow brightness', beat: 'petal pulse (+0.3*beat)',
    },
    controllerPath: {
      signals: ['u.signals.x overall drive', 'u.signals.y mass axis (field span)', 'u.signals.z structure axis (drift)', 'u.signals.w detail axis (mote size)'],
      energies: ['u.energies.x heat (orb warmth)', 'u.energies.y mass (span)', 'u.energies.z flow (drift)', 'u.energies.w light (glow)'],
    },
    transformGains: { echo: 0.9, space: 1.15, spiral: 0.8, helix: 0.85, flanger: 0.85, phaser: 0.9, filter: 1.05, trans: 1.05, crush: 1.0, noise: 1.1, sweep: 1.15 },
    pitchTime: 0.95,
    keyHueDegPerSemitone: 8,
    keyTwist: 0.04,
    panorama: 'Near/mid-field dust and 90 larger orbs are hash-distributed in world space (spanX 6.2 × aspect expansion), so the ambient field naturally fills the panoramic frame.',
  }),
  makeProfile({
    id: 5,
    slug: 'zome_portals',
    program: 'zome',
    sourceParams: [
      param('portals', 5, `${SRC_STAGE} fxZomePortals`, 'portalWorld ids 0..4'),
      param('portalX', [-0.60, -0.31, 0.0, 0.31, 0.60], `${SRC_STAGE} fxZomePortals`, '× sx = clamp(aspect/1.78, 0.58, 1.15)'),
      param('portalRadii', [0.130, 0.185, 0.235, 0.185, 0.130], `${SRC_STAGE} fxZomePortals`, '× sr*(1+0.22*aBass+0.07*beat)'),
      param('portalWorlds', ['ocean dusk', 'banded canyon', 'aurora sky', 'emerald forest', 'prism cavern'], `${SRC_STAGE} portalWorld`, 'ids 0..4'),
      param('cornerSigils', 4, `${SRC_STAGE} fxZomePortals`, 'x = ±(aspect*0.5-0.11), y = ±0.34'),
      param('spriteDraws', [[2, 70], [5, 48]], `${SRC_RENDERER} recordSprites case 5`, 'variant,count'),
      param('hexSDF', 'sdHexagon(r)', `${SRC_STAGE} sdHexagon`, 'frame exp(-abs(d)*(190-70*rs))'),
    ],
    axes: {
      detail: axis('gilded frame sharpness, glass highlights, stars', `${SRC_STAGE} fxZomePortals frame*(190-70*rs), glass +0.12*aH, stars step(0.955-0.030*aH)`, 'intensity', 0.26),
      structure: axis('portal sway, local rotation, world time offsets', `${SRC_STAGE} fxZomePortals c.y 0.015*sin(t*(0.5+0.7*aM)+k*1.3), lq rot +0.16*aM`, 'rad & phase', 0.3),
      mass: axis('hex radii & portal horizontal spread', `${SRC_STAGE} fxZomePortals sx*(1+0.15*aBass), sr*(1+0.22*aBass+0.07*beat)`, '× multiplier', 0.34),
    },
    filter: { lpDetail: 1.03, lpMass: 0.86, hpMass: 0.96, hpDetail: 0.98, resonance: 1.02 },
    audioPath: {
      bass: 'sx/sr expansion (+0.15..0.22*aBass), halo', mid: 'portal sway/rotation & world time (+0.7*aM)', high: 'frame pulse & glass highlight (+0.22*aH)',
      level: 'frame brightness (+aLv via vortex bloom)', beat: 'frame/radius (+0.18*beat/z)',
    },
    controllerPath: {
      signals: ['u.signals.x overall drive', 'u.signals.y mass axis (portal radii/spread)', 'u.signals.z structure axis (sway/rotation)', 'u.signals.w detail axis (frame/glass/stars)'],
      energies: ['u.energies.x heat (cavern/fire accents)', 'u.energies.y mass (portal scale)', 'u.energies.z flow (world animation)', 'u.energies.w light (frame glow)'],
    },
    transformGains: { echo: 1.0, space: 1.1, spiral: 1.05, helix: 0.95, flanger: 0.9, phaser: 1.1, filter: 1.0, trans: 1.0, crush: 0.95, noise: 0.9, sweep: 1.1 },
    pitchTime: 1.0,
    keyHueDegPerSemitone: 9,
    keyTwist: 0.05,
    panorama: 'Portal spread sx rises with aspect (clamped to 2.6) and corner sigils hug the real viewport edges, so all five windows fan across the panoramic frame.',
  }),
  makeProfile({
    id: 6,
    slug: 'alchemy_pulse',
    program: 'alchemy',
    sourceParams: [
      param('elementalArms', 4, `${SRC_STAGE} fxAlchemy`, 'Heat, Mass, Flow, Light energies[k]'),
      param('energyRings', [0.15, 0.30, 0.50], `${SRC_STAGE} fxAlchemy`, 'beat/audio radial rings'),
      param('hexSigil', 0.082, `${SRC_STAGE} fxAlchemy sdHexagon`, '0.082 + 0.020*aM + 0.010*aB'),
      param('rosettePetals', [12, 8], `${SRC_RENDERER} buildMeshes e=6`, 'outer flat ring + inner upright ring = 20'),
      param('crystals', 24, `${SRC_RENDERER} buildMeshes e=6`, '14 outer + 10 inner'),
      param('ribbonLayers', [0, 1, 2], `${SRC_RENDERER} ribbonMask e=6`, 'masks 0.52 / 0.36 / 0.52'),
      param('spriteDraws', [[3, 150], [0, 100], [1, 200], [4, 36]], `${SRC_RENDERER} recordSprites case 6`, 'variant,count'),
      param('vesselPlasmaFbm', 'fbm(p*3.4 + ...)', `${SRC_STAGE} fxAlchemy`, 'plasma swirl + arm waves'),
    ],
    axes: {
      detail: axis('sparks, flowWave ripple, flow filaments', `${SRC_STAGE} fxAlchemy flowWave 46+12*aH, sparks step(0.972-0.035*aH)`, 'intensity', 0.28),
      structure: axis('arm angle, plasma swirl, plume billow', `${SRC_STAGE} fxAlchemy swirlAng, armA +0.18*aM, flowWave speed +1.8*aM`, 'rad', 0.32),
      mass: axis('energy buffers & radial ring expansion', `${SRC_STAGE} fxAlchemy energies[k], rings r=0.15+0.05*aB, 0.30+0.05*aM, 0.50+0.06*aH`, '× multiplier', 0.34),
    },
    filter: { lpDetail: 1.02, lpMass: 0.85, hpMass: 0.95, hpDetail: 0.99, resonance: 1.04 },
    audioPath: {
      bass: 'plasma threshold & ring 1 (+0.05*aB), arm width', mid: 'swirl angle, arm angle (+0.18*aM), ring 2 (+0.05*aM)', high: 'plasma gain, flowWave frequency (+12*aH), sparks',
      level: 'vessel brightness (+aLv in sprites)', beat: 'central rings (+0.55*beat), beat pulse',
    },
    controllerPath: {
      signals: ['u.signals.x overall drive', 'u.signals.y mass axis (energy/ring radius)', 'u.signals.z structure axis (swirl/arms)', 'u.signals.w detail axis (flowWave/sparks)'],
      energies: ['u.energies.x heat → arm 0', 'u.energies.y mass → arm 1', 'u.energies.z flow → arm 2', 'u.energies.w light → arm 3'],
    },
    transformGains: { echo: 1.0, space: 1.0, spiral: 1.2, helix: 1.25, flanger: 1.0, phaser: 1.15, filter: 1.02, trans: 1.0, pitch: 1.05, crush: 0.95, distortion: 1.05, noise: 0.95 },
    pitchTime: 1.0,
    keyHueDegPerSemitone: 10,
    keyTwist: 0.06,
    panorama: 'The alchemical vessel, four arms, sigil and rosette stay centred; four 200-sprite systems (mandala/star/petal/orbs) fill the panoramic width and ribbon layers sweep across.',
  }),
  makeProfile({
    id: 7,
    slug: 'chromatic_breath',
    program: 'breath',
    sourceParams: [
      param('advectionSteps', 5, `${SRC_STAGE} chromaticBreath`, 'semi-Lagrangian reverse trace, dt=0.078'),
      param('curlModes', [[2.2, 2.7, 0.62, 0.42], [3.6, 4.3, 0.40, -0.55], [5.2, 3.4, 0.24, 0.66]], `${SRC_STAGE} curlFlow`, 'kx, ky, amp, speed'),
      param('vortices', 3, `${SRC_STAGE} curlFlow`, 'angles 0, 2π/3, 4π/3, radii 0.14..0.20'),
      param('dyeChannels', 4, `${SRC_STAGE} dyeBase / chromaticBreath`, 'dens.x/y/z + d3 accent band'),
      param('nozzle', '[-aspect/2 + 0.055, 0.0]', `${SRC_STAGE} chromaticBreath`, 'left edge flare'),
      param('sparkleCells', 78, `${SRC_STAGE} chromaticBreath`, 'grid aspect*78 × 78'),
      param('spriteDraws', [[2, 80], [4, 20]], `${SRC_RENDERER} recordSprites case 7`, 'variant,count'),
    ],
    axes: {
      detail: axis('sparkle density, filaments, fine dye edges', `${SRC_STAGE} chromaticBreath sparkles step(0.905-0.045*aH), fil*(0.36+0.10*aH), w -0.014*aH`, 'intensity', 0.26),
      structure: axis('curl amplitude & vortex swirl', `${SRC_STAGE} chromaticBreath curlAmt = 0.86+0.45*motion.z+0.25*energies.z+0.60*aM+0.35*aB`, 'amplitude', 0.3),
      mass: axis('dye band width & fluid scale', `${SRC_STAGE} dyeBase w=0.070+...+0.040*aB; pos*(1+0.10*aB)`, '× multiplier', 0.3),
    },
    filter: { lpDetail: 1.08, lpMass: 0.82, hpMass: 0.94, hpDetail: 1.03, resonance: 0.92 },
    audioPath: {
      bass: 'dye width (+0.040*aB), scale pos*(1+0.10*aB), nozzle flare', mid: 'breath cadence & curl (+0.60*aM), pulse speed (+1.6*aM)', high: 'filaments, pulse frequency (+2.0*aH), sparkles',
      level: 'HDR multiplier (+aLv via sprites)', beat: 'nozzle flare +0.12*beat, sparkle +0.3*beat',
    },
    controllerPath: {
      signals: ['u.signals.x overall drive', 'u.signals.y mass axis (dye band width)', 'u.signals.z structure axis (curl/vortices)', 'u.signals.w detail axis (sparkles/filaments)'],
      energies: ['u.energies.x heat → dye brightness & nozzle', 'u.energies.y mass (fluid scale)', 'u.energies.z flow → curlAmt +0.25', 'u.energies.w light (HDR sparkle)'],
    },
    transformGains: { echo: 1.1, space: 1.15, spiral: 1.2, helix: 1.25, flanger: 1.1, phaser: 1.1, filter: 1.02, trans: 0.95, pitch: 1.0, mobiusSaw: 1.25, mobiusTri: 1.2, crush: 0.9, distortion: 1.0, noise: 1.15, sweep: 1.3 },
    pitchTime: 1.15,
    keyHueDegPerSemitone: 12,
    keyTwist: 0.05,
    panorama: 'The chromofluid domain already spans p.x ±aspect/2: the nozzle flare sits on the far left edge and four dye bands flow across the entire panoramic width.',
  }),
  makeProfile({
    id: 8,
    slug: 'turing_bloom',
    program: 'turing',
    sourceParams: [
      param('rdResolution', [128, 128], `${SRC_EFFECTS} GrayScott::kW/kH`, '128² float fields'),
      param('diffusion', [1.0, 0.5], `${SRC_EFFECTS} GrayScott::step`, 'D_A, D_B; 9-point stencil 0.2/0.05'),
      param('feed', 0.0545, `${SRC_RENDERER} stepSimulations`, '0.0545 + 0.005*sin(t*0.13) + 0.005*(signals[2]-0.5) + 0.004*V'),
      param('kill', 0.062, `${SRC_RENDERER} stepSimulations`, '0.062 + 0.0012*sin(t*0.17) + 0.0008*(signals[3]-0.5)'),
      param('prewarmSteps', 1600, `${SRC_EFFECTS} GrayScott::init`, '12 activator seeds'),
      param('petalRings', [11, 9, 7, 5, 3], `${SRC_RENDERER} buildMeshes e=8`, '35 RD-textured petals'),
      param('petalLengths', [1.28, 1.17, 1.02, 0.86, 0.67], `${SRC_RENDERER} buildMeshes e=8`, '× (1+0.18*aBass+0.08*aHigh)'),
      param('auraLobes', 8, `${SRC_STAGE} fxTuringAura`, '8 + 2*aM lobes'),
      param('spriteDraws', [[4, 32], [3, 48]], `${SRC_RENDERER} recordSprites case 8`, 'variant,count'),
    ],
    axes: {
      detail: axis('aura ridge sharpness & petal embossed relief', `${SRC_STAGE} fxTuringAura ridge *= (3.2+0.8*aH); mesh.frag RD relief*(1+0.35*aH)`, '× multiplier', 0.28),
      structure: axis('RD feed/kill drift, lobe count, petal twist', `${SRC_RENDERER} GrayScott feed/kill from signals[2]/[3]; fxTuringAura lobes 8+2*aM; buildMeshes e=8 twist`, 'frequency & rad', 0.32),
      mass: axis('aura zoom & petal ring length', `${SRC_STAGE} fxTuringAura zoom 1.08*(1+0.20*aBass); buildMeshes e=8 len*(1+0.18*aBass)`, '× multiplier', 0.32),
    },
    filter: { lpDetail: 1.05, lpMass: 0.82, hpMass: 0.94, hpDetail: 1.02, resonance: 0.96 },
    audioPath: {
      bass: 'aura zoom & breathing (+0.20*aB), petal length (+0.18*aBass)', mid: 'detector B gain (+0.20*aM), petal oscillation (+0.16*aMid)', high: 'ridge sharpness (+0.8*aH), petal relief (+0.35*aH)',
      level: 'aura & petal brightness (+aLv)', beat: 'rings & core (+0.4*beat)',
    },
    controllerPath: {
      signals: ['u.signals.x overall drive', 'u.signals.y mass axis (aura/petal scale)', 'u.signals.z structure axis (RD feed drift, lobe twist)', 'u.signals.w detail axis (ridge/relief)'],
      energies: ['u.energies.x heat (central halo)', 'u.energies.y mass (RD field energy)', 'u.energies.z flow (pattern drift)', 'u.energies.w light (glow)'],
    },
    transformGains: { echo: 1.0, space: 1.05, spiral: 1.15, helix: 1.05, flanger: 1.0, phaser: 1.1, filter: 1.0, trans: 1.0, pitch: 1.05, mobiusSaw: 1.05, mobiusTri: 1.05, crush: 1.05, distortion: 1.0, noise: 1.05, sweep: 1.0 },
    pitchTime: 1.0,
    keyHueDegPerSemitone: 10,
    keyTwist: 0.06,
    panorama: 'The 128² RD field maps to the petal corolla and aura at centre; the space backdrop, aura halo and 80 sprites spread across the width.',
  }),
  makeProfile({
    id: 9,
    slug: 'cymatic_corolla',
    program: 'cymatic',
    sourceParams: [
      param('chladniModes', [[1, 5], [2, 5], [3, 6]], `${SRC_STAGE} fxCymatic z1/z2/z3`, 'cos(mπx)cos(nπy) − cos(nπx)cos(mπy)'),
      param('modeWeights', 'w1=0.45+0.85*signals.y+0.35*energies.x+0.25*beat+1.25*aB; w2=0.45+0.85*signals.z+0.35*energies.z+0.20*(1-beat)+1.25*aM; w3=0.45+0.85*signals.w+0.35*energies.y+0.25*signals.x+1.25*aH', `${SRC_STAGE} fxCymatic`),
      param('plateRadius', 0.452, `${SRC_STAGE} fxCymatic R=0.452*(1+0.12*aB+0.04*beat)`),
      param('grainGrids', [190, '115+25*aH'], `${SRC_STAGE} fxCymatic g1/g2`, 'two scales of sand grains'),
      param('rimTicks', 72, `${SRC_STAGE} fxCymatic ticks`, 'cos(a*72) at r≈0.958'),
      param('petalEchoes', 16, `${SRC_STAGE} fxCymatic petals`, 'cos(a*16+0.25*sin(t*0.5))'),
      param('spriteDraws', [[4, 14]], `${SRC_RENDERER} recordSprites case 9`, 'variant,count'),
    ],
    axes: {
      detail: axis('sand grain density, shimmer, rim ticks', `${SRC_STAGE} fxCymatic grain2 (115+25*aH), shimmer (0.18+0.20*aH), ticks (+0.40*aH)`, 'density & intensity', 0.3),
      structure: axis('mode 2/3 weights, nodal mixing, plate jitter', `${SRC_STAGE} fxCymatic w2/w3 via signals.z/w, xy jitter 0.012*aM`, 'mode weight', 0.36),
      mass: axis('mode 1 weight & plate radius', `${SRC_STAGE} fxCymatic w1 via signals.y, R = 0.452*(1+0.12*aB+0.04*beat)`, 'mode weight & radius', 0.36),
    },
    filter: { lpDetail: 1.06, lpMass: 0.82, hpMass: 0.95, hpDetail: 1.03, resonance: 1.02 },
    audioPath: {
      bass: 'w1 += 1.25*aB, plate R +0.12*aB', mid: 'w2 += 1.25*aM, jitter, halo', high: 'w3 += 1.25*aH, grain density & shimmer',
      level: 'disc multiplier (+aLv via sprites)', beat: 'w1/nComb ridge & rim pulse',
    },
    controllerPath: {
      signals: ['u.signals.x overall drive → w3 term', 'u.signals.y mass axis → w1 (mode 1,5)', 'u.signals.z structure axis → w2 (mode 2,5)', 'u.signals.w detail axis → w3 (mode 3,6) & grains'],
      energies: ['u.energies.x heat → w1', 'u.energies.y mass → w3', 'u.energies.z flow → w2', 'u.energies.w light (halo)'],
    },
    transformGains: { echo: 0.95, space: 1.0, spiral: 1.35, helix: 1.15, flanger: 1.1, phaser: 1.2, filter: 1.05, trans: 1.1, pitch: 1.0, mobiusSaw: 1.15, mobiusTri: 1.15, crush: 1.0, distortion: 1.0, noise: 1.05, sweep: 1.15 },
    pitchTime: 1.0,
    keyHueDegPerSemitone: 11,
    keyTwist: 0.07,
    panorama: 'The lacquer disc stays circular and centred (R≈0.45); the star dust, bloom halo and 14 elemental orbs spread across the wide stage.',
  }),
  makeProfile({
    id: 10,
    slug: 'lumen_roots',
    program: 'lumen',
    sourceParams: [
      param('attractors', 602, `${SRC_EFFECTS} SpaceTree::build`, '7 Gaussian canopy clusters × 86'),
      param('clusterAngles', [24, 45, 67, 89, 111, 133, 155], `${SRC_EFFECTS} SpaceTree::build`, 'degrees'),
      param('clusterRadii', [0.47, 0.56, 0.59, 0.63, 0.59, 0.57, 0.48], `${SRC_EFFECTS} SpaceTree::build`, 'root-relative'),
      param('treeNodes', 810, `${SRC_EFFECTS} SpaceTree::build`, '10-node trunk + colonisation'),
      param('treeSegments', 809, `${SRC_EFFECTS} SpaceTree::build`, 'pipe-model thickening sqrt(leaves/maxLeaves)'),
      param('blossoms', 413, `${SRC_EFFECTS} SpaceTree::build`, 'tips + buds (depth>2)'),
      param('growthCycle', 15, `${SRC_RENDERER} buildTreeLines`, 'grow = clamp(lt/15 + 0.12*aBass), lt = fmod(T+1.5, 26)'),
      param('spriteDraws', [[4, 64], [2, 80]], `${SRC_RENDERER} recordSprites case 10`, 'variant,count'),
    ],
    axes: {
      detail: axis('attractor points, pollen sprites, fine mist', `${SRC_STAGE} fxLumenBg m2*(5.0+1.2*aH), halo +0.55*aH; recordSprites 4/2`, 'intensity', 0.26),
      structure: axis('mist eddy speed & branch sway', `${SRC_STAGE} fxLumenBg t*(0.025+0.045*aM); buildTreeLines sway (0.020+0.038*aMid)`, 'phase & sway', 0.32),
      mass: axis('tree growth, floor light bed, mist density', `${SRC_RENDERER} buildTreeLines grow +0.12*aBass; fxLumenBg +0.20*aM, light bed +0.08*aB`, '× multiplier', 0.3),
    },
    filter: { lpDetail: 1.08, lpMass: 0.86, hpMass: 0.96, hpDetail: 1.02, resonance: 0.9 },
    audioPath: {
      bass: 'growth (+0.12*aBass), horizon light bed (+0.08*aB), mist drift', mid: 'mist eddy speed & tree sway (+0.038*aMid)', high: 'fine mist (+1.2*aH), halo/stars (+0.55*aH)',
      level: 'glow (+aLv)', beat: 'horizon bed +0.15*beat, branch pulse',
    },
    controllerPath: {
      signals: ['u.signals.x overall drive', 'u.signals.y mass axis (tree growth/scale)', 'u.signals.z structure axis (mist eddy/sway)', 'u.signals.w detail axis (attractor points/pollen)'],
      energies: ['u.energies.x heat (warm blossoms)', 'u.energies.y mass (canopy growth)', 'u.energies.z flow (mist/light shafts)', 'u.energies.w light (glow lines)'],
    },
    transformGains: { echo: 0.95, space: 1.15, spiral: 1.1, helix: 1.0, flanger: 0.9, phaser: 1.0, filter: 1.0, trans: 1.0, pitch: 1.05, mobiusSaw: 1.0, mobiusTri: 1.0, crush: 0.85, distortion: 0.9, noise: 1.05, sweep: 1.2 },
    pitchTime: 1.0,
    keyHueDegPerSemitone: 9,
    keyTwist: 0.06,
    panorama: 'The space tree is centred; mist, light shafts, attractor points and 144 pollen/ambient sprites extend across the panoramic backdrop while the growth replay spans 15 s.',
  }),
  makeProfile({
    id: 11,
    slug: 'mycelial_choir',
    program: 'mycelial',
    sourceParams: [
      param('trailGrid', [288, 162], `${SRC_EFFECTS} Physarum::kW/kH`, 'toroidal trail field'),
      param('agents', 16000, `${SRC_EFFECTS} Physarum::kAgents`, 'sense 7.5 px, turn 0.55 rad, deposit 4.2'),
      param('diffusion', [0.60, 0.40, 0.91], `${SRC_EFFECTS} Physarum::step`, '9-point diffusion, 0.91 decay'),
      param('foodSources', [[0.24, 0.34], [0.73, 0.30], [0.52, 0.72], [0.86, 0.74]], `${SRC_EFFECTS} Physarum::foodX_/foodY_`, '4 voices'),
      param('prewarmSteps', 240, `${SRC_EFFECTS} Physarum::init`, 'initial transport network'),
      param('voiceOrbs', 4, `${SRC_STAGE} fxMycelial`, 'halo + crisp core per voice'),
      param('spriteDraws', [[2, 56]], `${SRC_RENDERER} recordSprites case 11`, 'variant,count'),
    ],
    axes: {
      detail: axis('spores, high-vein sparkle, glow tightness', `${SRC_STAGE} fxMycelial glow*(1.6+0.9*aH), nutrient pulses (+0.14*aH), spores (+0.6*aH)`, 'intensity', 0.26),
      structure: axis('nutrient pulse speed & voice orbit', `${SRC_STAGE} fxMycelial pulse sin(t*(3.2+2.5*aM)), voice orbits +aM, web shimmer`, 'phase & orbit', 0.3),
      mass: axis('vein threshold & voice halo radius', `${SRC_STAGE} fxMycelial v threshold 0.08-0.045*aB, voice exp radius 1250-350*aB, web threshold`, 'threshold & radius', 0.32),
    },
    filter: { lpDetail: 1.1, lpMass: 0.86, hpMass: 0.94, hpDetail: 1.04, resonance: 0.92 },
    audioPath: {
      bass: 'vein threshold (0.045*aB), voice halo radius (+350*aB), vein pulse', mid: 'nutrient pulse rate (+2.5*aM), voice orbit, web colour', high: 'glow (+0.9*aH), sparks, spores, high-vein pulses',
      level: 'vein/HDR boost (+aLv)', beat: 'vein pulse (+0.10*beat), voice beatPulse (+0.35*beat)',
    },
    controllerPath: {
      signals: ['u.signals.x overall drive', 'u.signals.y mass axis (vein threshold/halo)', 'u.signals.z structure axis (pulse/orbit)', 'u.signals.w detail axis (glow/spores)'],
      energies: ['u.energies.x heat (vein warmth)', 'u.energies.y mass (web density)', 'u.energies.z flow → vein brightness +0.92*energy', 'u.energies.w light (voice glow)'],
    },
    transformGains: { echo: 1.05, space: 1.1, spiral: 1.25, helix: 1.2, flanger: 1.05, phaser: 1.1, filter: 1.05, trans: 0.95, pitch: 1.0, mobiusSaw: 1.05, mobiusTri: 1.05, crush: 1.0, distortion: 0.95, noise: 1.1, sweep: 1.25 },
    pitchTime: 1.05,
    keyHueDegPerSemitone: 10,
    keyTwist: 0.04,
    panorama: 'The 288×162 Physarum field tiles horizontally to preserve vein aspect across the panorama (food sources repeat per tile) while the four voice orbs spread over the full p.x range.',
  }),
  makeProfile({
    id: 12,
    slug: 'prism_splat_blossom',
    program: 'splat',
    sourceParams: [
      param('totalSplats', 4390, `${SRC_EFFECTS} SplatRosette::build`, '3870 petal splats + 520 sparkles'),
      param('petalRings', [13, 11, 9, 7, 5], `${SRC_EFFECTS} SplatRosette::build`, '5 rings'),
      param('splatsPerPetal', 85, `${SRC_EFFECTS} SplatRosette::build`, 'US=17 × VS=5 + 1 bright core'),
      param('ringElevations', [-6, 15, 36, 58, 80], `${SRC_EFFECTS} SplatRosette::build`, 'degrees'),
      param('ringLengths', [1.26, 1.19, 1.06, 0.90, 0.70], `${SRC_EFFECTS} SplatRosette::build`),
      param('ringWidths', [0.27, 0.26, 0.245, 0.215, 0.17], `${SRC_EFFECTS} SplatRosette::build`),
      param('sparkles', 520, `${SRC_EFFECTS} SplatRosette::build`, 'radius 0.35..1.8, z ±0.9'),
      param('kernel', 'exp(-r2*(3.4-0.75*aH))', `${SRC_STAGE.replace('stage.frag', 'splat.frag')} splat.frag`, 'anisotropic Gaussian, premultiplied alpha'),
      param('spriteDraws', [[4, 18]], `${SRC_RENDERER} recordSprites case 12`, 'variant,count'),
      param('rosetteCenter', [0, 0.02, -3.35], `${SRC_RENDERER} prepareSplatWorld`),
    ],
    axes: {
      detail: axis('sparkle sharpness, per-splat glow, kernel tightness', `${SRC_RENDERER} prepareSplatWorld glow*(1+0.26*aHigh+0.10*aBass); splat.frag kernel exp(-r2*(3.4-0.75*aH))`, '× multiplier', 0.28),
      structure: axis('rosette rotation/tilt & splat axis shear', `${SRC_RENDERER} prepareSplatWorld rotZ +0.35*aMid, tiltX 0.22*aMid*sin(T*0.7), tiltY 0.18*aHigh*cos(T*0.6)`, 'rad', 0.32),
      mass: axis('rosette scale, opacity & petal span', `${SRC_RENDERER} prepareSplatWorld scale 1.08*(1+0.16*aBass+0.05*aHigh); opacity*(0.86+0.24*aLevel)`, '× multiplier', 0.34),
    },
    filter: { lpDetail: 1.09, lpMass: 0.8, hpMass: 0.93, hpDetail: 1.05, resonance: 1.0 },
    audioPath: {
      bass: 'rosette scale (+0.16*aBass), opacity/alpha (+0.18..0.24*aBass)', mid: 'rotation +0.35*aMid, tiltX, hue +0.16*aMid, alpha', high: 'glow (+0.26*aHigh), tiltY, kernel sharpness (-0.75*aH), sparkles',
      level: 'opacity (+0.24*aLevel)', beat: 'rosette scale (+0.045*beat), splat glow (+0.25*beat)',
    },
    controllerPath: {
      signals: ['u.signals.x overall drive', 'u.signals.y mass axis (rosette scale)', 'u.signals.z structure axis (rotation/tilt)', 'u.signals.w detail axis (sparkle/glow)'],
      energies: ['u.energies.x heat (bright cores)', 'u.energies.y mass (rosette span)', 'u.energies.z flow (sparkle orbit)', 'u.energies.w light (HDR splat boost)'],
    },
    transformGains: { echo: 1.05, space: 1.2, spiral: 1.4, helix: 1.25, flanger: 1.15, phaser: 1.2, filter: 1.05, trans: 0.95, pitch: 1.05, mobiusSaw: 1.1, mobiusTri: 1.1, crush: 1.05, distortion: 1.05, noise: 0.95, sweep: 1.2 },
    pitchTime: 1.05,
    keyHueDegPerSemitone: 12,
    keyTwist: 0.07,
    panorama: 'The 4,390-splat rosette stays circular and centred (radius ≈0.3 p-units); sparkle splats stretch horizontally with aspect and the prism rings/star field fill the panorama.',
  }),
  makeProfile({
    id: 13,
    slug: 'einstein_corolla',
    program: 'einstein',
    sourceParams: [
      param('lensEquation', 'β = θ − θ_E² θ / |θ|²', `${SRC_STAGE} fxEinstein`),
      param('thetaE', 0.155, `${SRC_STAGE} fxEinstein`, '+0.040*signals.y +0.035*energies.x +0.025*beat +0.095*aB +0.045*beatEnv'),
      param('dispersion', 0.55, `${SRC_STAGE} fxEinstein disp = 0.55 + 0.35*sin(t*(0.19+0.30*aM)) + 0.30*energies.w + 0.50*aH`, 'k = 1 + (c-1)*0.085*disp'),
      param('shadowRadius', '0.33*thetaE', `${SRC_STAGE} fxEinstein`),
      param('photonRing', '0.022*thetaE', `${SRC_STAGE} fxEinstein`, 'ringW + 0.0025*aH'),
      param('accretionShear', 0.42, `${SRC_STAGE} fxEinstein`, 'rot 0.42 − t*(0.16+0.38*aM); ellipse 3.25-0.35*aH'),
      param('mandalaFolds', [12, 8, 24], `${SRC_STAGE} paintedSky`, '12-fold + 8-fold petals + 24 pearls'),
      param('spriteDraws', [[2, 70]], `${SRC_RENDERER} recordSprites case 13`, 'variant,count'),
    ],
    axes: {
      detail: axis('chromatic dispersion, photon ring width, star dust', `${SRC_STAGE} fxEinstein disp +0.50*aH, ringW +0.0025*aH, star dust (+0.7*aH)`, 'intensity', 0.28),
      structure: axis('lens drift, accretion shear & sky rotation', `${SRC_STAGE} fxEinstein lensC drift +aM, sp rot T*(0.16+0.38*aM), paintedSky radii +0.14*aM`, 'phase & rad', 0.3),
      mass: axis('Einstein radius θE, shadow & halo mass', `${SRC_STAGE} fxEinstein thetaE = 0.155 + 0.040*signals.y + 0.035*energies.x + 0.025*beat + 0.095*aBass + 0.045*aBt`, 'rad', 0.38),
    },
    filter: { lpDetail: 1.05, lpMass: 0.88, hpMass: 0.98, hpDetail: 1.03, resonance: 1.08 },
    audioPath: {
      bass: 'θE +0.095*aBass, lens drift, sky zoom +0.05*aB', mid: 'dispersion & accretion shear (+0.30..0.38*aM), sky zoom +0.14*aM', high: 'dispersion +0.50*aH, ringW, accretion ellipse, stars',
      level: 'dust/HDR (+aLv via sprites)', beat: 'θE +0.025*beat, photon ring +0.25*beat, accretion +0.18*beat',
    },
    controllerPath: {
      signals: ['u.signals.x overall drive', 'u.signals.y mass axis → θE +0.040*signals.y (also shadow/halo)', 'u.signals.z structure axis (lens drift/accretion)', 'u.signals.w detail axis (dispersion/stars)'],
      energies: ['u.energies.x heat → θE +0.035', 'u.energies.y mass (shadow)', 'u.energies.z flow (accretion drift)', 'u.energies.w light → dispersion +0.30'],
    },
    transformGains: { echo: 0.95, space: 1.15, spiral: 1.45, helix: 1.3, flanger: 1.2, phaser: 1.2, filter: 1.05, trans: 1.0, pitch: 1.05, mobiusSaw: 1.15, mobiusTri: 1.15, crush: 0.95, distortion: 1.1, noise: 0.95, sweep: 1.25 },
    pitchTime: 1.0,
    keyHueDegPerSemitone: 11,
    keyTwist: 0.08,
    panorama: 'The lens follows the pointer/centre and the painted sky extends across the full p.x range; the 12-fold mandala fills the height while 70 drifting sprites and stars fill the sides.',
  }),
  makeProfile({
    id: 14,
    slug: 'parallax_zome',
    program: 'parallax',
    sourceParams: [
      param('layerDisparities', [0.12, 0.52, 1.0], `${SRC_STAGE} pzScene`, 'far / mid / near'),
      param('filmstripViews', 8, `${SRC_STAGE} fxParallax`, 'stripH 0.170, rounded cards radius 0.065'),
      param('sunMandala', [0.30, 0.205], `${SRC_STAGE} pzFar`, '16 petals + 12 beads + halo'),
      param('zomeRosetteFolds', [8, 12, 16], `${SRC_STAGE} pzMid`, 'petals8/petals12/spokes16'),
      param('midIslands', 2, `${SRC_STAGE} pzMid`, 'x ±(0.43 − 0.02*i), widths 0.195/0.155'),
      param('nearLeaves', 2, `${SRC_STAGE} pzNearSample`, 'x ±(0.66 → 0.46), bow 0.052'),
      param('nearBokeh', 4, `${SRC_STAGE} pzNearSample`, 'radius 0.026 + aperture blur'),
      param('focusWave', '0.5 + 0.5*sin(t*(0.31+0.40*aM)+aM)', `${SRC_STAGE} fxParallax`),
      param('aperture', 'clamp(0.015 + 0.085*focusWave + 0.04*energies.y + 0.08*aB + 0.05*aH, 0.015, 0.22)', `${SRC_STAGE} fxParallax`),
    ],
    axes: {
      detail: axis('star density, rosette sharpness, leaf veins', `${SRC_STAGE} pzFar stars step(0.972-0.022*aH), pzMid ring ns, pzNearSample veins +0.22*aH`, 'intensity', 0.26),
      structure: axis('layer shear vt, refocus wave & ribbon weave', `${SRC_STAGE} fxParallax vt = pointer + 0.12*sin(t*(0.23+0.35*aM)) + 0.22*aM + ...; pzMid ribbon wave`, 'shear & phase', 0.34),
      mass: axis('zoom, aperture & layer span', `${SRC_STAGE} fxParallax mp*(1+0.05*aB); aperture +0.08*aB; spanX 0.96+0.03*aB`, '× multiplier', 0.32),
    },
    filter: { lpDetail: 1.08, lpMass: 0.86, hpMass: 0.95, hpDetail: 1.04, resonance: 0.96 },
    audioPath: {
      bass: 'zoom mp*(1+0.05*aB), vt sway (+0.42*aB*sin), aperture +0.08*aB, halo', mid: 'vt sway (+0.22*aM), focusWave, cloud drift (+0.03*aM), rosette petals (+2*aM)', high: 'star density (+0.022*aH), rosette ring sharpness, leaf veins, ripples',
      level: 'focus bloom (+aLv)', beat: 'sun pulse, active card highlight (+0.18*beat)',
    },
    controllerPath: {
      signals: ['u.signals.x overall drive', 'u.signals.y mass axis (aperture/zoom)', 'u.signals.z structure axis (shear/focus)', 'u.signals.w detail axis (stars/leaf veins)'],
      energies: ['u.energies.x heat (sun halo)', 'u.energies.y mass → aperture +0.04', 'u.energies.z flow → vt shear +0.25*(energy-0.3)', 'u.energies.w light (rosette glow)'],
    },
    transformGains: { echo: 1.05, space: 1.15, spiral: 1.0, helix: 0.95, flanger: 1.0, phaser: 1.25, filter: 1.05, trans: 1.05, pitch: 1.1, mobiusSaw: 1.05, mobiusTri: 1.05, crush: 1.0, distortion: 0.95, noise: 0.9, sweep: 1.3 },
    pitchTime: 1.1,
    keyHueDegPerSemitone: 9,
    keyTwist: 0.06,
    panorama: 'Mid islands, near leaves and bokeh are scattered further horizontally with aspect while far sky, ridges, lake and the 8-card light-field filmstrip span the full panorama.',
  }),
  makeProfile({
    id: 15,
    slug: 'dreamweave',
    program: 'dreamweave',
    sourceParams: [
      param('swirlPasses', 2, `${SRC_STAGE} fxDreamweave`, 'radial falloff exp(-r²*1.25) + domain flow'),
      param('style', 'clamp(0.66 + 0.20*sin(t*(0.27+0.30*aM)) + 0.22*pointer.y*... + 0.25*(motion.z-0.2) + 0.14*aM + 0.14*aB*sin(t*0.8), 0.38, 1.0)', `${SRC_STAGE} fxDreamweave`),
      param('irisGrid', 13.5, `${SRC_STAGE} fxDreamweave`, '5-lobed rosettes, threshold step(0.84-0.04*aH)'),
      param('starGrid', 54, `${SRC_STAGE} fxDreamweave`, 'cross flecks, step(0.90-0.035*aH)'),
      param('jewelStops', 'pal(0.08+0.10*aH+0.86*smoothstep(0.04,0.72,L))', `${SRC_STAGE} fxDreamweave`, 'chroma retention 0.42'),
      param('cleanScene', 'dusk: clouds, sun, ridges, lake, tree, blossoms', `${SRC_STAGE} dwContent`),
      param('spriteDraws', [], `${SRC_RENDERER} recordSprites case 15`, 'none'),
    ],
    axes: {
      detail: axis('star flecks, edge glow, brush grain', `${SRC_STAGE} fxDreamweave star step(0.90-0.035*aH), edge*(0.55+0.24*aH), grain hash(p*70)`, 'intensity', 0.26),
      structure: axis('swirl angle & domain-flow style pressure', `${SRC_STAGE} fxDreamweave style +0.14*aM + 0.25*(motion.z-0.2); swirl +0.16*aH`, 'style [0.38..1]', 0.34),
      mass: axis('bass swirl widening & jewel luminance', `${SRC_STAGE} fxDreamweave swirl +0.24*aB; jewel*(0.92+0.16*aB)`, '× multiplier', 0.3),
    },
    filter: { lpDetail: 1.07, lpMass: 0.84, hpMass: 0.93, hpDetail: 1.04, resonance: 0.94 },
    audioPath: {
      bass: 'swirl widening (+0.24*aB), jewel luminance (+0.16*aB)', mid: 'style pressure (+0.14*aM), cloud/ripple drift (+0.30*aM)', high: 'swirl fine term (+0.16*aH), stars (+0.035*aH), edge glow (+0.24*aH), domain flow +0.022*aH',
      level: 'glow (+aLv via sprites)', beat: 'palette HDR (+0.08*beat)',
    },
    controllerPath: {
      signals: ['u.signals.x overall drive', 'u.signals.y mass axis (bass swirl/luminance)', 'u.signals.z structure axis (style/swirl pressure)', 'u.signals.w detail axis (stars/edge/orbs)'],
      energies: ['u.energies.x heat (sun warmth)', 'u.energies.y mass (dream blend weight)', 'u.energies.z flow (warp field)', 'u.energies.w light (jewel glow)'],
    },
    transformGains: { echo: 1.05, space: 1.2, spiral: 1.3, helix: 1.15, flanger: 1.25, phaser: 1.3, filter: 1.0, trans: 0.95, pitch: 1.0, mobiusSaw: 1.15, mobiusTri: 1.2, crush: 1.05, distortion: 1.05, noise: 1.0, sweep: 1.35 },
    pitchTime: 1.05,
    keyHueDegPerSemitone: 13,
    keyTwist: 0.08,
    panorama: 'Dusk sky, clouds, ridges and lake stretch across the panorama; the sun and storybook tree are placed symmetrically at ±0.30 × aspect factor so both focal motifs frame the wide image.',
  }),
  makeProfile({
    id: 16,
    slug: 'aurora_mycelium',
    program: 'aurora',
    sourceParams: [
      param('inkUnderlay', 0.46, `${SRC_STAGE} fxAurora`, 'chromaticBreath(p, uv, t, 0.46)'),
      param('rdAuraZoom', 'p*(0.95+0.14*aB+0.04*beat) + (0.5, 0.47)', `${SRC_STAGE} fxAurora`),
      param('chladniStageCenter', [0, -0.315], `${SRC_STAGE} fxAurora`, 'ellipse radii 0.47 × 0.125, modes (1,5),(2,5),(3,6)'),
      param('mycelialGround', 'uv.y 0.61..0.98', `${SRC_STAGE} fxAurora`, 'uTex1 trail field, texture offsets 0.012/0.02'),
      param('canopyTree', 'SpaceTree pre-built, mostly grown', `${SRC_RENDERER} buildTreeLines e=16`, 'grow = 0.86 + 0.14*clamp(lt/11) + 0.08*aBass, lt = fmod(T+4, 30)'),
      param('meshParticles', [[18, 10]], `${SRC_RENDERER} buildMeshes e=16`, '18 petals + 10 crystals'),
      param('spriteDraws', [[4, 56], [2, 110], [5, 70]], `${SRC_RENDERER} recordSprites case 16`, 'variant,count'),
    ],
    axes: {
      detail: axis('petals/crystals, bokeh dust, RD/grains sparkle', `${SRC_RENDERER} buildMeshes e=16; ${SRC_STAGE} fxAurora orbs step(0.93-0.05*aH), stage glitter`, 'intensity', 0.28),
      structure: axis('aura lobes, ground pulse, canopy sway', `${SRC_STAGE} fxAurora lobe 8+2*aM, vein pulse 2.8+2.4*aM; buildTreeLines sway`, 'rad & phase', 0.3),
      mass: axis('aura radius, stage scale, tree growth', `${SRC_STAGE} fxAurora ar*(1+0.10*aB), chladni stage*(1+0.10*aB); buildTreeLines grow +0.08*aBass`, '× multiplier', 0.34),
    },
    filter: { lpDetail: 1.06, lpMass: 0.84, hpMass: 0.95, hpDetail: 1.03, resonance: 1.0 },
    audioPath: {
      bass: 'aura radius & RD zoom (+0.14*aB), stage scale (+0.10*aB), tree growth (+0.08*aB), ink width', mid: 'aura lobes (+2*aM), vein pulse (+2.4*aM), canopy sway (+0.25*aM)', high: 'aura ridge (+0.5*aH), stage Chladni lines (+6*aH), tree glow/leaves (+0.28*aH), orbs (+0.5*aH)',
      level: 'aura brightness (+aLv)', beat: 'tree pulse, stage lines (+0.4*beat), aura (+0.4*beat)',
    },
    controllerPath: {
      signals: ['u.signals.x overall drive', 'u.signals.y mass axis (aura/stage/tree scale)', 'u.signals.z structure axis (lobes/pulse/sway)', 'u.signals.w detail axis (orbs/glitter/petals)'],
      energies: ['u.energies.x heat (warm canopy)', 'u.energies.y mass (canopy growth)', 'u.energies.z flow (ink/ground pulse)', 'u.energies.w light (capstone glow)'],
    },
    transformGains: { echo: 1.05, space: 1.2, spiral: 1.25, helix: 1.2, flanger: 1.1, phaser: 1.15, filter: 1.02, trans: 1.0, pitch: 1.05, mobiusSaw: 1.1, mobiusTri: 1.1, crush: 1.0, distortion: 1.0, noise: 1.05, sweep: 1.25 },
    pitchTime: 1.05,
    keyHueDegPerSemitone: 11,
    keyTwist: 0.07,
    panorama: 'The capstone hero (aura, Chladni stage, tree, petals) stays centred while the Chromatic Breath ink underlay, Physarum ground tiles, bokeh and 236 sprites fill the panoramic width.',
  }),
]

export function profileBySlug(slug: string): EffectProfile {
  return EFFECT_PROFILES.find((p) => p.slug === slug) ?? EFFECT_PROFILES[0]
}

export function profileByEffect(effectIndex: number): EffectProfile {
  const i = ((Math.trunc(effectIndex) % EFFECT_PROFILES.length) + EFFECT_PROFILES.length) % EFFECT_PROFILES.length
  return EFFECT_PROFILES[i]
}
