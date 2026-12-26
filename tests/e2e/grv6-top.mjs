// MATA Sound — DDJ-GRV6 top control section e2e suite (Browse + Groove Circuit).
// Real production build, real WebGL/audio worklets, real library fixtures and UI interactions.
import { chromium } from 'playwright-core'
import fs from 'node:fs'
import path from 'node:path'

const EXE = process.env.CHROME_PATH || '/home/hdlrocha/.cache/ms-playwright/chromium-1259/chrome-linux64/chrome'
const URL = process.env.APP_URL || 'http://127.0.0.1:4173/'
const FIX = path.join(process.cwd(), 'tests/e2e/fixtures')

const results = []
const check = (name, ok, detail = '') => {
  results.push({ name, ok: !!ok, detail })
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  — ' + detail : ''}`)
}
if (!fs.existsSync(path.join(FIX, 'Neon Skyline - C Major Pulse.wav'))) {
  throw new Error('Fixtures missing — run: node tests/e2e/make-fixtures.mjs')
}

const browser = await chromium.launch({
  executablePath: EXE,
  headless: true,
  args: ['--autoplay-policy=no-user-gesture-required', '--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--no-sandbox'],
})
const ctx = await browser.newContext({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1 })
const page = await ctx.newPage()
const consoleErrors = []
page.on('console', (m) => { if (m.type() === 'error') consoleErrors.push(m.text()) })
page.on('pageerror', (e) => consoleErrors.push(`pageerror: ${e.message}`))

const ev = (fn, arg) => page.evaluate(fn, arg)
const waitFn = (fn, arg, timeout = 20000) => page.waitForFunction(fn, arg, { timeout })
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

const UNLOADED = () => {
  const { dj } = window.__mata
  return dj.deckStore.decks.map((d) => ({ loaded: d.loaded, loading: d.loading, playing: d.playing, trackId: d.trackId, title: d.title }))
}

async function loadAndPlay(deck, prefix, pos = 2) {
  return ev(async ({ deck, prefix, pos }) => {
    const { dj } = window.__mata
    const t = dj.libraryStore.tracks.find((x) => x.fileName.startsWith(prefix))
    if (!t) return false
    const ok = await dj.loadTrackToDeck(t.id, deck, { play: false, startSec: pos })
    if (!ok) return false
    dj.seekDeck(deck, pos)
    await dj.playDeck(deck)
    return true
  }, { deck, prefix, pos })
}

async function avgDrumMeter(deck, ms = 420, gap = 45) {
  const vals = []
  const end = Date.now() + ms
  while (Date.now() < end) {
    vals.push(await ev((d) => window.__mata.dj.engine.meters.grooveLayers[d]?.[0] ?? 0, deck))
    await sleep(gap)
  }
  return vals.length ? vals.reduce((a, b) => a + b, 0) / vals.length : 0
}

