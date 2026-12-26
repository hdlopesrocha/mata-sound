import type { Pinia } from 'pinia'
import type {
  AudioDeviceInfo,
  AudioRoutingSettings,
  BeatDivision,
  BeatFxId,
  ChannelAssign,
  CrossfaderCurve,
  DeckId,
  DeckState,
  FxRoute,
  GrooveLayerEffect,
  GrooveLayerId,
  GrooveLoopMeta,
  HotCue,
  PadModeId,
  ScFxType,
  TempoRange,
} from '@/types'
import { DECK_LABELS, GROOVE_LAYER_IDS, HARDWARE_PAD_MODES, TEMPO_RANGES } from '@/types'
import {
  beatJumpTarget,
  beatJumpTarget as _beatJumpTarget,
  beatsToSeconds,
  clampPitch,
  computeSyncPitch,
  divisionToBeats,
  doubleLoopBeats,
  effectiveBpm,
  halveLoopBeats,
  PAD_BEAT_JUMP_SIZES,
  PAD_LOOP_SIZES,
  phaseAlignOffsetSeconds,
  phaseErrorBeats,
  rollBounds,
  secondsToBeat,
  beatDuration,
} from '@/audio/synchronisation/beatgrid'
import { clamp, knobToBipolar, trimPositionToDb } from '@/utils/audio-math'
import { clonePlain } from '@/utils/clone'
import { semitoneDistance } from '@/utils/music-key'
import { cuePlacementPosition, cueTriggerPosition } from '@/audio/decks/cue-targets'
import { isScFxChannelArmed, isScFxChannelActive } from '@/audio/fx/fx-state'
import {
  loopBeatDuration,
  loopBeatsToSeconds,
  planAdjustLoopEnd,
  planAutoLoop,
  planExitLoop,
  planManualLoopIn,
  planManualLoopOut,
  planReloop,
  planResizeLoop,
  type LoopContext,
} from '@/audio/decks/loop-state'
import {
  clearHolds,
  createTransportFlags,
  isPreviewHold,
  planBackToStart,
  planCueDown,
  planCueUp,
  planEnded,
  planHotCueDown,
  planHotCueUp,
  planPause,
  planPlay,
  planSeek,
  planSetCue,
  type EngineCommand,
  type TransportFlags,
  type TransportPlan,
} from '@/audio/decks/playback-state'
import { getAudioEngine } from '@/audio/engine/audio-engine'
import type { AudioEngine } from '@/audio/engine/audio-engine'
import { grooveLoopBank, MAX_GROOVE_LOOPS } from '@/audio/engine/groove-loop-bank'
import { HARDWARE_BEAT_VALUES } from '@/audio/mixer/mixer-math'
import { assetStore } from '@/services/db'
import {
  clearGrooveLoopRecords,
  deleteGrooveLoopRecord,
  loadGrooveLoopRecords,
  loadGrooveLoopsState,
  saveGrooveLoopRecord,
  saveGrooveLoopsState,
  type GrooveLoopRecord,
  type GrooveLoopsStateRecord,
} from '@/services/groove-loop-repo'
import { saveTrack, saveHistoryEntry, saveSettingsRecord, saveTrack as persistTrack } from '@/services/track-repo'
import { useDeckStore } from '@/stores/deck'
import { useMixerStore } from '@/stores/mixer'
import { useFxStore } from '@/stores/fx'
import { useGrooveStore } from '@/stores/groove'
import { useLibraryStore } from '@/stores/library'
import { useMidiStore } from '@/stores/midi'
import { useSystemStore } from '@/stores/system'
import { HOT_CUE_COLORS, HOT_CUE_LABELS, PAD_FX_PRESETS, defaultDeckState, defaultGrooveLayer } from '@/stores/defaults'

const KEYBOARD_OFFSETS = [0, 2, 4, 5, 7, 9, 11, 12]
const KEY_SHIFT_PAD_OFFSETS = [-4, -3, -2, -1, 1, 2, 3, 4]
const ANALYZER_VERSION = 1

/** Non-transport momentary pad state (keyboard pitch pads, slip beat-jump timer). */
interface PadHoldState {
  keyboardPad: number
  beatJumpSlipTimer: ReturnType<typeof setTimeout> | null
}

export class DjController {
  readonly engine: AudioEngine = getAudioEngine()
  readonly pinia: Pinia
  readonly deckStore
  readonly mixerStore
  readonly fxStore
  readonly grooveStore
  readonly libraryStore
  readonly systemStore
  readonly midiStore

  initialized = false
  private syncTimer: ReturnType<typeof setInterval> | null = null
  private diagnosticTimer: ReturnType<typeof setInterval> | null = null
  /** Per-deck transport/cue state machine flags (single source of truth for holds/preview/latch). */
  private transport: TransportFlags[] = [0, 1, 2, 3].map(() => createTransportFlags())
  /** Sequence number of the latest transport command whose store-side state has been applied. */
  private storeIntentSeq = [0, 0, 0, 0]
  private padHolds: PadHoldState[] = []
  private tapTimes: number[][] = [[], [], [], []]
  private jogTouchState: Array<{ touched: boolean; shift: boolean }> = [
    { touched: false, shift: false },
    { touched: false, shift: false },
    { touched: false, shift: false },
    { touched: false, shift: false },
  ]
  private lastMasterBpm = 120
  private lastAppliedFxBeatSec = 0
  private lastAppliedScBeatSec = 0
  private lastGrooveBeatSec = [0, 0, 0, 0]
  private grooveReleaseHeld = [false, false, false, false]
  private grooveTransportState = [false, false, false, false]
  private grooveLoopSeq = 0
  private groovePersistChain: Promise<void> = Promise.resolve()
  private browseLoadLastPressAt = [-1e9, -1e9, -1e9, -1e9]
  private browseLoadPromise: Array<Promise<boolean> | null> = [null, null, null, null]
  private browseLoadArmTimers: Array<ReturnType<typeof setTimeout> | null> = [null, null, null, null]
  private lastLimiterUpdate = 0
  private micStream: MediaStream | null = null
  private reloading = false
  /** Playhead positions captured before an audio-engine restart (the new worklet telemetry starts at 0). */
  private restartPositions: number[] | null = null
  lastRecordingUrl: string | null = null
  /** Optional hook set by the library service to request analysis of an unanalyzed track. */
  onAnalysisNeeded: ((trackId: string) => void) | null = null
  /** Called after engine restart with fresh stores/engine. */
  onEngineRestarted: (() => Promise<void>) | null = null

  constructor(pinia: Pinia) {
    this.pinia = pinia
    this.deckStore = useDeckStore(pinia)
    this.mixerStore = useMixerStore(pinia)
    this.fxStore = useFxStore(pinia)
    this.grooveStore = useGrooveStore(pinia)
    this.libraryStore = useLibraryStore(pinia)
    this.systemStore = useSystemStore(pinia)
    this.midiStore = useMidiStore(pinia)
    this.padHolds = [0, 1, 2, 3].map(() => ({
      keyboardPad: -1,
      beatJumpSlipTimer: null,
    }))
  }

  /* ================================================================ init */

  async init(): Promise<void> {
    if (this.initialized) return
    this.initialized = true
    const s = this.systemStore
    // Restore persisted settings
    try {
      const saved = await import('@/services/track-repo').then((m) => m.loadSettingsRecord())
      if (saved) {
        s.settings = {
          ...s.settings,
          ...saved,
          audio: { ...s.settings.audio, ...(saved.audio ?? {}) },
        }
      }
    } catch (err) {
      console.warn('[dj] settings load failed', err)
    }
    // Restore captured drum loops + DRUM SWAP slot assignments from IndexedDB.
    const restoredLoops = await this.restoreGrooveLoops()
    if (restoredLoops > 0) {
      s.toast(`Restored ${restoredLoops} captured drum loop${restoredLoops === 1 ? '' : 's'}`, 'info', 1800)
    }
    this.bindEngineEvents()
    try {
      await this.engine.initialize({
        latencyHint: s.settings.audio.latencyHint,
        sampleRate: s.settings.audio.sampleRatePreference ?? undefined,
      })
      s.audio.initialized = true
      s.audio.ctxState = this.engine.ctx?.state ?? 'suspended'
      s.audio.running = this.engine.isRunning
      s.audio.sampleRate = this.engine.ctx?.sampleRate ?? 0
      await this.engine.applyRouting(s.settings.audio)
    } catch (err) {
      s.audio.lastError = String(err)
      s.toast(`Audio engine failed to start: ${String(err)}`, 'error', 6000)
    }
    // Apply initial mixer / fx / groove / routing state to the graph
    this.applyAllMixerToEngine()
    this.applyAllGrooveToEngine()
    this.syncAllGrooveDrumSlots()
    this.applyBeatFxToEngine()
    this.applyAllScFxToEngine()
    this.applyScratchConfig()
    this.engine.onRestart = async () => {
      await this.afterEngineRestart()
    }
    this.engine.events.on('context:state', (p) => {
      s.audio.ctxState = p.state
      s.audio.running = p.state === 'running'
      if (this.engine.ctx) s.audio.sampleRate = this.engine.ctx.sampleRate
    })
    this.syncTimer = setInterval(() => this.syncTick(), 50)
    this.diagnosticTimer = setInterval(() => this.refreshDiagnostics(), 500)
    s.booted = true
  }

  private bindEngineEvents(): void {
    const e = this.engine
    e.events.on('deck:status', ({ deck, status }) => {
      const id = deck as DeckId
      const d = this.deckStore.decks[id]
      // Replies that predate the latest transport command issued for this deck are stale:
      // never let them flip the logical transport state (the worklet processes the newer
      // command right after them and its fresh status will confirm it).
      const fresh = (status.seq ?? 0) >= (this.storeIntentSeq[id] ?? 0)
      if (fresh && d.playing !== status.playing) {
        if (status.playing) {
          d.playing = true
          d.paused = false
          d.ended = false
        } else if (!d.ended) {
          // Worklet-initiated stop that is not the end of the track (e.g. censor reached 0).
          this.transport[id] = { ...clearHolds(this.transport[id]), mode: 'stopped' }
          d.playing = false
          d.paused = false
        }
      }
      if (status.durationSec > 0 && Math.abs(d.duration - status.durationSec) > 0.05 && !d.loading) {
        d.duration = status.durationSec
      }
    })
    e.events.on('deck:ended', ({ deck }) => {
      const id = deck as DeckId
      const d = this.deckStore.decks[id]
      const plan = planEnded(this.transport[id])
      this.transport[id] = plan.flags
      this.applyUi(id, plan.ui)
      if (d.sync) {
        d.sync = false
        d.syncLeader = null
        this.pushDeckTempo(id)
      }
    })
    e.events.on('groove:meters', ({ deck, layers }) => {
      // stored in engine.meters; nothing reactive here
      void deck
      void layers
    })
    e.events.on('groove:capture', ({ deck, state }) => {
      const g = this.grooveStore.decks[deck]
      g.captureActive = state.active
      g.captureHasData = state.hasData
      g.captureBars = state.bars
      if (state.error) {
        g.captureStatus = 'error'
        g.captureError = state.error
        this.systemStore.toast(`Deck ${DECK_LABELS[deck]}: ${state.error}`, 'warning', 2800)
      } else if (state.active) {
        g.captureStatus = 'capturing'
        g.captureError = null
        g.lastCaptureAt = Date.now()
        this.systemStore.toast(`Deck ${DECK_LABELS[deck]}: capturing ${state.bars} bar drum loop…`, 'info', 1300)
      } else {
        g.captureStatus = g.captureStatus === 'error' ? 'error' : 'idle'
        g.captureError = null
      }
    })
    e.events.on('groove:capture-buffer', ({ deck, left, right, sampleRate, bars, beats, captureBeatSec }) => {
      const deckId = deck as DeckId
      const gs = this.grooveStore.decks[deckId]
      const d = this.deck(deckId)
      const id = `loop-${Date.now().toString(36)}-${++this.grooveLoopSeq}`
      const durationSec = left.length / Math.max(1, sampleRate)
      const meta: GrooveLoopMeta = {
        id,
        name: `${d.title || 'Track'} · ${bars} bar${bars > 1 ? 's' : ''} drums`,
        sourceTitle: d.title || 'Track',
        sourceDeck: deckId,
        bars,
        beats,
        durationSec,
        bpmAtCapture: 60 / Math.max(0.05, captureBeatSec),
        sampleRate,
        createdAt: Date.now(),
      }
      const loopBuffer = { id, left, right, sampleRate, beats, captureBeatSec, durationSec }
      grooveLoopBank.add(loopBuffer)
      this.grooveStore.capturedLoops.push(meta)
      void saveGrooveLoopRecord(meta, loopBuffer)
      // Bound captured-loop storage and detach evicted loops from every slot.
      while (this.grooveStore.capturedLoops.length > MAX_GROOVE_LOOPS) {
        const old = this.grooveStore.capturedLoops.shift()!
        grooveLoopBank.remove(old.id)
        void deleteGrooveLoopRecord(old.id)
        for (const did of [0, 1, 2, 3] as DeckId[]) {
          const deckState = this.grooveStore.decks[did]
          for (let s = 0; s < 4; s++) {
            if (deckState.drumSlotLoopIds[s] === old.id) this.assignGrooveDrumSlot(did, s, null, false)
          }
        }
      }
      let slot = gs.captureTargetSlot
      if (slot === null || slot === undefined || slot < 0 || slot > 3) {
        slot = gs.drumSlotLoopIds.findIndex((x) => x === null)
        if (slot < 0) slot = 0
      }
      const assigned = this.assignGrooveDrumSlot(deckId, slot, id, false)
      if (!assigned) this.saveGrooveLoopsState()
      gs.captureStatus = 'success'
      gs.captureError = null
      gs.lastCaptureAt = Date.now()
      if (assigned) {
        this.systemStore.toast(
          `Deck ${DECK_LABELS[deckId]}: captured ${bars} bar${bars > 1 ? 's' : ''} drum loop → DRUM SWAP ${slot + 1}`,
          'success',
          2400,
        )
      }
    })
    e.events.on('recorder:started', (p) => {
      const r = this.systemStore.recording
      r.status = 'recording'
      r.durationSec = 0
      r.sampleRate = p.sampleRate
      r.hasRecording = false
      r.error = null
    })
    e.events.on('recorder:paused', () => {
      this.systemStore.recording.status = 'paused'
    })
    e.events.on('recorder:resumed', () => {
      this.systemStore.recording.status = 'recording'
    })
    e.events.on('recorder:chunk', (p) => {
      this.systemStore.recording.durationSec = p.durationSec
    })
    e.events.on('recorder:stopped', (p) => {
      const r = this.systemStore.recording
      r.status = 'idle'
      r.hasRecording = true
      r.durationSec = p.durationSec
      r.lastFileName = p.fileName
      r.lastSizeBytes = p.blob.size
      if (this.lastRecordingUrl) URL.revokeObjectURL(this.lastRecordingUrl)
      this.lastRecordingUrl = URL.createObjectURL(p.blob)
      this.systemStore.toast(`Recording finished (${p.durationSec.toFixed(1)} s) — ready to export WAV`, 'success', 3000)
    })
    e.events.on('limiter:status', ({ reductionDb }) => {
      const now = performance.now()
      if (now - this.lastLimiterUpdate > 200) {
        this.lastLimiterUpdate = now
        this.mixerStore.mixer.limiterReductionDb = reductionDb
      }
    })
    e.events.on('context:interrupted', ({ reason }) => {
      this.systemStore.toast(`Audio engine: ${reason}. Click anywhere or press a key to resume.`, 'warning', 4000)
    })
    e.events.on('error', (p) => {
      if (p.source === 'output') this.systemStore.audio.lastError = p.message
      this.systemStore.toast(p.message, 'error', 5000)
    })
    e.events.on('output:changed', () => {
      this.refreshDiagnostics()
    })
  }

