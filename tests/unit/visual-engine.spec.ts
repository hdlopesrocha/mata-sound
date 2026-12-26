import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { VisualEngine } from '@/visual/engine'
import { createVisualInput } from '@/visual/snapshot'
import { copyVisualSettings, defaultVisualSettings } from '@/visual/defaults'
import type { VisualInput } from '@/visual/types'

/* ------------------------------------------------------------------ */
/* Mock WebGL2 context + canvas for lifecycle / GPU cleanup tests      */
/* ------------------------------------------------------------------ */

function createMockGL() {
  const counters = {
    createdPrograms: 0, deletedPrograms: 0,
    createdShaders: 0, deletedShaders: 0,
    createdTextures: 0, deletedTextures: 0,
    createdBuffers: 0, deletedBuffers: 0,
    createdFramebuffers: 0, deletedFramebuffers: 0,
    createdVaos: 0, deletedVaos: 0,
    drawArrays: 0, drawArraysInstanced: 0, uniformCalls: 0, texImageCalls: 0, texSubImageCalls: 0,
    clearCalls: 0, viewportCalls: 0, useProgramCalls: 0, bufferSubDataCalls: 0,
  }
  const constants = new Map<string, number>()
  let nextConst = 0x1000
  const constFor = (name: string): number => {
    if (!constants.has(name)) constants.set(name, nextConst++)
    return constants.get(name)!
  }
  const methods: Record<string, (...args: any[]) => any> = {
    getExtension: () => null,
    createShader: () => ({ kind: 'shader', id: ++counters.createdShaders }),
    deleteShader: () => { counters.deletedShaders++ },
    shaderSource: () => undefined,
    compileShader: () => undefined,
    getShaderParameter: () => true,
    getShaderInfoLog: () => '',
    createProgram: () => ({ kind: 'program', id: ++counters.createdPrograms }),
    deleteProgram: () => { counters.deletedPrograms++ },
    attachShader: () => undefined,
    linkProgram: () => undefined,
    getProgramParameter: () => true,
    getProgramInfoLog: () => '',
    useProgram: () => { counters.useProgramCalls++ },
    getUniformLocation: (_p: unknown, name: string) => ({ name }),
    uniform1f: () => { counters.uniformCalls++ },
    uniform1i: () => { counters.uniformCalls++ },
    uniform2f: () => { counters.uniformCalls++ },
    uniform3f: () => { counters.uniformCalls++ },
    uniform4f: () => { counters.uniformCalls++ },
    uniform4fv: () => { counters.uniformCalls++ },
    uniform3fv: () => { counters.uniformCalls++ },
    createTexture: () => ({ kind: 'tex', id: ++counters.createdTextures }),
    deleteTexture: () => { counters.deletedTextures++ },
    bindTexture: () => undefined,
    activeTexture: () => undefined,
    texParameteri: () => undefined,
    pixelStorei: () => undefined,
    texImage2D: () => { counters.texImageCalls++ },
    texSubImage2D: () => { counters.texSubImageCalls++ },
    createFramebuffer: () => ({ kind: 'fbo', id: ++counters.createdFramebuffers }),
    deleteFramebuffer: () => { counters.deletedFramebuffers++ },
    bindFramebuffer: () => undefined,
    framebufferTexture2D: () => undefined,
    checkFramebufferStatus: () => constFor('FRAMEBUFFER_COMPLETE'),
    createBuffer: () => ({ kind: 'buf', id: ++counters.createdBuffers }),
    deleteBuffer: () => { counters.deletedBuffers++ },
    bindBuffer: () => undefined,
    bufferData: () => undefined,
    bufferSubData: () => { counters.bufferSubDataCalls++ },
    createVertexArray: () => ({ kind: 'vao', id: ++counters.createdVaos }),
    deleteVertexArray: () => { counters.deletedVaos++ },
    bindVertexArray: () => undefined,
    enableVertexAttribArray: () => undefined,
    vertexAttribPointer: () => undefined,
    vertexAttribDivisor: () => undefined,
    viewport: () => { counters.viewportCalls++ },
    clearColor: () => undefined,
    clear: () => { counters.clearCalls++ },
    enable: () => undefined,
    disable: () => undefined,
    blendEquation: () => undefined,
    blendFunc: () => undefined,
    drawArrays: () => { counters.drawArrays++ },
    drawArraysInstanced: () => { counters.drawArraysInstanced++ },
    flush: () => undefined,
    finish: () => undefined,
  }
  const proxy: any = new Proxy({}, {
    get(_t, prop) {
      if (prop === '__counters') return counters
      if (typeof prop !== 'string') return undefined
      if (prop.startsWith('__')) return undefined
      if (methods[prop]) return methods[prop]
      if (/^[A-Z][A-Z0-9_]*$/.test(prop)) return constFor(prop)
      return () => undefined
    },
  })
  return { gl: proxy, counters }
}

