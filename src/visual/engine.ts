import type { VisualInput, VisualParams, VisualSettings } from './types'
import { createVisualInput } from './snapshot'
import { createEmptyVisualParams, VisualMapper } from './mapping'
import { VisualReplay, emptyReplayTarget, replaySignature, type ReplayTarget } from './replay'
import { ReplayResolver } from './target'
import { paletteIndex, paletteToUniform } from './palettes'
import {
  GrayScott,
  Physarum,
  buildSpaceTree,
  buildSplatRosette,
  generatePatternTexture,
  type SpaceTreeData,
  PATTERN_W,
  PATTERN_H,
} from './sims'
import {
  MeshBuilder,
  RibbonBuilder,
  TreeBuilder,
  SplatBuilder,
  MESH_EFFECTS,
  SPRITE_DRAWS,
  RIBBON_LAYER_MASK,
  MESH_MAX,
  RIBBON_TOTAL_FLOATS,
  RIBBON_VERTS_PER_LAYER,
  TREE_MAX_VERTS,
  TREE_MAX_BLOSSOM_VERTS,
  SPLAT_MAX_COUNT,
  audioCurve,
} from './geometry'
import {
  buildStageShader,
  FULLSCREEN_VERT,
  CORE_BACKDROP_FRAG,
  PETAL_VERT,
  PETAL_FRAG,
  RIBBON_VERT,
  RIBBON_FRAG,
  SPRITE_VERT,
  SPRITE_FRAG,
  SPLAT_VERT,
  SPLAT_FRAG,
  GLOWLINE_VERT,
  GLOWLINE_FRAG,
  COPY_FRAG,
  BRIGHT_FRAG,
  BLUR_FRAG,
  HISTORY_FRAG,
  POST_FRAG,
} from './gl/shaders'

/* ------------------------------------------------------------------ */
/* Public types                                                        */
/* ------------------------------------------------------------------ */

export interface VisualEngineOptions {
  canvas: HTMLCanvasElement
  /** Fills the preallocated snapshot from the app state (settings included). Read-only. */
  capture: (nowSec: number, out: VisualInput) => void
  /** Throttled (~4 Hz) stats callback for HUD display; never called per frame. */
  onStats?: (stats: VisualEngineStats) => void
}

export interface VisualEngineStats {
  webgl2: boolean
  contextLost: boolean
  suspended: boolean
  disposed: boolean
  renderWidth: number
  renderHeight: number
  qualityScale: number
  qualityMode: string
  fps: number
  frameMs: number
  frames: number
  effect: number
  replayMode: string
  replayKind: string
  replayKey: string
  replaySamples: number
  replayFade: number
  programs: number
  resources: { programs: number; buffers: number; textures: number; framebuffers: number; vaos: number }
  memoryBytes: number
  simSteps: { grayScott: number; physarum: number }
  hdr: boolean
}

/** Minimal internal program wrapper with cached uniform locations. */
class GLProgram {
  private readonly locs = new Map<string, WebGLUniformLocation | null>()
  constructor(
    private readonly gl: WebGL2RenderingContext,
    readonly program: WebGLProgram,
    readonly key: string,
  ) {}

  loc(name: string): WebGLUniformLocation | null {
    if (!this.locs.has(name)) {
      let l = this.gl.getUniformLocation(this.program, name)
      if (!l && name.endsWith(']')) l = this.gl.getUniformLocation(this.program, name.replace(/\[0\]$/, ''))
      this.locs.set(name, l)
    }
    return this.locs.get(name) ?? null
  }
  f(name: string, v: number): void {
    const l = this.loc(name)
    if (l) this.gl.uniform1f(l, v)
  }
  i(name: string, v: number): void {
    const l = this.loc(name)
    if (l) this.gl.uniform1i(l, v)
  }
  f2(name: string, a: number, b: number): void {
    const l = this.loc(name)
    if (l) this.gl.uniform2f(l, a, b)
  }
  f3(name: string, a: number, b: number, c: number): void {
    const l = this.loc(name)
    if (l) this.gl.uniform3f(l, a, b, c)
  }
  f4(name: string, a: number, b: number, c: number, d: number): void {
    const l = this.loc(name)
    if (l) this.gl.uniform4f(l, a, b, c, d)
  }
  v4(name: string, arr: Float32Array): void {
    const l = this.loc(name)
    if (l) this.gl.uniform4fv(l, arr)
  }
}

interface RenderTarget {
  fbo: WebGLFramebuffer
  tex: WebGLTexture
  w: number
  h: number
}

interface TargetSet {
  scene: RenderTarget
  blurTmp: RenderTarget
  blurScene: RenderTarget
  bloomQ0: RenderTarget
  bloomQ1: RenderTarget
  bloomHalf: RenderTarget
  bloomWideTmp: RenderTarget
  bloomWideTmp2: RenderTarget
  bloomWide: RenderTarget
  historyA: RenderTarget
  historyB: RenderTarget
}

const ECHO_HISTORY_EFFECTS: ReadonlySet<string> = new Set(['delay', 'echo', 'lowCutEcho', 'pingPong', 'reverb'])

const TEX_UNIT = {
  scene: 0,
  aux: 1,
  bloomHalf: 2,
  bloomWide: 3,
  history: 4,
  sim0: 5,
  sim1: 6,
  pattern: 7,
} as const

/**
 * Adaptive resolution ladder. 0.45 is the manual LOW preset, 0.68 MEDIUM, 1.0 HIGH;
 * AUTO starts at 0.56 and may drop to 0.25 on slow software renderers.
 */
const QUALITY_LEVELS = [0.25, 0.35, 0.45, 0.56, 0.68, 0.82, 1.0]
const Q_LOW = 2
const Q_MED = 4
const Q_AUTO_START = 3
const Q_HIGH = QUALITY_LEVELS.length - 1
const MAX_RENDER_W = 1920
const MAX_RENDER_H = 720
const MAX_TIMELINE_KEYS = 8

/**
 * WebGL2 2D visual engine for MATA Sound.
 *
 * Threading & lifecycle:
 *  - Driven exclusively by requestAnimationFrame (never by the audio thread).
 *  - Reads a plain, preallocated snapshot captured from Pinia/engine telemetry.
 *  - Hot path is allocation-free: builders/uniforms/buffers are preallocated.
 *  - Suspends on tab visibility changes; adaptive quality scales render targets.
 *  - dispose() deletes every GPU resource and removes all listeners.
 */
export class VisualEngine {
  private readonly canvas: HTMLCanvasElement
  private readonly capture: (nowSec: number, out: VisualInput) => void
  private readonly onStats: ((stats: VisualEngineStats) => void) | null
  private gl: WebGL2RenderingContext | null = null
  private supported = false
  private useHdr = false
  private contextLost = false

  private readonly input: VisualInput = createVisualInput()
  private readonly mapper = new VisualMapper()
  private readonly liveParams: VisualParams = createEmptyVisualParams()
  private readonly renderParams: VisualParams = createEmptyVisualParams()
  private readonly replay = new VisualReplay()
  private readonly resolver = new ReplayResolver()
  private readonly target: ReplayTarget = emptyReplayTarget()

  // Builders (CPU geometry)
  private readonly meshBuilder = new MeshBuilder()
  private readonly ribbonBuilder = new RibbonBuilder()
  private readonly treeBuilder = new TreeBuilder()
  private readonly splatBuilder = new SplatBuilder()
  private gs: GrayScott | null = null
  private phy: Physarum | null = null
  private tree: SpaceTreeData | null = null
  private splats: Float32Array | null = null

  // Timing / lifecycle
  private rafId = 0
  private disposed = false
  private suspended = false
  private lastTs = 0
  private liveTime = 0
  private frames = 0
  private lastNowSec = 0

  // Sizing / adaptive quality
  private cssW = 1280
  private cssH = 260
  private dpr = 1
  private renderW = 1280
  private renderH = 260
  private qualityIndex = Q_AUTO_START
  private autoQualityIndex = Q_AUTO_START
  private lastQualityMode = ''
  private qualityDirty = true
  private emaFrameMs = 16.7
  private emitTimer = 0
  private slowStreak = 0
  private fastFrames = 0
  private compiledThisFrame = false
  private autoFrameSkip = 0

  // Pointer state (normalised, y top-down like Amazing VR pointer)
  private ptrX = 0.5
  private ptrY = 0.5
  private ptrDown = false
  private ptrDx = 0
  private ptrDy = 0