  private refreshDiagnostics(): void {
    if (!this.engine.initialized) return
    const diag = this.engine.diagnostics()
    this.systemStore.audio.diagnostics = diag
    this.systemStore.audio.running = this.engine.isRunning
    this.systemStore.audio.ctxState = diag.contextState
    if (this.engine.ctx) this.systemStore.audio.sampleRate = this.engine.ctx.sampleRate
  }

  /* ================================================================ helpers */

  deck(id: DeckId): DeckState {
    return this.deckStore.decks[id]
  }

  private telemetry(id: DeckId) {
    return this.engine.telemetry[id]
  }

  deckPosition(id: DeckId): number {
    return this.engine.telemetry[id]?.positionSec ?? 0
  }

  effectiveBpmOf(id: DeckId): number {
    const d = this.deck(id)
    const trim = this.telemetry(id)?.syncTrimPercent ?? 0
    return effectiveBpm(d.bpm, d.pitch, trim)
  }

  private beatSecOf(id: DeckId): number {
    const bpm = this.effectiveBpmOf(id) || this.fxStore.beat.bpm || 120
    return 60 / Math.max(1, bpm)
  }

  private beatDurTrack(id: DeckId): number {
    const d = this.deck(id)
    return d.bpm > 0 ? 60 / d.bpm : 0.5
  }

  private resolveMasterDeck(): DeckId | null {
    const decks = this.deckStore.decks
    const explicit = decks.find((d) => d.isSyncMaster && d.loaded && d.bpm > 0)
    if (explicit) return explicit.id
    const playing = decks.find((d) => d.playing && d.loaded && d.bpm > 0)
    if (playing) return playing.id
    const loaded = decks.find((d) => d.loaded && d.bpm > 0)
    return loaded ? loaded.id : null
  }

  /* ================================================================ settings / scratch */

  applyScratchConfig(): void {
    const s = this.systemStore.settings
    for (let i = 0; i < 4; i++) {
      this.engine.decks[i]?.setScratchConfig({
        ticksPerTurn: s.jogTicksPerTurn,
        scratchSecondsPerTurn: s.jogScratchSecondsPerTurn,
        bendRangePercent: s.jogBendRangePercent,
        searchScale: s.jogSearchScale,
      })
    }
  }

  async persistSettings(): Promise<void> {
    await saveSettingsRecord(JSON.parse(JSON.stringify(this.systemStore.settings)))
  }

  /* ================================================================ track loading */

  private async readAsset(trackId: string): Promise<ArrayBuffer> {
    const blob = await assetStore.load(trackId)
    if (!blob) throw new Error('Audio asset not found in local storage')
    return blob.arrayBuffer()
  }

  async loadTrackToDeck(trackId: string, deckId: DeckId, opts: { play?: boolean; startSec?: number; copyPerformanceFrom?: DeckId } = {}): Promise<boolean> {
    const track = this.libraryStore.trackById(trackId)
    const d = this.deck(deckId)
    if (!track) {
      this.systemStore.toast('Track not found in library', 'error')
      return false
    }
    if (d.loading) return false
    const eng = this.engine
    if (!eng.initialized) {
      try {
        await eng.ensureStarted()
      } catch { /* handled below */ }
    }
    const t0 = performance.now()
    // Preserve user performance settings, reset transport/loop/cue state.
    const prev = {
      keyLock: d.keyLock,
      vinylMode: d.vinylMode,
      slipMode: d.slipMode,
      quantize: d.quantize,
      tempoRange: d.tempoRange,
      padMode: d.padMode,
      beatJumpBeats: d.beatJumpBeats,
      autoLoopBeats: d.autoLoopBeats,
    }
    this.deckStore.decks[deckId] = {
      ...defaultDeckState(deckId),
      ...prev,
      trackId,
      title: track.title,
      artist: track.artist,
      album: track.album,
      loading: true,
      loadingProgress: 0.1,
      hotCues: normalizeHotCues(track.hotCues),
      cuePoint: typeof track.cuePoint === 'number' && Number.isFinite(track.cuePoint) ? Math.max(0, track.cuePoint) : 0,
      analysis: track.analysis ?? null,
      grid: track.analysis?.grid ?? null,
      key: track.analysis?.key ?? null,
      bpm: track.analysis?.grid.bpm ?? 0,
    }
    const deck = this.deck(deckId)
    // Stop engine deck and clear previous loop / transport state (loop, cue and holds reset)
    this.transport[deckId] = createTransportFlags()
    this.padHolds[deckId].keyboardPad = -1
    if (this.padHolds[deckId].beatJumpSlipTimer) {
      clearTimeout(this.padHolds[deckId].beatJumpSlipTimer!)
      this.padHolds[deckId].beatJumpSlipTimer = null
    }
    eng.decks[deckId].pause()
    eng.decks[deckId].setLoop(false, 0, 0)
    eng.decks[deckId].slipLoopEnd()
    this.resetGrooveRuntime(deckId, false)
    try {
      deck.loadingProgress = 0.3
      const data = await this.readAsset(trackId)
      deck.loadingProgress = 0.55
      const buffer = await eng.decodeAudio(data)
      deck.loadingProgress = 0.8
      await eng.loadDeckBuffer(deckId, buffer)
      deck.loadingProgress = 1
      deck.duration = buffer.duration
      deck.sampleRate = buffer.sampleRate
      deck.loaded = true
      deck.loading = false
      deck.ended = false
      deck.paused = false
      deck.pitch = 0
      deck.keyShift = 0
      deck.loadTimeMs = Math.round(performance.now() - t0)
      eng.decks[deckId].setTempo(0, 0, deck.keyLock, 0)
      eng.decks[deckId].setSlipMode(deck.slipMode)
      eng.decks[deckId].setVinylMode(deck.vinylMode)
      // Load parked at the saved cue point (Rekordbox-style) unless an explicit start was requested.
      this.engineSeek(deckId, opts.startSec ?? deck.cuePoint)
      eng.decks[deckId].touch(false, false)
      this.storeIntentSeq[deckId] = eng.decks[deckId].intentSeq
      if (opts.copyPerformanceFrom !== undefined) {
        this.applyInstantDoubleSettings(opts.copyPerformanceFrom, deckId)
      }
      this.applyGrooveTempo(deckId)
      this.applyAllGrooveLayers(deckId)
      if (!track.analysis) this.onAnalysisNeeded?.(trackId)
      if (opts.play) await this.playDeck(deckId)
      return true
    } catch (err) {
      deck.loading = false
      deck.loaded = false
      deck.error = err instanceof Error ? err.message : String(err)
      this.systemStore.toast(`Could not load “${track.title}”: ${deck.error}`, 'error', 5000)
      return false
    }
  }

  /**
   * Copy performance settings from a playing source deck to an Instant Double target:
   * pitch/tempo range, key lock/shift, beat grid/key analysis and sync state.
   */
  private applyInstantDoubleSettings(sourceId: DeckId, targetId: DeckId): void {
    const source = this.deck(sourceId)
    const target = this.deck(targetId)
    if (!source.loaded || !target.loaded || source.trackId !== target.trackId) return
    target.grid = source.grid ? clonePlain(source.grid) : target.grid
    target.bpm = source.bpm
    target.key = source.key ? clonePlain(source.key) : null
    if (source.analysis) {
      target.analysis = target.analysis
        ? {
            ...target.analysis,
            grid: clonePlain(source.grid ?? target.analysis.grid),
            key: clonePlain(source.key ?? target.analysis.key),
          }
        : clonePlain(source.analysis)
    }
    target.tempoRange = source.tempoRange
    target.pitch = source.pitch
    target.keyLock = source.keyLock
    target.keyShift = source.keyShift
    if (source.sync) {
      const required = computeSyncPitch(target.bpm, this.effectiveBpmOf(sourceId))
      if (Number.isFinite(required) && Math.abs(required) <= 50) {
        if (Math.abs(required) > target.tempoRange) {
          target.tempoRange = TEMPO_RANGES.find((r) => Math.abs(required) <= r) ?? 50
        }
        target.pitch = Math.round(required * 1000) / 1000
        target.sync = true
        target.syncLeader = sourceId
      } else {
        target.sync = false
        target.syncLeader = null
      }
    } else {
      target.sync = false
      target.syncLeader = null
    }
    target.isSyncMaster = false
    this.engine.decks[targetId]?.setTempo(target.pitch, 0, target.keyLock, target.keyShift)
    this.applyGrooveTempo(targetId)
    this.applyAllGrooveLayers(targetId)
  }

  /** Called by the library service when analysis of a track finishes or changes. */
  applyAnalysisToDecks(trackId: string, analysis: NonNullable<TrackStateAnalysis>): void {
    for (let i = 0; i < 4; i++) {
      const d = this.deckStore.decks[i]
      if (d.trackId === trackId) {
        d.analysis = analysis
        d.grid = analysis.grid
        d.key = analysis.key
        d.bpm = analysis.grid.bpm
      }
    }
  }

  async unloadDeck(id: DeckId): Promise<void> {
    this.transport[id] = createTransportFlags()
    this.padHolds[id].keyboardPad = -1
    if (this.padHolds[id].beatJumpSlipTimer) {
      clearTimeout(this.padHolds[id].beatJumpSlipTimer!)
      this.padHolds[id].beatJumpSlipTimer = null
    }
    this.engine.decks[id]?.pause()
    this.engine.decks[id]?.setLoop(false, 0, 0)
    this.engine.decks[id]?.unload()
    this.resetGrooveRuntime(id, false)
    const prev = this.deck(id)
    const fresh = defaultDeckState(id)
    fresh.keyLock = prev.keyLock
    fresh.vinylMode = prev.vinylMode
    fresh.slipMode = prev.slipMode
    fresh.quantize = prev.quantize
    fresh.tempoRange = prev.tempoRange
    fresh.padMode = prev.padMode
    fresh.beatJumpBeats = prev.beatJumpBeats
    fresh.autoLoopBeats = prev.autoLoopBeats
    this.deckStore.decks[id] = fresh
  }

  /* ================================================================ transport & cue */

  /** Exact logical playhead position in seconds (seek target while a seek is in flight, interpolated while playing). */
  exactPosition(id: DeckId): number {
    const d = this.deck(id)
    if (!d.loaded) return 0
    const pos = this.engine.decks[id].currentPositionSec()
    const max = d.duration > 0 ? d.duration : Number.MAX_SAFE_INTEGER
    return Math.max(0, Math.min(max, pos))
  }

  private markIntent(id: DeckId): void {
    const deck = this.engine.decks[id]
    if (deck) this.storeIntentSeq[id] = deck.intentSeq
  }

  private enginePlay(id: DeckId): void {
    this.engine.decks[id].play()
    this.markIntent(id)
  }

  private enginePause(id: DeckId): void {
    this.engine.decks[id].pause()
    this.markIntent(id)
  }

  private engineSeek(id: DeckId, position: number): void {
    this.engine.decks[id].seek(Math.max(0, position))
    this.markIntent(id)
  }

  private engineSlipJump(id: DeckId, position: number): void {
    this.engine.decks[id].slipJump(Math.max(0, position))
    this.markIntent(id)
  }

  private engineSlipRelease(id: DeckId): void {
    this.engine.decks[id].slipRelease()
    this.markIntent(id)
  }

  /**
   * Execute the ordered engine commands of a transport plan. The worklet queue is FIFO,
   * so pause/seek/play reach the audio thread in exactly this order. When a plan starts
   * playback on a synced follower, phase alignment is calculated against the position
   * the deck starts from and applied before the `play` command.
   */
  private runCommands(id: DeckId, commands: EngineCommand[], opts: { syncAlign?: boolean } = {}): void {
    const d = this.deck(id)
    let targetPos: number | null = null
    let started = false
    for (const cmd of commands) {
      switch (cmd.type) {
        case 'pause':
          this.enginePause(id)
          break
        case 'seek':
          targetPos = Math.max(0, cmd.position)
          this.engineSeek(id, targetPos)
          break
        case 'play': {
          if (!started) {
            if (opts.syncAlign && d.sync) {
              const basePos = targetPos ?? this.exactPosition(id)
              const aligned = this.alignFollower(id, true, basePos)
              if (aligned !== null && Number.isFinite(aligned)) {
                const max = d.duration > 0 ? d.duration : aligned
                this.engineSeek(id, Math.max(0, Math.min(max, aligned)))
              }
            }
            this.enginePlay(id)
            started = true
          }
          break
        }
        case 'slipJump':
          this.engineSlipJump(id, cmd.position)
          break
        case 'slipRelease':
          this.engineSlipRelease(id)
          break
      }
    }
  }

  private applyUi(id: DeckId, ui: TransportPlan['ui']): void {
    const d = this.deck(id)
    if (ui.playing !== undefined) d.playing = ui.playing
    if (ui.paused !== undefined) d.paused = ui.paused
    if (ui.ended !== undefined) d.ended = ui.ended
    if (ui.cuePressed !== undefined) d.cuePressed = ui.cuePressed
    if (ui.cuePoint !== undefined) d.cuePoint = ui.cuePoint
  }

  /** Apply a plan produced by the pure transport state machine (flags, engine commands, store mirror). */
  private applyPlan(id: DeckId, plan: TransportPlan, opts: { syncAlign?: boolean } = {}): void {
    if (plan.createHotCue) {
      this.setHotCue(id, plan.createHotCue.pad, plan.createHotCue.position)
    }
    if (!plan.changed) {
      this.applyUi(id, plan.ui)
      return
    }
    this.transport[id] = plan.flags
    this.runCommands(id, plan.commands, opts)
    this.applyUi(id, plan.ui)
    // Main-cue changes (paused CUE placement, SET CUE / Shift+C, back-to-start) persist on the track record.
    // Hot-cue operations never emit cueSaved, so they can never persist or move the main cue.
    if (plan.cueSaved) this.persistDeckTrackMeta(id)
    if (plan.startedPlayback) this.recordHistory(this.deck(id))
  }

  async playDeck(id: DeckId): Promise<void> {
    const d = this.deck(id)
    if (!d.loaded) return
    void this.engine.ensureStarted()
    const plan = planPlay(this.transport[id], {
      position: this.exactPosition(id),
      duration: d.duration,
      cuePoint: d.cuePoint,
    })
    if (!plan.changed) return
    // Normal playback starts (paused→play, stopped→play, ended→replay from cue) align with the sync leader.
    const syncAlign = plan.commands.some((c) => c.type === 'play')
    this.applyPlan(id, plan, { syncAlign })
  }

  pauseDeck(id: DeckId): void {
    const d = this.deck(id)
    if (!d.loaded) return
    const plan = planPause(this.transport[id])
    this.applyPlan(id, plan)
  }

  togglePlay(id: DeckId): void {
    const d = this.deck(id)
    const flags = this.transport[id]
    // PLAY pressed while a CUE hold preview is running latches normal playback from the
    // current position instead of pausing; the later CUE release becomes a no-op.
    if (d.playing && !isPreviewHold(flags)) this.pauseDeck(id)
    else void this.playDeck(id)
  }

  /** Explicit seek (waveform / overview click). Breaks any preview hold and clears the end-of-track state. */
  seekDeck(id: DeckId, position: number): void {
    const d = this.deck(id)
    if (!d.loaded) return
    const max = Math.max(0, d.duration - 0.01)
    const target = clamp(position, 0, max)
    const plan = planSeek(this.transport[id], target)
    this.applyPlan(id, plan)
  }

  /**
   * Main CUE button. Completely independent from the hot cues:
   *  - during playback: pauses playback and returns to the DJ-selected main cue point;
   *  - paused/stopped: sets & saves the current position as the main cue (snapped per Quantize)
   *    and previews while held — unless a hot cue was triggered since the last main-cue
   *    selection/CUE return (fromHotCue), in which case it always returns to the original main
   *    cue without overwriting it;
   *  - PLAY while holding continues playback from the current position.
   * It never reads or modifies `hotCues`, and never touches hot cue positions.
   */
  cuePress(id: DeckId): void {
    const d = this.deck(id)
    if (!d.loaded) return
    const position = this.exactPosition(id)
    const flags = this.transport[id]
    this.applyPlan(
      id,
      planCueDown(flags, {
        position,
        cuePoint: d.cuePoint,
        snap: (p) => cuePlacementPosition(p, d.grid, d.quantize, d.duration, 1),
        atHotCue: flags.fromHotCue && this.isNearHotCueTarget(d, position),
      }),
    )
  }

