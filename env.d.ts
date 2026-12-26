/// <reference types="vite/client" />

declare const __APP_VERSION__: string

declare module '*.vue' {
  import type { DefineComponent } from 'vue'
  const component: DefineComponent<Record<string, unknown>, Record<string, unknown>, unknown>
  export default component
}

interface AudioContext {
  setSinkId?(sinkId: string | { type: 'none' }): Promise<void>
  sinkId?: string
  renderCapacity?: {
    start(options: { updateInterval: number }): void
    stop(): void
    addEventListener(type: 'update', listener: (event: AudioRenderCapacityEvent) => void): void
  }
}

interface AudioRenderCapacityEvent extends Event {
  averageLoad: number
  peakLoad: number
  underrunRatio: number
  timestamp: number
}

interface HTMLMediaElement {
  setSinkId?(sinkId: string): Promise<void>
}

declare module '*.js?url' {
  const src: string
  export default src
}

declare module '*.ts?worker&url' {
  const src: string
  export default src
}

declare module '*.frag?raw' {
  const src: string
  export default src
}