  // Palette transition
  private palToIdx = -1
  private palT = 1
  private readonly palFrom = new Float32Array(15)
  private readonly palTo = new Float32Array(15)
  private readonly palCurrent = new Float32Array(15)

  // GL resources (created in initGL, deleted in disposeGL)
  private programs = new Map<string, GLProgram | null>()
  private triedPrograms = new Set<string>()
  private targets: TargetSet | null = null
  private fullscreenVAO: WebGLVertexArrayObject | null = null
  private quadVAO: WebGLVertexArrayObject | null = null
  private petalVAO: WebGLVertexArrayObject | null = null
  private splatVAO: WebGLVertexArrayObject | null = null
  private ribbonVAO: WebGLVertexArrayObject | null = null
  private treeBranchVAO: WebGLVertexArrayObject | null = null
  private treeBlossomVAO: WebGLVertexArrayObject | null = null
  private quadBuffer: WebGLBuffer | null = null
  private petalBuffer: WebGLBuffer | null = null
  private splatBuffer: WebGLBuffer | null = null
  private ribbonBuffer: WebGLBuffer | null = null
  private treeBranchBuffer: WebGLBuffer | null = null
  private treeBlossomBuffer: WebGLBuffer | null = null
  private dummyTex: WebGLTexture | null = null
  private rdTex: WebGLTexture | null = null
  private trailTex: WebGLTexture | null = null
  private patternTex: Array<WebGLTexture | null> = [null, null, null]
  private patternBuilt: boolean[] = [false, false, false]
  private historyRead = 0
  private historyHasContent = false
  private historyValid = false
  private readonly historyTargets: RenderTarget[] = []

  readonly stats = {
    fps: 0,
    frameMs: 0,
    programs: 0,
    resources: { programs: 0, buffers: 0, textures: 0, framebuffers: 0, vaos: 0 },
  }

  private readonly boundFrame = (ts: number): void => this.frame(ts)
  private readonly boundVisibility = (): void => {
    if (typeof document !== 'undefined' && document.hidden) this.suspend()
    else this.resume()
  }
  private readonly boundPointerDown = (ev: PointerEvent): void => {
    this.updatePointer(ev)
    this.ptrDown = true
    this.ptrDx = 0
    this.ptrDy = 0
    try {
      this.canvas.setPointerCapture?.(ev.pointerId)
    } catch {
      /* ignore */
    }
  }
  private readonly boundPointerMove = (ev: PointerEvent): void => {
    const prevX = this.ptrX
    const prevY = this.ptrY
    this.updatePointer(ev)
    if (this.ptrDown) {
      this.ptrDx = this.ptrX - prevX
      this.ptrDy = this.ptrY - prevY
    } else {
      this.ptrDx = 0
      this.ptrDy = 0
    }
  }
  private readonly boundPointerUp = (ev: PointerEvent): void => {
    this.ptrDown = false
    this.ptrDx = 0
    this.ptrDy = 0
    try {
      this.canvas.releasePointerCapture?.(ev.pointerId)
    } catch {
      /* ignore */
    }
  }
  private readonly boundContextLost = (ev: Event): void => {
    ev.preventDefault()
    this.contextLost = true
    this.suspended = true
    if (this.rafId) cancelAnimationFrame(this.rafId)
    this.rafId = 0
  }
  private readonly boundContextRestored = (): void => {
    this.contextLost = false
    this.initGL()
    this.suspended = false
    this.lastTs = 0
    if (!this.disposed && !this.rafId) this.rafId = requestAnimationFrame(this.boundFrame)
  }

  constructor(options: VisualEngineOptions) {
    this.canvas = options.canvas
    this.capture = options.capture
    this.onStats = options.onStats ?? null
    if (typeof ResizeObserver !== 'undefined') {
      // Size is also fed by the Vue component; the observer keeps standalone usage working.
    }
    const initialW = this.canvas.clientWidth || 1280
    const initialH = this.canvas.clientHeight || 260
    this.setSize(initialW, initialH, typeof window !== 'undefined' ? Math.min(window.devicePixelRatio || 1, 1.5) : 1)
    this.initGL()
    this.canvas.addEventListener('pointerdown', this.boundPointerDown)
    this.canvas.addEventListener('pointermove', this.boundPointerMove)
    this.canvas.addEventListener('pointerup', this.boundPointerUp)
    this.canvas.addEventListener('pointercancel', this.boundPointerUp)
    this.canvas.addEventListener('webglcontextlost', this.boundContextLost as EventListener)
    this.canvas.addEventListener('webglcontextrestored', this.boundContextRestored as EventListener)
    if (typeof document !== 'undefined') document.addEventListener('visibilitychange', this.boundVisibility)
  }

  /* ================================================================ lifecycle */

  get isSupported(): boolean {
    return this.supported
  }

  get isSuspended(): boolean {
    return this.suspended
  }

  get isDisposed(): boolean {
    return this.disposed
  }

  /** Update CSS size / DPR (called by ResizeObserver in the Vue panel). */
  setSize(cssW: number, cssH: number, dpr = this.dpr): void {
    const w = Math.max(120, Math.round(cssW))
    const h = Math.max(72, Math.round(cssH))
    const d = Math.max(0.5, Math.min(2, dpr || 1))
    if (w === this.cssW && h === this.cssH && d === this.dpr) return
    this.cssW = w
    this.cssH = h
    this.dpr = d
    this.qualityDirty = true
  }

  start(): void {
    if (this.disposed || !this.supported) return
    if (this.suspended) this.suspended = false
    this.lastTs = 0
    if (!this.rafId) this.rafId = requestAnimationFrame(this.boundFrame)
  }

  /** Pause rendering (tab hidden / manual suspension). GPU resources are kept. */
  suspend(): void {
    if (this.suspended) return
    this.suspended = true
    if (this.rafId) cancelAnimationFrame(this.rafId)
    this.rafId = 0
    if (this.onStats) this.onStats(this.getStats())
  }

  /** Resume rendering after a suspension (dt is reset so time does not jump). */
  resume(): void {
    if (this.disposed || this.suspended === false) return
    this.suspended = false
    this.lastTs = 0
    if (this.onStats) this.onStats(this.getStats())
    if (this.supported && !this.disposed && !this.rafId) this.rafId = requestAnimationFrame(this.boundFrame)
  }

  dispose(): void {
    if (this.disposed) return
    this.disposed = true
    this.suspended = true
    if (this.rafId) cancelAnimationFrame(this.rafId)
    this.rafId = 0
    this.canvas.removeEventListener('pointerdown', this.boundPointerDown)
    this.canvas.removeEventListener('pointermove', this.boundPointerMove)
    this.canvas.removeEventListener('pointerup', this.boundPointerUp)
    this.canvas.removeEventListener('pointercancel', this.boundPointerUp)
    this.canvas.removeEventListener('webglcontextlost', this.boundContextLost as EventListener)
    this.canvas.removeEventListener('webglcontextrestored', this.boundContextRestored as EventListener)
    if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', this.boundVisibility)
    this.disposeGL()
    try {
      const lose = this.gl?.getExtension('WEBGL_lose_context')
      lose?.loseContext()
    } catch {
      /* ignore */
    }
    this.gl = null
    this.supported = false
  }

  /** Debug/test hook: force a quality level (auto behaviour resumes when set back to 'auto'). */
  debugForceQuality(mode: VisualSettings['quality']): void {
    this.lastQualityMode = mode
    this.qualityDirty = true
  }

  getParams(): VisualParams {
    return this.renderParams
  }

  getReplayStats() {
    return this.replay.stats
  }