  /** True when `position` is within a generous beat-sized window of any hot cue's trigger target. */
  private isNearHotCueTarget(d: DeckState, position: number): boolean {
    const beat = d.grid && d.grid.bpm > 0 ? 60 / d.grid.bpm : 0.5
    const tolerance = Math.max(1.0, beat * 1.5)
    for (const cue of d.hotCues) {
      if (!cue) continue
      const target = cueTriggerPosition(cue.position, d.grid, d.quantize, d.duration, 1)
      if (Math.abs(position - target) <= tolerance) return true
    }
    return false
  }

  cueRelease(id: DeckId): void {
    const d = this.deck(id)
    if (!d.loaded) {
      d.cuePressed = false
      return
    }
    const plan = planCueUp(this.transport[id], { cuePoint: d.cuePoint })
    this.applyPlan(id, plan)
  }

  /**
   * Explicitly store the main cue point at the current playhead position.
   * Quantize ON snaps the placement to the nearest beat-grid line; OFF stores the exact position.
   * Never changes transport or loop state.
   */
  setCueAtPlayhead(id: DeckId): void {
    const d = this.deck(id)
    if (!d.loaded) return
    const raw = this.exactPosition(id)
    const position = cuePlacementPosition(raw, d.grid, d.quantize, d.duration, 1)
    const plan = planSetCue(this.transport[id], position)
    this.applyPlan(id, plan)
    const snapped = Math.abs(position - raw) > 0.0005 ? ' (quantized)' : ''
    this.systemStore.toast(`Deck ${DECK_LABELS[id]}: cue point stored at ${position.toFixed(3)} s${snapped}`, 'success', 1500)
  }

  /** SHIFT + CUE: pause at the start and set the main cue to 0 (hot cues are untouched). */
  backToStart(id: DeckId): void {
    const d = this.deck(id)
    if (!d.loaded) return
    const plan = planBackToStart(this.transport[id])
    this.applyPlan(id, plan)
  }

  private recordHistory(d: DeckState): void {
    if (!d.trackId) return
    const track = this.libraryStore.trackById(d.trackId)
    if (track) {
      track.playCount++
      track.lastPlayedAt = Date.now()
      void persistTrack(stripTrackForStorage(track))
    }
    const entry = {
      id: `${Date.now()}-${d.id}-${Math.random().toString(36).slice(2, 7)}`,
      trackId: d.trackId,
      title: d.title,
      artist: d.artist,
      deck: d.id,
      startedAt: Date.now(),
      bpm: d.bpm || null,
    }
    this.libraryStore.history.push(entry)
    if (this.libraryStore.history.length > 500) this.libraryStore.history.splice(0, this.libraryStore.history.length - 500)
    void saveHistoryEntry(entry)
  }

  censor(id: DeckId, active: boolean): void {
    const d = this.deck(id)
    if (d.loaded) this.engine.decks[id].setCensor(active)
  }

  /* ================================================================ pitch / tempo / key */

  private pushDeckTempo(id: DeckId): void {
    const d = this.deck(id)
    const trim = this.telemetry(id)?.syncTrimPercent ?? 0
    this.engine.decks[id]?.setTempo(d.pitch, trim, d.keyLock, d.keyShift)
  }

  setPitch(id: DeckId, percent: number, clampToRange = true): void {
    const d = this.deck(id)
    const p = clampToRange ? clampPitch(percent, d.tempoRange) : percent
    d.pitch = Math.round(p * 1000) / 1000
    this.pushDeckTempo(id)
  }

  setTempoFader(id: DeckId, value14: number): void {
    const d = this.deck(id)
    const bipolar = clamp((value14 - 8192) / 8192, -1, 1)
    // For values above center use /8191 so that 16383 maps exactly to +1
    const norm = value14 >= 8192 ? (value14 - 8192) / 8191 : (value14 - 8192) / 8192
    void bipolar
    this.setPitch(id, norm * d.tempoRange)
  }

  cycleTempoRange(id: DeckId): void {
    const d = this.deck(id)
    const idx = TEMPO_RANGES.indexOf(d.tempoRange)
    const next = TEMPO_RANGES[(idx + 1) % TEMPO_RANGES.length] as TempoRange
    d.tempoRange = next
    if (Math.abs(d.pitch) > next) this.setPitch(id, d.pitch)
    this.systemStore.toast(`Deck ${DECK_LABELS[id]}: tempo range ±${next}%`, 'info', 1500)
  }

  toggleKeyLock(id: DeckId): void {
    const d = this.deck(id)
    d.keyLock = !d.keyLock
    this.pushDeckTempo(id)
  }

  setKeyShift(id: DeckId, semitones: number, persist = true): void {
    const d = this.deck(id)
    const s = Math.max(-12, Math.min(12, Math.round(semitones)))
    if (persist) {
      d.keyShift = s
      this.pushDeckTempo(id)
    } else {
      this.engine.decks[id].setTempo(d.pitch, this.telemetry(id)?.syncTrimPercent ?? 0, d.keyLock, s)
    }
  }

  keyReset(id: DeckId): void {
    const d = this.deck(id)
    d.keyShift = 0
    this.pushDeckTempo(id)
  }

  keySync(id: DeckId): void {
    const d = this.deck(id)
    const leaderId = d.syncLeader ?? this.resolveMasterDeck()
    if (leaderId === null || leaderId === id) {
      this.systemStore.toast('Key Sync: no other deck with a key is playing', 'warning', 2000)
      return
    }
    const leader = this.deck(leaderId)
    if (!d.key || !leader.key) {
      this.systemStore.toast('Key Sync needs analysed tracks on both decks', 'warning', 2000)
      return
    }
    const shift = semitoneDistance(d.key, leader.key)
    this.setKeyShift(id, shift)
    this.systemStore.toast(`Deck ${DECK_LABELS[id]}: key shift ${shift >= 0 ? '+' : ''}${shift} st (→ ${leader.key.name})`, 'info', 1800)
  }

  toggleSlip(id: DeckId): void {
    const d = this.deck(id)
    d.slipMode = !d.slipMode
    this.engine.decks[id].setSlipMode(d.slipMode)
  }

  toggleVinyl(id: DeckId): void {
    const d = this.deck(id)
    d.vinylMode = !d.vinylMode
    this.engine.decks[id].setVinylMode(d.vinylMode)
    this.systemStore.toast(`Deck ${DECK_LABELS[id]}: vinyl mode ${d.vinylMode ? 'ON' : 'OFF'}`, 'info', 1200)
  }

  toggleQuantize(id: DeckId): void {
    const d = this.deck(id)
    d.quantize = !d.quantize
  }

  tapTempoTrack(id: DeckId): void {
    const now = performance.now()
    const taps = this.tapTimes[id]
    if (taps.length > 0 && now - taps[taps.length - 1] > 2500) taps.length = 0
    taps.push(now)
    if (taps.length > 6) taps.shift()
    if (taps.length >= 2) {
      const intervals: number[] = []
      for (let i = 1; i < taps.length; i++) intervals.push(taps[i] - taps[i - 1])
      const avg = intervals.reduce((s, v) => s + v, 0) / intervals.length
      const bpm = Math.round((60000 / avg) * 100) / 100
      if (bpm >= 40 && bpm <= 220) {
        this.setDeckBpm(id, bpm, true)
        this.systemStore.toast(`Deck ${DECK_LABELS[id]}: BPM set to ${bpm}`, 'success', 1500)
      }
    }
  }

  setDeckBpm(id: DeckId, bpm: number, realignAtPlayhead = false): void {
    const d = this.deck(id)
    if (!d.grid) return
    const pos = this.deckPosition(id)
    d.grid = {
      ...d.grid,
      bpm,
      firstBeat: realignAtPlayhead ? pos % beatDuration(bpm) : d.grid.firstBeat % beatDuration(bpm),
      manual: true,
    }
    d.bpm = bpm
    if (d.analysis) d.analysis.grid = d.grid
    this.persistDeckTrackMeta(id)
  }

  nudgeGrid(id: DeckId, deltaMs: number): void {
    const d = this.deck(id)
    if (!d.grid) return
    d.grid = { ...d.grid, firstBeat: d.grid.firstBeat + deltaMs / 1000, manual: true }
    if (d.analysis) d.analysis.grid = d.grid
    this.persistDeckTrackMeta(id)
  }

  setGridAtPlayhead(id: DeckId): void {
    const d = this.deck(id)
    if (!d.grid) return
    const pos = this.deckPosition(id)
    d.grid = { ...d.grid, firstBeat: pos % beatDuration(d.grid.bpm), manual: true }
    if (d.analysis) d.analysis.grid = d.grid
    this.persistDeckTrackMeta(id)
  }

  private persistDeckTrackMeta(id: DeckId): void {
    const d = this.deck(id)
    const track = this.libraryStore.trackById(d.trackId)
    if (!track) return
    if (d.analysis) {
      track.analysis = { ...d.analysis, grid: d.grid ?? d.analysis.grid }
    }
    track.hotCues = d.hotCues
    track.cuePoint = d.cuePoint
    void saveTrack(stripTrackForStorage(track))
  }

  /* ================================================================ sync */

  toggleSync(id: DeckId): void {
    const d = this.deck(id)
    if (!d.loaded || d.bpm <= 0) {
      this.systemStore.toast('Load an analysed track before syncing', 'warning', 1800)
      return
    }
    if (d.sync) {
      d.sync = false
      d.syncLeader = null
      this.engine.decks[id].setTempo(d.pitch, 0, d.keyLock, d.keyShift)
      return
    }
    // Find a leader: explicit sync master, else another playing deck
    let leaderId: DeckId | null = null
    const explicit = this.deckStore.decks.find((x) => x.id !== id && x.isSyncMaster && !x.sync && x.loaded && x.bpm > 0)
    if (explicit) leaderId = explicit.id
    if (leaderId === null) {
      const playing = this.deckStore.decks.find((x) => x.id !== id && x.playing && !x.sync && x.loaded && x.bpm > 0)
      if (playing) {
        for (const x of this.deckStore.decks) x.isSyncMaster = x.id === playing.id
        leaderId = playing.id
      }
    }
    if (leaderId === null) {
      // Become the sync master
      for (const x of this.deckStore.decks) x.isSyncMaster = x.id === id
      d.sync = false
      d.syncLeader = null
      this.systemStore.toast(`Deck ${DECK_LABELS[id]} is now the sync leader`, 'info', 1600)
      return
    }
    d.sync = true
    d.syncLeader = leaderId
    this.updateFollower(id, leaderId, true)
    this.systemStore.toast(`Deck ${DECK_LABELS[id]} synced to Deck ${DECK_LABELS[leaderId]}`, 'success', 1400)
  }

  setSyncMaster(id: DeckId): void {
    const d = this.deck(id)
    if (!d.loaded || d.bpm <= 0) return
    for (const x of this.deckStore.decks) {
      x.isSyncMaster = x.id === id
      if (x.id === id) {
        x.sync = false
        x.syncLeader = null
        this.engine.decks[id].setTempo(x.pitch, 0, x.keyLock, x.keyShift)
      }
    }
    // Re-point followers
    for (const x of this.deckStore.decks) {
      if (x.id !== id && x.sync) {
        x.syncLeader = id
        this.updateFollower(x.id, id, true)
      }
    }
    this.systemStore.toast(`Deck ${DECK_LABELS[id]} is now the sync leader`, 'success', 1500)
  }

  /**
   * Update BPM match + phase trim for one follower. Returns the new follower position
   * when the follower was (re)aligned by a seek, otherwise null.
   * `followerPosOverride` lets the caller align against the position the follower is
   * about to start from before the worklet has confirmed it in telemetry.
   */
  private updateFollower(id: DeckId, leaderId: DeckId, alignNow: boolean, followerPosOverride?: number): number | null {
    const d = this.deck(id)
    const leader = this.deck(leaderId)
    if (!d.loaded || !leader.loaded || d.bpm <= 0 || leader.bpm <= 0 || leaderId === id) return null
    const leaderBpm = this.effectiveBpmOf(leaderId)
    const required = computeSyncPitch(d.bpm, leaderBpm)
    if (Math.abs(required) > 50) {
      d.sync = false
      d.syncLeader = null
      this.systemStore.toast(`Deck ${DECK_LABELS[id]}: BPM difference too large to sync`, 'warning', 2200)
      return null
    }
    if (Math.abs(required) > d.tempoRange) {
      const fit: TempoRange = TEMPO_RANGES.find((r) => Math.abs(required) <= r) ?? 50
      d.tempoRange = fit
    }
    if (Math.abs(d.pitch - required) > 0.0005) {
      d.pitch = Math.round(required * 1000) / 1000
    }
    // Phase error in follower beats (leader phase − follower phase)
    let trim = 0
    let alignedPos: number | null = null
    const leaderTel = this.telemetry(leaderId)
    const followerTel = this.telemetry(id)
    const followerPlaying = followerPosOverride !== undefined ? true : followerTel.playing
    if (leaderTel.playing && followerPlaying && d.grid && leader.grid) {
      const followerPos = followerPosOverride ?? followerTel.positionSec
      const followerGrid = d.grid
      const leaderGrid = leader.grid
      const leaderBeat = secondsToBeat(leaderTel.positionSec, { bpm: leader.bpm, firstBeat: leaderGrid.firstBeat })
      const followerBeat = secondsToBeat(followerPos, { bpm: d.bpm, firstBeat: followerGrid.firstBeat })
      const err = phaseErrorBeats(leaderBeat, followerBeat)
      const alignTarget = () => {
        const offset = phaseAlignOffsetSeconds(
          { position: followerPos, bpm: d.bpm, effectiveBpm: this.effectiveBpmOf(id), grid: followerGrid },
          { position: leaderTel.positionSec, bpm: leader.bpm, effectiveBpm: leaderBpm, grid: leaderGrid },
        )
        const max = d.duration > 0 ? d.duration : followerPos + offset
        return Math.max(0, Math.min(max, followerPos + offset))
      }
      if (alignNow) {
        const target = alignTarget()
        this.engineSeek(id, target)
        alignedPos = target
      } else if (Math.abs(err) > 0.35) {
        const target = alignTarget()
        this.engineSeek(id, target)
        alignedPos = target
        trim = 0
      } else {
        trim = clamp(err * 8, -1.2, 1.2)
      }
    }
    this.engine.decks[id].setTempo(d.pitch, trim, d.keyLock, d.keyShift)
    return alignedPos
  }

  /** Align a synced follower to the leader. Returns the aligned position when a seek was issued. */
  private alignFollower(id: DeckId, alignNow: boolean, followerPosOverride?: number): number | null {
    const d = this.deck(id)
    if (!d.loaded || !d.sync) return null
    const leaderId = d.syncLeader ?? this.resolveMasterDeck()
    if (leaderId === null || leaderId === id) return null
    return this.updateFollower(id, leaderId, alignNow, followerPosOverride)
  }

  /* ================================================================ master clock & sync loop */