interface FakeCanvas {
  width: number
  height: number
  clientWidth: number
  clientHeight: number
  listeners: Record<string, Array<(ev: any) => void>>
  addEventListener: (type: string, fn: (ev: any) => void) => void
  removeEventListener: (type: string, fn: (ev: any) => void) => void
  getBoundingClientRect: () => { left: number; top: number; width: number; height: number }
  getContext: (type: string) => unknown
  setPointerCapture?: () => void
  releasePointerCapture?: () => void
  dispatch: (type: string, ev?: any) => void
}

function createFakeCanvas(gl: unknown): FakeCanvas {
  const listeners: Record<string, Array<(ev: any) => void>> = {}
  const c: FakeCanvas = {
    width: 0,
    height: 0,
    clientWidth: 1280,
    clientHeight: 240,
    listeners,
    addEventListener: (type, fn) => { (listeners[type] ??= []).push(fn) },
    removeEventListener: (type, fn) => {
      const arr = listeners[type]
      if (arr) listeners[type] = arr.filter((x) => x !== fn)
    },
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 1280, height: 240 }),
    getContext: (type: string) => (type === 'webgl2' ? gl : null),
    setPointerCapture: () => undefined,
    releasePointerCapture: () => undefined,
    dispatch: (type, ev = {}) => {
      for (const fn of [...(listeners[type] ?? [])]) fn({ preventDefault: () => undefined, ...ev })
    },
  }
  return c
}

const flushFrames = (limit = 4) => {
  let n = 0
  while (rafQueue.length > 0 && n < limit) {
    const { fn, id } = rafQueue.shift()!
    activeRafs.delete(id)
    fn(nextTs)
    nextTs += 16.7
    n++
  }
  return n
}

let rafQueue: Array<{ fn: (ts: number) => void; id: number }> = []
let activeRafs = new Set<number>()
let nextRafId = 1
let nextTs = 1000
const origRaf = (globalThis as any).requestAnimationFrame
const origCaf = (globalThis as any).cancelAnimationFrame

beforeEach(() => {
  rafQueue = []
  activeRafs = new Set()
  nextRafId = 1
  nextTs = 1000
  ;(globalThis as any).requestAnimationFrame = (fn: (ts: number) => void) => {
    const id = nextRafId++
    activeRafs.add(id)
    rafQueue.push({ fn, id })
    return id
  }
  ;(globalThis as any).cancelAnimationFrame = (id: number) => {
    activeRafs.delete(id)
    rafQueue = rafQueue.filter((x) => x.id !== id)
  }
})

afterEach(() => {
  ;(globalThis as any).requestAnimationFrame = origRaf
  ;(globalThis as any).cancelAnimationFrame = origCaf
})

function makeEngine(effect = 5, quality: VisualInput['settings']['quality'] = 'medium') {
  const { gl, counters } = createMockGL()
  const canvas = createFakeCanvas(gl)
  const input = createVisualInput()
  copyVisualSettings(defaultVisualSettings(), input.settings)
  input.settings.effect = effect
  input.settings.quality = quality
  const engine = new VisualEngine({
    canvas: canvas as unknown as HTMLCanvasElement,
    capture: (_now, out) => {
      // Copy the whole test snapshot (settings effect/quality) into the reused engine snapshot.
      const s = out.settings
      s.effect = input.settings.effect
      s.palette = input.settings.palette
      s.autoPalette = input.settings.autoPalette
      s.audioReact = input.settings.audioReact
      s.controllerReact = input.settings.controllerReact
      s.speed = input.settings.speed
      s.intensity = input.settings.intensity
      s.source = input.settings.source
      s.quality = input.settings.quality
      Object.assign(s.post, input.settings.post)
      out.decks[0].loaded = input.decks[0].loaded
      out.channels[0].eqHigh = input.channels[0].eqHigh
      if (input.decks[0].loop.active) Object.assign(out.decks[0].loop, input.decks[0].loop)
    },
  })
  return { engine, canvas, gl, counters, input }
}