  /**
   * Debug/test hook: perform one synchronous capture → map → replay → render → readPixels pass
   * and return basic frame statistics (mean luminance, non-black fraction, pixel hash).
   * Not used by the rAF loop; allocates one readback buffer per call.
   */
  debugRenderNow(): { width: number; height: number; mean: number; nonBlack: number; hash: number; frames: number } {
    const gl = this.gl
    if (!gl || !this.supported || this.contextLost) {
      return { width: 0, height: 0, mean: 0, nonBlack: 0, hash: 0, frames: this.frames }
    }
    const dt = 1 / 60
    this.capture(performance.now() / 1000, this.input)
    this.input.pointer.x = this.ptrX
    this.input.pointer.y = this.ptrY
    this.input.pointer.down = this.ptrDown
    this.input.pointer.dx = this.ptrDx
    this.input.pointer.dy = this.ptrDy
    this.mapper.update(this.input, dt, this.liveParams)
    this.liveTime += dt * this.liveParams.timeScale
    this.liveParams.simTime = this.liveTime
    const signature = replaySignature(this.input.settings)
    this.resolver.resolve(this.input, this.liveParams, this.mapper.debug.deckWeights, signature, this.target)
    this.replay.update(this.target, this.liveParams, performance.now() / 1000, dt, this.renderParams)
    const p = this.renderParams
    this.ensureRenderSize()
    this.updatePalette(p.palette, dt)
    const aspect = this.renderW / Math.max(1, this.renderH)
    this.stepSimulations(p, dt)
    this.render(gl, p, aspect, dt)
    const w = this.renderW
    const h = this.renderH
    const buf = new Uint8Array(w * h * 4)
    gl.bindFramebuffer(gl.FRAMEBUFFER, null)
    gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, buf)
    let sum = 0
    let nonBlack = 0
    let hash = 2166136261
    let n = 0
    for (let i = 0; i < buf.length; i += 28) {
      const r = buf[i]
      const g = buf[i + 1]
      const b = buf[i + 2]
      const l = (r + g + b) / 765
      sum += l
      if (l > 0.02) nonBlack++
      hash ^= r | (g << 8) | (b << 16)
      hash = Math.imul(hash, 16777619)
      n++
    }
    return { width: w, height: h, mean: n > 0 ? sum / n : 0, nonBlack: n > 0 ? nonBlack / n : 0, hash: hash >>> 0, frames: this.frames }
  }

  getStats(): VisualEngineStats {
    return {
      webgl2: this.supported,
      contextLost: this.contextLost,
      suspended: this.suspended,
      disposed: this.disposed,
      renderWidth: this.renderW,
      renderHeight: this.renderH,
      qualityScale: QUALITY_LEVELS[this.qualityIndex],
      qualityMode: this.lastQualityMode,
      fps: this.stats.fps,
      frameMs: this.stats.frameMs,
      frames: this.frames,
      effect: this.renderParams.effect,
      replayMode: this.replay.stats.mode,
      replayKind: this.replay.stats.kind,
      replayKey: this.replay.stats.key,
      replaySamples: this.replay.stats.sampleCount,
      replayFade: this.replay.stats.fade,
      programs: this.programs.size,
      resources: { ...this.stats.resources },
      memoryBytes: this.replay.getMemoryBytes(),
      simSteps: { grayScott: this.gs?.steps ?? 0, physarum: this.phy?.steps ?? 0 },
      hdr: this.useHdr,
    }
  }

  /* ================================================================ GL init / cleanup */

  private initGL(): void {
    const gl = this.canvas.getContext('webgl2', {
      alpha: false,
      antialias: false,
      depth: false,
      stencil: false,
      premultipliedAlpha: false,
      preserveDrawingBuffer: false,
      powerPreference: 'high-performance',
    })
    this.gl = gl
    if (!gl) {
      this.supported = false
      return
    }
    this.supported = true
    this.detectHdr()
    gl.disable(gl.DEPTH_TEST)
    gl.disable(gl.CULL_FACE)
    gl.disable(gl.BLEND)
    this.createSimTextures()
    this.createOverlayBuffers()
    this.patternTex = [null, null, null]
    this.patternBuilt = [false, false, false]
    this.programs.clear()
    this.triedPrograms.clear()
    this.historyHasContent = false
    this.historyValid = false
    this.qualityDirty = true
    this.createTargets()
  }

  private detectHdr(): void {
    const gl = this.gl
    this.useHdr = false
    if (!gl) return
    const ext = gl.getExtension('EXT_color_buffer_float') || gl.getExtension('EXT_color_buffer_half_float')
    if (!ext) return
    const tex = gl.createTexture()
    const fbo = gl.createFramebuffer()
    if (!tex || !fbo) return
    gl.bindTexture(gl.TEXTURE_2D, tex)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, 4, 4, 0, gl.RGBA, gl.HALF_FLOAT, null)
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo)
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0)
    this.useHdr = gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE
    gl.bindFramebuffer(gl.FRAMEBUFFER, null)
    gl.deleteFramebuffer(fbo)
    gl.deleteTexture(tex)
  }

  private disposeGL(): void {
    const gl = this.gl
    if (!gl) return
    this.deleteTargets()
    for (const p of this.programs.values()) if (p) gl.deleteProgram(p.program)
    this.programs.clear()
    this.triedPrograms.clear()
    const buffers = [this.quadBuffer, this.petalBuffer, this.splatBuffer, this.ribbonBuffer, this.treeBranchBuffer, this.treeBlossomBuffer]
    for (const b of buffers) if (b) gl.deleteBuffer(b)
    this.quadBuffer = this.petalBuffer = this.splatBuffer = this.ribbonBuffer = this.treeBranchBuffer = this.treeBlossomBuffer = null
    const vaos = [this.fullscreenVAO, this.quadVAO, this.petalVAO, this.splatVAO, this.ribbonVAO, this.treeBranchVAO, this.treeBlossomVAO]
    for (const v of vaos) if (v) gl.deleteVertexArray(v)
    this.fullscreenVAO = this.quadVAO = this.petalVAO = this.splatVAO = this.ribbonVAO = this.treeBranchVAO = this.treeBlossomVAO = null
    const textures = [this.dummyTex, this.rdTex, this.trailTex, ...this.patternTex]
    for (const t of textures) if (t) gl.deleteTexture(t)
    this.dummyTex = null
    this.rdTex = null
    this.trailTex = null
    this.patternTex = [null, null, null]
    this.patternBuilt = [false, false, false]
    this.historyTargets.length = 0
    this.stats.programs = 0
    this.stats.resources = { programs: 0, buffers: 0, textures: 0, framebuffers: 0, vaos: 0 }
  }

  private createSimTextures(): void {
    const gl = this.gl
    if (!gl) return
    const mk = (w: number, h: number, repeat: boolean, data: Uint8Array | null): WebGLTexture | null => {
      const t = gl.createTexture()
      if (!t) return null
      gl.bindTexture(gl.TEXTURE_2D, t)
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR)
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
      const wrap = repeat ? gl.REPEAT : gl.CLAMP_TO_EDGE
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, wrap)
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, wrap)
      gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1)
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, data)
      return t
    }
    this.dummyTex = mk(1, 1, true, new Uint8Array([0, 0, 0, 255]))
    this.rdTex = mk(GrayScott.kW, GrayScott.kH, false, null)
    this.trailTex = mk(Physarum.kW, Physarum.kH, true, null)
    this.stats.resources.textures += 3
  }

  private createOverlayBuffers(): void {
    const gl = this.gl
    if (!gl) return
    // Unit quad corners (-1..1) reused by petal, splat and sprite pipelines.
    const corners = new Float32Array([-1, -1, 1, -1, -1, 1, -1, 1, 1, -1, 1, 1])
    this.quadBuffer = gl.createBuffer()
    gl.bindBuffer(gl.ARRAY_BUFFER, this.quadBuffer)
    gl.bufferData(gl.ARRAY_BUFFER, corners, gl.STATIC_DRAW)

    this.fullscreenVAO = gl.createVertexArray()

    // Sprites: only the unit quad.
    this.quadVAO = gl.createVertexArray()
    gl.bindVertexArray(this.quadVAO)
    gl.bindBuffer(gl.ARRAY_BUFFER, this.quadBuffer)
    gl.enableVertexAttribArray(0)
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0)
    gl.bindVertexArray(null)

    // Petals: quad + per-instance 12 floats.
    this.petalBuffer = gl.createBuffer()
    gl.bindBuffer(gl.ARRAY_BUFFER, this.petalBuffer)
    gl.bufferData(gl.ARRAY_BUFFER, MESH_MAX * 12 * 4, gl.DYNAMIC_DRAW)
    this.petalVAO = gl.createVertexArray()
    gl.bindVertexArray(this.petalVAO)
    gl.bindBuffer(gl.ARRAY_BUFFER, this.quadBuffer)
    gl.enableVertexAttribArray(0)
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0)
    gl.bindBuffer(gl.ARRAY_BUFFER, this.petalBuffer)
    const pstride = 12 * 4
    gl.enableVertexAttribArray(1)
    gl.vertexAttribPointer(1, 4, gl.FLOAT, false, pstride, 0)
    gl.vertexAttribDivisor(1, 1)
    gl.enableVertexAttribArray(2)
    gl.vertexAttribPointer(2, 4, gl.FLOAT, false, pstride, 16)
    gl.vertexAttribDivisor(2, 1)
    gl.enableVertexAttribArray(3)
    gl.vertexAttribPointer(3, 4, gl.FLOAT, false, pstride, 32)
    gl.vertexAttribDivisor(3, 1)
    gl.bindVertexArray(null)

    // Splats: quad + per-instance 10 floats (aPosOp, aAxes, aMisc).
    this.splatBuffer = gl.createBuffer()
    gl.bindBuffer(gl.ARRAY_BUFFER, this.splatBuffer)
    gl.bufferData(gl.ARRAY_BUFFER, SPLAT_MAX_COUNT * 10 * 4, gl.DYNAMIC_DRAW)
    this.splatVAO = gl.createVertexArray()
    gl.bindVertexArray(this.splatVAO)
    gl.bindBuffer(gl.ARRAY_BUFFER, this.quadBuffer)
    gl.enableVertexAttribArray(0)
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0)
    gl.bindBuffer(gl.ARRAY_BUFFER, this.splatBuffer)
    const sstride = 10 * 4
    gl.enableVertexAttribArray(1)
    gl.vertexAttribPointer(1, 4, gl.FLOAT, false, sstride, 0)
    gl.vertexAttribDivisor(1, 1)
    gl.enableVertexAttribArray(2)
    gl.vertexAttribPointer(2, 4, gl.FLOAT, false, sstride, 16)
    gl.vertexAttribDivisor(2, 1)
    gl.enableVertexAttribArray(3)
    gl.vertexAttribPointer(3, 2, gl.FLOAT, false, sstride, 32)
    gl.vertexAttribDivisor(3, 1)
    gl.bindVertexArray(null)

    // Ribbons: dynamic pos2 + uv2 vertices.
    this.ribbonBuffer = gl.createBuffer()
    gl.bindBuffer(gl.ARRAY_BUFFER, this.ribbonBuffer)
    gl.bufferData(gl.ARRAY_BUFFER, RIBBON_TOTAL_FLOATS * 4, gl.DYNAMIC_DRAW)
    this.ribbonVAO = gl.createVertexArray()
    gl.bindVertexArray(this.ribbonVAO)
    gl.bindBuffer(gl.ARRAY_BUFFER, this.ribbonBuffer)
    gl.enableVertexAttribArray(0)
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 16, 0)
    gl.enableVertexAttribArray(1)
    gl.vertexAttribPointer(1, 2, gl.FLOAT, false, 16, 8)
    gl.bindVertexArray(null)

    // Space-tree branches & blossoms (pos2, color4, uv2).
    const mkTreeVAO = (): { buf: WebGLBuffer | null; vao: WebGLVertexArrayObject | null } => {
      const buf = gl.createBuffer()
      gl.bindBuffer(gl.ARRAY_BUFFER, buf)
      gl.bufferData(gl.ARRAY_BUFFER, 32 * 4 * 1024, gl.DYNAMIC_DRAW)
      const vao = gl.createVertexArray()
      gl.bindVertexArray(vao)
      gl.bindBuffer(gl.ARRAY_BUFFER, buf)
      gl.enableVertexAttribArray(0)
      gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 32, 0)
      gl.enableVertexAttribArray(1)
      gl.vertexAttribPointer(1, 4, gl.FLOAT, false, 32, 8)
      gl.enableVertexAttribArray(2)
      gl.vertexAttribPointer(2, 2, gl.FLOAT, false, 32, 24)
      gl.bindVertexArray(null)
      return { buf, vao }
    }
    const tb = mkTreeVAO()
    this.treeBranchBuffer = tb.buf
    this.treeBranchVAO = tb.vao
    const bl = mkTreeVAO()
    this.treeBlossomBuffer = bl.buf
    this.treeBlossomVAO = bl.vao
    this.stats.resources.buffers += 6
    this.stats.resources.vaos += 7
  }

  private createTarget(w: number, h: number): RenderTarget {
    const gl = this.gl!
    const tex = gl.createTexture()!
    gl.bindTexture(gl.TEXTURE_2D, tex)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
    if (this.useHdr) gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, w, h, 0, gl.RGBA, gl.HALF_FLOAT, null)
    else gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null)
    const fbo = gl.createFramebuffer()!
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo)
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0)
    gl.bindFramebuffer(gl.FRAMEBUFFER, null)
    this.stats.resources.textures++
    this.stats.resources.framebuffers++
    return { fbo, tex, w, h }
  }

  private deleteTarget(t: RenderTarget | null): void {
    if (!t || !this.gl) return
    this.gl.deleteFramebuffer(t.fbo)
    this.gl.deleteTexture(t.tex)
    this.stats.resources.framebuffers = Math.max(0, this.stats.resources.framebuffers - 1)
    this.stats.resources.textures = Math.max(0, this.stats.resources.textures - 1)
  }

  private deleteTargets(): void {
    const t = this.targets
    if (t) {
      for (const k of Object.keys(t) as Array<keyof TargetSet>) this.deleteTarget(t[k])
    }
    this.targets = null
    this.historyTargets.length = 0
  }

  private createTargets(): void {
    const gl = this.gl
    if (!gl) return
    this.deleteTargets()
    const w = this.renderW
    const h = this.renderH
    const qw = Math.max(16, w >> 2)
    const qh = Math.max(12, h >> 2)
    const ww = Math.max(8, w >> 4)
    const wh = Math.max(8, h >> 4)
    const hw = Math.max(64, w >> 1)
    const hh = Math.max(32, h >> 1)
    // Fall back to RGBA8 if HDR targets are incomplete on this implementation.
    let targets: TargetSet
    for (let attempt = 0; attempt < 2; attempt++) {
      targets = {
        scene: this.createTarget(w, h),
        blurTmp: this.createTarget(qw, qh),
        blurScene: this.createTarget(qw, qh),
        bloomQ0: this.createTarget(qw, qh),
        bloomQ1: this.createTarget(qw, qh),
        bloomHalf: this.createTarget(qw, qh),
        bloomWideTmp: this.createTarget(ww, wh),
        bloomWideTmp2: this.createTarget(ww, wh),
        bloomWide: this.createTarget(ww, wh),
        historyA: this.createTarget(hw, hh),
        historyB: this.createTarget(hw, hh),
      }
      gl.bindFramebuffer(gl.FRAMEBUFFER, targets.scene.fbo)
      const ok = gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE
      gl.bindFramebuffer(gl.FRAMEBUFFER, null)
      if (ok) {
        this.targets = targets
        break
      }
      gl.bindFramebuffer(gl.FRAMEBUFFER, null)
      for (const k of Object.keys(targets) as Array<keyof TargetSet>) this.deleteTarget(targets[k])
      if (this.useHdr) this.useHdr = false
      else {
        this.targets = null
        return
      }
    }
    this.historyTargets.length = 0
    if (this.targets) {
      this.historyTargets.push(this.targets.historyA, this.targets.historyB)
    }
    this.historyRead = 0
    this.historyHasContent = false
    this.historyValid = false
  }

  private ensureRenderSize(): void {
    if (!this.qualityDirty && this.targets) return
    this.qualityDirty = false
    const mode = this.input.settings.quality
    this.lastQualityMode = mode
    let qi: number
    if (mode === 'high') qi = Q_HIGH
    else if (mode === 'medium') qi = Q_MED
    else if (mode === 'low') qi = Q_LOW
    else qi = this.autoQualityIndex
    this.qualityIndex = Math.max(0, Math.min(QUALITY_LEVELS.length - 1, qi))
    const scale = QUALITY_LEVELS[this.qualityIndex]
    const baseW = this.cssW * this.dpr
    const baseH = this.cssH * this.dpr
    let w = Math.max(64, Math.round(baseW * scale))
    let h = Math.max(36, Math.round(baseH * scale))
    const cap = Math.min(1, MAX_RENDER_W / w, MAX_RENDER_H / h)
    w = Math.max(64, Math.round(w * cap))
    h = Math.max(36, Math.round(h * cap))
    if (!this.targets || this.renderW !== w || this.renderH !== h || this.canvas.width !== w || this.canvas.height !== h) {
      this.renderW = w
      this.renderH = h
      this.canvas.width = w
      this.canvas.height = h
      this.createTargets()
    }
  }

  /* ================================================================ shader helpers */

  private getProgram(key: string, vertSrc: string, fragSrc: string, samplerUnits?: Record<string, number>): GLProgram | null {
    if (this.programs.has(key)) return this.programs.get(key) ?? null
    if (this.triedPrograms.has(key)) return null
    this.triedPrograms.add(key)
    const gl = this.gl
    if (!gl) return null
    this.compiledThisFrame = true
    const compile = (type: number, src: string): WebGLShader | null => {
      const sh = gl.createShader(type)
      if (!sh) return null
      gl.shaderSource(sh, src)
      gl.compileShader(sh)
      if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
        const log = gl.getShaderInfoLog(sh) || 'unknown shader compile error'
        console.warn(`[visual] shader compile failed (${key}): ${log.slice(0, 400)}`)
        gl.deleteShader(sh)
        return null
      }
      return sh
    }
    const vs = compile(gl.VERTEX_SHADER, vertSrc)
    const fs = compile(gl.FRAGMENT_SHADER, fragSrc)
    if (!vs || !fs) {
      if (vs) gl.deleteShader(vs)
      if (fs) gl.deleteShader(fs)
      this.programs.set(key, null)
      return null
    }
    const prog = gl.createProgram()
    if (!prog) return null
    gl.attachShader(prog, vs)
    gl.attachShader(prog, fs)
    gl.linkProgram(prog)
    gl.deleteShader(vs)
    gl.deleteShader(fs)
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
      console.warn(`[visual] program link failed (${key}): ${(gl.getProgramInfoLog(prog) || '').slice(0, 400)}`)
      gl.deleteProgram(prog)
      this.programs.set(key, null)
      return null
    }
    const pi = new GLProgram(gl, prog, key)
    if (samplerUnits) {
      gl.useProgram(prog)
      for (const [name, unit] of Object.entries(samplerUnits)) gl.uniform1i(gl.getUniformLocation(prog, name), unit)
    }
    this.stats.programs = this.programs.size + 1
    this.programs.set(key, pi)
    return pi
  }

  private getStageProgram(effect: number): GLProgram | null {
    return this.getProgram(`stage:${effect}`, FULLSCREEN_VERT, buildStageShader(effect), { uTex0: TEX_UNIT.sim0, uTex1: TEX_UNIT.sim1 })
  }

  private bindTex(unit: number, tex: WebGLTexture | null): void {
    const gl = this.gl
    if (!gl) return
    gl.activeTexture(gl.TEXTURE0 + unit)
    gl.bindTexture(gl.TEXTURE_2D, tex ?? this.dummyTex)
  }

  private setCommon(pr: GLProgram, p: VisualParams, aspect: number, palette: Float32Array): void {
    pr.f('uAspect', aspect)
    pr.f('uTime', p.simTime)
    const gl = this.gl!
    const palLoc = pr.loc('uPalette[0]')
    if (palLoc) gl.uniform3fv(palLoc, palette)
    pr.v4('uSignals', p.signals)
    pr.v4('uSignals2', p.signals2)
    pr.v4('uEnergies', p.energies)
    pr.f('uFxBeat', p.beatPulse)
    pr.f4('uAudio', p.audioBass, p.audioMid, p.audioHigh, p.audioLevel)
    pr.f2('uAudio2', p.audioBeat, p.audioActive)
    pr.f4('uAxes', p.axes.detailGain, p.axes.structureGain, p.axes.massGain, p.intensity)
    pr.f4('uPointer', this.ptrX, this.ptrY, this.ptrDx, this.ptrDy)
    pr.f4('uMotion', 0, 0, p.energies[2], this.ptrDown ? 1 : 0)
  }

  private useBlend(mode: 'none' | 'add' | 'premul'): void {
    const gl = this.gl!
    if (mode === 'none') {
      gl.disable(gl.BLEND)
      return
    }
    gl.enable(gl.BLEND)
    gl.blendEquation(gl.FUNC_ADD)
    if (mode === 'add') gl.blendFunc(gl.ONE, gl.ONE)
    else gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA)
  }

  private drawFullscreen(pr: GLProgram, target: RenderTarget | null, w = this.renderW, h = this.renderH): void {
    const gl = this.gl!
    if (target) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, target.fbo)
      gl.viewport(0, 0, target.w, target.h)
    } else {
      gl.bindFramebuffer(gl.FRAMEBUFFER, null)
      gl.viewport(0, 0, w, h)
    }
    gl.useProgram(pr.program)
    gl.bindVertexArray(this.fullscreenVAO)
    gl.drawArrays(gl.TRIANGLES, 0, 3)
    gl.bindVertexArray(null)
  }

  /* ================================================================ frame loop */

  private updatePointer(ev: PointerEvent): void {
    const rect = this.canvas.getBoundingClientRect()
    if (rect.width <= 0 || rect.height <= 0) return
    const x = Math.max(0, Math.min(1, (ev.clientX - rect.left) / rect.width))
    const y = Math.max(0, Math.min(1, (ev.clientY - rect.top) / rect.height))
    this.ptrX = x
    this.ptrY = y
  }

  private frame(ts: number): void {
    if (this.disposed) return
    if (this.suspended) {
      this.rafId = 0
      return
    }
    this.rafId = requestAnimationFrame(this.boundFrame)
    const gl = this.gl
    if (!gl || !this.supported || this.contextLost) return
    const nowSec = ts / 1000
    let dt = this.lastTs > 0 ? (ts - this.lastTs) / 1000 : 1 / 60
    const rawMs = dt * 1000
    this.lastTs = ts
    if (!Number.isFinite(dt) || dt <= 0) dt = 1 / 60
    dt = Math.min(0.1, dt)
    this.lastNowSec = nowSec
    this.compiledThisFrame = false
    // Auto mode under sustained slow frames (software WebGL): at the lowest quality level also
    // halve the visual frame cadence so the audio thread / main-thread UI keep priority.
    if (this.lastQualityMode === 'auto' && this.qualityIndex === 0 && this.autoQualityIndex === 0 && this.emaFrameMs > 22 && !this.compiledThisFrame) {
      this.autoFrameSkip = (this.autoFrameSkip + 1) % 2
      if (this.autoFrameSkip === 1) return
    } else {
      this.autoFrameSkip = 0
    }

    // 1. Read-only snapshot of real MATA state
    this.capture(nowSec, this.input)
    this.input.nowSec = nowSec
    this.input.pointer.x = this.ptrX
    this.input.pointer.y = this.ptrY
    this.input.pointer.down = this.ptrDown
    this.input.pointer.dx = this.ptrDx
    this.input.pointer.dy = this.ptrDy

    // 2. Map to visual parameters & advance the live visual clock
    this.mapper.update(this.input, dt, this.liveParams)
    this.liveTime += dt * this.liveParams.timeScale
    this.liveParams.simTime = this.liveTime

    // 3. Replay resolution (deck loop / slip roll / FX roll / pad roll)
    const signature = replaySignature(this.input.settings)
    this.resolver.resolve(this.input, this.liveParams, this.mapper.debug.deckWeights, signature, this.target)
    this.replay.update(this.target, this.liveParams, nowSec, dt, this.renderParams)
    const p = this.renderParams

    // 4. Quality / size / palette
    this.updateQuality(rawMs)
    this.ensureRenderSize()
    this.updatePalette(p.palette, dt)
    const aspect = this.renderW / Math.max(1, this.renderH)

    // 5. Simulations (bounded CPU work, only for effects that need them)
    this.stepSimulations(p, dt)

    // 6. Draw
    try {
      this.render(gl, p, aspect, dt)
    } catch (err) {
      if (!this.warnedRenderError) {
        this.warnedRenderError = true
        console.warn('[visual] render error', err)
      }
    }
    this.frames++
    this.emitTimer += Math.min(1000, rawMs)
    if (this.emitTimer >= 250) {
      this.emitTimer = 0
      if (this.onStats) this.onStats(this.getStats())
    }
  }
  private warnedRenderError = false

  private updateQuality(rawMs: number): void {
    const mode = this.input.settings.quality
    const validMs = rawMs > 0 && rawMs < 400 ? rawMs : this.emaFrameMs
    this.emaFrameMs += (validMs - this.emaFrameMs) * 0.2
    this.stats.frameMs = Math.round(this.emaFrameMs * 10) / 10
    this.stats.fps = Math.round(1000 / Math.max(1, this.emaFrameMs))
    if (mode !== this.lastQualityMode) {
      this.lastQualityMode = mode
      if (mode === 'auto') this.autoQualityIndex = Q_AUTO_START
      this.qualityDirty = true
      this.slowStreak = 0
      this.fastFrames = 0
      this.autoFrameSkip = 0
      return
    }
    if (mode !== 'auto') return
    if (this.compiledThisFrame) return
    // Adaptive quality on raw frame interval (ignores compile hitches / tab pauses).
    if (rawMs > 250) {
      this.fastFrames = 0
      return
    }
    if (rawMs > 70) {
      const next = Math.max(0, this.autoQualityIndex - 2)
      this.slowStreak = 0
      this.fastFrames = 0
      if (next !== this.autoQualityIndex) {
        this.autoQualityIndex = next
        this.qualityDirty = true
      }
    } else if (rawMs > 22) {
      this.slowStreak++
      this.fastFrames = 0
      if (this.slowStreak >= 2) {
        this.slowStreak = 0
        const next = Math.max(0, this.autoQualityIndex - 1)
        if (next !== this.autoQualityIndex) {
          this.autoQualityIndex = next
          this.qualityDirty = true
        }
      }
    } else if (rawMs < 18.5) {
      this.slowStreak = 0
      this.fastFrames++
      if (this.fastFrames >= 60) {
        this.fastFrames = 0
        const next = Math.min(QUALITY_LEVELS.length - 1, this.autoQualityIndex + 1)
        if (next !== this.autoQualityIndex) {
          this.autoQualityIndex = next
          this.qualityDirty = true
        }
      }
    } else {
      this.slowStreak = 0
      this.fastFrames = 0
    }
  }

  private updatePalette(target: number, dt: number): void {
    const idx = paletteIndex(target)
    if (this.palToIdx !== idx) {
      if (this.palToIdx < 0) {
        paletteToUniform(idx, this.palTo, 0)
        this.palFrom.set(this.palTo)
        this.palT = 1
      } else {
        this.palFrom.set(this.palCurrent)
        paletteToUniform(idx, this.palTo, 0)
        this.palT = 0
      }
      this.palToIdx = idx
    }
    if (this.palT < 1) this.palT = Math.min(1, this.palT + dt / 0.75)
    const k = this.palT * this.palT * (3 - 2 * this.palT)
    const a = this.palFrom
    const b = this.palTo
    const c = this.palCurrent
    for (let i = 0; i < 15; i++) c[i] = a[i] + (b[i] - a[i]) * k
  }

  /* ================================================================ simulations & lazy assets */

  private uploadSimTexture(tex: WebGLTexture | null, w: number, h: number, data: Uint8Array): void {
    const gl = this.gl
    if (!gl || !tex) return
    gl.activeTexture(gl.TEXTURE0 + TEX_UNIT.sim0)
    gl.bindTexture(gl.TEXTURE_2D, tex)
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1)
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, data)
  }

  private stepSimulations(p: VisualParams, dt: number): void {
    const effect = Math.round(p.effect)
    if (effect === 8 || effect === 16) {
      if (!this.gs) {
        const prewarm = this.qualityIndex <= 1 && this.input.settings.quality === 'low' ? 350 : 1600
        this.gs = new GrayScott(1, prewarm)
        this.uploadSimTexture(this.rdTex, GrayScott.kW, GrayScott.kH, this.gs.pixels)
      }
      const sub = Math.max(0, Math.min(5, Math.round(2.5 * Math.min(2, Math.max(0, p.timeScale)))))
      if (sub > 0) {
        const aB = audioCurve(p.audioBass)
        const aH = audioCurve(p.audioHigh)
        const T = p.simTime
        const feed = 0.0545 + 0.005 * Math.sin(T * 0.13) + 0.005 * (p.signals[2] - 0.5) + 0.004 * (p.energies[2] - 0.3) + 0.006 * aB - 0.002 * aH
        const kill = 0.062 + 0.0012 * Math.sin(T * 0.17) + 0.0008 * (p.signals[3] - 0.5) + 0.0025 * aH - 0.002 * aB
        this.gs.step(sub, feed, kill)
        this.uploadSimTexture(this.rdTex, GrayScott.kW, GrayScott.kH, this.gs.pixels)
      }
    }
    if (effect === 11 || effect === 16) {
      if (!this.phy) {
        this.phy = new Physarum(0x9e3779b9)
        // Warm-up: 6 extra substeps so the trail network is visible immediately.
        this.phy.step(6, 1.0)
        this.uploadSimTexture(this.trailTex, Physarum.kW, Physarum.kH, this.phy.pixels)
      }
      const lowQ = this.qualityIndex <= 1
      const skip = lowQ && (this.frames & 1) === 1
      if (!skip) {
        const before = this.phy.steps
        this.phy.step(lowQ ? 1 : 2, Math.max(0, Math.min(2, p.timeScale)))
        if (this.phy.steps !== before) {
          this.uploadSimTexture(this.trailTex, Physarum.kW, Physarum.kH, this.phy.pixels)
        }
      }
    }
  }

  private ensurePattern(layer: number): WebGLTexture | null {
    if (this.patternTex[layer]) return this.patternTex[layer]
    const gl = this.gl
    if (!gl) return null
    const data = generatePatternTexture(layer, PATTERN_W, PATTERN_H)
    const t = gl.createTexture()
    if (!t) return null
    gl.bindTexture(gl.TEXTURE_2D, t)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.REPEAT)
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1)
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, PATTERN_W, PATTERN_H, 0, gl.RGBA, gl.UNSIGNED_BYTE, data)
    this.patternTex[layer] = t
    this.patternBuilt[layer] = true
    this.stats.resources.textures++
    return t
  }

  /* ================================================================ render */

  private render(gl: WebGL2RenderingContext, p: VisualParams, aspect: number, dt: number): void {
    const targets = this.targets
    if (!targets) return
    const effect = Math.max(0, Math.min(16, Math.round(p.effect)))

    /* ---------- 1. Stage / backdrop ---------- */
    gl.bindFramebuffer(gl.FRAMEBUFFER, targets.scene.fbo)
    gl.viewport(0, 0, targets.scene.w, targets.scene.h)
    gl.disable(gl.BLEND)
    gl.clearColor(0, 0, 0, 1)
    gl.clear(gl.COLOR_BUFFER_BIT)
    if (effect >= 5) {
      const stage = this.getStageProgram(effect)
      if (stage) {
        const tex0 = effect === 8 || effect === 16 ? this.rdTex : effect === 11 ? this.trailTex : this.dummyTex
        const tex1 = effect === 16 ? this.trailTex : this.dummyTex
        this.bindTex(TEX_UNIT.sim0, tex0)
        this.bindTex(TEX_UNIT.sim1, tex1)
        gl.useProgram(stage.program)
        this.setCommon(stage, p, aspect, this.palCurrent)
        this.drawFullscreen(stage, targets.scene)
      }
    } else {
      const backdrop = this.getProgram('backdrop', FULLSCREEN_VERT, CORE_BACKDROP_FRAG)
      if (backdrop) {
        gl.useProgram(backdrop.program)
        this.setCommon(backdrop, p, aspect, this.palCurrent)
        this.drawFullscreen(backdrop, targets.scene)
      }
    }

    /* ---------- 2. Overlays (additive / premultiplied) ---------- */
    // 2a. Mesh petals / crystals
    if (MESH_EFFECTS.has(effect)) {
      const petal = this.getProgram('petal', PETAL_VERT, PETAL_FRAG, { uTex0: TEX_UNIT.sim0 })
      if (petal) {
        this.meshBuilder.build(effect, p, aspect)
        if (this.meshBuilder.count > 0) {
          gl.bindBuffer(gl.ARRAY_BUFFER, this.petalBuffer)
          gl.bufferSubData(gl.ARRAY_BUFFER, 0, this.meshBuilder.data, 0, this.meshBuilder.count * 12)
          gl.bindFramebuffer(gl.FRAMEBUFFER, targets.scene.fbo)
          gl.viewport(0, 0, targets.scene.w, targets.scene.h)
          gl.useProgram(petal.program)
          this.setCommon(petal, p, aspect, this.palCurrent)
          petal.f('uRdMode', effect === 8 ? 1 : 0)
          this.bindTex(TEX_UNIT.sim0, effect === 8 ? this.rdTex : this.dummyTex)
          this.useBlend('add')
          gl.bindVertexArray(this.petalVAO)
          gl.drawArraysInstanced(gl.TRIANGLES, 0, 6, this.meshBuilder.count)
          gl.bindVertexArray(null)
          this.useBlend('none')
        }
      }
    }

    // 2b. Ribbon pattern-brush layers
    const ribbonMask = RIBBON_LAYER_MASK[effect]
    if (ribbonMask) {
      const ribbon = this.getProgram('ribbon', RIBBON_VERT, RIBBON_FRAG, { uPattern: TEX_UNIT.pattern })
      if (ribbon) {
        this.ribbonBuilder.build(effect, p, aspect)
        gl.bindBuffer(gl.ARRAY_BUFFER, this.ribbonBuffer)
        gl.bufferSubData(gl.ARRAY_BUFFER, 0, this.ribbonBuilder.data)
        gl.bindFramebuffer(gl.FRAMEBUFFER, targets.scene.fbo)
        gl.viewport(0, 0, targets.scene.w, targets.scene.h)
        gl.useProgram(ribbon.program)
        this.setCommon(ribbon, p, aspect, this.palCurrent)
        this.useBlend('add')
        gl.bindVertexArray(this.ribbonVAO)
        for (let layer = 0; layer < 3; layer++) {
          const r = this.ribbonBuilder.ranges[layer]
          if (r.mask <= 0.001 || r.count <= 0) continue
          const ptex = this.ensurePattern(layer)
          gl.bindFramebuffer(gl.FRAMEBUFFER, targets.scene.fbo)
          gl.viewport(0, 0, targets.scene.w, targets.scene.h)
          gl.useProgram(ribbon.program)
          this.bindTex(TEX_UNIT.pattern, ptex)
          ribbon.f('uLayer', layer)
          ribbon.f('uMask', r.mask)
          gl.drawArrays(gl.TRIANGLES, r.offset >> 2, r.count)
        }
        gl.bindVertexArray(null)
        this.useBlend('none')
      }
    }

    // 2c. Gaussian splats (Prism Splat Blossom)
    if (effect === 12) {
      const splat = this.getProgram('splat', SPLAT_VERT, SPLAT_FRAG)
      if (splat) {
        if (!this.splats) this.splats = buildSplatRosette(424242)
        this.splatBuilder.build(this.splats, p, aspect)
        if (this.splatBuilder.count > 0) {
          gl.bindBuffer(gl.ARRAY_BUFFER, this.splatBuffer)
          gl.bufferSubData(gl.ARRAY_BUFFER, 0, this.splatBuilder.data, 0, this.splatBuilder.count * 10)
          gl.bindFramebuffer(gl.FRAMEBUFFER, targets.scene.fbo)
          gl.viewport(0, 0, targets.scene.w, targets.scene.h)
          gl.useProgram(splat.program)
          this.setCommon(splat, p, aspect, this.palCurrent)
          this.useBlend('premul')
          gl.bindVertexArray(this.splatVAO)
          gl.drawArraysInstanced(gl.TRIANGLES, 0, 6, this.splatBuilder.count)
          gl.bindVertexArray(null)
          this.useBlend('none')
        }
      }
    }

    // 2d. Space-colonisation tree (Lumen Roots / Aurora Mycelium)
    if (effect === 10 || effect === 16) {
      const line = this.getProgram('glowline', GLOWLINE_VERT, GLOWLINE_FRAG)
      if (line) {
        if (!this.tree) this.tree = buildSpaceTree(1234567)
        this.treeBuilder.build(effect, p, this.tree, paletteIndex(Math.round(p.palette)))
        gl.useProgram(line.program)
        this.setCommon(line, p, aspect, this.palCurrent)
        this.useBlend('add')
        gl.bindFramebuffer(gl.FRAMEBUFFER, targets.scene.fbo)
        gl.viewport(0, 0, targets.scene.w, targets.scene.h)
        if (this.treeBuilder.branchVerts > 0) {
          gl.bindBuffer(gl.ARRAY_BUFFER, this.treeBranchBuffer)
          gl.bufferSubData(gl.ARRAY_BUFFER, 0, this.treeBuilder.branches, 0, this.treeBuilder.branchVerts * 8)
          gl.useProgram(line.program)
          line.f('uMode', 0)
          line.f('uIntensity', 0.95 * (0.7 + 0.3 * p.intensity))
          gl.bindVertexArray(this.treeBranchVAO)
          gl.drawArrays(gl.TRIANGLES, 0, this.treeBuilder.branchVerts)
          gl.bindVertexArray(null)
        }
        if (this.treeBuilder.blossomVerts > 0) {
          gl.bindFramebuffer(gl.FRAMEBUFFER, targets.scene.fbo)
          gl.viewport(0, 0, targets.scene.w, targets.scene.h)
          gl.bindBuffer(gl.ARRAY_BUFFER, this.treeBlossomBuffer)
          gl.bufferSubData(gl.ARRAY_BUFFER, 0, this.treeBuilder.blossoms, 0, this.treeBuilder.blossomVerts * 8)
          gl.useProgram(line.program)
          line.f('uMode', 1)
          line.f('uIntensity', 1.25 * (0.7 + 0.3 * p.intensity))
          gl.bindVertexArray(this.treeBlossomVAO)
          gl.drawArrays(gl.TRIANGLES, 0, this.treeBuilder.blossomVerts)
          gl.bindVertexArray(null)
        }
        this.useBlend('none')
      }
    }

    // 2e. GPU sprites (vector-field particle systems)
    const spriteDraws = SPRITE_DRAWS[effect]
    if (spriteDraws && spriteDraws.length > 0) {
      const sprite = this.getProgram('sprite', SPRITE_VERT, SPRITE_FRAG)
      if (sprite) {
        gl.bindFramebuffer(gl.FRAMEBUFFER, targets.scene.fbo)
        gl.viewport(0, 0, targets.scene.w, targets.scene.h)
        gl.useProgram(sprite.program)
        this.setCommon(sprite, p, aspect, this.palCurrent)
        sprite.f('uIntensity', 0.55 + 0.45 * p.intensity)
        this.useBlend('add')
        gl.bindVertexArray(this.quadVAO)
        for (const d of spriteDraws) {
          sprite.f('uVariant', d.variant)
          sprite.f('uSizeScale', d.size)
          sprite.f('uBright', d.bright)
          gl.drawArraysInstanced(gl.TRIANGLES, 0, 6, d.count)
        }
        gl.bindVertexArray(null)
        this.useBlend('none')
      }
    }

    /* ---------- 3. Blurred scene + bloom chain ---------- */
    const copy = this.getProgram('copy', FULLSCREEN_VERT, COPY_FRAG, { uTex: TEX_UNIT.scene })
    const bright = this.getProgram('bright', FULLSCREEN_VERT, BRIGHT_FRAG, { uTex: TEX_UNIT.scene })
    const blur = this.getProgram('blur', FULLSCREEN_VERT, BLUR_FRAG, { uTex: TEX_UNIT.scene })
    const history = this.getProgram('history', FULLSCREEN_VERT, HISTORY_FRAG, { uScene: TEX_UNIT.scene, uHistory: TEX_UNIT.history })
    const post = this.getProgram('post', FULLSCREEN_VERT, POST_FRAG, {
      uScene: TEX_UNIT.scene, uBlurScene: TEX_UNIT.aux, uBloomHalf: TEX_UNIT.bloomHalf,
      uBloomWide: TEX_UNIT.bloomWide, uHistory: TEX_UNIT.history,
    })
    gl.disable(gl.BLEND)

    const runBlur = (srcTex: WebGLTexture, tmp: RenderTarget, dst: RenderTarget, stepX: number, stepY: number): void => {
      if (!blur) return
      // H pass src → tmp
      gl.bindFramebuffer(gl.FRAMEBUFFER, tmp.fbo)
      gl.viewport(0, 0, tmp.w, tmp.h)
      gl.useProgram(blur.program)
      this.bindTex(TEX_UNIT.scene, srcTex)
      blur.f2('uDir', stepX / tmp.w, 0)
      gl.bindVertexArray(this.fullscreenVAO)
      gl.drawArrays(gl.TRIANGLES, 0, 3)
      // V pass tmp → dst
      gl.bindFramebuffer(gl.FRAMEBUFFER, dst.fbo)
      gl.viewport(0, 0, dst.w, dst.h)
      gl.useProgram(blur.program)
      this.bindTex(TEX_UNIT.scene, tmp.tex)
      blur.f2('uDir', 0, stepY / dst.h)
      gl.drawArrays(gl.TRIANGLES, 0, 3)
      gl.bindVertexArray(null)
    }
    const runCopy = (srcTex: WebGLTexture, dst: RenderTarget): void => {
      if (!copy) return
      gl.bindFramebuffer(gl.FRAMEBUFFER, dst.fbo)
      gl.viewport(0, 0, dst.w, dst.h)
      gl.useProgram(copy.program)
      this.bindTex(TEX_UNIT.scene, srcTex)
      gl.bindVertexArray(this.fullscreenVAO)
      gl.drawArrays(gl.TRIANGLES, 0, 3)
      gl.bindVertexArray(null)
    }

    // Low-resolution blurred scene for filter decomposition / reverb / detail response.
    runBlur(targets.scene.tex, targets.blurTmp, targets.blurScene, 1.2, 1.2)

    // Bloom: bright pass → quarter blur → wide blur.
    if (bright) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, targets.bloomQ0.fbo)
      gl.viewport(0, 0, targets.bloomQ0.w, targets.bloomQ0.h)
      gl.useProgram(bright.program)
      this.bindTex(TEX_UNIT.scene, targets.scene.tex)
      bright.f('uThreshold', p.post.bloomThreshold)
      bright.f('uKnee', 0.38)
      gl.bindVertexArray(this.fullscreenVAO)
      gl.drawArrays(gl.TRIANGLES, 0, 3)
      gl.bindVertexArray(null)
    }
    runBlur(targets.bloomQ0.tex, targets.bloomQ1, targets.bloomHalf, 1.55, 1.55)
    runCopy(targets.bloomHalf.tex, targets.bloomWideTmp)
    runBlur(targets.bloomWideTmp.tex, targets.bloomWideTmp2, targets.bloomWide, 1.15, 1.3)

    /* ---------- 4. History buffer (echo / dub echo / space trails) ---------- */
    const tr = p.transforms
    const echoMix = Math.max(0, Math.min(1, tr.echoMix))
    const spaceMix = Math.max(0, Math.min(1, tr.spaceMix))
    const histNeeded = echoMix > 0.0008 || spaceMix > 0.0008
    let historyTex: WebGLTexture | null = null
    this.historyValid = false
    if (histNeeded && history && this.historyTargets.length === 2) {
      const readT = this.historyTargets[this.historyRead]
      const writeT = this.historyTargets[1 - this.historyRead]
      if (!this.historyHasContent) {
        gl.bindFramebuffer(gl.FRAMEBUFFER, readT.fbo)
        gl.viewport(0, 0, readT.w, readT.h)
        gl.disable(gl.BLEND)
        gl.clearColor(0, 0, 0, 0)
        gl.clear(gl.COLOR_BUFFER_BIT)
      }
      // Only feed new scene into the history while an echo-type effect is actually feeding.
      const bf = p.beatFx
      const pf = p.padFx
      const feedingEcho =
        (bf.feeding && ECHO_HISTORY_EFFECTS.has(bf.effect) && bf.transforms[bf.effect] > 0) ||
        (pf.feeding && ECHO_HISTORY_EFFECTS.has(pf.effect) && pf.transforms[pf.effect] > 0) ||
        Math.abs(p.sc.effects.dubEcho) > 0.004 ||
        Math.abs(p.sc.effects.space) > 0.004
      const inject = feedingEcho ? Math.max(0, Math.min(1, echoMix * 1.15 + spaceMix * 0.75)) : 0
      const lifetime = echoMix > 0.0008 ? Math.max(0.08, tr.echoLifetime) : 0.55
      const decayStep = Math.exp(-Math.max(0.008, Math.min(0.1, dt)) / lifetime)
      const decay = Math.max(0.2, Math.min(0.994, decayStep * (this.historyHasContent ? 1 : 0.6)))
      const dir = tr.echoPingPong > 0.5 ? (tr.fxDivisionParity < 0.5 ? 1 : -1) : 1
      const shiftX = tr.echoOffset * (0.75 + 0.5 * Math.sin(p.simTime * 0.4)) * dir
      const shiftY = tr.echoOffset * 0.22 * dir
      const zoom = 1 + 0.012 * Math.sin(p.simTime * 0.3) * echoMix
      const rot = 0.018 * echoMix * Math.sin(p.simTime * 0.25)
      gl.bindFramebuffer(gl.FRAMEBUFFER, writeT.fbo)
      gl.viewport(0, 0, writeT.w, writeT.h)
      gl.useProgram(history.program)
      this.bindTex(TEX_UNIT.scene, targets.scene.tex)
      this.bindTex(TEX_UNIT.history, readT.tex)
      history.f('uInject', inject)
      history.f('uDecay', decay)
      history.f('uZoom', zoom)
      history.f('uRot', rot)
      history.f2('uShift', shiftX, shiftY)
      gl.bindVertexArray(this.fullscreenVAO)
      gl.drawArrays(gl.TRIANGLES, 0, 3)
      gl.bindVertexArray(null)
      this.historyHasContent = inject > 0.0005 || decay > 0.55
      this.historyRead = 1 - this.historyRead // the freshly written target becomes the next read
      historyTex = writeT.tex
      this.historyValid = true
    } else {
      this.historyHasContent = false
    }

    /* ---------- 5. Final post pass to the canvas ---------- */
    if (!post) return
    gl.bindFramebuffer(gl.FRAMEBUFFER, null)
    gl.viewport(0, 0, this.renderW, this.renderH)
    gl.disable(gl.BLEND)
    gl.useProgram(post.program)
    this.bindTex(TEX_UNIT.scene, targets.scene.tex)
    this.bindTex(TEX_UNIT.aux, targets.blurScene.tex)
    this.bindTex(TEX_UNIT.bloomHalf, targets.bloomHalf.tex)
    this.bindTex(TEX_UNIT.bloomWide, targets.bloomWide.tex)
    this.bindTex(TEX_UNIT.history, this.historyValid ? historyTex : this.dummyTex)
    gl.uniform3fv(post.loc('uPalette[0]'), this.palCurrent)
    post.f2('uResolution', this.renderW, this.renderH)
    post.f('uTime', p.simTime)
    post.f('uBeat', p.beatPulse)
    post.f('uIntensity', p.intensity)
    post.f4('uAudio', p.audioBass, p.audioMid, p.audioHigh, p.audioLevel)
    post.f2('uAudio2', p.audioBeat, p.audioActive)
    post.v4('uSignals', p.signals)
    post.v4('uEnergies', p.energies)
    post.f4('uAxes', p.axes.detailGain, p.axes.structureGain, p.axes.massGain, p.intensity)
    post.f4('uEcho', echoMix, tr.echoTaps, tr.echoOffset, tr.echoLifetime)
    post.f2('uEchoFlags', tr.echoPingPong, tr.echoLowCut)
    post.f3('uFxAB', tr.spiral, tr.helix, tr.flanger)
    post.f3('uFxCD', tr.phaser, tr.filterLP, tr.filterHP)
    post.f4('uFxEF', tr.resonance, tr.transGate, tr.pitchZoom, tr.pitchOsc)
    post.f4('uFxGH', tr.mobiusSaw, tr.mobiusTri, tr.crush, tr.posterize)
    post.f3('uFxIJ', tr.distortion, tr.noise, tr.sweep)
    post.f4('uFxTiming', tr.fxBeatSec, tr.fxPhase, tr.fxDivisionParity, tr.reverbMix)
    post.f2('uFxSpace', spaceMix, this.historyValid ? 1 : 0)
    post.f3('uKey', (p.keyHueDeg * Math.PI) / 180, p.keyTwist, p.crossfaderBalance)
    post.f4('uPostA', p.post.bloom, p.post.exposure, p.post.lut ? 1 : 0, p.post.lutLook)
    post.f4('uPostB', p.post.mirror ? 1 : 0, p.post.mirrorX, p.post.mirrorY, p.post.fader)
    post.f4('uPostC', p.post.faderWhite ? 1 : 0, p.post.depth ? 1 : 0, 0, 0)
    gl.bindVertexArray(this.fullscreenVAO)
    gl.drawArrays(gl.TRIANGLES, 0, 3)
    gl.bindVertexArray(null)
  }
}