  private syncTick(): void {
    if (!this.engine.initialized || this.reloading) return
    const decks = this.deckStore.decks
    const masterId = this.resolveMasterDeck()
    // Followers
    for (const d of decks) {
      if (!d.sync) continue
      let leaderId = d.syncLeader
      if (leaderId === null || leaderId === d.id || !decks[leaderId].loaded) {
        leaderId = masterId
        d.syncLeader = leaderId
      }
      if (leaderId === null || leaderId === d.id) {
        // Synced deck is itself the best leader -> resolve a leader among other loaded decks or become master
        const other = decks.find((x) => x.id !== d.id && x.loaded && x.bpm > 0)
        if (other) {
          d.syncLeader = other.id
          leaderId = other.id
        } else {
          d.sync = false
          d.syncLeader = null
          continue
        }
      }
      const flags = this.transport[d.id]
      // Only correct a follower that is logically playing, and never while a CUE hold preview is
      // active: a stale worklet "playing" status right after pause/CUE-return must not trigger a
      // phase-seek that would move the deck off the main cue it was just parked on.
      if (!d.playing || flags.cuePreview) continue
      this.updateFollower(d.id, leaderId, false)
    }
    // Master clock
    const override = this.fxStore.bpmOverride
    let masterBpm = override ?? (masterId !== null ? this.effectiveBpmOf(masterId) : 0)
    if (!masterBpm || masterBpm <= 0) masterBpm = this.lastMasterBpm
    this.lastMasterBpm = masterBpm
    const ctx = this.engine.ctx
    const now = ctx ? ctx.currentTime : 0
    const beatSecMaster = 60 / masterBpm
    const fx = this.fxStore.beat
    fx.bpm = Math.round(masterBpm * 100) / 100
    fx.beatPhase = ((now / beatSecMaster) % 1 + 1) % 1
    const indicator = HARDWARE_BEAT_VALUES[fx.beats] ?? 0
    if (fx.beatIndicator !== indicator) fx.beatIndicator = indicator
    // Beat FX tempo sync
    const fxBeatSec = beatSecMaster * divisionToBeats(fx.beats)
    if (Math.abs(fxBeatSec - this.lastAppliedFxBeatSec) / Math.max(0.001, fxBeatSec) > 0.0005) {
      this.lastAppliedFxBeatSec = fxBeatSec
      this.engine.beatFx?.set({ beatSec: fxBeatSec })
    }
    // SC FX tempo (dub echo / space): each channel unit keeps its own beatSec in sync.
    for (let i = 0; i < 4; i++) {
      const unit = this.engine.scFx[i]
      const ch = this.mixerStore.mixer.channels[i]
      if (unit && (ch.colorFxType === 'dubEcho' || ch.colorFxType === 'space')) {
        unit.set({ beatSec: beatSecMaster, effect: `sc:${ch.colorFxType}` })
      }
    }
    this.lastAppliedScBeatSec = beatSecMaster
    // Playing-track ids seed the real Discover recommendation engine.
    this.libraryStore.setPlayingTrackIds(
      decks.filter((d) => d.playing && d.trackId).map((d) => d.trackId as string),
    )
    // Groove tempo + transport state + drum-loop phase sync + active Pad FX tempo
    for (let i = 0; i < 4; i++) {
      const d = decks[i]
      const deckId = i as DeckId
      const playing = !!d.playing
      if (this.grooveTransportState[i] !== playing) {
        this.grooveTransportState[i] = playing
        this.engine.grooves[i]?.setTransport(playing)
      }
      if (!d.loaded) continue
      const bpm = this.effectiveBpmOf(deckId) || masterBpm
      const bs = 60 / bpm
      if (Math.abs(bs - this.lastGrooveBeatSec[i]) / bs > 0.002) {
        this.lastGrooveBeatSec[i] = bs
        this.engine.grooves[i]?.setTempo(bs)
        const padIdx = this.fxStore.activePadFx[i]
        if (padIdx >= 0) {
          const preset = PAD_FX_PRESETS[padIdx]
          this.engine.padFx[i]?.set({ beatSec: bs * divisionToBeats(preset.beats) })
        }
      }
      const gs = this.grooveStore.decks[deckId]
      if (gs.activeDrumSlot >= 0) {
        const loopId = gs.drumSlotLoopIds[gs.activeDrumSlot]
        const loop = grooveLoopBank.get(loopId)
        if (loop) {
          const phase = this.drumSwapPhase(deckId, loop.beats)
          if (phase !== null) this.engine.grooves[i]?.syncDrumPhase(phase)
        }
      }
    }
    // Audio clock diagnostics timestamp
    this.systemStore.clockNow = Date.now()
  }

  /* ================================================================ loops */

  /** Context used by the pure loop planners: track-time lengths come from the beat grid, never pitch. */
  private loopContext(id: DeckId): LoopContext {
    const d = this.deck(id)
    return { grid: d.grid, bpm: d.bpm, duration: d.duration, quantize: d.quantize }
  }

  private loopBeatsToLen(id: DeckId, beats: number): number {
    return loopBeatsToSeconds(beats, this.loopContext(id))
  }

  exitLoop(id: DeckId): void {
    const d = this.deck(id)
    const next = planExitLoop(d.loop)
    d.loop = next
    // Disable the worklet loop without seeking: playback continues past the old loop-out point.
    this.engine.decks[id].setLoop(false, next.start, next.end)
  }

  autoLoopToggle(id: DeckId, beats = 4): void {
    const d = this.deck(id)
    if (!d.loaded) return
    if (d.loop.active) {
      this.exitLoop(id)
      return
    }
    this.startAutoLoop(id, beats)
  }

  /**
   * Activate an automatic beat loop (4 beats for the IN long-press gesture and 4 BEAT button).
   * `atPosition` is the playback position captured at the initial press; when omitted the current
   * exact position is used. Quantize ON aligns the start to the beat grid, OFF keeps it exact.
   * The loop length is always derived from the deck beat-grid BPM, and loop playback starts
   * automatically even when the deck was paused.
   */
  startAutoLoop(id: DeckId, beats: number, atPosition?: number): void {
    const d = this.deck(id)
    if (!d.loaded) return
    const raw = atPosition ?? this.exactPosition(id)
    const next = planAutoLoop(d.loop, raw, beats, this.loopContext(id))
    d.loop = next
    this.engine.decks[id].setLoop(true, next.start, next.end)
    this.seekDeck(id, next.start)
    if (!this.deck(id).playing) void this.playDeck(id)
  }

  loopIn(id: DeckId, atPosition?: number): void {
    const d = this.deck(id)
    if (!d.loaded) return
    const raw = atPosition ?? this.exactPosition(id)
    // Existing loop-editing behaviour: a short IN press during an active loop exits it and
    // marks a new pending IN instead of creating another loop or interrupting playback.
    if (d.loop.active) this.exitLoop(id)
    d.loop = planManualLoopIn(d.loop, raw, this.loopContext(id))
    this.systemStore.toast(`Deck ${DECK_LABELS[id]}: loop in set — press OUT to close the loop`, 'info', 1400)
  }

  loopOut(id: DeckId): void {
    const d = this.deck(id)
    if (!d.loaded) return
    const result = planManualLoopOut(d.loop, this.exactPosition(id), this.loopContext(id))
    if (!result.ok) {
      this.systemStore.toast(
        result.reason === 'no-in' ? 'Set loop IN first' : 'Loop is too short',
        'warning',
        1400,
      )
      return
    }
    d.loop = result.loop
    this.engine.decks[id].setLoop(true, result.loop.start, result.loop.end)
  }

  private beatDurCurrent(id: DeckId): number {
    return loopBeatDuration(this.loopContext(id))
  }

  reloopExit(id: DeckId, shift = false): void {
    const d = this.deck(id)
    if (!d.loaded) return
    if (shift) {
      // Reloop and stop: restore the previously defined loop (preserving auto/manual identity) and pause at its start.
      const restored = planReloop(d.loop)
      if (!restored) return
      d.loop = restored
      this.engine.decks[id].setLoop(true, restored.start, restored.end)
      this.seekDeck(id, restored.start)
      this.pauseDeck(id)
      return
    }
    if (d.loop.active) {
      // Exit loop playback without moving the playhead; the worklet continues past loop-out.
      this.exitLoop(id)
      return
    }
    const restored = planReloop(d.loop)
    if (!restored) return
    d.loop = restored
    this.engine.decks[id].setLoop(true, restored.start, restored.end)
    this.seekDeck(id, restored.start)
  }

  resizeLoop(id: DeckId, newBeats: number): void {
    const d = this.deck(id)
    const next = planResizeLoop(d.loop, newBeats, this.loopContext(id))
    if (!next) return
    const wasActive = d.loop.active
    d.loop = next
    if (wasActive) {
      // keep the playhead inside the loop
      const pos = this.exactPosition(id)
      this.engine.decks[id].setLoop(true, next.start, next.end)
      if (pos < next.start || pos >= next.end) this.seekDeck(id, next.start)
    }
  }

  /** Change the active loop's OUT point by delta seconds (jog loop-out adjust). */
  adjustLoopEnd(id: DeckId, deltaSec: number): void {
    const d = this.deck(id)
    const next = planAdjustLoopEnd(d.loop, deltaSec, this.loopContext(id))
    if (!next) return
    d.loop = next
    if (next.active) this.engine.decks[id].setLoop(true, next.start, next.end)
  }

  halveLoop(id: DeckId): void {
    const d = this.deck(id)
    this.resizeLoop(id, halveLoopBeats(d.loop.beats || 4))
  }

  doubleLoop(id: DeckId): void {
    const d = this.deck(id)
    this.resizeLoop(id, doubleLoopBeats(d.loop.beats || 4))
  }

  loopCallPrev(id: DeckId): void {
    const d = this.deck(id)
    if (d.loop.active) {
      this.halveLoop(id)
      return
    }
    this.jumpToAdjacentHotCue(id, -1)
  }

  loopCallNext(id: DeckId): void {
    const d = this.deck(id)
    if (d.loop.active) {
      this.doubleLoop(id)
      return
    }
    this.jumpToAdjacentHotCue(id, 1)
  }

  private jumpToAdjacentHotCue(id: DeckId, dir: -1 | 1): void {
    const d = this.deck(id)
    const pos = this.deckPosition(id)
    const cues = d.hotCues
      .map((c, index) => (c ? { pos: c.position, index } : null))
      .filter((c): c is { pos: number; index: number } => c !== null)
    if (cues.length === 0) return
    let target: { pos: number; index: number } | null = null
    if (dir < 0) {
      const before = cues.filter((c) => c.pos < pos - 0.15).sort((a, b) => b.pos - a.pos)
      target = before[0] ?? cues.slice().sort((a, b) => b.pos - a.pos)[0]
    } else {
      const after = cues.filter((c) => c.pos > pos + 0.15).sort((a, b) => a.pos - b.pos)
      target = after[0] ?? cues.slice().sort((a, b) => a.pos - b.pos)[0]
    }
    if (target) this.seekDeck(id, target.pos)
  }

  setLoopOutAdjust(_id: DeckId, _active: boolean): void {
    // Jog loop-out adjustment: when toggled, jog search resizes the active loop out point.
    // Implemented via loopOutAdjustDeck state in dispatcher; kept simple: nothing to set here.
  }

  saveLoopMemory(id: DeckId): void {
    const d = this.deck(id)
    if (d.loop.end <= d.loop.start + 0.02) {
      this.systemStore.toast('No loop to store — set a loop first', 'warning', 1600)
      return
    }
    const entry = {
      id: `loop-${Date.now()}`,
      start: d.loop.start,
      end: d.loop.end,
      beats: d.loop.active ? d.loop.beats : (d.loop.end - d.loop.start) / this.beatDurCurrent(id),
    }
    d.savedLoops.push(entry)
    if (d.savedLoops.length > 16) d.savedLoops.shift()
    this.systemStore.toast(`Deck ${DECK_LABELS[id]}: loop saved (${d.savedLoops.length} in memory)`, 'success', 1500)
  }

  recallLoopMemory(id: DeckId): void {
    const d = this.deck(id)
    const last = d.savedLoops[d.savedLoops.length - 1]
    if (!last) {
      this.systemStore.toast('No saved loop in memory', 'warning', 1500)
      return
    }
    d.loop = { ...d.loop, active: true, start: last.start, end: last.end, beats: last.beats, mode: 'manual-out', auto: false, pendingIn: null }
    this.engine.decks[id].setLoop(true, last.start, last.end)
    this.seekDeck(id, last.start)
  }

  jumpToSavedLoop(id: DeckId, slot: number): void {
    const d = this.deck(id)
    const saved = d.savedLoops[slot]
    if (saved) {
      d.loop = { ...d.loop, active: true, start: saved.start, end: saved.end, beats: saved.beats, mode: 'manual-out', auto: false, pendingIn: null }
      this.engine.decks[id].setLoop(true, saved.start, saved.end)
      this.seekDeck(id, saved.start)
    } else if (d.loop.end > d.loop.start + 0.02) {
      // store the current loop into the slot
      const entry = { id: `slot-${slot}`, start: d.loop.start, end: d.loop.end, beats: d.loop.beats, name: `Slot ${slot + 1}` }
      d.savedLoops[slot] = entry
      this.systemStore.toast(`Deck ${DECK_LABELS[id]}: loop saved to slot ${slot + 1}`, 'success', 1400)
    }
  }

  beatJump(id: DeckId, beats: number): void {
    const d = this.deck(id)
    if (!d.loaded) return
    const pos = this.exactPosition(id)
    const target = beatJumpTarget(pos, beats, this.effectiveBpmOf(id) || 120, d.duration, d.loop)
    if (d.slipMode && d.playing && !d.loop.active && !isPreviewHold(this.transport[id])) {
      this.engineSlipJump(id, target)
      const hold = this.padHolds[id]
      if (hold.beatJumpSlipTimer) clearTimeout(hold.beatJumpSlipTimer)
      const durMs = Math.max(60, beatsToSeconds(Math.abs(beats), this.effectiveBpmOf(id) || 120) * 1000)
      hold.beatJumpSlipTimer = setTimeout(() => {
        this.engineSlipRelease(id)
        hold.beatJumpSlipTimer = null
      }, durMs)
    } else {
      const plan = planSeek(this.transport[id], target)
      this.applyPlan(id, plan)
    }
  }

  /* ================================================================ hot cues */

  private setHotCue(id: DeckId, pad: number, position: number, persist = true): void {
    const d = this.deck(id)
    const cue: HotCue = {
      position,
      color: HOT_CUE_COLORS[pad % HOT_CUE_COLORS.length],
      label: HOT_CUE_LABELS[pad % HOT_CUE_LABELS.length],
    }
    d.hotCues[pad] = cue
    if (persist) this.persistDeckTrackMeta(id)
  }

  /**
   * HOT CUE pad press (Rekordbox/Serato/djay style):
   *  - SHIFT + pad            : delete the saved hot cue
   *  - empty pad              : save the current position (snapped to the beat grid when Quantize is ON)
   *  - assigned pad, playing  : jump instantly to the cue (quantized target when Quantize is ON) and keep playing
   *  - assigned pad, stopped / paused / ended : jump and start playback from the cue
   *  - SLIP mode while playing: momentary slip jump, release returns to the virtual playhead
   * The 4th argument is kept for hardware/API compatibility; hot cues latch on press (release is a no-op
   * except for SLIP).
   */
  hotCuePress(id: DeckId, pad: number, shift: boolean, hold = true): void {
    const d = this.deck(id)
    if (!d.loaded || pad < 0 || pad >= 8) return
    void hold
    if (shift) {
      this.clearHotCue(id, pad)
      return
    }
    const cue = d.hotCues[pad]
    const pos = this.exactPosition(id)
    const plan = planHotCueDown(this.transport[id], {
      pad,
      cuePosition: cue ? cue.position : null,
      // Quantize ON aligns placement with the nearest beat-grid position; OFF stores the exact position.
      createPosition: cue ? 0 : cuePlacementPosition(pos, d.grid, d.quantize, d.duration, 1),
      // Quantize ON also synchronizes triggering with the beat grid; OFF triggers the exact stored position.
      targetPosition: cue ? cueTriggerPosition(cue.position, d.grid, d.quantize, d.duration, 1) : 0,
      slipMode: d.slipMode,
    })
    this.applyPlan(id, plan)
  }

  hotCueRelease(id: DeckId, pad: number): void {
    const plan = planHotCueUp(this.transport[id], { pad })
    this.applyPlan(id, plan)
  }

  clearHotCue(id: DeckId, pad: number): void {
    const d = this.deck(id)
    if (d.hotCues[pad]) {
      d.hotCues[pad] = null
      this.persistDeckTrackMeta(id)
    }
  }

  /* ================================================================ pads */

  setPadMode(id: DeckId, mode: PadModeId): void {
    this.deck(id).padMode = mode
  }

  setPadModeHardwareIndex(id: DeckId, modeIndex: number): void {
    const mode = HARDWARE_PAD_MODES[modeIndex]
    if (mode) this.deck(id).padMode = mode
  }