describe('VisualEngine lifecycle, resizing, suspension, adaptive quality & GPU cleanup (mock WebGL2)', () => {
  it('initialises WebGL2, compiles shaders lazily and renders frames via rAF only', () => {
    const { engine, canvas, counters } = makeEngine(5, 'medium')
    expect(engine.isSupported).toBe(true)
    expect(engine.getStats().frames).toBe(0)
    expect(rafQueue.length).toBe(0) // nothing runs until start()
    engine.start()
    expect(rafQueue.length).toBe(1)
    expect(engine.getStats().frames).toBe(0) // no synchronous render on start
    flushFrames(1)
    expect(engine.getStats().frames).toBe(1)
    expect(counters.createdPrograms).toBeGreaterThan(0)
    expect(counters.useProgramCalls).toBeGreaterThan(0)
    expect(counters.drawArrays).toBeGreaterThan(0)
    expect(counters.texSubImageCalls + counters.texImageCalls).toBeGreaterThan(0)
    // Medium quality: 0.68 scale on 1280×240 = 870×163.
    expect(engine.getStats().qualityScale).toBeCloseTo(0.68, 5)
    expect(engine.getStats().renderWidth).toBe(Math.round(1280 * 0.68))
    expect(engine.getStats().renderHeight).toBe(Math.round(240 * 0.68))
    expect(canvas.width).toBe(engine.getStats().renderWidth)
    expect(canvas.height).toBe(engine.getStats().renderHeight)
    // Several frames keep rendering; program cache is reused (no recompiles).
    const programsAfterFirst = counters.createdPrograms
    flushFrames(5)
    expect(engine.getStats().frames).toBe(6)
    expect(counters.createdPrograms).toBeLessThanOrEqual(programsAfterFirst + 3)
    flushFrames(5)
    expect(counters.createdPrograms).toBe(programsAfterFirst)
    engine.dispose()
  })

  it('suspends on demand (tab visibility), stops scheduling rAF and resumes with reset dt', () => {
    const { engine, canvas } = makeEngine(5, 'medium')
    engine.start()
    flushFrames(2)
    const framesBefore = engine.getStats().frames
    expect(framesBefore).toBe(2)

    // Simulated visibility hidden event (engine listens for visibilitychange).
    engine.suspend()
    expect(engine.isSuspended).toBe(true)
    // A pending rAF callback may still exist in our mock queue; executing it must not render or reschedule.
    flushFrames(5)
    expect(engine.getStats().frames).toBe(framesBefore)
    expect(engine.getStats().suspended).toBe(true)
    expect(rafQueue.length).toBe(0)

    engine.resume()
    expect(engine.isSuspended).toBe(false)
    flushFrames(1)
    expect(engine.getStats().frames).toBe(framesBefore + 1)
    expect(engine.getStats().suspended).toBe(false)
    // Pause/resume via DOM visibilitychange when document exists is covered by the browser e2e suite.
    void canvas
    engine.dispose()
  })

  it('handles resize without leaking render targets', () => {
    const { engine, canvas, counters } = makeEngine(5, 'medium')
    engine.start()
    flushFrames(2)
    const fboInitial = engine.getStats().resources.framebuffers
    expect(fboInitial).toBe(11)
    const createdBefore = counters.createdFramebuffers
    const deletedBefore = counters.deletedFramebuffers
    engine.setSize(1600, 300, 1)
    flushFrames(2)
    const st = engine.getStats()
    expect(st.renderWidth).toBe(Math.round(1600 * 0.68))
    expect(st.renderHeight).toBe(Math.round(300 * 0.68))
    // Exactly the old 11 targets were deleted and 11 new created (bounded).
    expect(counters.deletedFramebuffers - deletedBefore).toBe(11)
    expect(counters.createdFramebuffers - createdBefore).toBe(11)
    expect(st.resources.framebuffers).toBe(11)
    expect(st.memoryBytes).toBeGreaterThan(0)
    // Smaller viewport -> smaller buffers.
    engine.setSize(900, 180, 2)
    flushFrames(2)
    expect(engine.getStats().renderWidth).toBeLessThanOrEqual(1920)
    expect(canvas.width).toBe(engine.getStats().renderWidth)
    engine.dispose()
  })

  it('adaptive quality lowers resolution on slow frames, raises it on fast frames, and honours manual modes', () => {
    const { engine, input } = makeEngine(5, 'auto')
    input.settings.quality = 'auto'
    engine.start()
    // First frame compiles shaders (compile hitches are excluded from adaptivity).
    flushFrames(1)
    const compiledFrames = engine.getStats().frames
    expect(compiledFrames).toBe(1)
    // Simulate very slow frames (>70 ms): quality drops by 2 discrete levels.
    nextTs += 120
    flushFrames(1)
    const qAfterSlow = engine.getStats().qualityScale
    expect(qAfterSlow).toBeLessThan(0.68)
    nextTs += 120
    flushFrames(1)
    expect(engine.getStats().qualityScale).toBeLessThanOrEqual(qAfterSlow)
    // Floor is 0.25 (software-renderer fallback; LOW preset is 0.45).
    for (let k = 0; k < 6; k++) { nextTs += 120; flushFrames(1) }
    expect(engine.getStats().qualityScale).toBeCloseTo(0.25, 5)
    // Fast frames (<18.5 ms; flushFrames advances 16.7 ms per frame) climb back up after 60 frames per level.
    flushFrames(65 * 4)
    expect(engine.getStats().qualityScale).toBeGreaterThan(0.25)
    // Manual modes override adaptivity immediately.
    input.settings.quality = 'low'
    flushFrames(2)
    expect(engine.getStats().qualityScale).toBeCloseTo(0.45, 5)
    input.settings.quality = 'high'
    flushFrames(2)
    expect(engine.getStats().qualityScale).toBe(1)
    input.settings.quality = 'medium'
    flushFrames(2)
    expect(engine.getStats().qualityScale).toBeCloseTo(0.68, 5)
    engine.dispose()
  })

  it('dispose cancels rAF, removes every listener and deletes all GPU resources (programs/buffers/textures/FBOs/VAOs)', () => {
    const { engine, canvas, counters } = makeEngine(5, 'medium')
    engine.start()
    flushFrames(4)
    // Force creation of all static GL resource types.
    expect(engine.getStats().webgl2).toBe(true)
    const listenersBefore = Object.values(canvas.listeners).reduce((n, arr) => n + arr.length, 0)
    expect(listenersBefore).toBeGreaterThanOrEqual(6)
    engine.dispose()
    expect(engine.isDisposed).toBe(true)
    expect(engine.isSuspended).toBe(true)
    expect(rafQueue.length).toBe(0)
    // Every GPU object created by the engine was deleted.
    expect(counters.deletedPrograms).toBe(counters.createdPrograms)
    expect(counters.deletedShaders).toBe(counters.createdShaders)
    expect(counters.deletedTextures).toBe(counters.createdTextures)
    expect(counters.deletedFramebuffers).toBe(counters.createdFramebuffers)
    expect(counters.deletedBuffers).toBe(counters.createdBuffers)
    expect(counters.deletedVaos).toBe(counters.createdVaos)
    expect(engine.getStats().resources).toEqual({ programs: 0, buffers: 0, textures: 0, framebuffers: 0, vaos: 0 })
    // Listeners removed, no more frames can be scheduled, dispose is idempotent.
    const listenersAfter = Object.values(canvas.listeners).reduce((n, arr) => n + arr.length, 0)
    expect(listenersAfter).toBe(0)
    engine.start()
    expect(rafQueue.length).toBe(0)
    engine.dispose()
    expect(counters.deletedPrograms).toBe(counters.createdPrograms)
  })

  it('recovers from a lost WebGL context through the contextlost / contextrestored events', () => {
    const { engine, canvas, counters } = makeEngine(5, 'medium')
    engine.start()
    flushFrames(2)
    expect(engine.getStats().frames).toBe(2)
    canvas.dispatch('webglcontextlost')
    expect(engine.getStats().contextLost).toBe(true)
    expect(engine.isSuspended).toBe(true)
    flushFrames(2)
    const framesLost = engine.getStats().frames
    canvas.dispatch('webglcontextrestored')
    expect(engine.getStats().contextLost).toBe(false)
    flushFrames(2)
    expect(engine.getStats().frames).toBeGreaterThan(framesLost)
    expect(counters.useProgramCalls).toBeGreaterThan(0)
    engine.dispose()
  })

  it('reports unsupported gracefully when WebGL2 is unavailable', () => {
    const canvas = createFakeCanvas(null)
    const engine = new VisualEngine({
      canvas: canvas as unknown as HTMLCanvasElement,
      capture: () => undefined,
    })
    expect(engine.isSupported).toBe(false)
    engine.start()
    expect(rafQueue.length).toBe(0)
    expect(() => engine.dispose()).not.toThrow()
  })
})
