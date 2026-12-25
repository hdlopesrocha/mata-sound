// MATA Sound — real-user UI flow test.
// Uses ONLY real mouse clicks/keyboard on the actual UI (no internal API calls for transport/seek
// or cue creation), the browser's DEFAULT autoplay policy (audio context starts suspended until the
// first real gesture), and verifies the classic CUE / HOT CUE workflow plus a full page reload.
import { chromium } from 'playwright-core'
import fs from 'node:fs'
import path from 'node:path'

const EXE = process.env.CHROME_PATH || '/home/hdlrocha/.cache/ms-playwright/chromium-1259/chrome-linux64/chrome'
const URL = process.env.APP_URL || 'http://127.0.0.1:4173/'
const FIX = path.join(process.cwd(), 'tests/e2e/fixtures')
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

const results = []
const check = (name, ok, detail = '') => {
  results.push({ name, ok: !!ok, detail })
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  — ' + detail : ''}`)
}

const fixture = path.join(FIX, 'Neon Skyline - C Major Pulse.wav')
if (!fs.existsSync(fixture)) throw new Error('Fixtures missing — run: node tests/e2e/make-fixtures.mjs')

const browser = await chromium.launch({ executablePath: EXE, headless: true, args: ['--no-sandbox'] })
const ctx = await browser.newContext({ viewport: { width: 1920, height: 1080 } })
const page = await ctx.newPage()
const logs = []
page.on('console', (m) => { if (m.type() === 'error') logs.push(`[error] ${m.text()}`) })
page.on('pageerror', (e) => logs.push('[pageerror] ' + e.message))
const ev = (fn, arg) => page.evaluate(fn, arg)
const waitFn = (fn, arg, timeout = 30000) => page.waitForFunction(fn, arg, { timeout })
const snap = () => ev(() => {
  const { dj } = window.__mata
  const d = dj.deckStore.decks[0]
  const t = dj.engine.telemetry[0]
  return {
    loaded: d.loaded, playing: d.playing, paused: d.paused,
    cue: Number((d.cuePoint ?? 0).toFixed(3)), pos: Number((t?.positionSec ?? 0).toFixed(3)),
    hot: d.hotCues.map((c) => (c ? Number(c.position.toFixed(2)) : null)),
    mode: dj.transport?.[0]?.mode, fromHotCue: dj.transport?.[0]?.fromHotCue,
    quantize: d.quantize, ctx: dj.engine.ctx?.state,
  }
})