  padModeLongPress(id: DeckId): void {
    const d = this.deck(id)
    const idx = HARDWARE_PAD_MODES.indexOf(d.padMode)
    d.padMode = HARDWARE_PAD_MODES[(idx + 1) % HARDWARE_PAD_MODES.length]
    this.systemStore.toast(`Deck ${DECK_LABELS[id]}: pad mode → ${d.padMode}`, 'info', 1200)
  }

  /** Unified pad press from hardware (mode index) or UI (mode id). */
  padPress(id: DeckId, modeIndex: number, pad: number, shift: boolean, velocity = 1): void {
    const mode = HARDWARE_PAD_MODES[modeIndex]
    const d = this.deck(id)
    if (!mode) return
    if (d.padMode !== mode) d.padMode = mode
    const hold = this.padHolds[id]
    switch (mode) {
      case 'hotCue':
        this.hotCuePress(id, pad, shift, true)
        break
      case 'stems':
        this.stemPadPress(id, pad, shift)
        break
      case 'beatJump': {
        const size = PAD_BEAT_JUMP_SIZES[pad]
        if (size) this.beatJump(id, shift ? size.beats * 2 : size.beats)
        break
      }
      case 'sampler':
        this.triggerSampler(pad, velocity)
        break
      case 'keyboard': {
        const offset = KEYBOARD_OFFSETS[pad] ?? 0
        hold.keyboardPad = pad
        this.setKeyShift(id, shift ? offset - 12 : offset, false)
        break
      }
      case 'padFx': {
        const preset = PAD_FX_PRESETS[pad]
        if (preset) {
          this.fxStore.activePadFx[id] = pad
          const beatSec = this.beatSecOf(id) * divisionToBeats(preset.beats)
          this.engine.padFx[id]?.set({
            effect: preset.effect,
            active: true,
            beatSec,
            level: 0.65,
            wet: preset.wet,
            depth: preset.depth,
            time: preset.time,
            feedback: preset.feedback,
          })
        }
        break
      }
      case 'beatLoop': {
        const beats = PAD_LOOP_SIZES[pad]
        if (shift) {
          this.jumpToSavedLoop(id, pad)
        } else if (d.loop.active && Math.abs(d.loop.beats - beats) < 0.001) {
          this.exitLoop(id)
        } else {
          this.startAutoLoop(id, beats)
        }
        break
      }
      case 'keyShift': {
        if (shift) this.keyReset(id)
        else this.setKeyShift(id, KEY_SHIFT_PAD_OFFSETS[pad] ?? 0)
        break
      }
    }
  }

  padRelease(id: DeckId, modeIndex: number, pad: number, _shift: boolean): void {
    const mode = HARDWARE_PAD_MODES[modeIndex]
    const hold = this.padHolds[id]
    // Momentary holds are released by pad identity even if the pad mode changed while
    // the pad was held — a mode switch can never leave an effect stuck on.
    this.hotCueRelease(id, pad)
    if (hold.keyboardPad === pad) {
      hold.keyboardPad = -1
      this.pushDeckTempo(id)
    }
    if (this.fxStore.activePadFx[id] === pad) {
      this.fxStore.activePadFx[id] = -1
      this.engine.padFx[id]?.set({ active: false })
    }
    if (mode === 'sampler') this.stopSampler(pad)
  }

  /** Stems pad mode: pads 0-3 toggle layer mute, pads 4-7 solo that layer (SHIFT + 4-7 restores all). */
  private stemPadPress(id: DeckId, pad: number, shift: boolean): void {
    const layers: GrooveLayerId[] = ['drums', 'bass', 'melody', 'vocals']
    if (pad < 4) {
      const layerId = layers[pad]
      const gs = this.grooveStore.decks[id]
      // Toggle the corresponding bank swap (bank A/B mapping) via layer state
      this.toggleLayerEnabled(id, layerId)
      void gs
    } else {
      const layerId = layers[pad - 4]
      if (shift) {
        this.soloGrooveLayer(id, null)
      } else {
        const gs = this.grooveStore.decks[id]
        const onlyThis = GROOVE_LAYER_IDS.every((l) => l === layerId || !gs.layers[l].enabled)
        this.soloGrooveLayer(id, onlyThis ? null : layerId)
      }
    }
  }

  toggleLayerEnabled(id: DeckId, layerId: GrooveLayerId): void {
    const gs = this.grooveStore.decks[id]
    const layer = gs.layers[layerId]
    layer.enabled = !layer.enabled
    this.applyGrooveLayerToEngine(id, layerId)
  }

  soloGrooveLayer(id: DeckId, layerId: GrooveLayerId | null): void {
    const gs = this.grooveStore.decks[id]
    for (const l of GROOVE_LAYER_IDS) {
      gs.layers[l].enabled = layerId === null ? true : l === layerId
      this.applyGrooveLayerToEngine(id, l)
    }
  }

  /* ================================================================ jog wheel */

  jogTouch(id: DeckId, active: boolean, shift: boolean): void {
    this.jogTouchState[id] = { touched: active, shift }
    this.engine.decks[id]?.touch(active, shift)
  }

  jogPlatter(id: DeckId, delta: number, vinylOnMessage: boolean): void {
    const d = this.deck(id)
    const t = this.jogTouchState[id]
    if (!d.loaded) return
    let mode: 'scratch' | 'search' | 'bend'
    if (t.touched && t.shift) mode = 'search'
    else if (t.touched && d.vinylMode && vinylOnMessage) mode = 'scratch'
    else if (t.touched && d.vinylMode && !vinylOnMessage) mode = 'bend' // vinyl mode flag off in hardware but app expects vinyl -> bend
    else if (t.touched && !d.vinylMode) mode = 'search' // vinyl off + touch = search (CDJ style)
    else mode = 'bend'
    this.engine.decks[id].platterDelta(delta, mode)
  }

  jogWheel(id: DeckId, delta: number): void {
    if (!this.deck(id).loaded) return
    this.engine.decks[id].wheelDelta(delta, 'bend')
  }

  jogSearch(id: DeckId, delta: number): void {
    if (!this.deck(id).loaded) return
    this.engine.decks[id].platterDelta(delta, 'search')
  }

  /* ================================================================ mixer */

  applyAllMixerToEngine(): void {
    const mixer = this.engine.mixer
    const m = this.mixerStore.mixer
    if (!mixer) return
    for (let i = 0; i < 4; i++) {
      const ch = m.channels[i]
      mixer.setTrimDb(i, ch.trimDb)
      mixer.setEq(i, 'high', ch.eqHigh)
      mixer.setEq(i, 'mid', ch.eqMid)
      mixer.setEq(i, 'low', ch.eqLow)
      mixer.setChannelFilter(i, ch.filter)
      mixer.setChannelFader(i, ch.fader)
      mixer.setCue(i, ch.cue)
    }
    mixer.setCrossfader(m.crossfader, m.crossfaderCurve, m.crossfaderReverse, m.channels.map((c) => c.assign))
    mixer.setMasterLevel(m.masterLevel)
    mixer.setBoothLevel(m.boothLevel)
    mixer.setHeadphoneLevel(m.headphoneLevel)
    mixer.setHeadphoneMix(m.headphoneMix, m.masterCue)
    mixer.setLimiter({ enabled: m.limiterEnabled, thresholdDb: m.limiterThresholdDb, mono: this.mixerStore.mono })
  }

  setTrim(id: number, position: number): void {
    const ch = this.mixerStore.mixer.channels[id]
    ch.trimDb = trimPositionToDb(position)
    this.engine.mixer?.setTrim(id, position)
  }

  setTrimDb(id: number, db: number): void {
    const ch = this.mixerStore.mixer.channels[id]
    ch.trimDb = clamp(db, -12, 12)
    this.engine.mixer?.setTrimDb(id, ch.trimDb)
  }

  setEq(id: number, band: 'high' | 'mid' | 'low', position: number): void {
    const ch = this.mixerStore.mixer.channels[id]
    const p = clamp(position, 0, 1)
    if (band === 'high') ch.eqHigh = p
    else if (band === 'mid') ch.eqMid = p
    else ch.eqLow = p
    this.engine.mixer?.setEq(id, band, p)
  }

  setChannelFilter(id: number, value: number): void {
    const ch = this.mixerStore.mixer.channels[id]
    ch.filter = clamp(value, -1, 1)
    this.engine.mixer?.setChannelFilter(id, ch.filter)
  }

  setChannelFader(id: number, position: number): void {
    const ch = this.mixerStore.mixer.channels[id]
    ch.fader = clamp(position, 0, 1)
    this.engine.mixer?.setChannelFader(id, ch.fader)
  }

  toggleChannelCue(id: number, exclusive = false): void {
    const channels = this.mixerStore.mixer.channels
    if (exclusive) {
      // Toggle "solo PFL": if this channel is already the only cued channel, clear it; otherwise cue only this one.
      const alreadySolo = channels[id].cue && channels.every((c, i) => i === id || !c.cue)
      for (let i = 0; i < 4; i++) {
        channels[i].cue = i === id ? !alreadySolo : false
        this.engine.mixer?.setCue(i, channels[i].cue)
      }
      return
    }
    channels[id].cue = !channels[id].cue
    this.engine.mixer?.setCue(id, channels[id].cue)
  }

  setChannelAssign(id: number, assign: ChannelAssign): void {
    this.mixerStore.mixer.channels[id].assign = assign
    this.reapplyCrossfader()
  }

  setCrossfader(position: number): void {
    this.mixerStore.mixer.crossfader = clamp(position, 0, 1)
    this.reapplyCrossfader()
  }

  setCrossfaderCurve(curve: CrossfaderCurve): void {
    this.mixerStore.mixer.crossfaderCurve = curve
    this.reapplyCrossfader()
  }

  setCrossfaderReverse(reverse: boolean): void {
    this.mixerStore.mixer.crossfaderReverse = reverse
    this.reapplyCrossfader()
  }

  private reapplyCrossfader(): void {
    const m = this.mixerStore.mixer
    this.engine.mixer?.setCrossfader(m.crossfader, m.crossfaderCurve, m.crossfaderReverse, m.channels.map((c) => c.assign))
  }

  setMasterLevel(position: number): void {
    this.mixerStore.mixer.masterLevel = clamp(position, 0, 1)
    this.engine.mixer?.setMasterLevel(this.mixerStore.mixer.masterLevel)
  }

  setBoothLevel(position: number): void {
    this.mixerStore.mixer.boothLevel = clamp(position, 0, 1)
    this.engine.mixer?.setBoothLevel(this.mixerStore.mixer.boothLevel)
  }

  setHeadphoneLevel(position: number): void {
    this.mixerStore.mixer.headphoneLevel = clamp(position, 0, 1)
    this.engine.mixer?.setHeadphoneLevel(this.mixerStore.mixer.headphoneLevel)
  }

  setHeadphoneMix(mix: number): void {
    this.mixerStore.mixer.headphoneMix = clamp(mix, 0, 1)
    this.engine.mixer?.setHeadphoneMix(this.mixerStore.mixer.headphoneMix, this.mixerStore.mixer.masterCue)
  }

  toggleMasterCue(): void {
    const m = this.mixerStore.mixer
    m.masterCue = !m.masterCue
    this.engine.mixer?.setHeadphoneMix(m.headphoneMix, m.masterCue)
  }

  setMono(mono: boolean): void {
    this.mixerStore.mono = mono
    this.engine.mixer?.setLimiter({ mono })
    this.systemStore.toast(`Master output: ${mono ? 'MONO' : 'STEREO'}`, 'info', 1200)
  }

  setLimiter(enabled: boolean, thresholdDb: number): void {
    const m = this.mixerStore.mixer
    m.limiterEnabled = enabled
    m.limiterThresholdDb = thresholdDb
    this.engine.mixer?.setLimiter({ enabled, thresholdDb })
  }

  setMicLevel(position: number): void {
    this.mixerStore.mixer.micLevel = clamp(position, 0, 1)
    this.engine.setMicGain(this.mixerStore.mixer.micLevel)
  }

  /* ================================================================ Sound Color FX */

  setScFxKnob(channel: number, value14: number): void {
    const ch = this.mixerStore.mixer.channels[channel]
    ch.colorFx = clamp(value14 / 16383, 0, 1)
    this.applyScFxChannel(channel)
  }

  setScFxKnobPosition(channel: number, position: number): void {
    const ch = this.mixerStore.mixer.channels[channel]
    ch.colorFx = clamp(position, 0, 1)
    this.applyScFxChannel(channel)
  }

  setScFxType(channel: number, type: ScFxType): void {
    this.mixerStore.mixer.channels[channel].colorFxType = type
    this.applyScFxChannel(channel)
  }

  setScFxChannelEnabled(channel: number, enabled: boolean): void {
    this.mixerStore.mixer.channels[channel].colorFxEnabled = enabled
    this.applyScFxChannel(channel)
  }

  setScFxGlobalEnabled(enabled: boolean): void {
    this.systemStore.settings.colorFxGlobalEnabled = enabled
    this.applyAllScFxToEngine()
    void this.persistSettings()
  }

  cycleScFxGlobalType(): void {
    const order: ScFxType[] = ['filter', 'dubEcho', 'noise', 'sweep', 'crush', 'pitch', 'space']
    const idx = order.indexOf(this.systemStore.settings.colorFxGlobalType)
    const next = order[(idx + 1) % order.length]
    this.systemStore.settings.colorFxGlobalType = next
    for (const ch of this.mixerStore.mixer.channels) ch.colorFxType = next
    this.applyAllScFxToEngine()
    this.systemStore.toast(`Sound Color FX: ${next}`, 'info', 1400)
    void this.persistSettings()
  }

  private applyScFxChannel(channel: number): void {
    const unit = this.engine.scFx[channel]
    if (!unit) return
    const ch = this.mixerStore.mixer.channels[channel]
    const globalEnabled = this.systemStore.settings.colorFxGlobalEnabled
    const enabled = isScFxChannelArmed(globalEnabled, ch)
    const value = (ch.colorFx - 0.5) * 2
    const active = isScFxChannelActive(globalEnabled, ch)
    unit.set({
      effect: `sc:${ch.colorFxType}`,
      enabled,
      active, // explicit processing state (the worklet also derives sc: mode from the effect id)
      value,
      beatSec: 60 / Math.max(1, this.fxStore.beat.bpm || this.lastMasterBpm),
    })
  }

  applyAllScFxToEngine(): void {
    for (let i = 0; i < 4; i++) this.applyScFxChannel(i)
  }

  /* ================================================================ Beat FX */

  /** Select the effect (hardware BEAT FX SELECT). Keeps the current ON/OFF state. */
  setBeatFxEffect(effect: BeatFxId): void {
    const fx = this.fxStore.beat
    if (fx.effect === effect) return
    fx.effect = effect
    this.applyBeatFxToEngine()
  }

  /**
   * On-screen effect button: selects and activates that effect in one click; clicking the
   * already-active effect turns the Beat FX unit off. Switching while active changes the
   * live effect without disabling the unit (the worklet clears the previous effect state).
   */
  toggleBeatFxEffect(effect: BeatFxId): void {
    const fx = this.fxStore.beat
    if (fx.effect === effect && fx.active) {
      this.toggleBeatFx(false)
      return
    }
    fx.effect = effect
    fx.active = true
    this.fxStore.releaseHold = false
    this.applyBeatFxToEngine()
  }

  selectHardwareFx(index: number): void {
    const order: BeatFxId[] = ['delay', 'echo', 'lowCutEcho', 'spiral', 'helix', 'reverb', 'flanger', 'phaser', 'filter', 'trans', 'pitch', 'roll', 'mobiusSaw', 'mobiusTri']
    const fx = order[index]
    if (fx) this.setBeatFxEffect(fx)
  }

  setBeatFxBeats(beats: BeatDivision): void {
    this.fxStore.beat.beats = beats
    this.applyBeatFxToEngine()
  }

