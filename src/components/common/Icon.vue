<script setup lang="ts">
/** Small inline icon set (original, MIT-style geometric glyphs). */
withDefaults(defineProps<{ name: string; size?: number }>(), { size: 16 })

const PATHS: Record<string, string> = {
  play: 'M5 3.5v9l8-4.5-8-4.5z',
  pause: 'M4.5 3.5h2.6v9H4.5zm4.4 0h2.6v9H6.9z',
  cue: 'M4 3.5h8v2H4zm0 3.5h8v5.5H4z',
  stop: 'M4 4h8v8H4z',
  record: 'M8 2.5a5.5 5.5 0 1 0 0 11 5.5 5.5 0 0 0 0-11zm0 3a2.5 2.5 0 1 1 0 5 2.5 2.5 0 0 1 0-5z',
  sync: 'M3 8a5 5 0 0 1 8.6-3.4L13 6V2.5h-3.5l1.2 1.2A6.2 6.2 0 0 0 2 8h1zm10 0a5 5 0 0 1-8.6 3.4L3 10v3.5h3.5l-1.2-1.2A6.2 6.2 0 0 0 14 8h-1z',
  loop: 'M4.5 4.5h7v2.2L14 4.5 11.5 2.3v1.7h-8v4h1zm7 7h-7V9.3L2 11.5l2.5 2.2v-1.7h8v-4h-1z',
  key: 'M9.5 2A3.5 3.5 0 0 0 6.2 7.2L2 11.4V14h2.8l1-1v-1.4h1.5v-1.5h1.3l.9-.9A3.5 3.5 0 1 0 9.5 2zm1 3.2a1 1 0 1 1 0-2 1 1 0 0 1 0 2z',
  settings: 'M8 5.2A2.8 2.8 0 1 0 8 10.8 2.8 2.8 0 0 0 8 5.2zm6 3.6v-1.6l-1.7-.3a4.5 4.5 0 0 0-.5-1.1l1-1.4-1.1-1.1-1.4 1a4.5 4.5 0 0 0-1.1-.5L8.9 2H7.3l-.3 1.7a4.5 4.5 0 0 0-1.1.5l-1.4-1-1.1 1.1 1 1.4a4.5 4.5 0 0 0-.5 1.1L2 7.2v1.6l1.7.3c.1.4.3.8.5 1.1l-1 1.4 1.1 1.1 1.4-1c.4.2.7.4 1.1.5l.3 1.7h1.6l.3-1.7c.4-.1.8-.3 1.1-.5l1.4 1 1.1-1.1-1-1.4c.2-.3.4-.7.5-1.1l1.7-.3z',
  fullscreen: 'M2.5 2.5h4v1.5H4v2.5H2.5zm7 0h4v4H12V4H9.5zM2.5 9.5H4V12h2.5v1.5h-4zm9 0H13v4H9.5V12H12z',
  library: 'M2.5 3h4v10h-4zm5 0h2v10h-2zm3.2.6 2.6-.7 2.4 9.5-2.6.7z',
  search: 'M7 2.5a4.5 4.5 0 1 0 2.8 8l3.2 3.2 1-1-3.2-3.2A4.5 4.5 0 0 0 7 2.5zm0 1.5a3 3 0 1 1 0 6 3 3 0 0 1 0-6z',
  folder: 'M2 3.5h4.2l1.3 1.5H14v7.5H2z',
  star: 'M8 2.2l1.8 3.7 4 .6-2.9 2.8.7 4L8 11.4l-3.6 1.9.7-4L2.2 6.5l4-.6z',
  trash: 'M5.5 2.5h5l.5 1.5H14v1.5H2V4h3zm-2 4h9l-.7 7.5H4.2z',
  headphones: 'M8 2.5a5.5 5.5 0 0 0-5.5 5.5v4.5h3V8h-1.5a4 4 0 0 1 8 0H10.5v4.5h3V8A5.5 5.5 0 0 0 8 2.5z',
  speaker: 'M3 5.5h2.5L9 2.5v11L5.5 10.5H3zm8.2-.2a3.8 3.8 0 0 1 0 5.4l-1-1a2.4 2.4 0 0 0 0-3.4z',
  mic: 'M8 2a2.2 2.2 0 0 0-2.2 2.2v3.6a2.2 2.2 0 0 0 4.4 0V4.2A2.2 2.2 0 0 0 8 2zM4 7.5h1.2a2.8 2.8 0 0 0 5.6 0H12a4 4 0 0 1-3.2 3.9V13.5H8.8v-2.1A4 4 0 0 1 4 7.5z',
  close: 'M4 3l4 4 4-4 1 1-4 4 4 4-1 1-4-4-4 4-1-1 4-4-4-4z',
  chevronDown: 'M4 6l4 4 4-4 1 1-5 5-5-5z',
  chevronRight: 'M6 4l4 4-4 4-1-1 3-3-3-3z',
  plus: 'M7.2 3h1.6v4.2H13v1.6H8.8V13H7.2V8.8H3V7.2h4.2z',
  upload: 'M8 2.5l4 4h-2.6V10H6.6V6.5H4zM2.5 11.5H5V13H13v-4h-1.5v2.5h-9z',
  fx: 'M2.5 5h3V3.5h2V5h6v1.5h-6v2h5V10h-5v3h-2v-3h-3V8.5h3v-2h-3z',
  groove: 'M2 10.5h2v-5H2zm3.5 2h2v-9h-2zm3.5-1h2v-7H9zm3.5-2h2v-3h-2z',
  pads: 'M2.5 3.5h5v5h-5zm6.5 0h4.5v5H9zm-6.5 6h5v3.5h-5zm6.5 0h4.5v3.5H9z',
  jog: 'M8 2a6 6 0 1 0 0 12A6 6 0 0 0 8 2zm0 1.4a4.6 4.6 0 1 1 0 9.2 4.6 4.6 0 0 1 0-9.2zM8 4.5a3.5 3.5 0 1 0 0 7 3.5 3.5 0 0 0 0-7zm0 1.4a2.1 2.1 0 1 1 0 4.2 2.1 2.1 0 0 1 0-4.2z',
  usb: 'M8 1.5l2 2.5H8.7V9l1.8-.8V7l2.5 1.3-2.5 1.3v-.9L8.7 10v2a1.3 1.3 0 1 1-1.4 0v-2L5.5 8.9V9.7L3 8.3 5.5 7v1.1L7.3 9V4H6l2-2.5z',
  wave: 'M1.5 8h1.2V6.5h1.2V9h1.3V4.5h1.2V11h1.3V2.5h1.3V12h1.2V5h1.3v4.5h1.2V7h1.3v2h1.2v-1h1.2v2h-15z',
  download: 'M7.2 2h1.6v5.5h2.5L8 11.5 4.7 7.5h2.5zM2.5 12.5H5V14H13v-4h-1.5v2.5h-9z',
}
</script>

<template>
  <svg :width="size" :height="size" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true" style="flex: 0 0 auto; display: block">
    <path :d="PATHS[name] ?? PATHS.stop" />
  </svg>
</template>