try {
  await page.goto(URL, { waitUntil: 'load' })
  await waitFn(() => window.__mata?.dj?.systemStore?.booted === true, undefined, 20000)
  await page.mouse.click(900, 520) // first real user gesture resumes audio under the default autoplay policy
  await sleep(450)
  check('audio is running after the first real click (default browser autoplay policy)', (await snap()).ctx === 'running')

  // Import + load through the real UI.
  await page.locator('input[type=file][multiple]:not([webkitdirectory])').setInputFiles([fixture])
  await waitFn(() => window.__mata.dj.libraryStore.analyzedCount >= 1, undefined, 90000)
  await sleep(350)
  await page.locator('.load-btn').first().click()
  await waitFn(() => window.__mata.dj.deckStore.decks[0].loaded === true && window.__mata.dj.deckStore.decks[0].loading === false, undefined, 20000)
  await sleep(500)

  const deckA = page.locator('.deck').first()
  const playBtn = deckA.locator('.t-btn.play')
  const cueBtn = deckA.locator('.t-btn.cue')
  const pads = deckA.locator('.cue-row .hc')
  const ov = deckA.locator('.ov-canvas')
  const wave = deckA.locator('.wave-canvas')

  // 1) Play → Pause → click CUE: classic behavior sets the main cue at the paused position and parks there.
  await playBtn.click()
  await sleep(1500)
  await playBtn.click()
  await sleep(300)
  const paused1 = await snap()
  await cueBtn.click()
  await sleep(400)
  const afterCue1 = await snap()
  check('paused CUE sets the main cue at the paused position and parks there', afterCue1.cue > 0.5 && Math.abs(afterCue1.pos - afterCue1.cue) < 0.05 && afterCue1.paused && !afterCue1.playing && Math.abs(afterCue1.cue - paused1.pos) < 1.0, `paused@${paused1.pos} → cue=${afterCue1.cue} pos=${afterCue1.pos}`)
  const mainCue1 = afterCue1.cue

  // 2) Overview click-to-seek + empty hot cue pads A/B; main cue untouched.
  const ob = await ov.boundingBox()
  check('overview strip is wide and clickable', ob.width > 150, `${Math.round(ob.width)}px`)
  await page.mouse.click(ob.x + ob.width * 0.25, ob.y + ob.height / 2)
  await sleep(250)
  const seek25 = await snap()
  await pads.nth(0).click()
  await sleep(200)
  await page.mouse.click(ob.x + ob.width * 0.6, ob.y + ob.height / 2)
  await sleep(250)
  const seek60 = await snap()
  await pads.nth(1).click()
  await sleep(200)
  const afterCues = await snap()
  check('overview click-to-seek + empty pads create hot cues A/B without moving the main cue', Math.abs(seek25.pos - 0.25 * 22) < 0.8 && Math.abs(seek60.pos - 0.6 * 22) < 0.8 && afterCues.hot[0] > 4 && afterCues.hot[1] > 11 && afterCues.cue === mainCue1 && !afterCues.playing && afterCues.hot[2] === null, `A@${afterCues.hot[0]} B@${afterCues.hot[1]} main cue=${afterCues.cue}`)

  // 3) Play → CUE returns to the main cue; play from the main cue and save empty pad C while playing.
  await playBtn.click()
  await sleep(300)
  await cueBtn.click()
  await sleep(350)
  const backAtMain = await snap()
  await playBtn.click()
  await sleep(800)
  await pads.nth(2).click()
  await sleep(350)
  const afterC = await snap()
  check('play → CUE returns to main cue; empty pad C while playing saves a hot cue without stopping playback; main cue untouched', backAtMain.paused && Math.abs(backAtMain.pos - mainCue1) < 0.05 && afterC.playing && afterC.hot[2] !== null && afterC.hot[2] > 0.5 && afterC.hot[2] < 4 && afterC.cue === mainCue1, `back@${backAtMain.pos} C@${afterC.hot[2]} pos=${afterC.pos} playing=${afterC.playing}`)

  // 4) Trigger hot cue A while playing → jumps and keeps playing; main cue unchanged.
  await pads.nth(0).click()
  await sleep(400)
  const afterHotA = await snap()
  check('hot cue A while playing jumps there and keeps playing; main cue unchanged', afterHotA.playing && Math.abs(afterHotA.pos - (afterHotA.hot[0] + 0.3)) < 0.6 && afterHotA.cue === mainCue1, `pos=${afterHotA.pos} (A=${afterHotA.hot[0]}) cue=${afterHotA.cue}`)

  // 5) Main CUE during playback → returns to original main cue paused.
  await cueBtn.click()
  await sleep(350)
  const afterCue = await snap()
  check('main CUE during playback returns to original main cue and pauses', !afterCue.playing && afterCue.paused && Math.abs(afterCue.pos - mainCue1) < 0.05 && afterCue.cue === mainCue1, `cue=${mainCue1} pos=${afterCue.pos} paused=${afterCue.paused}`)

  // 6) Trigger hot cue B from paused, pause at it, press CUE while paused → original main cue, not overwritten.
  await pads.nth(1).click()
  await sleep(450)
  const hotBPlaying = await snap()
  await playBtn.click()
  await sleep(300)
  const pausedAtB = await snap()
  await cueBtn.click()
  await sleep(450)
  const afterPausedCue = await snap()
  check('after hot cue B, pausing and pressing CUE returns to original main cue without overwriting it', hotBPlaying.playing && pausedAtB.paused && Math.abs(pausedAtB.pos - mainCue1) > 1 && afterPausedCue.paused && !afterPausedCue.playing && Math.abs(afterPausedCue.pos - mainCue1) < 0.05 && afterPausedCue.cue === mainCue1, `B@${pausedAtB.pos} → CUE → pos=${afterPausedCue.pos} cue=${afterPausedCue.cue} (main ${mainCue1})`)

  // 7) Waveform click-to-seek.
  const wb = await wave.boundingBox()
  await page.mouse.click(wb.x + wb.width * 0.7, wb.y + wb.height / 2)
  await sleep(250)
  const seekWave = await snap()
  check('waveform click-to-seek works', Math.abs(seekWave.pos - afterPausedCue.pos) > 0.5 || seekWave.pos > 8, `pos=${seekWave.pos}`)

  // 8) Full page reload + UI load: waveform/overview render, main cue + hot cues restored, CUE still works.
  await sleep(400)
  await page.reload({ waitUntil: 'load' })
  await waitFn(() => window.__mata?.dj?.libraryStore?.tracks?.length >= 1, undefined, 30000)
  await sleep(400)
  await page.mouse.click(900, 520)
  await sleep(300)
  await page.locator('.load-btn').first().click()
  await waitFn(() => window.__mata.dj.deckStore.decks[0].loaded === true && window.__mata.dj.deckStore.decks[0].loading === false, undefined, 20000)
  await sleep(700)
  const reloaded = await ev(() => {
    const { dj } = window.__mata
    const d = dj.deckStore.decks[0]
    const w = document.querySelector('.deck .wave-canvas')
    const wd = w.getContext('2d').getImageData(0, 0, w.width, w.height).data
    let bright = 0
    for (let i = 0; i < wd.length; i += 4) if (wd[i] + wd[i + 1] + wd[i + 2] > 180) bright++
    const o = document.querySelector('.deck .ov-canvas')
    const od = o.getContext('2d').getImageData(0, 0, o.width, o.height).data
    let ovBright = 0
    for (let i = 0; i < od.length; i += 4) if (od[i] + od[i + 1] + od[i + 2] > 180) ovBright++
    return {
      loaded: d.loaded, playing: d.playing, cue: Number(d.cuePoint.toFixed(3)),
      parked: Number(dj.engine.decks[0].currentPositionSec().toFixed(3)),
      hot: d.hotCues.map((c) => (c ? Number(c.position.toFixed(2)) : null)),
      waveIsView: ArrayBuffer.isView(d.analysis?.waveform?.low), waveLen: d.analysis?.waveform?.low?.length ?? 0,
      bright, ovW: o.width, ovBright,
      pads: Array.from(document.querySelector('.deck')?.querySelectorAll('.cue-row .hc') ?? []).filter((b) => b.classList.contains('filled')).length,
    }
  })
  check('after full page reload + UI load: waveform/overview render, main cue + hot cues restored, parked at main cue', reloaded.loaded && reloaded.waveIsView && reloaded.waveLen > 100 && reloaded.bright > 300 && reloaded.ovW > 150 && reloaded.ovBright > 50 && reloaded.pads === 3 && reloaded.hot[0] > 4 && reloaded.hot[1] > 11 && reloaded.hot[2] > 0.5 && Math.abs(reloaded.cue - mainCue1) < 0.002 && Math.abs(reloaded.parked - mainCue1) < 0.05 && !reloaded.playing, `bright=${reloaded.bright} ov=${reloaded.ovW}px/${reloaded.ovBright} pads=${reloaded.pads} cue=${reloaded.cue} parked=${reloaded.parked}`)

  const deckA2 = page.locator('.deck').first()
  await deckA2.locator('.t-btn.play').click()
  await sleep(700)
  await deckA2.locator('.t-btn.cue').click()
  await sleep(350)
  const afterReloadCue = await ev(() => {
    const { dj } = window.__mata
    const d = dj.deckStore.decks[0]
    const t = dj.engine.telemetry[0]
    return { playing: d.playing, paused: d.paused, pos: Number(t.positionSec.toFixed(3)), cue: Number(d.cuePoint.toFixed(3)) }
  })
  check('CUE continues to work after reload (play → CUE returns paused to main cue)', !afterReloadCue.playing && afterReloadCue.paused && Math.abs(afterReloadCue.pos - afterReloadCue.cue) < 0.05, JSON.stringify(afterReloadCue))

  check('no console errors or page errors during the real-user UI flow', logs.length === 0, logs.slice(0, 3).join(' | '))
} catch (err) {
  console.error('REAL USER FLOW ERROR:', err)
  check('real-user UI flow completed without unexpected exception', false, String(err))
} finally {
  await browser.close()
}

const failed = results.filter((r) => !r.ok)
console.log(`\nReal-user browser flow: ${results.length - failed.length}/${results.length} checks passed`)
if (failed.length) {
  console.log('FAILED CHECKS:')
  for (const f of failed) console.log(' -', f.name, f.detail)
  process.exitCode = 1
}