  beatLengthLeft(shift = false): void {
    const fx = this.fxStore.beat
    if (shift) {
      // AUTO: reset to 1 beat and clear tap override
      fx.beats = '1'
      this.fxStore.bpmOverride = null
      this.systemStore.toast('Beat FX: AUTO (1 beat, clock follows sync leader)', 'info', 1400)
    } else {
      const order: BeatDivision[] = ['1/16', '1/8', '1/4', '1/2', '3/4', '1', '2', '4', '8', '16', '32']
      const idx = order.indexOf(fx.beats)
      fx.beats = order[Math.max(0, idx - 1)]
    }
    this.applyBeatFxToEngine()
  }

  beatLengthRight(shift = false): void {
    const fx = this.fxStore.beat
    if (shift) {
      this.tapBeatClock()
      return
    }
    const order: BeatDivision[] = ['1/16', '1/8', '1/4', '1/2', '3/4', '1', '2', '4', '8', '16', '32']
    const idx = order.indexOf(fx.beats)
    fx.beats = order[Math.min(order.length - 1, idx + 1)]
    this.applyBeatFxToEngine()
  }

  tapBeatClock(): void {
    const now = performance.now()
    const taps = this.fxStore.clockTapTimes
    if (taps.length > 0 && now - taps[taps.length - 1] > 2500) taps.length = 0
    taps.push(now)
    if (taps.length > 6) taps.shift()
    if (taps.length >= 2) {
      const intervals: number[] = []
      for (let i = 1; i < taps.length; i++) intervals.push(taps[i] - taps[i - 1])
      const avg = intervals.reduce((s, v) => s + v, 0) / intervals.length
      const bpm = Math.round((60000 / avg) * 100) / 100
      if (bpm >= 40 && bpm <= 220) {
        this.fxStore.bpmOverride = bpm
        this.systemStore.toast(`Master beat clock: ${bpm} BPM (tap)`, 'info', 1600)
      }
    }
  }

  toggleBeatFx(force?: boolean): void {
    const fx = this.fxStore.beat
    const next = force ?? !fx.active
    if (fx.active === next && !this.fxStore.releaseHold) return
    fx.active = next
    // Release (tail-only) only exists while the effect is active; turning the effect
    // on or off always leaves the release latch cleared.
    this.fxStore.releaseHold = false
    this.applyBeatFxToEngine()
  }

  setBeatFxLevelDepth(value14: number): void {
    this.fxStore.beat.levelDepth = clamp(value14 / 16383, 0, 1)
    this.applyBeatFxToEngine()
  }

  setBeatFxLevelDepthPosition(position: number): void {
    this.fxStore.beat.levelDepth = clamp(position, 0, 1)
    this.applyBeatFxToEngine()
  }

  setBeatFxParam(key: 'wet' | 'depth' | 'time' | 'feedback', value: number): void {
    this.fxStore.beat[key] = clamp(value, 0, 1)
    this.applyBeatFxToEngine()
  }

  setBeatFxRoute(route: FxRoute): void {
    const fx = this.fxStore.beat
    if (fx.route === route) return
    fx.route = route
    // Never let a tail or roll history built from the previous channel bleed into the newly selected bus.
    this.fxStore.releaseHold = false
    this.engine.beatFx?.resetState()
    this.applyBeatFxToEngine()
  }

  selectHardwareFxRoute(index: number): void {
    const routes: FxRoute[] = ['ch1', 'ch2', 'ch3', 'ch4', 'sampler', 'master']
    const route = routes[index]
    if (route) this.setBeatFxRoute(route)
  }

  /**
   * Beat FX Release FX (hardware SHIFT + ON/OFF, UI RELEASE): stop feeding the selected bus
   * into the effect while its tail continues to ring out on the direct dry path. Only valid
   * while the Beat FX unit is active; otherwise the state is forced off so the LED/audio agree.
   */
  setBeatFxReleaseHold(active: boolean): void {
    const fx = this.fxStore.beat
    const next = !!active && fx.active
    if (this.fxStore.releaseHold === next) return
    this.fxStore.releaseHold = next
    this.applyBeatFxToEngine()
  }

  toggleBeatFxRelease(): void {
    this.setBeatFxReleaseHold(!this.fxStore.releaseHold)
  }

  applyBeatFxToEngine(): void {
    const fx = this.fxStore.beat
    const beatSec = (60 / Math.max(1, fx.bpm || this.lastMasterBpm || 120)) * divisionToBeats(fx.beats)
    this.lastAppliedFxBeatSec = beatSec
    const releaseActive = fx.active && this.fxStore.releaseHold
    this.engine.beatFx?.set({
      effect: fx.effect,
      active: fx.active,
      // Release FX: stop feeding the effect while the tail continues to ring on zero input.
      feed: !releaseActive,
      beatSec,
      level: fx.levelDepth,
      wet: fx.wet,
      depth: fx.depth,
      time: fx.time,
      feedback: fx.feedback,
    })
    this.engine.mixer?.setFxRouting(fx.route, fx.active, releaseActive)
  }

  /* ================================================================ Groove Circuit */

  private drumGainFromKnob(knob: number): number {
    // centre (0.5) = 1.0 (as recorded); fully left = 0; fully right = 2.0
    return clamp(knob / 0.5, 0, 2)
  }

  private layerSwapped(gs: (typeof this.grooveStore.decks)[number], layerId: GrooveLayerId): boolean {
    const a = gs.swapBankA
    const b = gs.swapBankB
    switch (layerId) {
      case 'drums':
        return a[0] || a[1] || a[2] || b[3]
      case 'bass':
        return b[0] || a[3] || b[3]
      case 'melody':
        return b[1] || a[3] || b[3]
      case 'vocals':
        return b[2] || a[3]
      default:
        return false
    }
  }

  applyGrooveLayerToEngine(deckId: DeckId, layerId: GrooveLayerId): void {
    const gs = this.grooveStore.decks[deckId]
    const layer = gs.layers[layerId]
    const index = GROOVE_LAYER_IDS.indexOf(layerId)
    const swapped = this.layerSwapped(gs, layerId)
    layer.swapped = swapped
    let gain = layer.level
    if (layerId === 'drums') gain *= this.drumGainFromKnob(gs.drumGainKnob)
    this.engine.grooves[deckId]?.setLayer(index, {
      enabled: layer.enabled && !swapped,
      gain,
      effect: layer.effect,
      param: layer.param,
      wet: layer.wet,
      beats: divisionToBeats(layer.syncBeats),
    })
  }

  applyAllGrooveLayers(deckId: DeckId): void {
    for (const l of GROOVE_LAYER_IDS) this.applyGrooveLayerToEngine(deckId, l)
  }

  applyAllGrooveToEngine(): void {
    for (let i = 0; i < 4; i++) {
      this.applyGrooveTempo(i as DeckId)
      this.applyAllGrooveLayers(i as DeckId)
    }
  }

  private applyGrooveTempo(deckId: DeckId): void {
    const d = this.deck(deckId)
    const bpm = d.loaded && d.bpm > 0 ? this.effectiveBpmOf(deckId) : this.lastMasterBpm
    const bs = 60 / Math.max(1, bpm || 120)
    this.lastGrooveBeatSec[deckId] = bs
    this.engine.grooves[deckId]?.setTempo(bs)
  }

  setGrooveLayer(deckId: DeckId, layerId: GrooveLayerId, partial: Partial<{ enabled: boolean; level: number; effect: GrooveLayerEffect; param: number; wet: number; syncBeats: BeatDivision }>): void {
    const gs = this.grooveStore.decks[deckId]
    const layer = gs.layers[layerId]
    if (partial.enabled !== undefined) layer.enabled = partial.enabled
    if (partial.level !== undefined) layer.level = clamp(partial.level, 0, 1.5)
    if (partial.effect !== undefined) layer.effect = partial.effect
    if (partial.param !== undefined) layer.param = clamp(partial.param, 0, 1)
    if (partial.wet !== undefined) layer.wet = clamp(partial.wet, 0, 1)
    if (partial.syncBeats !== undefined) layer.syncBeats = partial.syncBeats
    this.applyGrooveLayerToEngine(deckId, layerId)
  }

  resetGrooveLayer(deckId: DeckId, layerId: GrooveLayerId): void {
    const gs = this.grooveStore.decks[deckId]
    gs.layers[layerId] = defaultGrooveLayer(layerId)
    this.applyGrooveLayerToEngine(deckId, layerId)
  }

  /** Persist captured-loop order + per-deck slot/capture assignments (explicit user actions only). */
  private saveGrooveLoopsState(): void {
    const state: GrooveLoopsStateRecord = {
      order: this.grooveStore.capturedLoops.map((l) => l.id),
      drumSlotLoopIds: this.grooveStore.decks.map((d) => [...d.drumSlotLoopIds]),
      captureBars: this.grooveStore.decks.map((d) => d.captureBars),
      captureTargetSlots: this.grooveStore.decks.map((d) => d.captureTargetSlot),
    }
    this.groovePersistChain = this.groovePersistChain
      .then(() => saveGrooveLoopsState(state))
      .catch((err) => console.warn('[dj] groove state save failed', err))
  }

  private syncAllGrooveDrumSlots(): void {
    for (let i = 0; i < 4; i++) this.syncGrooveDrumSlots(i as DeckId)
  }

  /** Restore persisted captured loops + DRUM SWAP assignments from IndexedDB at boot. */
  private async restoreGrooveLoops(): Promise<number> {
    try {
      const [records, saved] = await Promise.all([loadGrooveLoopRecords(), loadGrooveLoopsState()])
      const valid = new Map<string, GrooveLoopRecord>()
      for (const record of records) {
        if (!record || typeof record.id !== 'string' || !record.meta || typeof record.meta.id !== 'string') continue
        const leftRaw = record.left as unknown
        const rightRaw = record.right as unknown
        const toF32 = (raw: unknown): Float32Array | null => {
          if (raw instanceof Float32Array) return raw
          if (raw && typeof (raw as ArrayLike<number>).length === 'number') return new Float32Array(raw as ArrayLike<number>)
          return null
        }
        const left = toF32(leftRaw)
        const right = toF32(rightRaw)
        if (!left || !right) continue
        const len = Math.min(left.length, right.length)
        if (len <= 0 || !(record.sampleRate > 0) || !(record.beats > 0) || !(record.captureBeatSec > 0)) continue
        valid.set(record.id, {
          id: record.id,
          meta: {
            ...record.meta,
            id: record.id,
            name: record.meta.name || `Captured loop ${record.id}`,
            beats: record.beats,
            durationSec: len / record.sampleRate,
          },
          left: len === left.length ? left : left.slice(0, len),
          right: len === right.length ? right : right.slice(0, len),
          sampleRate: record.sampleRate,
          beats: record.beats,
          captureBeatSec: record.captureBeatSec,
          durationSec: len / record.sampleRate,
        })
      }
      const savedOrder = Array.isArray(saved?.order)
        ? saved!.order.filter((id) => valid.has(id))
        : []
      const seen = new Set(savedOrder)
      const rest = [...valid.keys()]
        .filter((id) => !seen.has(id))
        .sort((a, b) => (valid.get(a)!.meta.createdAt || 0) - (valid.get(b)!.meta.createdAt || 0))
      const keepIds = [...savedOrder, ...rest].slice(-MAX_GROOVE_LOOPS)
      const keep = new Set(keepIds)
      for (const record of records) {
        if (record && typeof record.id === 'string' && !keep.has(record.id)) void deleteGrooveLoopRecord(record.id)
      }
      grooveLoopBank.clear()
      this.grooveStore.capturedLoops = []
      for (const id of keepIds) {
        const record = valid.get(id)!
        grooveLoopBank.add({
          id,
          left: record.left,
          right: record.right,
          sampleRate: record.sampleRate,
          beats: record.beats,
          captureBeatSec: record.captureBeatSec,
          durationSec: record.durationSec,
        })
        this.grooveStore.capturedLoops.push(record.meta)
      }
      for (let d = 0; d < 4; d++) {
        const gs = this.grooveStore.decks[d]
        const slots = saved?.drumSlotLoopIds?.[d]
        if (Array.isArray(slots)) {
          gs.drumSlotLoopIds = [0, 1, 2, 3].map((s) => {
            const id = slots[s]
            return typeof id === 'string' && grooveLoopBank.has(id) ? id : null
          }) as [string | null, string | null, string | null, string | null]
        }
        const bars = saved?.captureBars?.[d]
        if (bars === 1 || bars === 2 || bars === 4 || bars === 8) gs.captureBars = bars
        const target = saved?.captureTargetSlots?.[d]
        if (target === null) gs.captureTargetSlot = null
        else if (typeof target === 'number' && Number.isInteger(target) && target >= 0 && target <= 3) gs.captureTargetSlot = target
      }
      return this.grooveStore.capturedLoops.length
    } catch (err) {
      console.warn('[dj] groove loops restore failed', err)
      return 0
    }
  }

  /**
   * Reset the deck's transient Groove runtime (swaps, capture preview, roll/release latches) and
   * optionally clear its DRUM SWAP slot assignments. Captured loops stay reusable in the global bank.
   */
  private resetGrooveRuntime(deckId: DeckId, clearSlots: boolean): void {
    const gs = this.grooveStore.decks[deckId]
    gs.swapBankA = [false, false, false, false]
    gs.swapBankB = [false, false, false, false]
    gs.activeDrumSlot = -1
    gs.drumRollBeats = 0
    gs.drumTransBeats = 0
    gs.drumRelease = 0
    gs.drumReleaseLock = false
    gs.captureActive = false
    gs.captureHasData = false
    gs.captureStatus = 'idle'
    gs.captureError = null
    this.grooveReleaseHeld[deckId] = false
    if (clearSlots) {
      gs.drumSlotLoopIds = [null, null, null, null]
      gs.captureTargetSlot = null
    }
    this.engine.grooves[deckId]?.reset()
    const playing = !!this.deck(deckId).playing
    this.grooveTransportState[deckId] = playing
    this.engine.grooves[deckId]?.setTransport(playing)
    if (!clearSlots) this.syncGrooveDrumSlots(deckId)
    else this.saveGrooveLoopsState()
    for (const l of GROOVE_LAYER_IDS) {
      const layer = gs.layers[l]
      layer.swapped = this.layerSwapped(gs, l)
    }
  }

  /** Push the deck's assigned DRUM SWAP slot buffers back into the worklet (after load/reset/restart). */
  private syncGrooveDrumSlots(deckId: DeckId): void {
    const gs = this.grooveStore.decks[deckId]
    const eng = this.engine.grooves[deckId]
    if (!eng) return
    for (let i = 0; i < 4; i++) {
      const loop = grooveLoopBank.get(gs.drumSlotLoopIds[i])
      if (loop) {
        eng.loadDrumLoop(i, {
          left: loop.left,
          right: loop.right,
          beats: loop.beats,
          captureBeatSec: loop.captureBeatSec,
        })
      } else {
        eng.clearDrumLoop(i)
      }
    }
    if (gs.activeDrumSlot >= 0) {
      const loopId = gs.drumSlotLoopIds[gs.activeDrumSlot]
      const loop = grooveLoopBank.get(loopId)
      if (loop) {
        const phase = this.drumSwapPhase(deckId, loop.beats) ?? 0
        eng.setDrumSwap(gs.activeDrumSlot, true, phase)
      } else {
        gs.activeDrumSlot = -1
        eng.setDrumSwap(0, false, 0)
      }
    }
  }

  private drumSwapPhase(deckId: DeckId, loopBeats: number): number | null {
    const d = this.deck(deckId)
    if (!d.loaded || !d.grid || !(d.grid.bpm > 0)) return null
    const beat = secondsToBeat(this.exactPosition(deckId), d.grid)
    const loop = Math.max(1e-6, loopBeats)
    return (((beat % loop) + loop) % loop) / loop
  }

