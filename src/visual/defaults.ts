import type { VisualSettings } from './types'

/** Defaults mirror Amazing VR's global parameter defaults (params[0..15]). */
export function defaultVisualSettings(): VisualSettings {
  return {
    effect: 0,
    palette: 0,
    autoPalette: false,
    audioReact: true,
    controllerReact: true,
    speed: 1.0,
    intensity: 1.0,
    source: 'master',
    post: {
      bloom: 0.72,
      bloomThreshold: 1.0,
      exposure: 0.0,
      mirror: false,
      mirrorX: 2,
      mirrorY: 2,
      lut: false,
      lutLook: 0,
      fader: 0.0,
      faderWhite: false,
      depth: false,
    },
    quality: 'auto',
  }
}

/** Copy a settings object into preallocated nested fields (used by the engine snapshot). */
export function copyVisualSettings(src: VisualSettings, dst: VisualSettings): void {
  dst.effect = src.effect
  dst.palette = src.palette
  dst.autoPalette = src.autoPalette
  dst.audioReact = src.audioReact
  dst.controllerReact = src.controllerReact
  dst.speed = src.speed
  dst.intensity = src.intensity
  dst.source = src.source
  dst.quality = src.quality
  dst.post.bloom = src.post.bloom
  dst.post.bloomThreshold = src.post.bloomThreshold
  dst.post.exposure = src.post.exposure
  dst.post.mirror = src.post.mirror
  dst.post.mirrorX = src.post.mirrorX
  dst.post.mirrorY = src.post.mirrorY
  dst.post.lut = src.post.lut
  dst.post.lutLook = src.post.lutLook
  dst.post.fader = src.post.fader
  dst.post.faderWhite = src.post.faderWhite
  dst.post.depth = src.post.depth
}
