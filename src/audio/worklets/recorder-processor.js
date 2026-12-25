/**
 * MATA Sound — Recording AudioWorkletProcessor.
 * Captures the actual master output (stereo) into 16-bit PCM chunks which are
 * transferred to the main thread roughly twice per second. The audio thread
 * never blocks: samples are converted in place and chunks are transferred.
 */
const CHUNK_FRAMES = 24000 // 0.5 s at 48 kHz

class RecorderProcessor extends AudioWorkletProcessor {
  constructor() {
    super()
    this.state = 'idle' // idle | recording | paused
    this.chunk = new Int16Array(CHUNK_FRAMES * 2)
    this.chunkFill = 0
    this.totalFrames = 0
    this.port.onmessage = (e) => this.onMessage(e.data)
  }

  onMessage(m) {
    if (!m || !m.type) return
    if (m.type === 'start') {
      this.chunk = new Int16Array(CHUNK_FRAMES * 2)
      this.chunkFill = 0
      this.totalFrames = 0
      this.state = 'recording'
      this.port.postMessage({ type: 'started', sampleRate })
    } else if (m.type === 'pause') {
      if (this.state === 'recording') this.state = 'paused'
      this.port.postMessage({ type: 'paused' })
    } else if (m.type === 'resume') {
      if (this.state === 'paused') this.state = 'recording'
      this.port.postMessage({ type: 'resumed' })
    } else if (m.type === 'stop') {
      this.flush()
      this.state = 'idle'
      this.port.postMessage({ type: 'stopped', totalFrames: this.totalFrames })
    }
  }

  flush() {
    if (this.chunkFill <= 0) return
    const out = this.chunk.slice(0, this.chunkFill * 2)
    this.port.postMessage({ type: 'chunk', pcm: out.buffer, frames: this.chunkFill }, [out.buffer])
    this.chunk = new Int16Array(CHUNK_FRAMES * 2)
    this.chunkFill = 0
  }

  process(inputs, outputs) {
    const input = inputs[0]
    const output = outputs[0]
    // Pass audio through if anything is connected to the output (the recorder taps a branch)
    if (output && output[0]) {
      const inL = input && input[0] ? input[0] : null
      if (inL) {
        output[0].set(inL)
        if (output[1] && input[1]) output[1].set(input[1])
      } else {
        output[0].fill(0)
      }
    }
    if (this.state !== 'recording' || !input || !input[0]) return true
    const inL = input[0]
    const inR = input[1] || input[0]
    const n = inL.length
    for (let i = 0; i < n; i++) {
      let l = inL[i]
      let r = inR[i]
      l = l > 1 ? 1 : l < -1 ? -1 : l
      r = r > 1 ? 1 : r < -1 ? -1 : r
      const o = this.chunkFill * 2
      this.chunk[o] = l < 0 ? l * 0x8000 : l * 0x7fff
      this.chunk[o + 1] = r < 0 ? r * 0x8000 : r * 0x7fff
      this.chunkFill++
      this.totalFrames++
      if (this.chunkFill >= CHUNK_FRAMES) this.flush()
    }
    return true
  }
}

registerProcessor('recorder-processor', RecorderProcessor)
