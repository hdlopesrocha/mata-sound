// Captures documentation screenshots with the real production build (playwright-core + Chromium).
// Usage: node scripts/screenshots.mjs [outputDir]   (requires a running preview server at APP_URL, default http://127.0.0.1:4173/)
import { chromium } from 'playwright-core'
import fs from 'node:fs'
import path from 'node:path'

const EXE = process.env.CHROME_PATH || '/home/hdlrocha/.cache/ms-playwright/chromium-1259/chrome-linux64/chrome'
const URL = process.env.APP_URL || 'http://127.0.0.1:4173/'
const OUT = process.argv[2] || path.join(process.cwd(), 'docs/screenshots')
const FIX = path.join(process.cwd(), 'tests/e2e/fixtures')
fs.mkdirSync(OUT, { recursive: true })
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

if (!fs.existsSync(path.join(FIX, 'Neon Skyline - C Major Pulse.wav'))) {
  throw new Error('Fixtures missing — run: node tests/e2e/make-fixtures.mjs')
}

const browser = await chromium.launch({
  executablePath: EXE,
  headless: true,
  args: ['--autoplay-policy=no-user-gesture-required', '--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--no-sandbox'],
})
const page = await (await browser.newContext({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1 })).newPage()
await page.goto(URL, { waitUntil: 'load' })
await page.waitForFunction(() => window.__mata?.dj?.systemStore.booted === true, undefined, { timeout: 20000 })
await page.evaluate(() => window.__mata.midi.setSimulated(true))
const files = ['Neon Skyline - C Major Pulse.wav', 'Velvet Circuit - A Minor Drift.wav', 'Hyperdrive - F Major Rush.wav', 'Sunset Tape - D Minor Warmup.wav'].map((f) => path.join(FIX, f))
await page.locator('input[type=file][multiple]:not([webkitdirectory])').setInputFiles(files)
await page.waitForFunction(() => window.__mata.dj.libraryStore.analyzedCount >= 4, undefined, { timeout: 120000 })
await page.evaluate(async () => {
  const { dj } = window.__mata
  const t = (p) => dj.libraryStore.tracks.find((x) => x.fileName.startsWith(p)).id
  await dj.loadTrackToDeck(t('Neon'), 0)
  await dj.loadTrackToDeck(t('Velvet'), 1)
  await dj.loadTrackToDeck(t('Hyperdrive'), 2)
  await dj.loadTrackToDeck(t('Sunset'), 3)
  await new Promise((r) => setTimeout(r, 400))
  dj.engine.decks[0].seek(7.2)
  dj.engine.decks[1].seek(9.4)
  dj.engine.decks[2].seek(5.1)
  dj.engine.decks[3].seek(4.6)
  dj.fxStore.beat.effect = 'echo'
  dj.fxStore.beat.active = true
  dj.applyBeatFxToEngine()
  dj.setScFxType(0, 'filter')
  dj.setScFxKnobPosition(0, 0.8)
  dj.grooveStore.decks[0].layers.drums.effect = 'gate'
  dj.grooveStore.decks[0].layers.drums.wet = 0.7
  dj.grooveStore.decks[0].layers.drums.param = 0.55
  dj.applyAllGrooveLayers(0)
  dj.grooveStore.decks[0].layers.vocals.effect = 'echo'
  dj.grooveStore.decks[0].layers.vocals.wet = 0.6
  dj.grooveStore.decks[0].layers.vocals.param = 0.55
  dj.applyAllGrooveLayers(0)
  dj.setFocusedDeck(0)
  dj.deckStore.decks[0].hotCues[0] = { position: 1.2, color: '#ff4d6d' }
  dj.deckStore.decks[0].hotCues[1] = { position: 7.9, color: '#ffb020' }
  dj.deckStore.decks[0].hotCues[2] = { position: 12.1, color: '#ffe14d' }
  dj.deckStore.decks[0].hotCues[3] = { position: 16.4, color: '#5dff8a' }
  dj.deckStore.decks[0].padMode = 'hotCue'
  dj.fxStore.activePadFx[0] = -1
  await dj.playDeck(0)
  await dj.playDeck(2)
  await new Promise((r) => setTimeout(r, 1300))
})
await page.screenshot({ path: path.join(OUT, 'workspace.png') })
// Settings screenshots
await page.locator('button.tb', { hasText: 'Settings' }).click()
await page.waitForTimeout(600)
await page.screenshot({ path: path.join(OUT, 'settings-audio.png') })
await page.locator('button.tab', { hasText: 'Mapping Editor' }).click()
await page.waitForTimeout(500)
await page.screenshot({ path: path.join(OUT, 'mapping-editor.png') })
await page.locator('button.tab', { hasText: 'MIDI Monitor' }).click()
await page.waitForTimeout(500)
await page.screenshot({ path: path.join(OUT, 'midi-monitor.png') })
await page.locator('button.tab', { hasText: 'Hardware Test' }).click()
await page.waitForTimeout(400)
await page.screenshot({ path: path.join(OUT, 'hardware-test.png') })
await page.locator('button.tab', { hasText: 'Diagnostics' }).click()
await page.waitForTimeout(500)
await page.screenshot({ path: path.join(OUT, 'diagnostics.png') })
await page.locator('button', { hasText: 'Back to decks' }).click()
await page.waitForTimeout(400)
// Audio Setup wizard
await page.locator('button.tb', { hasText: 'Audio' }).click()
await page.waitForTimeout(500)
await page.screenshot({ path: path.join(OUT, 'audio-setup.png') })
console.log('screenshots written to', OUT)
await browser.close()