  /** Time elapsed (in real seconds) since the last bar boundary — aligns captured loops to the bar grid. */
  private grooveCaptureOffsetSec(deckId: DeckId): number {
    const d = this.deck(deckId)
    if (!d.loaded) return 0
    const bpm = d.bpm > 0 ? this.effectiveBpmOf(deckId) : 0
    if (!(bpm > 0)) return 0
    const beat = d.grid && d.grid.bpm > 0
      ? secondsToBeat(this.exactPosition(deckId), d.grid)
      : this.exactPosition(deckId) / (60 / bpm)
    const barBeats = Math.max(1, d.grid?.beatsPerBar || 4)
    const phaseBeats = ((beat % barBeats) + barBeats) % barBeats
    return phaseBeats * (60 / Math.max(1, bpm))
  }

  /** Assign a captured loop (or null) to one of the four DRUM SWAP slots of a deck. */
  assignGrooveDrumSlot(deckId: DeckId, slot: number, loopId: string | null, announce = true): boolean {
    if (slot < 0 || slot > 3) return false
    if (loopId !== null && !grooveLoopBank.has(loopId)) return false
    const gs = this.grooveStore.decks[deckId]
    const wasActive = gs.activeDrumSlot === slot
    const eng = this.engine.grooves[deckId]
    gs.drumSlotLoopIds[slot] = loopId
    if (loopId) {
      const loop = grooveLoopBank.get(loopId)!
      eng?.loadDrumLoop(slot, {
        left: loop.left,
        right: loop.right,
        beats: loop.beats,
        captureBeatSec: loop.captureBeatSec,
      })
      if (wasActive) {
        const phase = this.drumSwapPhase(deckId, loop.beats) ?? 0
        eng?.setDrumSwap(slot, true, phase)
      }
    } else {
      eng?.clearDrumLoop(slot)
      if (wasActive) {
        gs.activeDrumSlot = -1
        eng?.setDrumSwap(slot, false, 0)
      }
    }
    this.saveGrooveLoopsState()
    if (announce) {
      const meta = this.grooveStore.capturedLoops.find((l) => l.id === loopId)
      this.systemStore.toast(
        loopId
          ? `Deck ${DECK_LABELS[deckId]}: DRUM SWAP ${slot + 1} ← ${meta?.name ?? 'captured loop'}`
          : `Deck ${DECK_LABELS[deckId]}: DRUM SWAP ${slot + 1} cleared`,
        'info',
        1500,
      )
    }
    return true
  }

  setGrooveCaptureTargetSlot(deckId: DeckId, slot: number | null): void {
    const gs = this.grooveStore.decks[deckId]
    gs.captureTargetSlot = slot === null || slot < 0 || slot > 3 ? null : slot
    this.saveGrooveLoopsState()
  }

  /** Remove all captured loops from the reusable bank and detach them from every DRUM SWAP slot. */
  clearGrooveCapturedLoops(): void {
    for (const did of [0, 1, 2, 3] as DeckId[]) {
      const gs = this.grooveStore.decks[did]
      const eng = this.engine.grooves[did]
      gs.activeDrumSlot = -1
      gs.drumSlotLoopIds = [null, null, null, null]
      for (let i = 0; i < 4; i++) eng?.clearDrumLoop(i)
      eng?.setDrumSwap(0, false, 0)
    }
    grooveLoopBank.clear()
    this.grooveStore.capturedLoops = []
    this.groovePersistChain = this.groovePersistChain
      .then(() => clearGrooveLoopRecords())
      .then(() => saveGrooveLoopsState({
        order: [],
        drumSlotLoopIds: [[null, null, null, null], [null, null, null, null], [null, null, null, null], [null, null, null, null]],
        captureBars: this.grooveStore.decks.map((d) => d.captureBars),
        captureTargetSlots: this.grooveStore.decks.map((d) => d.captureTargetSlot),
      }))
      .catch((err) => console.warn('[dj] groove clear persist failed', err))
    this.systemStore.toast('Captured drum loops cleared', 'info', 1600)
  }

  resetGrooveDeck(deckId: DeckId): void {
    const gs = this.grooveStore.decks[deckId]
    gs.drumGainKnob = 0.5
    gs.drumReleaseMode = 1
    for (const l of GROOVE_LAYER_IDS) gs.layers[l] = defaultGrooveLayer(l)
    this.resetGrooveRuntime(deckId, true)
    this.applyAllGrooveLayers(deckId)
    this.systemStore.toast(`Deck ${DECK_LABELS[deckId]}: Groove Circuit reset`, 'info', 1400)
  }

  setGrooveGainKnob(deckId: DeckId, value14OrPosition: number, is14Bit = false): void {
    const gs = this.grooveStore.decks[deckId]
    gs.drumGainKnob = is14Bit ? clamp(value14OrPosition / 16383, 0, 1) : clamp(value14OrPosition, 0, 1)
    this.applyGrooveLayerToEngine(deckId, 'drums')
  }

  /**
   * Hardware DRUM SWAP 1..4 (G2..G5).
   * When the slot has a captured loop assigned, engage/toggle real drum-loop replacement on the
   * Groove Circuit drums path. Empty slots keep the legacy layer-swap bank behaviour.
   */
  grooveDrumSwap(deckId: DeckId, index: number): void {
    if (index < 0 || index > 3) return
    const gs = this.grooveStore.decks[deckId]
    const loopId = gs.drumSlotLoopIds[index]
    if (loopId) {
      const eng = this.engine.grooves[deckId]
      if (gs.activeDrumSlot === index) {
        gs.activeDrumSlot = -1
        eng?.setDrumSwap(index, false, 0)
        this.systemStore.toast(`Deck ${DECK_LABELS[deckId]}: DRUM SWAP ${index + 1} off — original percussion`, 'info', 1300)
      } else {
        const loop = grooveLoopBank.get(loopId)
        if (!loop) {
          gs.drumSlotLoopIds[index] = null
          this.systemStore.toast(`Deck ${DECK_LABELS[deckId]}: DRUM SWAP ${index + 1} loop is no longer available`, 'warning', 1800)
          return
        }
        gs.activeDrumSlot = index
        const phase = this.drumSwapPhase(deckId, loop.beats) ?? 0
        eng?.setDrumSwap(index, true, phase)
        const meta = this.grooveStore.capturedLoops.find((l) => l.id === loopId)
        this.systemStore.toast(
          `Deck ${DECK_LABELS[deckId]}: DRUM SWAP ${index + 1} → ${meta?.name ?? 'captured drum loop'}`,
          'success',
          1500,
        )
      }
      return
    }
    // Legacy layer-swap fallback when no captured loop is assigned (keeps hardware bank semantics).
    const bank = gs.swapBank === 'A' ? gs.swapBankA : gs.swapBankB
    const next = !bank[index]
    if (!gs.swapMulti) {
      for (let i = 0; i < 4; i++) bank[i] = false
    }
    bank[index] = next
    this.applyAllGrooveLayers(deckId)
  }

  /** UI DRUM SWAP button: requires an assigned captured loop (never fakes replacement with a filter). */
  toggleGrooveDrumSwap(deckId: DeckId, index: number): boolean {
    const gs = this.grooveStore.decks[deckId]
    if (index < 0 || index > 3) return false
    if (!gs.drumSlotLoopIds[index]) {
      this.systemStore.toast(
        `Deck ${DECK_LABELS[deckId]}: assign a captured drum loop to DRUM SWAP ${index + 1} first (press CAPTURE on a playing deck)`,
        'info',
        2400,
      )
      return false
    }
    this.grooveDrumSwap(deckId, index)
    return true
  }

  /** SHIFT + DRUM SWAP 1..4: Bank A / Bank B / Single / Multi. */
  grooveSwapShift(deckId: DeckId, index: number): void {
    const gs = this.grooveStore.decks[deckId]
    if (index === 0) gs.swapBank = 'A'
    else if (index === 1) gs.swapBank = 'B'
    else if (index === 2) gs.swapMulti = false
    else if (index === 3) gs.swapMulti = true
    this.systemStore.toast(
      `Deck ${DECK_LABELS[deckId]} Groove: Bank ${gs.swapBank} · ${gs.swapMulti ? 'Multi' : 'Single'} swap`,
      'info',
      1300,
    )
  }

  grooveDrumRoll(deckId: DeckId, index: number, pressed: boolean): void {
    const gs = this.grooveStore.decks[deckId]
    const beats = [1 / 8, 1 / 4, 1 / 2, 1][index] ?? 0.25
    gs.drumRollBeats = pressed ? beats : 0
    this.engine.grooves[deckId]?.hwRoll(pressed, beats * this.beatSecOf(deckId))
  }

  grooveDrumTrans(deckId: DeckId, index: number, pressed: boolean): void {
    const gs = this.grooveStore.decks[deckId]
    const beats = [1 / 8, 1 / 4, 1 / 2, 1][index] ?? 0.25
    gs.drumTransBeats = pressed ? beats : 0
    this.engine.grooves[deckId]?.hwTrans(pressed, beats * this.beatSecOf(deckId))
  }

  grooveDrumRelease(deckId: DeckId, mode: number, pressed: boolean): void {
    const gs = this.grooveStore.decks[deckId]
    this.grooveReleaseHeld[deckId] = pressed
    if (pressed) {
      const m = mode === 2 ? 2 : 1
      gs.drumReleaseMode = m
      gs.drumRelease = m
      this.engine.grooves[deckId]?.hwRelease(true, m)
    } else if (!gs.drumReleaseLock) {
      gs.drumRelease = 0
      this.engine.grooves[deckId]?.hwRelease(false, gs.drumReleaseMode)
    }
  }

  /** LOCK: latch the DRUM RELEASE effect on (or release it and stop the effect). */
  setGrooveReleaseLock(deckId: DeckId, locked?: boolean): void {
    const gs = this.grooveStore.decks[deckId]
    const next = locked ?? !gs.drumReleaseLock
    if (gs.drumReleaseLock === next) return
    gs.drumReleaseLock = next
    if (next) {
      if (gs.drumRelease === 0) {
        gs.drumRelease = gs.drumReleaseMode
        this.engine.grooves[deckId]?.hwRelease(true, gs.drumReleaseMode)
      }
    } else if (!this.grooveReleaseHeld[deckId]) {
      gs.drumRelease = 0
      this.engine.grooves[deckId]?.hwRelease(false, gs.drumReleaseMode)
    }
  }

  setGrooveReleaseMode(deckId: DeckId, mode: 1 | 2): void {
    const gs = this.grooveStore.decks[deckId]
    gs.drumReleaseMode = mode
    if (gs.drumRelease !== 0) {
      gs.drumRelease = mode
      this.engine.grooves[deckId]?.hwRelease(true, mode)
    }
  }

  grooveCapture(deckId: DeckId): void {
    const d = this.deck(deckId)
    const gs = this.grooveStore.decks[deckId]
    if (!d.loaded) {
      gs.captureStatus = 'error'
      gs.captureError = 'Load a track on this deck before capturing drums'
      this.systemStore.toast(gs.captureError, 'warning', 2200)
      return
    }
    if (!gs.captureActive) {
      gs.captureStatus = 'capturing'
      gs.captureError = null
    }
    this.engine.grooves[deckId]?.capture(gs.captureBars, this.grooveCaptureOffsetSec(deckId))
  }

  grooveCaptureLength(deckId: DeckId): void {
    const gs = this.grooveStore.decks[deckId]
    const order = [1, 2, 4, 8]
    const idx = order.indexOf(gs.captureBars)
    gs.captureBars = order[(idx + 1) % order.length]
    this.engine.grooves[deckId]?.captureBars(gs.captureBars)
    this.saveGrooveLoopsState()
    this.systemStore.toast(`Deck ${DECK_LABELS[deckId]}: capture length ${gs.captureBars} bar${gs.captureBars > 1 ? 's' : ''}`, 'info', 1300)
  }

  /* ================================================================ sampler */

  triggerSampler(slot: number, velocity = 1): void {
    const ok = this.engine.sampler?.trigger(slot, velocity) ?? false
    if (!ok) {
      this.systemStore.toast(`Sampler slot ${slot + 1} is empty — load a sample from the library`, 'info', 1500)
    }
  }

  stopSampler(slot: number): void {
    this.engine.sampler?.stop(slot)
  }

  async loadTrackToSampler(trackId: string, slot: number): Promise<boolean> {
    const track = this.libraryStore.trackById(trackId)
    if (!track) return false
    try {
      await this.engine.ensureStarted()
      const data = await this.readAsset(trackId)
      const ok = await this.engine.sampler?.loadSlot(slot, data, track.title)
      if (ok) {
        const s = this.libraryStore.samplerSlots[slot]
        if (s) {
          s.name = track.title
          s.trackId = trackId
          s.loaded = true
        }
        this.systemStore.toast(`“${track.title}” loaded to sampler slot ${slot + 1}`, 'success', 2000)
      }
      return !!ok
    } catch (err) {
      this.systemStore.toast(`Sampler load failed: ${String(err)}`, 'error', 3000)
      return false
    }
  }

  clearSamplerSlot(slot: number): void {
    this.engine.sampler?.clearSlot(slot)
    const s = this.libraryStore.samplerSlots[slot]
    if (s) {
      s.name = ''
      s.trackId = null
      s.loaded = false
    }
  }

  /* ================================================================ preview */

  /**
   * PREVIEW button: toggle the dedicated headphone/cue-bus preview of the selected track.
   * Pressing again while the same track is previewing (playing or paused) stops it.
   */
  async togglePreview(trackId?: string): Promise<void> {
    const lib = this.libraryStore
    const id = trackId ?? lib.selectedTrackId
    if (!id) {
      this.systemStore.toast('Select a track in the library to preview', 'info', 1400)
      return
    }
    const preview = this.engine.preview
    if (!preview) return
    if (lib.previewTrackId === id && preview.active) {
      preview.stop()
      lib.previewTrackId = null
      return
    }
    await this.engine.ensureStarted()
    if (this.engine.output && !this.engine.output.isHeadphoneRouted) {
      this.systemStore.toast('Preview is only routed to headphones. Configure headphone output in Audio Setup.', 'warning', 3500)
    }
    try {
      const data = await this.readAsset(id)
      const previewId = id
      preview.onchange = (active) => {
        if (!active && lib.previewTrackId === previewId) lib.previewTrackId = null
      }
      const ok = await preview.play(data, 0)
      if (ok) {
        lib.previewTrackId = id
      } else {
        lib.previewTrackId = null
        this.systemStore.toast('Preview failed to decode this track', 'error', 2400)
      }
    } catch (err) {
      lib.previewTrackId = null
      this.systemStore.toast(`Preview failed: ${String(err)}`, 'error', 3000)
    }
  }

  /** Pause/resume the active preview (starts the selected track when no preview is loaded). */
  async togglePreviewPause(): Promise<void> {
    const preview = this.engine.preview
    const lib = this.libraryStore
    if (!preview) return
    if (!preview.active || !lib.previewTrackId) {
      await this.togglePreview()
      return
    }
    if (preview.playing) preview.pause()
    else preview.resume()
  }

  stopPreview(): void {
    this.engine.preview?.stop()
    this.libraryStore.previewTrackId = null
  }

  /* ================================================================ recording */

  async startRecording(): Promise<void> {
    const ok = await this.engine.ensureStarted()
    if (!ok) {
      this.systemStore.toast('Audio engine is suspended — click anywhere first', 'warning', 2500)
      return
    }
    if (!this.engine.recorder) return
    this.engine.recorder.start()
  }

  pauseRecording(): void {
    this.engine.recorder?.pause()
  }

  resumeRecording(): void {
    this.engine.recorder?.resume()
  }

  stopRecording(): void {
    this.engine.recorder?.stop()
  }

  exportRecording(): string | null {
    if (!this.lastRecordingUrl || !this.engine.recorder?.lastFileName) return null
    const a = document.createElement('a')
    a.href = this.lastRecordingUrl
    a.download = this.engine.recorder.lastFileName
    document.body.appendChild(a)
    a.click()
    a.remove()
    return a.download
  }

  /* ================================================================ audio setup */