try {
  /* ============================================================ setup */
  await page.goto(URL, { waitUntil: 'load' })
  await waitFn(() => window.__mata?.dj?.systemStore.booted === true, undefined, 25000)
  await ev(() => window.__mata.midi.setSimulated(true))
  const input = page.locator('input[type=file][multiple]:not([webkitdirectory])')
  await input.setInputFiles([
    'Neon Skyline - C Major Pulse.wav',
    'Velvet Circuit - A Minor Drift.wav',
    'Hyperdrive - F Major Rush.wav',
    'Sunset Tape - D Minor Warmup.wav',
  ].map((f) => path.join(FIX, f)))
  await waitFn(() => window.__mata.dj.libraryStore.analyzedCount >= 4, undefined, 120000)
  const ids = await ev(() => {
    const { dj } = window.__mata
    const pick = (p) => dj.libraryStore.tracks.find((t) => t.fileName.startsWith(p))?.id
    return { neon: pick('Neon'), velvet: pick('Velvet'), hyper: pick('Hyperdrive'), sunset: pick('Sunset') }
  })
  await ev(() => window.__mata.dj.engine.ensureStarted())
  await sleep(250)

  /* ============================================================ 1. layout above all existing controls */
  const layout = await ev(() => {
    const rect = (sel) => {
      const el = document.querySelector(sel)
      if (!el) return null
      const r = el.getBoundingClientRect()
      return { x: r.x, y: r.y, w: r.width, h: r.height, bottom: r.bottom, right: r.right }
    }
    const top = rect('[data-grv6-top]')
    const browse = rect('[data-grv6-browse]')
    const groove = rect('[data-grv6-groove]')
    const toolbar = rect('.topbar')
    const viz = rect('[data-visualizer]')
    const topRow = rect('.top-row')
    const existingKnobs = Array.from(document.querySelectorAll('.knob, .fader-wrap'))
      .filter((el) => !el.closest('[data-grv6-top]'))
      .map((el) => el.getBoundingClientRect().y)
    const loadButtons = Array.from(document.querySelectorAll('[data-load-deck]')).map((el) => ({
      deck: Number(el.getAttribute('data-load-deck')),
      label: el.getAttribute('data-load-label'),
      x: el.getBoundingClientRect().x,
    })).sort((a, b) => a.x - b.x)
    const grooveSelects = document.querySelectorAll('[data-slot-assign]').length
    const rollButtons = document.querySelectorAll('[data-drum-roll]').length
    const swapButtons = document.querySelectorAll('[data-drum-swap]').length
    return {
      top, browse, groove, toolbar, viz, topRow,
      minKnobY: existingKnobs.length ? Math.min(...existingKnobs) : Infinity,
      loadButtons,
      grooveSelects, rollButtons, swapButtons,
      decks: document.querySelectorAll('.deck').length,
      mixer: document.querySelectorAll('.mixer .strip').length,
      visual: !!document.querySelector('[data-visualizer]'),
      groovePanel: !!document.querySelector('.groove'),
      beatfx: !!document.querySelector('.beatfx'),
      scfx: !!document.querySelector('.scfx'),
      pads: !!document.querySelector('.pads'),
      library: !!document.querySelector('.library'),
      controls: {
        discover: !!document.querySelector('[data-browse-discover]'),
        back: !!document.querySelector('[data-browse-back]'),
        view: !!document.querySelector('[data-browse-view-btn]'),
        preview: !!document.querySelector('[data-browse-preview]'),
        rotary: !!document.querySelector('[data-smart-rotary]'),
        push: !!document.querySelector('[data-rotary-push]'),
        gain: !!document.querySelector('[data-groove-gain]'),
        capture: !!document.querySelector('[data-groove-capture]'),
        release: !!document.querySelector('[data-groove-release]'),
        lock: !!document.querySelector('[data-groove-release-lock]'),
      },
    }
  })
  check(
    'T1. new Browse + Groove Circuit section is the very top workspace section above the visualiser and every existing deck/mixer knob, with all existing panels preserved',
    !!layout.top && !!layout.browse && !!layout.groove &&
      layout.top.y >= layout.toolbar.bottom - 1 && layout.top.y < layout.viz.y && layout.viz.y < layout.topRow.y &&
      layout.top.bottom <= layout.viz.y + 1 && layout.top.bottom <= layout.minKnobY &&
      layout.top.right <= 1920 && layout.top.h <= 300 &&
      layout.decks === 4 && layout.mixer === 4 && layout.visual && layout.groovePanel && layout.beatfx && layout.scfx && layout.pads && layout.library,
    `top y=${layout.top?.y.toFixed(0)}–${layout.top?.bottom.toFixed(0)} (${layout.top?.h.toFixed(0)}px) · viz y=${layout.viz?.y.toFixed(0)} · first knob y=${layout.minKnobY.toFixed(0)} · width ${layout.top?.w.toFixed(0)}px`,
  )
  check(
    'T2. all Browse controls and LOAD 3 — LOAD 1 — LOAD 2 — LOAD 4 in physical order; all Groove controls (GAIN, 4× DRUM SWAP + assign, CAPTURE, 4× DRUM ROLL, DRUM RELEASE + LOCK) present',
    layout.controls.discover && layout.controls.back && layout.controls.view && layout.controls.preview &&
      layout.controls.rotary && layout.controls.push && layout.controls.gain && layout.controls.capture &&
      layout.controls.release && layout.controls.lock &&
      JSON.stringify(layout.loadButtons.map((b) => b.label)) === JSON.stringify(['LOAD 3', 'LOAD 1', 'LOAD 2', 'LOAD 4']) &&
      JSON.stringify(layout.loadButtons.map((b) => b.deck)) === JSON.stringify([2, 0, 1, 3]) &&
      layout.grooveSelects === 4 && layout.rollButtons === 4 && layout.swapButtons === 4,
    `load order ${layout.loadButtons.map((b) => b.label).join(' / ')} · swaps ${layout.swapButtons} · assigns ${layout.grooveSelects} · rolls ${layout.rollButtons}`,
  )

  /* ============================================================ 2. Smart Rotary selector + VIEW / BACK / Playlists / Folders / Expanded */
  const initialView = await ev(() => {
    const { dj } = window.__mata
    const lib = dj.libraryStore
    return { view: lib.browseView, panel: lib.panel, selected: lib.selectedTrackId, list: lib.visibleTracks.map((t) => t.id), entries: document.querySelectorAll('[data-browse-list] .entry').length }
  })
  await page.locator('[data-smart-rotary]').dispatchEvent('wheel', { deltaY: 100, bubbles: true, cancelable: true })
  await sleep(120)
  const afterWheel = await ev(() => window.__mata.dj.libraryStore.selectedTrackId)
  await page.locator('[data-smart-rotary]').dispatchEvent('wheel', { deltaY: -100, bubbles: true, cancelable: true })
  await sleep(120)
  const afterWheelBack = await ev(() => window.__mata.dj.libraryStore.selectedTrackId)
  const initialIdx = initialView.list.indexOf(initialView.selected)
  check(
    'B1. Smart Rotary Selector wheel rotation scrolls the real library selection up/down and the top browser list stays in sync',
    initialView.view === 'library' && initialView.entries >= 4 &&
      afterWheel === initialView.list[initialIdx + 1] && afterWheelBack === initialView.list[initialIdx] &&
      (await ev(() => document.querySelector('[data-browse-selected]')?.textContent ?? '')).length > 0,
    `view=${initialView.view} selected ${initialView.list.indexOf(initialView.selected)} → ${initialView.list.indexOf(afterWheel)} → ${initialView.list.indexOf(afterWheelBack)} · entries ${initialView.entries}`,
  )

  await page.locator('[data-smart-rotary]').focus()
  await page.keyboard.press('ArrowDown')
  await sleep(80)
  const afterKeyDown = await ev(() => window.__mata.dj.libraryStore.selectedTrackId)
  await page.keyboard.press('ArrowUp')
  await sleep(80)
  const afterKeyUp = await ev(() => window.__mata.dj.libraryStore.selectedTrackId)
  await page.locator('[data-rotary-down]').click()
  await sleep(80)
  const afterBtnDown = await ev(() => window.__mata.dj.libraryStore.selectedTrackId)
  await page.locator('[data-rotary-up]').click()
  await sleep(80)
  const afterBtnUp = await ev(() => window.__mata.dj.libraryStore.selectedTrackId)
  check(
    'B2. Smart Rotary Selector keyboard arrows and directional ring buttons move the selection through the real library',
    afterKeyDown === initialView.list[initialIdx + 1] && afterKeyUp === initialView.list[initialIdx] &&
      afterBtnDown === initialView.list[initialIdx + 1] && afterBtnUp === initialView.list[initialIdx],
    `keyboard ${initialView.list.indexOf(afterKeyDown)}/${initialView.list.indexOf(afterKeyUp)} · buttons ${initialView.list.indexOf(afterBtnDown)}/${initialView.list.indexOf(afterBtnUp)}`,
  )

  // Hardware Smart Rotary / VIEW / DISCOVER / BACK route through the same browser state.
  const hwBrowse = await ev(async () => {
    const { dj, midi } = window.__mata
    const lib = dj.libraryStore
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
    const before = lib.selectedTrackId
    midi.sim.cc(6, 64, 1) // Smart Rotary clockwise
    await sleep(100)
    const afterRotate = lib.selectedTrackId
    const beforeView = lib.browseView
    midi.sim.inject([0x96, 122, 0x7f]); midi.sim.inject([0x96, 122, 0x00]) // VIEW
    await sleep(100)
    const afterView = lib.browseView
    midi.sim.inject([0x96, 53, 0x7f]); midi.sim.inject([0x96, 53, 0x00]) // DISCOVER
    await sleep(120)
    const discoverOn = lib.discoverOpen
    midi.sim.inject([0x96, 101, 0x7f]); midi.sim.inject([0x96, 101, 0x00]) // BACK
    await sleep(100)
    const afterBack = { view: lib.browseView, discoverOpen: lib.discoverOpen }
    // Return to library view for the next checks.
    while (lib.browseView !== 'library') { lib.cycleBrowseView(); await sleep(30) }
    lib.discoverOpen = false
    lib.browseHistory.length = 0
    lib.ensureSelection()
    return { before, afterRotate, beforeView, afterView, discoverOn, afterBack }
  })
  check(
    'B3. hardware Smart Rotary CC64, VIEW, DISCOVER and BACK messages drive the same live browser state',
    hwBrowse.before !== hwBrowse.afterRotate && hwBrowse.afterView === 'playlists' && hwBrowse.discoverOn === true &&
      hwBrowse.afterBack.discoverOpen === false && hwBrowse.afterBack.view === 'playlists',
    `rotate ${hwBrowse.before}→${hwBrowse.afterRotate} · view ${hwBrowse.beforeView}→${hwBrowse.afterView}→${hwBrowse.afterBack.view} · discover ${hwBrowse.discoverOn}→${hwBrowse.afterBack.discoverOpen}`,
  )

  // VIEW cycles through all four browser layouts (DOM + store synchronized).
  const viewSteps = []
  for (let i = 0; i < 4; i++) {
    await page.locator('[data-browse-view-btn]').click()
    await sleep(110)
    viewSteps.push(await ev(() => {
      const { dj } = window.__mata
      const lib = dj.libraryStore
      return {
        view: lib.browseView,
        panel: lib.panel,
        expanded: lib.expandedList,
        playlistBrowser: !!document.querySelector('[data-browser-view="playlists"]'),
        folderBrowser: !!document.querySelector('[data-browser-view="folders"]'),
        expandedDom: !!document.querySelector('.list-wrap.expanded'),
        chip: document.querySelector('[data-browse-view]')?.textContent?.trim() ?? '',
      }
    }))
  }
  check(
    'B4. VIEW cycles Library track list → Playlist browser → Folder navigation → Expanded track list, synchronized with panel DOM and the selector view chip',
    viewSteps[0].view === 'playlists' && viewSteps[0].panel === 'playlists' && viewSteps[0].playlistBrowser && viewSteps[0].chip === 'PLAYLISTS' &&
      viewSteps[1].view === 'folders' && viewSteps[1].panel === 'folders' && viewSteps[1].folderBrowser && viewSteps[1].chip === 'FOLDERS' &&
      viewSteps[2].view === 'expanded' && viewSteps[2].panel === 'tracks' && viewSteps[2].expanded && viewSteps[2].expandedDom && viewSteps[2].chip === 'EXPANDED' &&
      viewSteps[3].view === 'library' && viewSteps[3].panel === 'tracks' && viewSteps[3].chip === 'LIBRARY',
    viewSteps.map((s) => `${s.view}/${s.chip}${s.expandedDom ? '/expandedDOM' : ''}`).join(' → '),
  )

  // Playlist browser: create, BACK to list, CENTER/RIGHT enter, LEFT back.
  await page.locator('[data-browse-view-btn]').click() // -> playlist browser
  await sleep(120)
  const selectedForPlaylist = await ev(() => window.__mata.dj.libraryStore.selectedTrackId)
  await page.locator('.sidebar input[placeholder="New playlist name"]').fill('Peak Set')
  await page.locator('.sidebar button', { hasText: 'Create' }).click()
  await waitFn(() => window.__mata.dj.libraryStore.playlists.length >= 1, undefined, 5000)
  await sleep(120)
  const playlistId = await ev(() => window.__mata.dj.libraryStore.playlists[0].id)
  const opened = await ev(() => {
    const lib = window.__mata.dj.libraryStore
    return { open: lib.playlistTracksOpen, active: lib.activePlaylistId, selectedPlaylist: lib.selectedPlaylistId, tracks: lib.visibleTracks.map((t) => t.id) }
  })
  await page.locator('[data-browse-back]').click()
  await sleep(110)
  const listMode = await ev(() => {
    const lib = window.__mata.dj.libraryStore
    return {
      open: lib.playlistTracksOpen,
      selectedPlaylist: lib.selectedPlaylistId,
      panel: lib.panel,
      selectedTrack: lib.selectedTrackId,
      cards: document.querySelectorAll('[data-browser-view="playlists"] [data-playlist]').length,
      selectedCard: document.querySelector('[data-browser-view="playlists"] .bc-card.selected')?.getAttribute('data-playlist'),
    }
  })
  await page.locator('[data-rotary-push]').click()
  await sleep(110)
  const reopened = await ev(() => {
    const lib = window.__mata.dj.libraryStore
    return { open: lib.playlistTracksOpen, active: lib.activePlaylistId }
  })
  await page.locator('[data-rotary-left]').click()
  await sleep(110)
  const leftBack = await ev(() => window.__mata.dj.libraryStore.playlistTracksOpen)
  check(
    'B5. Playlist browser opens, stores the playlist, BACK/LEFT return to the playlist list preserving selection, and selector push/right enters the selected playlist',
    opened.open && opened.active === playlistId && opened.selectedPlaylist === playlistId && opened.tracks.includes(selectedForPlaylist) &&
      !listMode.open && listMode.panel === 'playlists' && listMode.selectedPlaylist === playlistId && listMode.selectedTrack === selectedForPlaylist &&
      listMode.cards >= 1 && listMode.selectedCard === playlistId &&
      reopened.open && reopened.active === playlistId && leftBack === false,
    `playlist ${playlistId} · opened tracks=${opened.tracks.length} · list card=${listMode.selectedCard} · reopened active=${reopened.active} · leftBack open=${leftBack}`,
  )

  // Folder navigation: rotate categories, enter with RIGHT, enter applies real filtered list, BACK returns to category list.
  await page.locator('[data-browse-back]').click() // back to library view (history)
  await sleep(110)
  // cycle VIEW to folders
  for (let i = 0; i < 4; i++) {
    if (await ev(() => window.__mata.dj.libraryStore.browseView === 'folders')) break
    await page.locator('[data-browse-view-btn]').click()
    await sleep(100)
  }
  const folderList0 = await ev(() => {
    const lib = window.__mata.dj.libraryStore
    return { view: lib.browseView, entries: lib.folderEntries, selectedFolder: lib.selectedFolderId, cards: document.querySelectorAll('[data-browser-view="folders"] [data-folder]').length }
  })
  await page.locator('[data-rotary-down]').click()
  await sleep(90)
  const folderAfterDown = await ev(() => window.__mata.dj.libraryStore.selectedFolderId)
  const targetFolder = folderList0.entries.find((f) => !f.virtual && f.id === 'Neon Skyline')?.id ?? folderList0.entries.find((f) => !f.virtual)?.id
  await ev((id) => { window.__mata.dj.libraryStore.selectedFolderId = id }, targetFolder)
  await sleep(60)
  await page.locator('[data-rotary-push]').click()
  await sleep(140)
  const enteredFolder = await ev(() => {
    const { dj } = window.__mata
    const lib = dj.libraryStore
    return { open: lib.folderTracksOpen, active: lib.activeFolderId, tracks: lib.visibleTracks.map((t) => ({ id: t.id, artist: t.artist, folder: t.folder })) }
  })
  await page.locator('[data-browse-back]').click()
  await sleep(110)
  const folderBack = await ev(() => {
    const lib = window.__mata.dj.libraryStore
    return { open: lib.folderTracksOpen, selectedFolder: lib.selectedFolderId, panel: lib.panel, cards: document.querySelectorAll('[data-browser-view="folders"] [data-folder]').length }
  })
  check(
    'B6. Folder navigation lists real library categories, rotary moves/enters the selected folder with a real filtered track list, and BACK returns to the folder list with selection preserved',
    folderList0.view === 'folders' && folderList0.entries.length >= 3 && folderList0.cards === folderList0.entries.length &&
      folderAfterDown !== folderList0.selectedFolder &&
      enteredFolder.open && enteredFolder.active === targetFolder && enteredFolder.tracks.length >= 1 &&
      enteredFolder.tracks.every((t) => (t.folder || t.artist) === targetFolder) &&
      !folderBack.open && folderBack.panel === 'folders' && folderBack.selectedFolder === targetFolder && folderBack.cards === folderList0.entries.length,
    `entries=${folderList0.entries.length} · active=${enteredFolder.active} tracks=${enteredFolder.tracks.length} · back selected=${folderBack.selectedFolder}`,
  )

  // BACK at root never closes the browser; reset to library view.
  await page.locator('[data-browse-back]').click()
  await sleep(80)
  for (let i = 0; i < 12; i++) {
    await page.locator('[data-browse-back]').click()
    await sleep(25)
  }
  const rootState = await ev(() => ({
    top: !!document.querySelector('[data-grv6-top]'),
    view: window.__mata.dj.libraryStore.browseView,
    panel: window.__mata.dj.libraryStore.panel,
    url: location.hash,
  }))
  check(
    'B7. repeated BACK presses at the browser root never close or navigate away from the workspace',
    rootState.top && rootState.view === 'library' && rootState.panel === 'tracks' && (rootState.url === '#/' || rootState.url === ''),
    JSON.stringify(rootState),
  )

  /* ============================================================ 3. DISCOVER — real recommendations from playing tracks */
  await loadAndPlay(0, 'Neon', 2)
  await sleep(350)
  await waitFn((id) => window.__mata.dj.libraryStore.discoverSeedIds.includes(id), ids.neon, 5000)
  await ev((id) => { window.__mata.dj.libraryStore.selectedTrackId = id }, ids.velvet)
  await sleep(80)
  await page.locator('[data-browse-discover]').click()
  await sleep(220)
  const discover = await ev(() => {
    const { dj } = window.__mata
    const lib = dj.libraryStore
    const recs = lib.discoverRecommendations.map((r) => ({ id: r.track.id, title: r.track.title, score: r.score, reasons: r.reasons }))
    return {
      open: lib.discoverOpen,
      seeds: [...lib.discoverSeedIds],
      basedOnPlaying: lib.discoverBasedOnPlaying,
      recs,
      selected: lib.selectedTrackId,
      uiEntries: Array.from(document.querySelectorAll('[data-browse-list] [data-entry-kind="recommendation"]')).map((e) => ({ id: e.getAttribute('data-entry-id'), selected: e.getAttribute('data-entry-selected') })),
      banner: !!document.querySelector('[data-discover-panel]'),
      libraryRows: document.querySelectorAll('.library .track-row').length,
      topTitle: document.querySelector('[data-browse-selected]')?.textContent?.trim() ?? '',
    }
  })
  const firstRec = discover.recs[0]
  const secondRec = discover.recs[1] ?? discover.recs[0]
  check(
    'D1. DISCOVER opens a real Discover panel seeded by the currently playing deck track (not fake/demo content) and lists scored library recommendations with reasons',
    discover.open && discover.basedOnPlaying && discover.seeds.length === 1 && discover.seeds[0] === ids.neon &&
      discover.recs.length >= 2 && discover.recs.every((r) => r.id !== ids.neon && r.reasons.length > 0) &&
      discover.recs[0].reasons.some((x) => /Key|Tempo|Same key|BPM/i.test(x)) &&
      discover.uiEntries.length === discover.recs.length && discover.banner && discover.libraryRows === discover.recs.length &&
      discover.selected === firstRec.id && discover.topTitle === firstRec.title,
    `seeds=${discover.seeds.join(',')} · recs=${discover.recs.map((r) => r.title + ':' + r.score).join(', ')} · selected="${discover.topTitle}"`,
  )
  // Select recommendation through the top list and load it directly to Deck B via LOAD 2.
  await page.locator(`[data-browse-list] [data-entry-id="${secondRec.id}"]`).click()
  await sleep(80)
  const selectedRec = await ev(() => window.__mata.dj.libraryStore.selectedTrackId)
  await page.locator('[data-load-deck="1"]').click()
  await waitFn((id) => {
    const d = window.__mata.dj.deckStore.decks[1]
    return d.loaded && !d.loading && d.trackId === id
  }, secondRec.id, 15000)
  const deckB = await ev(() => {
    const { dj } = window.__mata
    const d = dj.deckStore.decks[1]
    const btn = document.querySelector('[data-load-deck="1"]')
    return { id: d.trackId, title: d.title, btnText: btn?.textContent ?? '', loadedTxt: btn?.querySelector('.load-track')?.textContent?.trim() ?? '' }
  })
  check(
    'D2. selecting a recommendation and pressing LOAD 2 loads that real track into Deck 2 and shows its information on the LOAD button',
    selectedRec === secondRec.id && deckB.id === secondRec.id && deckB.title === secondRec.title &&
      deckB.btnText.includes(secondRec.title) && deckB.loadedTxt === secondRec.title,
    `selected ${secondRec.title} → Deck B "${deckB.title}" · button "${deckB.loadedTxt}"`,
  )
  // BACK closes Discover and restores the previous selection (Velvet).
  await page.locator('[data-browse-back]').click()
  await sleep(150)
  const afterDiscoverBack = await ev(() => {
    const lib = window.__mata.dj.libraryStore
    return { open: lib.discoverOpen, selected: lib.selectedTrackId, banner: !!document.querySelector('[data-discover-panel]') }
  })
  check(
    'D3. BACK closes Discover and restores the browser selection that was active before opening it',
    !afterDiscoverBack.open && !afterDiscoverBack.banner && afterDiscoverBack.selected === ids.velvet,
    `open=${afterDiscoverBack.open} selected=${afterDiscoverBack.selected}`,
  )

  /* ============================================================ 4. PREVIEW — dedicated cue/phones path, progress, pause/stop */
  await ev(() => {
    const { dj } = window.__mata
    for (let d = 0; d < 4; d++) dj.pauseDeck(d)
  })
  await sleep(850) // let master meters decay; preview must not feed master
  await ev((id) => { window.__mata.dj.libraryStore.selectedTrackId = id }, ids.sunset)
  await sleep(80)
  const masterBeforePreview = await ev(() => ({ ...window.__mata.dj.engine.meters.master }))
  await page.locator('[data-browse-preview]').click()
  await waitFn(() => {
    const p = window.__mata.dj.engine.preview
    const lib = window.__mata.dj.libraryStore
    return !!p && p.active && p.playing && lib.previewTrackId === lib.selectedTrackId
  }, undefined, 10000)
  await sleep(420)
  const previewOn = await ev(() => {
    const { dj } = window.__mata
    const p = dj.engine.preview
    const lib = dj.libraryStore
    const track = lib.trackById(lib.previewTrackId)
    return {
      active: p.active,
      playing: p.playing,
      paused: p.paused,
      time: p.currentTime,
      duration: p.duration,
      progress: p.progress,
      id: lib.previewTrackId,
      title: track?.title,
      uiTitle: document.querySelector('[data-preview-title]')?.textContent?.trim() ?? '',
      uiProgress: Number(document.querySelector('[data-preview-progress]')?.getAttribute('data-progress') ?? 0),
      master: { ...dj.engine.meters.master },
      deckTracks: dj.deckStore.decks.map((d) => d.trackId),
      deckA: { title: dj.deckStore.decks[0].title, loaded: dj.deckStore.decks[0].loaded },
    }
  })
  check(
    'P1. PREVIEW starts the selected track on the dedicated cue/phones preview player without loading a deck or feeding the Master bus; title and progress are shown',
    previewOn.active && previewOn.playing && !previewOn.paused && previewOn.id === ids.sunset && previewOn.title === 'D Minor Warmup' &&
      previewOn.time > 0.2 && previewOn.time < previewOn.duration && previewOn.progress > 0.005 &&
      previewOn.uiTitle.includes(previewOn.title) && previewOn.uiProgress > 0.003 &&
      previewOn.master.peak < Math.max(0.02, masterBeforePreview.peak + 0.01) &&
      previewOn.deckTracks[0] === ids.neon && previewOn.deckTracks[1] === secondRec.id && previewOn.deckTracks[2] !== ids.sunset && previewOn.deckTracks[3] !== ids.sunset,
    `playing "${previewOn.uiTitle}" ${previewOn.time.toFixed(2)}/${previewOn.duration.toFixed(2)}s · uiProgress=${previewOn.uiProgress} · master peak ${masterBeforePreview.peak.toFixed(4)}→${previewOn.master.peak.toFixed(4)} · decks unchanged`,
  )
  await page.locator('[data-preview-pause]').click()
  await sleep(180)
  const previewPaused = await ev(() => {
    const p = window.__mata.dj.engine.preview
    return { active: p.active, playing: p.playing, paused: p.paused, time: p.currentTime, label: document.querySelector('[data-preview-pause]')?.textContent?.trim() ?? '' }
  })
  await sleep(240)
  const previewPausedLater = await ev(() => window.__mata.dj.engine.preview.currentTime)
  await page.locator('[data-preview-pause]').click()
  await sleep(260)
  const previewResumed = await ev(() => {
    const p = window.__mata.dj.engine.preview
    return { active: p.active, playing: p.playing, paused: p.paused, time: p.currentTime }
  })
  check(
    'P2. PREVIEW pause holds the position (RESUME label) and resume continues playback from there',
    previewPaused.active && !previewPaused.playing && previewPaused.paused && previewPaused.label.includes('RESUME') &&
      Math.abs(previewPausedLater - previewPaused.time) < 0.02 &&
      previewResumed.active && previewResumed.playing && !previewResumed.paused && previewResumed.time > previewPaused.time + 0.15,
    `paused at ${previewPaused.time.toFixed(2)} (held ${previewPausedLater.toFixed(2)}) → resumed ${previewResumed.time.toFixed(2)}`,
  )
  await page.locator('[data-browse-preview]').click()
  await sleep(150)
  const previewStoppedByToggle = await ev(() => {
    const { dj } = window.__mata
    const p = dj.engine.preview
    return { active: p.active, playing: p.playing, lib: dj.libraryStore.previewTrackId }
  })
  await page.locator('[data-browse-preview]').click()
  await waitFn(() => window.__mata.dj.engine.preview.playing === true, undefined, 8000)
  await page.locator('[data-preview-stop]').click()
  await sleep(150)
  const previewStoppedByBtn = await ev(() => {
    const { dj } = window.__mata
    const p = dj.engine.preview
    return { active: p.active, playing: p.playing, lib: dj.libraryStore.previewTrackId }
  })
  check(
    'P3. pressing PREVIEW again stops a playing preview (consistent toggle) and the STOP control stops a re-started preview',
    !previewStoppedByToggle.active && !previewStoppedByToggle.playing && previewStoppedByToggle.lib === null &&
      !previewStoppedByBtn.active && !previewStoppedByBtn.playing && previewStoppedByBtn.lib === null,
    `toggle stop active=${previewStoppedByToggle.active} lib=${previewStoppedByToggle.lib} · STOP active=${previewStoppedByBtn.active} lib=${previewStoppedByBtn.lib}`,
  )

  /* ============================================================ 5. LOAD 1–4, safe replacement, double-press instant double */
  // LOAD 3 -> Deck C, LOAD 4 -> Deck D, LOAD 2 -> Deck B (paused/non-playing safe immediate replace)
  await ev((id) => { window.__mata.dj.libraryStore.selectedTrackId = id }, ids.hyper)
  await sleep(60)
  await page.locator('[data-load-deck="2"]').click()
  await waitFn((id) => {
    const d = window.__mata.dj.deckStore.decks[2]
    return d.loaded && !d.loading && d.trackId === id
  }, ids.hyper, 15000)
  const loadC = await ev(() => {
    const d = window.__mata.dj.deckStore.decks[2]
    const btn = document.querySelector('[data-load-deck="2"]')
    return { id: d.trackId, title: d.title, label: btn?.getAttribute('data-load-label'), text: btn?.querySelector('.load-track')?.textContent?.trim() ?? '' }
  })
  await ev((id) => { window.__mata.dj.libraryStore.selectedTrackId = id }, ids.sunset)
  await sleep(60)
  await page.locator('[data-load-deck="3"]').click()
  await waitFn((id) => {
    const d = window.__mata.dj.deckStore.decks[3]
    return d.loaded && !d.loading && d.trackId === id
  }, ids.sunset, 15000)
  const loadD = await ev(() => {
    const d = window.__mata.dj.deckStore.decks[3]
    const btn = document.querySelector('[data-load-deck="3"]')
    return { id: d.trackId, title: d.title, label: btn?.getAttribute('data-load-label'), text: btn?.querySelector('.load-track')?.textContent?.trim() ?? '' }
  })
  await ev((id) => { window.__mata.dj.libraryStore.selectedTrackId = id }, ids.velvet)
  await sleep(60)
  await page.locator('[data-load-deck="1"]').click()
  await waitFn((id) => {
    const d = window.__mata.dj.deckStore.decks[1]
    return d.loaded && !d.loading && d.trackId === id
  }, ids.velvet, 15000)
  const loadB = await ev(() => {
    const d = window.__mata.dj.deckStore.decks[1]
    return { id: d.trackId, title: d.title, text: document.querySelector('[data-load-deck="1"] .load-track')?.textContent?.trim() ?? '' }
  })
  check(
    'L1. LOAD 3 / LOAD 4 / LOAD 2 load the selected track into Deck 3 / 4 / 2 through the existing deck-loading path and update the deck interface immediately',
    loadC.label === 'LOAD 3' && loadC.id === ids.hyper && loadC.text === loadC.title &&
      loadD.label === 'LOAD 4' && loadD.id === ids.sunset && loadD.text === loadD.title &&
      loadB.id === ids.velvet && loadB.text === loadB.title,
    `LOAD 3→Deck C "${loadC.title}" · LOAD 4→Deck D "${loadD.title}" · LOAD 2→Deck B "${loadB.title}"`,
  )
  // Safe loading: replacing a playing deck needs a second press within the arm window.
  await loadAndPlay(0, 'Neon', 2)
  await sleep(220)
  await ev((id) => { window.__mata.dj.libraryStore.selectedTrackId = id }, ids.hyper)
  await sleep(60)
  await page.locator('[data-load-deck="0"]').click()
  await sleep(180)
  const armedState = await ev(() => {
    const { dj } = window.__mata
    const btn = document.querySelector('[data-load-deck="0"]')
    return {
      trackId: dj.deckStore.decks[0].trackId,
      playing: dj.deckStore.decks[0].playing,
      armed: dj.libraryStore.loadArmedDecks[0],
      dataArmed: btn?.getAttribute('data-load-armed'),
      cls: btn?.className ?? '',
    }
  })
  await page.locator('[data-load-deck="0"]').click()
  await waitFn((id) => {
    const d = window.__mata.dj.deckStore.decks[0]
    return d.loaded && !d.loading && d.trackId === id
  }, ids.hyper, 15000)
  const confirmedLoad = await ev(() => {
    const { dj } = window.__mata
    return {
      trackId: dj.deckStore.decks[0].trackId,
      playing: dj.deckStore.decks[0].playing,
      armed: dj.libraryStore.loadArmedDecks[0],
      dataArmed: document.querySelector('[data-load-deck="0"]')?.getAttribute('data-load-armed'),
    }
  })
  check(
    'L2. single LOAD on a deck playing another track arms a confirmation (deck keeps playing, button shows armed); the second press replaces the track and disarms',
    armedState.trackId === ids.neon && armedState.playing && armedState.armed && armedState.dataArmed === 'true' && armedState.cls.includes('armed') &&
      confirmedLoad.trackId === ids.hyper && !confirmedLoad.armed && confirmedLoad.dataArmed === 'false',
    `first press kept "${armedState.trackId === ids.neon ? 'Neon' : armedState.trackId}" playing (armed=${armedState.armed}) · second loaded "${confirmedLoad.trackId}"`,
  )
  // Double-press Instant Double: play Neon on Deck C; select Neon; double-press LOAD 4 -> Deck D follows same position and plays.
  await loadAndPlay(2, 'Neon', 4)
  await sleep(180)
  // Performance settings on the source deck must be copied to the Instant Double target.
  await ev(() => {
    const { dj } = window.__mata
    dj.cycleTempoRange(2) // ±6 → ±10 %
    dj.setPitch(2, 2.5)
    if (!dj.deckStore.decks[2].keyLock) dj.toggleKeyLock(2)
    dj.setKeyShift(2, 2)
  })
  await sleep(160)
  await ev((id) => { window.__mata.dj.libraryStore.selectedTrackId = id }, ids.neon)
  await sleep(60)
  const beforeDouble = await ev(() => {
    const { dj } = window.__mata
    return {
      cPos: dj.exactPosition(2),
      cPlaying: dj.deckStore.decks[2].playing,
      cPitch: dj.deckStore.decks[2].pitch,
      cKeyLock: dj.deckStore.decks[2].keyLock,
      cKeyShift: dj.deckStore.decks[2].keyShift,
      cTempoRange: dj.deckStore.decks[2].tempoRange,
      dTrack: dj.deckStore.decks[3].trackId,
      dPlaying: dj.deckStore.decks[3].playing,
    }
  })
  const load4 = page.locator('[data-load-deck="3"]')
  await load4.click()
  await sleep(70)
  await load4.click()
  await waitFn((id) => {
    const d = window.__mata.dj.deckStore.decks[3]
    return d.loaded && !d.loading && d.trackId === id && d.playing
  }, ids.neon, 20000)
  await sleep(180)
  const afterDouble = await ev(() => {
    const { dj } = window.__mata
    return {
      cPos: dj.exactPosition(2),
      cPlaying: dj.deckStore.decks[2].playing,
      cPosAfter: dj.exactPosition(2),
      dTrack: dj.deckStore.decks[3].trackId,
      dPlaying: dj.deckStore.decks[3].playing,
      dPos: dj.exactPosition(3),
      dTitle: dj.deckStore.decks[3].title,
      dPitch: dj.deckStore.decks[3].pitch,
      dKeyLock: dj.deckStore.decks[3].keyLock,
      dKeyShift: dj.deckStore.decks[3].keyShift,
      dTempoRange: dj.deckStore.decks[3].tempoRange,
      dSync: dj.deckStore.decks[3].sync,
      dGridBpm: dj.deckStore.decks[3].grid?.bpm ?? 0,
      cGridBpm: dj.deckStore.decks[2].grid?.bpm ?? 0,
    }
  })
  check(
    'L3. double-press LOAD 4 performs an Instant Double: Deck D loads the playing track at the source deck position/state and copies pitch, key lock/shift, tempo range and beat grid while the source deck keeps playing',
    afterDouble.cPlaying && afterDouble.dTrack === ids.neon && afterDouble.dPlaying && afterDouble.dTitle === 'C Major Pulse' &&
      Math.abs(afterDouble.dPos - afterDouble.cPos) < 0.45 && afterDouble.cPos > beforeDouble.cPos &&
      afterDouble.dPitch === beforeDouble.cPitch && afterDouble.dKeyLock === beforeDouble.cKeyLock &&
      afterDouble.dKeyShift === beforeDouble.cKeyShift && afterDouble.dTempoRange === beforeDouble.cTempoRange &&
      afterDouble.dSync === false && Math.abs(afterDouble.dGridBpm - afterDouble.cGridBpm) < 0.001,
    `Deck C ${beforeDouble.cPos.toFixed(2)}→${afterDouble.cPos.toFixed(2)}s pitch ${beforeDouble.cPitch}% keylock ${beforeDouble.cKeyLock} keyshift ${beforeDouble.cKeyShift} range ±${beforeDouble.cTempoRange}% · Deck D pos=${afterDouble.dPos.toFixed(2)}s (Δ=${Math.abs(afterDouble.dPos - afterDouble.cPos).toFixed(2)}s) pitch ${afterDouble.dPitch}% keylock ${afterDouble.dKeyLock} keyshift ${afterDouble.dKeyShift} range ±${afterDouble.dTempoRange}% grid ${afterDouble.dGridBpm.toFixed(2)} playing=${afterDouble.dPlaying}`,
  )
  // Double-press load-and-play on an empty/paused deck without a playing source.
  await ev(() => window.__mata.dj.unloadDeck(1))
  await sleep(120)
  await ev((id) => { window.__mata.dj.libraryStore.selectedTrackId = id }, ids.sunset)
  await sleep(60)
  const load2 = page.locator('[data-load-deck="1"]')
  await load2.click()
  await sleep(70)
  await load2.click()
  await waitFn((id) => {
    const d = window.__mata.dj.deckStore.decks[1]
    return d.loaded && !d.loading && d.trackId === id && d.playing
  }, ids.sunset, 20000)
  const doublePlay = await ev(() => {
    const d = window.__mata.dj.deckStore.decks[1]
    return { id: d.trackId, playing: d.playing, title: d.title }
  })
  check(
    'L4. double-press LOAD 2 on an empty deck loads the selected track and starts playback (load-and-play double-press)',
    doublePlay.id === ids.sunset && doublePlay.playing && doublePlay.title === 'D Minor Warmup',
    `Deck B "${doublePlay.title}" playing=${doublePlay.playing}`,
  )

  /* ============================================================ 6. Groove Circuit — GAIN, CAPTURE, DRUM SWAP, DRUM ROLL, DRUM RELEASE + LOCK */
  await ev(() => {
    const { dj } = window.__mata
    for (let d = 0; d < 4; d++) dj.pauseDeck(d)
  })
  await loadAndPlay(0, 'Neon', 2)
  const grooveStart = Date.now()
  await page.locator('[data-groove-deck="0"]').click()
  await sleep(260)
  const grooveInitial = await ev(() => {
    const { dj } = window.__mata
    const gs = dj.grooveStore.decks[0]
    return { target: dj.grooveStore.targetDeck, knob: gs.drumGainKnob, master: dj.mixerStore.mixer.masterLevel, playing: dj.deckStore.decks[0].playing, swapDisabled: Array.from(document.querySelectorAll('[data-drum-swap]')).map((b) => b.disabled) }
  })
  const knobDial = page.locator('.gain-cell .knob-dial')
  const knobBox = await knobDial.boundingBox()
  const meterBeforeGain = await avgDrumMeter(0, 420)
  // Drag GAIN down (~0.5 → low) and check the real Groove drum meter drops; master/deck volumes unchanged.
  await page.mouse.move(knobBox.x + knobBox.width / 2, knobBox.y + knobBox.height / 2)
  await page.mouse.down()
  await page.mouse.move(knobBox.x + knobBox.width / 2, knobBox.y + knobBox.height / 2 + 72, { steps: 8 })
  await page.mouse.up()
  await sleep(220)
  const gainLow = await ev(() => {
    const { dj } = window.__mata
    const gs = dj.grooveStore.decks[0]
    return { knob: gs.drumGainKnob, master: dj.mixerStore.mixer.masterLevel, masterPeak: dj.engine.meters.master.peak, deckPlaying: dj.deckStore.decks[0].playing, display: document.querySelector('[data-groove-gain] .knob-value')?.textContent?.trim() ?? '' }
  })
  const meterAtLowGain = await avgDrumMeter(0, 420)
  await page.locator('.gain-cell .knob').dblclick()
  await sleep(160)
  const gainReset = await ev(() => window.__mata.dj.grooveStore.decks[0].drumGainKnob)
  check(
    'G1. GAIN knob controls the real Groove Circuit drums/loop signal level in real time (meter drops) without changing master/deck volume or stopping playback; double-click resets to centre unity',
    grooveInitial.target === 0 && grooveInitial.knob === 0.5 && grooveInitial.swapDisabled.every(Boolean) &&
      gainLow.knob < 0.32 && gainLow.master === grooveInitial.master && gainLow.deckPlaying &&
      gainLow.masterPeak > 0.004 && gainLow.display.length > 0 &&
      meterAtLowGain < meterBeforeGain * 0.65 && gainReset === 0.5,
    `knob 0.5→${gainLow.knob.toFixed(2)} (${gainLow.display}) · drums meter ${meterBeforeGain.toFixed(4)}→${meterAtLowGain.toFixed(4)} · master level ${gainLow.master}/${grooveInitial.master} · peak ${gainLow.masterPeak.toFixed(3)}`,
  )

  // DRUM ROLL 1–4: hold each section, synchronized subdivision, LED active, clean release.
  const rollResults = []
  const rollBeatsExpected = [1 / 8, 1 / 4, 1 / 2, 1]
  for (let i = 0; i < 4; i++) {
    const btn = page.locator(`[data-drum-roll="${i}"]`)
    const box = await btn.boundingBox()
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
    await page.mouse.down()
    await sleep(150)
    const during = await ev((idx) => {
      const { dj } = window.__mata
      const b = document.querySelector(`[data-drum-roll="${idx}"]`)
      return { beats: dj.grooveStore.decks[0].drumRollBeats, cls: b?.className ?? '', peak: dj.engine.meters.master.peak, playing: dj.deckStore.decks[0].playing }
    }, i)
    await page.mouse.up()
    await sleep(110)
    const after = await ev(() => ({ beats: window.__mata.dj.grooveStore.decks[0].drumRollBeats, playing: window.__mata.dj.deckStore.decks[0].playing }))
    rollResults.push({ i, during, after })
  }
  check(
    'G2. all four DRUM ROLL controls hold different beat-synced subdivisions (1/8, 1/4, 1/2, 1 beat), show active LED animation while held, stop cleanly on release and keep deck/master audio flowing',
    rollResults.every((r) => Math.abs(r.during.beats - rollBeatsExpected[r.i]) < 1e-9 && r.during.cls.includes('on') && r.during.cls.includes('blink') &&
      r.during.peak > 0.003 && r.during.playing && r.after.beats === 0 && r.after.playing),
    rollResults.map((r) => `${r.i}:${r.during.beats}→${r.after.beats}`).join(' · '),
  )

  // DRUM RELEASE hold (echo + reverb mode) and LOCK latch.
  const releaseBox = await page.locator('[data-groove-release]').boundingBox()
  await page.mouse.move(releaseBox.x + releaseBox.width / 2, releaseBox.y + releaseBox.height / 2)
  await page.mouse.down()
  await sleep(140)
  const releaseEchoOn = await ev(() => {
    const { dj } = window.__mata
    const btn = document.querySelector('[data-groove-release]')
    return { release: dj.grooveStore.decks[0].drumRelease, active: btn?.getAttribute('data-release-active'), cls: btn?.className ?? '', peak: dj.engine.meters.master.peak }
  })
  await page.mouse.up()
  await sleep(130)
  const releaseEchoOff = await ev(() => window.__mata.dj.grooveStore.decks[0].drumRelease)
  await page.locator('[data-groove-release-mode]').click()
  await sleep(90)
  const reverbMode = await ev(() => {
    const { dj } = window.__mata
    return { mode: dj.grooveStore.decks[0].drumReleaseMode, label: document.querySelector('[data-groove-release-mode]')?.textContent?.trim() ?? '' }
  })
  await page.mouse.move(releaseBox.x + releaseBox.width / 2, releaseBox.y + releaseBox.height / 2)
  await page.mouse.down()
  await sleep(140)
  const releaseReverbOn = await ev(() => ({ release: window.__mata.dj.grooveStore.decks[0].drumRelease, peak: window.__mata.dj.engine.meters.master.peak }))
  await page.mouse.up()
  await sleep(120)
  const releaseReverbOff = await ev(() => window.__mata.dj.grooveStore.decks[0].drumRelease)
  await page.locator('[data-groove-release-lock]').click()
  await sleep(160)
  const lockOn = await ev(() => {
    const { dj } = window.__mata
    const gs = dj.grooveStore.decks[0]
    const lockBtn = document.querySelector('[data-groove-release-lock]')
    const relBtn = document.querySelector('[data-groove-release]')
    return {
      lock: gs.drumReleaseLock,
      release: gs.drumRelease,
      mode: gs.drumReleaseMode,
      lockCls: lockBtn?.className ?? '',
      lockData: lockBtn?.getAttribute('data-lock-active'),
      relCls: relBtn?.className ?? '',
      relData: relBtn?.getAttribute('data-release-active'),
      playing: dj.deckStore.decks[0].playing,
      pos: dj.exactPosition(0),
    }
  })
  await sleep(320)
  const lockHeld = await ev(() => {
    const { dj } = window.__mata
    return { lock: dj.grooveStore.decks[0].drumReleaseLock, release: dj.grooveStore.decks[0].drumRelease, playing: dj.deckStore.decks[0].playing, pos: dj.exactPosition(0) }
  })
  await page.locator('[data-groove-release-lock]').click()
  await sleep(140)
  const lockOff = await ev(() => {
    const { dj } = window.__mata
    const gs = dj.grooveStore.decks[0]
    return { lock: gs.drumReleaseLock, release: gs.drumRelease, playing: dj.deckStore.decks[0].playing, lockData: document.querySelector('[data-groove-release-lock]')?.getAttribute('data-lock-active') }
  })
  check(
    'G3. DRUM RELEASE works as a hold effect in Echo and Reverb modes; LOCK latches it with a distinct locked visual state, stays active after release without stopping the deck, and unlocking returns to normal',
    releaseEchoOn.release === 1 && releaseEchoOn.active === 'true' && releaseEchoOn.cls.includes('on') && releaseEchoOn.peak > 0.003 &&
      releaseEchoOff === 0 && reverbMode.mode === 2 && reverbMode.label === 'REVERB' &&
      releaseReverbOn.release === 2 && releaseReverbOn.peak > 0.003 && releaseReverbOff === 0 &&
      lockOn.lock && lockOn.release === 2 && lockOn.lockCls.includes('locked') && lockOn.lockCls.includes('on') && lockOn.lockData === 'true' &&
      lockOn.relData === 'true' && lockOn.relCls.includes('locked') &&
      lockHeld.lock && lockHeld.release === 2 && lockHeld.playing && lockHeld.pos > lockOn.pos + 0.1 &&
      !lockOff.lock && lockOff.release === 0 && lockOff.playing && lockOff.lockData === 'false',
    `echo ${releaseEchoOn.release}→${releaseEchoOff} · reverb ${releaseReverbOn.release}→${releaseReverbOff} · lock ${lockOn.lock}/${lockHeld.release}/locked-cls · deck pos ${lockOn.pos.toFixed(2)}→${lockHeld.pos.toFixed(2)} · off release=${lockOff.release}`,
  )

  // Hardware hold-to-lock gesture + Shift+L keyboard shortcut for LOCK.
  const hwLock = await ev(async () => {
    const { dj, midi } = window.__mata
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
    const sim = midi.sim
    sim.inject([0x90, 36, 0x7f])
    await sleep(780)
    const held = {
      lock: dj.grooveStore.decks[0].drumReleaseLock,
      release: dj.grooveStore.decks[0].drumRelease,
      mode: dj.grooveStore.decks[0].drumReleaseMode,
      playing: dj.deckStore.decks[0].playing,
      pos: dj.exactPosition(0),
    }
    sim.inject([0x90, 36, 0x00])
    await sleep(160)
    const afterRelease = {
      lock: dj.grooveStore.decks[0].drumReleaseLock,
      release: dj.grooveStore.decks[0].drumRelease,
      playing: dj.deckStore.decks[0].playing,
      pos: dj.exactPosition(0),
    }
    sim.inject([0x90, 36, 0x7f])
    await sleep(70)
    sim.inject([0x90, 36, 0x00])
    await sleep(140)
    const unlockedByPress = {
      lock: dj.grooveStore.decks[0].drumReleaseLock,
      release: dj.grooveStore.decks[0].drumRelease,
    }
    dj.setFocusedDeck(0)
    return { held, afterRelease, unlockedByPress }
  })
  await page.keyboard.down('Shift')
  await page.keyboard.press('KeyL')
  await page.keyboard.up('Shift')
  await sleep(150)
  const kbLockOn = await ev(() => ({
    lock: window.__mata.dj.grooveStore.decks[0].drumReleaseLock,
    release: window.__mata.dj.grooveStore.decks[0].drumRelease,
    label: document.querySelector('[data-groove-release-lock]')?.textContent?.trim() ?? '',
  }))
  await page.keyboard.down('Shift')
  await page.keyboard.press('KeyL')
  await page.keyboard.up('Shift')
  await sleep(150)
  const kbLockOff = await ev(() => ({
    lock: window.__mata.dj.grooveStore.decks[0].drumReleaseLock,
    release: window.__mata.dj.grooveStore.decks[0].drumRelease,
  }))
  check(
    'G3b. DRUM RELEASE LOCK works without a dedicated hardware note: holding hardware DRUM RELEASE ≥ 650 ms latches it (press again unlocks) and Shift+L toggles LOCK on the focused deck',
    hwLock.held.lock && hwLock.held.release === 1 && hwLock.held.playing && hwLock.held.pos > lockHeld.pos + 0.2 &&
      hwLock.afterRelease.lock && hwLock.afterRelease.release === 1 && hwLock.afterRelease.playing &&
      hwLock.afterRelease.pos > hwLock.held.pos + 0.08 &&
      !hwLock.unlockedByPress.lock && hwLock.unlockedByPress.release === 0 &&
      kbLockOn.lock && kbLockOn.release === 1 && kbLockOn.label === 'LOCKED' &&
      !kbLockOff.lock && kbLockOff.release === 0,
    `hold lock=${hwLock.held.lock}/rel=${hwLock.held.release} pos ${hwLock.held.pos.toFixed(2)}→${hwLock.afterRelease.pos.toFixed(2)} · press unlock ${hwLock.unlockedByPress.lock}/${hwLock.unlockedByPress.release} · Shift+L ${kbLockOn.lock}/${kbLockOn.label}→${kbLockOff.lock}/${kbLockOff.release}`,
  )

  // CAPTURE: ensure enough drum history (2 bars at 128 BPM ≈ 3.74 s), then extract into reusable loop + assign slot.
  const elapsed = Date.now() - grooveStart
  if (elapsed < 4500) await sleep(4500 - elapsed)
  await page.locator('[data-groove-capture]').click()
  await waitFn(() => {
    const { dj } = window.__mata
    const gs = dj.grooveStore.decks[0]
    return gs.captureStatus === 'success' && gs.captureActive && dj.grooveStore.capturedLoops.length >= 1
  }, undefined, 8000)
  await sleep(220)
  const captured = await ev(() => {
    const { dj } = window.__mata
    const gs = dj.grooveStore.decks[0]
    const loops = dj.grooveStore.capturedLoops
    const loop = loops[0]
    const eng = dj.engine.grooves[0]
    return {
      loops: loops.length,
      loop: loop ? { id: loop.id, bars: loop.bars, beats: loop.beats, bpm: loop.bpmAtCapture, duration: loop.durationSec, title: loop.sourceTitle, name: loop.name } : null,
      slot0: gs.drumSlotLoopIds[0],
      slotCount: gs.drumSlotLoopIds.length,
      active: gs.captureActive,
      hasData: gs.captureHasData,
      status: gs.captureStatus,
      engState: { ...eng.drumSwapState, loaded: [...eng.drumSwapState.loaded] },
      uiCapture: {
        active: document.querySelector('[data-groove-capture]')?.getAttribute('data-capture-active'),
        cls: document.querySelector('[data-groove-capture]')?.className ?? '',
        status: document.querySelector('[data-groove-capture]')?.getAttribute('data-capture-status'),
        msg: document.querySelector('[data-capture-message]')?.textContent?.trim() ?? '',
      },
      slotSelect: document.querySelector('[data-slot-assign="0"]')?.value,
      swapAssigned: document.querySelector('[data-swap-slot="0"]')?.getAttribute('data-swap-assigned'),
      swapDisabled: document.querySelector('[data-drum-swap="0"]')?.disabled,
      capturedChip: document.querySelector('[data-captured-count]')?.textContent?.trim() ?? '',
      peak: dj.engine.meters.master.peak,
      playing: dj.deckStore.decks[0].playing,
    }
  })
  check(
    'G4. CAPTURE extracts a bar-grid-aligned drums loop from the playing track, stores it as a reusable loop, auto-assigns it to DRUM SWAP 1, and gives visible active/success feedback while looping the captured drums in place',
    captured.loops === 1 && captured.loop && captured.loop.bars === 2 && captured.loop.beats === 8 &&
      captured.loop.bpm > 120 && captured.loop.bpm < 136 && captured.loop.duration > 3.4 && captured.loop.duration < 4.2 &&
      captured.loop.title === 'C Major Pulse' && captured.slot0 === captured.loop.id &&
      captured.active && captured.hasData && captured.status === 'success' &&
      captured.engState.loaded[0] && captured.engState.captureActive &&
      captured.uiCapture.active === 'true' && captured.uiCapture.cls.includes('on') && captured.uiCapture.cls.includes('blink') &&
      captured.uiCapture.status === 'success' && captured.uiCapture.msg.includes('CAPTURED') &&
      captured.slotSelect === captured.loop.id && captured.swapAssigned === 'true' && captured.swapDisabled === false &&
      captured.capturedChip === 'LOOPS 1' && captured.peak > 0.003 && captured.playing,
    `loop "${captured.loop?.name}" ${captured.loop?.bars} bars ${captured.loop?.duration?.toFixed(2)}s @ ${captured.loop?.bpm?.toFixed(1)} BPM · slot0=${captured.slot0} · worklet loaded=${captured.engState.loaded} · status=${captured.uiCapture.status} msg="${captured.uiCapture.msg}"`,
  )
  // Stop the capture preview loop (second press) — loop stays stored & assigned.
  await page.locator('[data-groove-capture]').click()
  await waitFn(() => window.__mata.dj.grooveStore.decks[0].captureActive === false, undefined, 5000)
  await sleep(150)
  const captureStopped = await ev(() => {
    const { dj } = window.__mata
    const gs = dj.grooveStore.decks[0]
    return {
      active: gs.captureActive,
      status: gs.captureStatus,
      loops: dj.grooveStore.capturedLoops.length,
      slot0: gs.drumSlotLoopIds[0],
      engCapture: dj.engine.grooves[0].drumSwapState.captureActive,
      engLoaded: dj.engine.grooves[0].drumSwapState.loaded[0],
      emptyCaptureBtn: document.querySelector('[data-groove-capture]')?.textContent?.trim() ?? '',
      capturedChip: document.querySelector('[data-captured-count]')?.textContent?.trim() ?? '',
      playing: dj.deckStore.decks[0].playing,
      peak: dj.engine.meters.master.peak,
    }
  })
  check(
    'G5. pressing CAPTURE again stops the preview loop without deleting the stored loop or its slot assignment; playback continues normally',
    !captureStopped.active && captureStopped.loops === 1 && captureStopped.slot0 === captured.loop.id &&
      captureStopped.status === 'idle' && !captureStopped.engCapture && captureStopped.engLoaded &&
      captureStopped.emptyCaptureBtn.includes('CAPTURE') && !captureStopped.emptyCaptureBtn.includes('STOP') &&
      captureStopped.capturedChip === 'LOOPS 1' && captureStopped.playing && captureStopped.peak > 0.003,
    `active=${captureStopped.active} status=${captureStopped.status} loops=${captureStopped.loops} slot0 stored=${captureStopped.slot0 === captured.loop.id} workletCapture=${captureStopped.engCapture}`,
  )

  // Assign the captured loop to slots 2/3/4 via the slot selectors (independent assignments), cycle capture length.
  const loopId = captured.loop.id
  for (let s = 1; s < 4; s++) {
    await page.locator(`[data-slot-assign="${s}"]`).selectOption(loopId)
    await sleep(90)
  }
  const assignedAll = await ev(() => {
    const { dj } = window.__mata
    const gs = dj.grooveStore.decks[0]
    const eng = dj.engine.grooves[0]
    return { slots: [...gs.drumSlotLoopIds], loaded: [...eng.drumSwapState.loaded], assignDisabled: Array.from(document.querySelectorAll('[data-drum-swap]')).map((b) => b.disabled) }
  })
  const lengthBefore = await ev(() => window.__mata.dj.grooveStore.decks[0].captureBars)
  await page.locator('[data-groove-capture-length]').click()
  await sleep(80)
  const lengthAfter = await ev(() => {
    const { dj } = window.__mata
    return { bars: dj.grooveStore.decks[0].captureBars, label: document.querySelector('[data-groove-capture-length]')?.textContent?.trim() ?? '' }
  })
  // restore 2 bars for cleanliness
  while ((await ev(() => window.__mata.dj.grooveStore.decks[0].captureBars)) !== 2) {
    await page.locator('[data-groove-capture-length]').click()
    await sleep(50)
  }
  check(
    'G6. captured loop can be assigned independently to any of the four DRUM SWAP slots (selectors + worklet buffers) and the capture length control cycles bar lengths',
    assignedAll.slots.every((id) => id === loopId) && assignedAll.loaded.every(Boolean) && assignedAll.assignDisabled.every((d) => d === false) &&
      lengthBefore === 2 && lengthAfter.bars === 4 && lengthAfter.label === '4 BARS',
    `slots=${assignedAll.slots.length}/${assignedAll.loaded.filter(Boolean).length} loaded · length ${lengthBefore}→${lengthAfter.bars} (${lengthAfter.label})`,
  )

  // DRUM SWAP 1–4 trigger their assigned loop; active LED blinks; audio path replaced; gain controls loop volume.
  // Seek back near the start so the four swaps + gain measurement cannot reach track end on slower machines.
  await ev(async () => {
    const { dj } = window.__mata
    if (!dj.deckStore.decks[0].loaded) return
    dj.seekDeck(0, 2)
    if (!dj.deckStore.decks[0].playing) await dj.playDeck(0)
  })
  await sleep(140)
  const swapResults = []
  for (let i = 0; i < 4; i++) {
    await page.locator(`[data-drum-swap="${i}"]`).click()
    await waitFn((idx) => window.__mata.dj.engine.grooves[0].drumSwapState.active === idx, i, 4000)
    await sleep(140)
    const on = await ev((idx) => {
      const { dj } = window.__mata
      const gs = dj.grooveStore.decks[0]
      const btn = document.querySelector(`[data-drum-swap="${idx}"]`)
      return {
        active: gs.activeDrumSlot,
        engActive: dj.engine.grooves[0].drumSwapState.active,
        cls: btn?.className ?? '',
        dataActive: btn?.getAttribute('data-swap-active'),
        rowCls: document.querySelector(`[data-swap-slot="${idx}"]`)?.className ?? '',
        peak: dj.engine.meters.master.peak,
        playing: dj.deckStore.decks[0].playing,
      }
    }, i)
    swapResults.push({ i, on })
    if (i === 0) {
      // GAIN must also control the active replacement loop (drum meter drops at low gain, master remains audible).
      const loopMeterCentre = await avgDrumMeter(0, 360)
      const box = await knobDial.boundingBox()
      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
      await page.mouse.down()
      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2 + 72, { steps: 8 })
      await page.mouse.up()
      await sleep(180)
      const loopMeterLow = await avgDrumMeter(0, 360)
      const loopGain = await ev(() => ({ knob: window.__mata.dj.grooveStore.decks[0].drumGainKnob, master: window.__mata.dj.engine.meters.master.peak }))
      await page.locator('.gain-cell .knob').dblclick()
      await sleep(120)
      swapResults[0].gain = { centre: loopMeterCentre, low: loopMeterLow, knob: loopGain.knob, master: loopGain.master }
    }
    await page.locator(`[data-drum-swap="${i}"]`).click()
    await waitFn(() => window.__mata.dj.engine.grooves[0].drumSwapState.active === -1, undefined, 4000)
    await sleep(90)
  }
  const swapOff = await ev(() => {
    const { dj } = window.__mata
    const gs = dj.grooveStore.decks[0]
    return {
      active: gs.activeDrumSlot,
      engActive: dj.engine.grooves[0].drumSwapState.active,
      anyOn: Array.from(document.querySelectorAll('[data-drum-swap]')).some((b) => b.classList.contains('on')),
      playing: dj.deckStore.decks[0].playing,
    }
  })
  const g0 = swapResults[0].gain
  check(
    'G7. DRUM SWAP 1–4 each engage/toggle their assigned captured loop in the worklet with a blinking active LED while the deck keeps playing; GAIN also controls the replacement loop level',
    swapResults.every((r) => r.on.active === r.i && r.on.engActive === r.i && r.on.cls.includes('on') && r.on.cls.includes('blink') &&
      r.on.dataActive === 'true' && r.on.rowCls.includes('active') && r.on.peak > 0.003 && r.on.playing) &&
      g0 && g0.knob < 0.32 && g0.master > 0.003 && g0.low < g0.centre * 0.7 &&
      swapOff.active === -1 && swapOff.engActive === -1 && !swapOff.anyOn && swapOff.playing,
    `swap ${swapResults.map((r) => `${r.i}:a${r.on.active}/e${r.on.engActive}/cls=${r.on.cls.includes('on')}${r.on.cls.includes('blink')}/row=${r.on.rowCls.includes('active')}/data=${r.on.dataActive}/peak=${r.on.peak.toFixed(4)}/play=${r.on.playing}`).join(' | ')} · gain loop ${g0?.centre.toFixed(4)}→${g0?.low.toFixed(4)} (knob ${g0?.knob.toFixed(2)}, master ${g0?.master.toFixed(4)}) · off active=${swapOff.active}/${swapOff.engActive}/anyOn=${swapOff.anyOn}/play=${swapOff.playing}`,
  )

  // Persistence: a full reload restores the captured loop PCM/metadata + DRUM SWAP assignments.
  await page.reload({ waitUntil: 'load' })
  await waitFn(() => window.__mata?.dj?.systemStore.booted === true, undefined, 25000)
  await waitFn(() => window.__mata?.dj?.libraryStore?.tracks?.length >= 4, undefined, 20000)
  await waitFn(() => {
    const g = window.__mata?.dj?.engine?.grooves?.[0]
    return !!g && g.drumSwapState.loaded.every(Boolean)
  }, undefined, 10000)
  await sleep(180)
  const restoredLoop = await ev((expected) => {
    const { dj } = window.__mata
    const gs = dj.grooveStore.decks[0]
    const loop = dj.grooveStore.capturedLoops[0]
    const eng = dj.engine.grooves[0]
    return {
      loops: dj.grooveStore.capturedLoops.length,
      matchesMeta: !!loop && loop.id === expected.id && loop.bars === expected.bars && loop.beats === expected.beats &&
        Math.abs(loop.bpmAtCapture - expected.bpm) < 0.01 && Math.abs(loop.durationSec - expected.duration) < 0.01 &&
        loop.sourceTitle === expected.title && loop.name === expected.name,
      slots: [...gs.drumSlotLoopIds],
      engLoaded: [...eng.drumSwapState.loaded],
      selectValue: document.querySelector('[data-slot-assign="0"]')?.value ?? '',
      selectOptions: document.querySelectorAll('[data-slot-assign="0"] option').length,
      capturedChip: document.querySelector('[data-captured-count]')?.textContent?.trim() ?? '',
      deckLoaded: dj.deckStore.decks[0].loaded,
      deckPlaying: dj.deckStore.decks[0].playing,
    }
  }, captured.loop)
  // Restored PCM must play through the worklet after loading a track in the new session.
  await loadAndPlay(0, 'Neon', 2)
  await sleep(260)
  await page.locator('[data-drum-swap="0"]').click()
  await waitFn(() => {
    const { dj } = window.__mata
    return dj.grooveStore.decks[0].activeDrumSlot === 0 && dj.engine.grooves[0].drumSwapState.active === 0
  }, undefined, 5000)
  await sleep(220)
  const restoredPlayback = await ev(() => {
    const { dj } = window.__mata
    const btn = document.querySelector('[data-drum-swap="0"]')
    return {
      active: dj.grooveStore.decks[0].activeDrumSlot,
      engActive: dj.engine.grooves[0].drumSwapState.active,
      playing: dj.deckStore.decks[0].playing,
      peak: dj.engine.meters.master.peak,
      cls: btn?.className ?? '',
    }
  })
  check(
    'G8. captured loop PCM, metadata and DRUM SWAP slot assignments persist across a full page reload and restore into the worklet ready to play',
    restoredLoop.loops === 1 && restoredLoop.matchesMeta && restoredLoop.slots.every((s) => s === loopId) &&
      restoredLoop.engLoaded.every(Boolean) && restoredLoop.selectValue === loopId && restoredLoop.selectOptions === 2 &&
      restoredLoop.capturedChip === 'LOOPS 1' && !restoredLoop.deckLoaded && !restoredLoop.deckPlaying &&
      restoredPlayback.active === 0 && restoredPlayback.engActive === 0 && restoredPlayback.playing &&
      restoredPlayback.peak > 0.003 && restoredPlayback.cls.includes('on') && restoredPlayback.cls.includes('blink'),
    `loops=${restoredLoop.loops} meta=${restoredLoop.matchesMeta} slots=${restoredLoop.slots} worklet=${restoredLoop.engLoaded} select=${restoredLoop.selectValue === loopId}/${restoredLoop.selectOptions} chip=${restoredLoop.capturedChip} freshDeck=${!restoredLoop.deckLoaded}/${!restoredLoop.deckPlaying} · restored playback active=${restoredPlayback.active}/${restoredPlayback.engActive} playing=${restoredPlayback.playing} peak=${restoredPlayback.peak.toFixed(4)}`,
  )

  // Clear captured loops (management) detaches every slot and resets worklet buffers.
  await page.locator('[data-groove-clear-loops]').click()
  await waitFn(() => window.__mata.dj.grooveStore.capturedLoops.length === 0, undefined, 4000)
  await waitFn(() => {
    const { dj } = window.__mata
    return dj.deckStore.decks[0].playing && dj.engine.meters.master.peak > 0.002
  }, undefined, 4000).catch(() => undefined)
  await sleep(180)
  const clearedLoops = await ev(() => {
    const { dj } = window.__mata
    const gs = dj.grooveStore.decks[0]
    const eng = dj.engine.grooves[0]
    return {
      loops: dj.grooveStore.capturedLoops.length,
      slots: [...gs.drumSlotLoopIds],
      active: gs.activeDrumSlot,
      engActive: eng.drumSwapState.active,
      engLoaded: [...eng.drumSwapState.loaded],
      selectOptions: document.querySelectorAll('[data-slot-assign="0"] option').length,
      capturedChip: document.querySelector('[data-captured-count]')?.textContent?.trim() ?? '',
      playing: dj.deckStore.decks[0].playing,
      peak: dj.engine.meters.master.peak,
    }
  })
  check(
    'G9. clearing captured loops removes stored loops from the bank, detaches all DRUM SWAP assignments and worklet buffers, and leaves live playback healthy',
    clearedLoops.loops === 0 && clearedLoops.slots.every((s) => s === null) && clearedLoops.active === -1 &&
      clearedLoops.engLoaded.every((v) => v === false) && clearedLoops.selectOptions === 1 &&
      clearedLoops.capturedChip === 'LOOPS 0' && clearedLoops.playing && clearedLoops.peak > 0.003,
    `loops=${clearedLoops.loops} slots=${clearedLoops.slots} active=${clearedLoops.active}/${clearedLoops.engActive} worklet=${clearedLoops.engLoaded} options=${clearedLoops.selectOptions} chip=${clearedLoops.capturedChip} playing=${clearedLoops.playing} peak=${clearedLoops.peak.toFixed(4)}`,
  )

  // CLEAR must also clear persistent storage (survives another reload).
  await sleep(260)
  await page.reload({ waitUntil: 'load' })
  await waitFn(() => window.__mata?.dj?.systemStore.booted === true, undefined, 25000)
  await sleep(300)
  const clearedPersisted = await ev(() => {
    const { dj } = window.__mata
    const gs = dj.grooveStore.decks[0]
    const eng = dj.engine.grooves[0]
    return {
      loops: dj.grooveStore.capturedLoops.length,
      slots: [...gs.drumSlotLoopIds],
      engLoaded: [...eng.drumSwapState.loaded],
      selectOptions: document.querySelectorAll('[data-slot-assign="0"] option').length,
      capturedChip: document.querySelector('[data-captured-count]')?.textContent?.trim() ?? '',
      clearButton: !!document.querySelector('[data-groove-clear-loops]'),
    }
  })
  check(
    'G10. CLEAR also removes captured loops from persistent storage: after another reload the bank stays empty, slots stay unassigned and worklet buffers stay empty',
    clearedPersisted.loops === 0 && clearedPersisted.slots.every((s) => s === null) &&
      clearedPersisted.engLoaded.every((v) => v === false) && clearedPersisted.selectOptions === 1 &&
      clearedPersisted.capturedChip === 'LOOPS 0' && !clearedPersisted.clearButton,
    `loops=${clearedPersisted.loops} slots=${clearedPersisted.slots} worklet=${clearedPersisted.engLoaded} options=${clearedPersisted.selectOptions} chip=${clearedPersisted.capturedChip} clearBtn=${clearedPersisted.clearButton}`,
  )

  /* ------------------------------------------------------------ final */
  check('no console errors or page errors during the whole top-section run', consoleErrors.length === 0, consoleErrors.slice(0, 4).join(' | '))
} catch (err) {
  console.error('TOP SECTION E2E ERROR:', err)
  check('top-section e2e completed without unexpected exception', false, String(err))
  try { await page.screenshot({ path: '/tmp/opencode/grv6-top-error.png' }) } catch { /* ignore */ }
} finally {
  await browser.close()
}

const failed = results.filter((r) => !r.ok)
console.log(`\nDDJ-GRV6 top section suite: ${results.length - failed.length}/${results.length} checks passed`)
if (failed.length) {
  console.log('FAILED CHECKS:')
  for (const f of failed) console.log(' -', f.name, f.detail)
  process.exitCode = 1
}