  async refreshAudioDevices(): Promise<AudioDeviceInfo[]> {
    const list: AudioDeviceInfo[] = []
    try {
      if (navigator.mediaDevices?.enumerateDevices) {
        const devices = await navigator.mediaDevices.enumerateDevices()
        devices.forEach((d, i) => {
          if (d.kind === 'audiooutput' || d.kind === 'audioinput') {
            list.push({
              deviceId: d.deviceId || `default-${i}`,
              label: d.label || (d.kind === 'audiooutput' ? `Audio output ${i + 1}` : `Audio input ${i + 1}`),
              kind: d.kind,
              groupId: d.groupId,
            })
          }
        })
      }
    } catch (err) {
      this.systemStore.audio.lastError = String(err)
    }
    this.systemStore.audio.devices = list
    this.systemStore.audio.devicesLoaded = true
    return list
  }

  async applyAudioRouting(routing: AudioRoutingSettings): Promise<void> {
    this.systemStore.settings.audio = { ...routing }
    await this.persistSettings()
    await this.engine.applyRouting(this.systemStore.settings.audio)
    this.refreshDiagnostics()
  }

  async restartAudioEngine(opts: { sampleRate?: number | null; latencyHint?: 'interactive' | 'balanced' | 'playback' }): Promise<void> {
    const audio = this.systemStore.settings.audio
    if (opts.latencyHint) audio.latencyHint = opts.latencyHint
    if (opts.sampleRate !== undefined) audio.sampleRatePreference = opts.sampleRate
    await this.persistSettings()
    // Capture exact logical playhead positions before the engine is torn down: the rebuilt
    // worklets start at 0, so afterEngineRestart must not read positions from the new engine.
    this.restartPositions = [0, 1, 2, 3].map((i) => {
      if (!this.engine.initialized || !this.engine.decks[i] || !this.deckStore.decks[i].trackId) return 0
      return this.engine.decks[i].currentPositionSec()
    })
    try {
      await this.engine.restart({
        latencyHint: audio.latencyHint,
        sampleRate: audio.sampleRatePreference ?? undefined,
      })
    } finally {
      this.restartPositions = null
    }
    this.systemStore.audio.initialized = true
    this.refreshDiagnostics()
  }

  private async afterEngineRestart(): Promise<void> {
    this.reloading = true
    try {
      // Re-apply every engine-side setting
      this.applyAllMixerToEngine()
      this.applyAllGrooveToEngine()
      this.syncAllGrooveDrumSlots()
      this.applyBeatFxToEngine()
      this.applyAllScFxToEngine()
      this.applyScratchConfig()
      // Reload decks with PCM re-decoded at the new sample rate
      const ids: DeckId[] = [0, 1, 2, 3]
      for (const id of ids) {
        const d = this.deck(id)
        if (!d.trackId) continue
        const wasPlaying = d.playing
        const wasPaused = d.paused
        const pos = this.restartPositions?.[id] ?? this.deckPosition(id)
        const snapshot = clonePlain(d)
        const ok = await this.loadTrackToDeck(d.trackId, id, { play: false, startSec: pos })
        if (!ok) continue
        const cur = this.deck(id)
        cur.pitch = snapshot.pitch
        cur.keyShift = snapshot.keyShift
        cur.cuePoint = snapshot.cuePoint
        cur.hotCues = snapshot.hotCues
        cur.bpm = snapshot.bpm
        cur.grid = snapshot.grid
        cur.key = snapshot.key
        cur.analysis = snapshot.analysis
        cur.sync = snapshot.sync
        cur.syncLeader = snapshot.syncLeader
        cur.isSyncMaster = snapshot.isSyncMaster
        cur.loop = snapshot.loop
        cur.savedLoops = snapshot.savedLoops
        cur.padMode = snapshot.padMode
        cur.ended = snapshot.ended
        cur.paused = !wasPlaying && wasPaused && !snapshot.ended
        this.transport[id] = {
          ...createTransportFlags(),
          ended: snapshot.ended,
          mode: cur.paused ? 'paused' : 'stopped',
        }
        this.pushDeckTempo(id)
        if (cur.loop.active) this.engine.decks[id].setLoop(true, cur.loop.start, cur.loop.end)
        if (wasPlaying) await this.playDeck(id)
      }
      await this.engine.applyRouting(this.systemStore.settings.audio)
      if (this.micStream) this.engine.attachMicStream(this.micStream, this.mixerStore.mixer.micLevel)
      // The sampler lives in the rebuilt AudioContext: slots must be re-loaded by the user.
      for (const slot of this.libraryStore.samplerSlots) {
        slot.loaded = false
        slot.trackId = null
        slot.name = ''
      }
    } finally {
      this.reloading = false
    }
    this.libraryStore.previewTrackId = null
    await this.onEngineRestarted?.()
  }

  async enableMicrophone(deviceId?: string): Promise<boolean> {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: deviceId ? { deviceId: { exact: deviceId } } : true,
      })
      this.micStream = stream
      this.mixerStore.micEnabled = true
      await this.engine.ensureStarted()
      this.engine.attachMicStream(stream, this.mixerStore.mixer.micLevel)
      this.systemStore.toast('Microphone input enabled — routed to master (and recording)', 'info', 2600)
      return true
    } catch (err) {
      this.systemStore.toast(`Microphone unavailable: ${String(err)}`, 'error', 3500)
      return false
    }
  }

  disableMicrophone(): void {
    this.micStream?.getTracks().forEach((t) => t.stop())
    this.micStream = null
    this.mixerStore.micEnabled = false
    this.engine.attachMicStream(null)
  }

  /* ================================================================ library helpers (browse / discover / load / preview) */

  /**
   * Smart Rotary Selector rotation: continuous list movement with speed acceleration.
   * SHIFT rotation keeps the existing waveform zoom behaviour.
   */
  browseRotate(delta: number, shift = false): void {
    if (!delta) return
    if (shift) {
      const s = this.systemStore.settings
      s.waveformZoom = clamp(s.waveformZoom + delta * 0.05, 0.5, 4)
      return
    }
    const s = this.systemStore.settings
    const sens = s.encoderSensitivity || 1
    const mag = Math.abs(delta)
    let step = Math.round(delta * sens)
    if (s.browseAcceleration && mag >= 4) {
      step = Math.sign(delta) * Math.max(2, Math.round((mag * sens) / 3))
    }
    step = clamp(step || Math.sign(delta), -12, 12)
    this.libraryStore.browseMove(step)
  }

  /** Directional up/down movement in the current browser list. */
  browseMove(delta: number): void {
    if (!delta) return
    this.libraryStore.browseMove(delta)
  }

  /** Context-sensitive selector press: open the highlighted playlist/folder or load the selected track. */
  browsePress(): void {
    const lib = this.libraryStore
    if (lib.panel === 'playlists' && !lib.playlistTracksOpen) {
      const id = lib.selectedPlaylistId ?? lib.playlists[0]?.id ?? null
      if (id && lib.openPlaylist(id)) return
      this.systemStore.toast('No playlists yet — create one in the library', 'info', 1500)
      return
    }
    if (lib.panel === 'folders' && !lib.folderTracksOpen) {
      const id = lib.selectedFolderId ?? lib.folderEntries[0]?.id ?? null
      if (id && lib.openFolder(id)) return
      this.systemStore.toast('No folder categories available', 'info', 1400)
      return
    }
    if (!lib.selectedTrack) {
      this.systemStore.toast(lib.discoverOpen ? 'No Discover recommendations available' : 'No track selected in the library', 'info', 1500)
      return
    }
    void this.browseLoad(this.deckStore.focusedDeck)
  }

  /** Directional right: enter the selected playlist/folder or confirm the selected track. */
  browseEnter(): void {
    this.browsePress()
  }

  /** BACK / directional left: previous browser panel/list state, never closes the app. */
  browseBack(): boolean {
    const handled = this.libraryStore.backBrowse()
    if (!handled) this.systemStore.toast('At the top of the browser', 'info', 1100)
    return handled
  }

  toggleDiscover(): boolean {
    this.refreshDiscoverSeeds()
    const open = this.libraryStore.toggleDiscover()
    if (open) {
      const seeds = this.libraryStore.discoverSeedTracks
      if (seeds.length === 0) {
        this.systemStore.toast('Discover: load/play or select a library track first', 'info', 1800)
      } else {
        const basedOn = this.libraryStore.discoverBasedOnPlaying ? 'currently playing' : 'the selected track'
        this.systemStore.toast(`Discover: ${this.libraryStore.discoverRecommendations.length} recommendations based on ${basedOn}`, 'success', 1800)
      }
    }
    return open
  }

  cycleBrowseView(dir: 1 | -1 = 1): string {
    const view = this.libraryStore.cycleBrowseView(dir)
    const labels: Record<string, string> = {
      library: 'Library & track list',
      playlists: 'Playlist browser',
      folders: 'Folder navigation',
      expanded: 'Expanded track list',
    }
    this.systemStore.toast(`Browser view: ${labels[view] ?? view}`, 'info', 1300)
    return view
  }

  private refreshDiscoverSeeds(): void {
    this.libraryStore.setPlayingTrackIds(
      this.deckStore.decks.filter((d) => d.playing && d.trackId).map((d) => d.trackId as string),
    )
  }

  /* ------------------------------------------------------------ safe LOAD 1-4 + double-press instant double */

  private armBrowseLoad(deckId: DeckId): void {
    this.libraryStore.setLoadArmed(deckId, true)
    if (this.browseLoadArmTimers[deckId]) clearTimeout(this.browseLoadArmTimers[deckId]!)
    this.browseLoadArmTimers[deckId] = setTimeout(() => {
      this.libraryStore.setLoadArmed(deckId, false)
      this.browseLoadArmTimers[deckId] = null
    }, 1800)
  }

  private clearBrowseLoadArmed(deckId: DeckId): void {
    this.libraryStore.setLoadArmed(deckId, false)
    if (this.browseLoadArmTimers[deckId]) {
      clearTimeout(this.browseLoadArmTimers[deckId]!)
      this.browseLoadArmTimers[deckId] = null
    }
  }

  /**
   * LOAD 1..4 for the top Browse section:
   *  - single press loads the selected track into the target deck (parks at cue);
   *  - replacing a deck that is playing another track requires a second press within 1.8 s;
   *  - double press (two rapid presses ≤ 500 ms) performs an Instant Double when the selected
   *    track is playing on another deck (same playhead position + play), or a load-and-play when
   *    the target is empty/paused.
   */
  async browseLoad(deckId: DeckId, opts: { play?: boolean } = {}): Promise<boolean> {
    const lib = this.libraryStore
    const track = lib.selectedTrack
    if (!track) {
      this.systemStore.toast('No track selected in the library', 'info', 1500)
      return false
    }
    const d = this.deck(deckId)
    const now = typeof performance !== 'undefined' ? performance.now() : Date.now()
    const lastPress = this.browseLoadLastPressAt[deckId]
    const rapid = now - lastPress <= 500
    this.browseLoadLastPressAt[deckId] = now
    const sourceDeck = this.deckStore.decks.find(
      (x) => x.id !== deckId && x.loaded && x.playing && x.trackId === track.id,
    )
    const targetPlayingOther = d.playing && d.trackId !== track.id
    if (d.loaded && d.trackId === track.id && d.playing) {
      if (rapid) this.systemStore.toast(`“${track.title}” is already playing on Deck ${DECK_LABELS[deckId]}`, 'info', 1300)
      return true
    }
    if (targetPlayingOther) {
      if (!lib.loadArmedDecks[deckId]) {
        this.armBrowseLoad(deckId)
        this.systemStore.toast(
          `Deck ${DECK_LABELS[deckId]} is playing — press LOAD ${DECK_LABELS[deckId]} again to replace it`,
          'warning',
          1900,
        )
        return false
      }
      this.clearBrowseLoadArmed(deckId)
    }
    // Second rapid press while the first load is still decoding: wait for it, then Instant Double / play.
    if (rapid && this.browseLoadPromise[deckId]) {
      await this.browseLoadPromise[deckId]
      const current = this.deck(deckId)
      if (sourceDeck && sourceDeck.playing && sourceDeck.loaded && sourceDeck.trackId === track.id) {
        return this.instantDoubleToDeck(deckId, sourceDeck.id, track.id)
      }
      if (!current.playing && current.loaded && current.trackId === track.id) {
        await this.playDeck(deckId)
        return true
      }
    }
    const latest = this.deck(deckId)
    if (latest.loading && !rapid) {
      this.systemStore.toast(`Deck ${DECK_LABELS[deckId]} is still loading — press LOAD again to confirm`, 'info', 1300)
      return false
    }
    const current = this.deck(deckId)
    if (rapid && current.loaded && current.trackId === track.id && !current.playing) {
      if (sourceDeck) return this.instantDoubleToDeck(deckId, sourceDeck.id, track.id)
      await this.playDeck(deckId)
      return true
    }
    const instant = rapid && !!sourceDeck
    const startSec = instant && sourceDeck ? this.exactPosition(sourceDeck.id) : undefined
    const play = instant || !!opts.play
    const promise = this.loadTrackToDeck(track.id, deckId, {
      play,
      startSec,
      copyPerformanceFrom: instant && sourceDeck ? sourceDeck.id : undefined,
    })
    this.browseLoadPromise[deckId] = promise
    try {
      return await promise
    } finally {
      if (this.browseLoadPromise[deckId] === promise) this.browseLoadPromise[deckId] = null
    }
  }

  private async instantDoubleToDeck(deckId: DeckId, sourceId: DeckId, trackId: string): Promise<boolean> {
    const source = this.deck(sourceId)
    const target = this.deck(deckId)
    if (!source.loaded || source.trackId !== trackId) return false
    if (!target.loaded || target.trackId !== trackId) {
      const ok = await this.loadTrackToDeck(trackId, deckId, {
        play: false,
        startSec: this.exactPosition(sourceId),
        copyPerformanceFrom: sourceId,
      })
      if (!ok) return false
    } else {
      this.applyInstantDoubleSettings(sourceId, deckId)
      this.seekDeck(deckId, this.exactPosition(sourceId))
    }
    if (!this.deck(deckId).playing) await this.playDeck(deckId)
    this.systemStore.toast(
      `Deck ${DECK_LABELS[deckId]}: Instant Double from Deck ${DECK_LABELS[sourceId]} @ ${this.exactPosition(deckId).toFixed(2)} s`,
      'success',
      1600,
    )
    return true
  }

  loadSelectedToDeck(deckId: DeckId, play = false): void {
    const track = this.libraryStore.selectedTrack
    if (!track) {
      this.systemStore.toast('No track selected in the library', 'info', 1500)
      return
    }
    void this.loadTrackToDeck(track.id, deckId, { play })
  }

  scrollLibrary(delta: number): void {
    this.libraryStore.moveSelection(delta)
  }

  focusDeckRelative(dir: 1 | -1): void {
    const next = ((this.deckStore.focusedDeck + dir + 4) % 4) as DeckId
    this.setFocusedDeck(next)
  }

  setFocusedDeck(id: DeckId): void {
    this.deckStore.focusedDeck = id
    this.grooveStore.targetDeck = id
  }

}

type TrackStateAnalysis = DeckState['analysis']

function normalizeHotCues(cues: Array<HotCue | null> | undefined): Array<HotCue | null> {
  const out: Array<HotCue | null> = new Array(8).fill(null)
  if (cues) {
    for (let i = 0; i < 8; i++) {
      const c = cues[i]
      if (c && typeof c.position === 'number') {
        out[i] = { position: c.position, color: c.color || HOT_CUE_COLORS[i], label: c.label || HOT_CUE_LABELS[i] }
      }
    }
  }
  return out
}

/** Strip large waveform arrays before persisting a track record is NOT needed (IDB stores them fine)
 *  but we clone plain data to avoid storing Vue reactive proxies. */
function stripTrackForStorage(track: import('@/types').TrackRecord): import('@/types').TrackRecord {
  return clonePlain(track)
}

let djSingleton: DjController | null = null

export function initDj(pinia: Pinia): DjController {
  if (!djSingleton) djSingleton = new DjController(pinia)
  return djSingleton
}

export function getDj(): DjController {
  if (!djSingleton) throw new Error('DJ controller not initialized')
  return djSingleton
}

export function hasDj(): boolean {
  return djSingleton !== null
}
