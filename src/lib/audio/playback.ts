import {
  type AudioPlayer,
  type AudioStatus,
  createAudioPlayer,
  setAudioModeAsync,
} from 'expo-audio'
import { Alert, AppState, Platform } from 'react-native'
import { CatalogService } from '@/api/Catalog/Catalog.Service'
import { musicalTitle } from '@/api/Catalog/Catalog.Versions'
import { getCachedArtwork } from '@/lib/artworkCache'
import { diagnostic, diagnosticFailure } from '@/lib/diagnostics'
import { translateNow } from '@/lib/i18n'
import { type PlayerTrack, readTrackItem } from '@/lib/musicData'
import { MUSIC_TRACK_PREFIX } from '@/lib/musicDb/models'
import { albumFromSong } from '@/lib/recentMusic'
import { flushPlayerProgress, getUpcomingQueueIndices, usePlayerStore } from '@/store/player'
import { acquireDownloadedAudio, getDownloadedRecord } from '@/store/trackDownloads'
import { startNativePlayback } from './nativePlayback'
import { completedSourceReason, isExpectedPlaybackEnd } from './playbackRecovery'
import { resetPlayerScriptEvaluator } from './playerScript'
import {
  getCompleteProgressiveAudio,
  invalidateCompleteProgressiveAudio,
  openProgressiveSabrAudio,
  type ProgressiveSource,
  resetProgressiveTransport,
  selectProgressiveResumeTrack,
  supportsProgressiveAudio,
  verifyProgressiveTransport,
} from './progressiveSabr'
import { initializePlaybackCache, resolveSabrAudio } from './sabrAudio'
import type { SourcePurpose } from './sourceResolution'

type MintToken = (
  trackId: string,
  signal: AbortSignal,
  onStage: (line: string) => void,
  purpose?: SourcePurpose,
) => Promise<Uint8Array>
export type FileSource = Awaited<ReturnType<typeof resolveSabrAudio>>
export type LocalSource = NonNullable<ReturnType<typeof acquireDownloadedAudio>>
export type Source = FileSource | ProgressiveSource | LocalSource
type SoriPlayer = AudioPlayer & {
  detachSource?: () => Promise<void>
  configureSoriSource?: (offsetMs: number, durationMs: number) => void
}
type NativeStatus = AudioStatus & {
  interrupted?: boolean
  resumeRecommended?: boolean
}

function local(source?: Source): source is LocalSource {
  return !!source && 'local' in source
}
const cachedSources = new Map<string, FileSource>()
let currentProgressive:
  | {
      trackId: string
      source: ProgressiveSource
    }
  | undefined

export function getActiveProgressiveAudio(trackId: string) {
  const entry = currentProgressive
  return entry?.trackId === trackId && entry.source.startMs <= 100 ? entry.source : undefined
}

function progressive(source?: Source): source is ProgressiveSource {
  return source !== undefined && 'uri' in source
}

function providerTrackId(track: PlayerTrack) {
  return (
    track.catalogItem?.id ??
    (track.id.startsWith(MUSIC_TRACK_PREFIX)
      ? track.id.slice(MUSIC_TRACK_PREFIX.length)
      : undefined)
  )
}

export function getCachedPlaybackAudio(trackId: string) {
  const source = cachedSources.get(trackId)
  if (source?.file.exists) return source
  cachedSources.delete(trackId)
  if (trackId.startsWith(MUSIC_TRACK_PREFIX))
    return getCompleteProgressiveAudio(trackId.slice(MUSIC_TRACK_PREFIX.length))
}

function discardSource(trackId: string, source: FileSource) {
  if (cachedSources.get(trackId) === source) cachedSources.delete(trackId)
  invalidateCompleteProgressiveAudio(trackId.slice(MUSIC_TRACK_PREFIX.length), source.file)
}
type Active = {
  id: number
  controller: AbortController
  player?: SoriPlayer
  source?: Source
  subscription?: {
    remove(): void
  }
  remoteSubscription?: {
    remove(): void
  }
  recentLookupStarted?: boolean
  ready: boolean
  seeking: boolean
  seekRevision: number
  commanded?: boolean
  commandTime: number
  startupAt?: number
  timeout?: ReturnType<typeof setTimeout>
  statusPoll?: ReturnType<typeof setInterval>
  prefetchPrepared?: boolean
  promotionAttempted?: boolean
  promotion?: SoriPlayer
  lastProgressAt: number
  progressStartMs?: number
  lastPositionMs?: number
  lastDiagnosticAt?: number
  lastDiagnosticState?: string
}

export function startPlayback(mintToken: MintToken, resetWebPo: () => void) {
  let active: Active | undefined
  let retryAttempts = 0
  let lastProviderUseAt = Date.now()
  let retryTimer: ReturnType<typeof setTimeout> | undefined

  function cancelRetry() {
    clearTimeout(retryTimer)
    retryTimer = undefined
  }

  let upcoming:
    | {
        trackId: string
        controller: AbortController
        result: Promise<Source | undefined>
      }
    | undefined

  async function resolve(
    track: PlayerTrack,
    signal: AbortSignal,
    positionMs = 0,
    prefetch = false,
    audioAttemptId?: number,
  ): Promise<Source> {
    const existing = getCachedPlaybackAudio(track.id)
    if (existing) return existing
    const providerId = providerTrackId(track)
    if (!providerId) throw new Error('Fuente musical no disponible')
    if (
      audioAttemptId === undefined &&
      !prefetch &&
      Date.now() - lastProviderUseAt >= 30 * 60 * 1000
    ) {
      diagnostic('playback', 'provider_context_reset', {
        trigger: 'provider_idle',
        idleMs: Date.now() - lastProviderUseAt,
      })
      CatalogService.resetPlaybackSession()
      resetWebPo()
      resetPlayerScriptEvaluator()
    }
    lastProviderUseAt = Date.now()
    const catalogItem = track.catalogItem ?? {
      id: providerId,
      provider: 'youtube-music' as const,
      kind: 'song' as const,
      title: track.title,
      subtitle: track.artist,
      durationMs: track.durationMs,
    }
    const mint = (sourceId: string, workSignal = signal) =>
      mintToken(sourceId, workSignal, () => undefined, prefetch ? 'prefetch' : 'playback')
    if (supportsProgressiveAudio) {
      const source = await openProgressiveSabrAudio(providerId, positionMs, signal, mint, {
        catalogItem,
        purpose: prefetch ? 'prefetch' : 'playback',
        audioAttemptId,
        report: __DEV__ ? (line) => console.log('[Playback]', line) : undefined,
      })
      if (source.uri.startsWith('file:')) {
        const complete = getCachedPlaybackAudio(track.id)
        if (complete) {
          source.dispose()
          return complete
        }
      }
      return source
    }
    const source = await resolveSabrAudio(
      providerId,
      signal,
      mint,
      catalogItem,
      undefined,
      prefetch ? 'prefetch' : 'playback',
    )
    const alreadyCached = getCachedPlaybackAudio(track.id)
    if (alreadyCached) {
      if (source.release) source.release()
      else if (!source.registrySourceId) source.file.delete()
      return alreadyCached
    }
    cachedSources.set(track.id, source)
    return source
  }

  const native = startNativePlayback({
    extendedReserve: supportsProgressiveAudio,
    resolve,
    cached: getCachedPlaybackAudio,
    clearCached: discardSource,
    setActiveProgressive: (trackId, source) => {
      currentProgressive =
        trackId && source
          ? {
              trackId,
              source,
            }
          : undefined
    },
  })
  if (native) return native

  function cancelUpcoming() {
    const previous = upcoming
    upcoming = undefined
    if (previous)
      diagnostic('playback', 'prefetch_cancelled', {
        trackId: previous.trackId,
      })
    previous?.controller.abort()
    if (previous)
      void previous.result.then((source) => {
        if (progressive(source)) cleanup(source.dispose)
      })
  }

  function prepareUpcoming() {
    const state = usePlayerStore.getState()
    if (!active?.ready) return
    if (progressive(active.source) && !active.source.complete) return
    active.prefetchPrepared = true
    const nextIndex =
      getUpcomingQueueIndices(state)[0] ??
      (state.repeatMode === 'all' ? (state.shuffleOrder?.[0] ?? 0) : undefined)
    const track =
      nextIndex === undefined || state.repeatMode === 'one' ? undefined : state.queue[nextIndex]
    if (
      !track ||
      track.id === state.queue[state.trackIndex]?.id ||
      getDownloadedRecord(track.id, track.catalogItem) ||
      getCachedPlaybackAudio(track.id)
    ) {
      cancelUpcoming()
      return
    }
    if (upcoming?.trackId === track.id) return
    cancelUpcoming()
    if (!state.isPlaying || !state.playRequested) return
    const controller = new AbortController()
    const request = {
      trackId: track.id,
      controller,
      result: Promise.resolve<Source | undefined>(undefined),
    }
    upcoming = request
    diagnostic('playback', 'prefetch_started', {
      trackId: track.id,
      playbackId: state.playbackId,
    })
    request.result = Promise.resolve()
      .then(() => resolve(track, controller.signal, 0, true))
      .then(async (source) => {
        if (progressive(source)) {
          const file = await source.completed
          source.dispose()
          if (!file?.exists || controller.signal.aborted) return undefined
          const complete = getCompleteProgressiveAudio(providerTrackId(track) ?? '')
          if (!complete) return undefined
          source = complete
        }
        diagnostic('playback', 'prefetch_ready', {
          trackId: track.id,
          providerId: source.providerId,
        })
        return source
      })
      .catch((error) => {
        if (!controller.signal.aborted)
          diagnosticFailure(
            'playback',
            'prefetch_failed',
            error,
            {
              trackId: track.id,
            },
            'warn',
          )
        return undefined
      })
  }

  function cleanup(action: () => void) {
    try {
      action()
    } catch (error) {
      if (__DEV__)
        console.log(
          '[Playback] No se pudo liberar un recurso',
          error instanceof Error ? error.name : '',
        )
    }
  }

  function release() {
    const previous = active
    active = undefined
    if (!previous) return
    diagnostic('playback', 'session_released', {
      playbackId: previous.id,
      playerId: previous.player?.id,
      positionMs: previous.lastPositionMs,
      intent: previous.commanded,
    })
    clearTimeout(previous.timeout)
    clearInterval(previous.statusPoll)
    previous.controller.abort()
    cleanup(() => previous.subscription?.remove())
    cleanup(() => previous.remoteSubscription?.remove())
    if (previous.promotion) retirePlayer(previous.promotion)
    return retirePlayer(previous.player, previous.source)
  }

  function retirePlayer(player?: SoriPlayer, source?: Source) {
    if (progressive(source) && currentProgressive?.source === source) currentProgressive = undefined
    const releaseSource = () => {
      if (progressive(source)) cleanup(source.dispose)
      if (local(source)) cleanup(source.release)
    }
    if (!player) {
      releaseSource()
      return
    }
    cleanup(() => player.pause())
    cleanup(() => player.clearLockScreenControls())
    if (player.detachSource) {
      return player.detachSource().then(
        () => {
          cleanup(() => player.remove())
          releaseSource()
        },
        (error) => {
          diagnosticFailure('playback', 'detach_failed', error, {
            playerId: player.id,
          })
          cleanup(() => player.remove())
          // Retain the source for this process if native detachment could not be confirmed.
        },
      )
    } else {
      cleanup(() => player.replace(null))
      cleanup(() => player.remove())
      releaseSource()
    }
  }

  function current(session: Active) {
    return active === session && usePlayerStore.getState().playbackId === session.id
  }

  function fail(session: Active, error: unknown) {
    if (!current(session)) return
    const message = error instanceof Error ? error.message : 'Error'
    if (__DEV__)
      console.log('[Playback]', message.replace(/https?:\/\/\S+/g, '[proveedor]').slice(0, 220))
    const state = usePlayerStore.getState()
    const track = state.queue[state.trackIndex]
    diagnosticFailure('playback', 'session_failed', error, {
      playbackId: session.id,
      playerId: session.player?.id,
      trackId: track?.id,
      positionMs: state.positionMs,
      playRequested: state.playRequested,
      retryAttempts,
      bufferedUntilMs: progressive(session.source) ? session.source.bufferedUntilMs : undefined,
      publishedUntilMs: progressive(session.source) ? session.source.publishedUntilMs : undefined,
      sourceComplete: progressive(session.source) ? session.source.complete : undefined,
    })
    const detached = release()
    cancelUpcoming()
    if (local(session.source)) {
      usePlayerStore.setState({
        isPlaying: false,
        playRequested: false,
      })
      if (AppState.currentState === 'active')
        Alert.alert(
          translateNow('No se pudo reproducir el archivo descargado'),
          translateNow('Intenta eliminar la descarga y volver a descargar la canción.'),
        )
      return
    }
    if (
      track &&
      session.source &&
      !progressive(session.source) &&
      (message === 'Duración del audio incompleta' || retryAttempts > 0)
    ) {
      const source = session.source
      cleanup(() => discardSource(track.id, source))
    }

    // Release the stale provider and native resources before a new resolution.
    CatalogService.resetPlaybackSession(track && providerTrackId(track))
    resetWebPo()
    resetPlayerScriptEvaluator()
    void resetProgressiveTransport(detached)

    if (!state.playRequested) {
      usePlayerStore.setState({
        isPlaying: false,
      })
      return
    }
    if (retryAttempts < 2) {
      retryAttempts++
      diagnostic('playback', 'retry_scheduled', {
        playbackId: session.id,
        attempt: retryAttempts,
        positionMs: state.positionMs,
      })
      usePlayerStore.setState({
        isPlaying: false,
      })
      retryTimer = setTimeout(
        () => {
          retryTimer = undefined
          const latest = usePlayerStore.getState()
          if (latest.playbackId === session.id && latest.playRequested) reconcile()
        },
        retryAttempts === 1 ? 0 : 1000,
      )
      return
    }
    usePlayerStore.setState({
      isPlaying: false,
      playRequested: false,
    })
    if (AppState.currentState === 'active') {
      Alert.alert(
        translateNow('No se pudo reproducir la canción'),
        translateNow('La fuente de audio no está disponible. Inténtalo de nuevo.'),
      )
    }
  }

  function applyIntent(session: Active) {
    if (!current(session) || !session.ready || session.seeking || !session.player) return
    const { playRequested } = usePlayerStore.getState()
    if (session.commanded === playRequested) return
    diagnostic('playback', 'intent_applied', {
      playbackId: session.id,
      playerId: session.player.id,
      playRequested,
    })
    session.commanded = playRequested
    session.commandTime = Date.now()
    if (!playRequested) session.startupAt = undefined
    else if (session.progressStartMs === undefined) session.startupAt ??= session.commandTime
    session.lastProgressAt = Date.now()
    session.progressStartMs = undefined
    try {
      if (playRequested) session.player.play()
      else session.player.pause()
    } catch (error) {
      fail(session, error)
    }
  }

  async function applySeek(session: Active) {
    const player = session.player
    if (!player || !session.ready || session.seeking || !current(session)) return
    session.seeking = true
    session.progressStartMs = undefined
    session.lastPositionMs = undefined
    try {
      // Serialize native seeks. A newer gesture always wins over a pending one.
      do {
        const { seekRevision, positionMs, durationMs, queue, trackIndex } =
          usePlayerStore.getState()
        const initialSeek = session.seekRevision < 0
        session.seekRevision = seekRevision
        const source = session.source
        const targetMs = Math.min(positionMs, Math.max(0, durationMs - 20))
        diagnostic('playback', 'seek_requested', {
          playbackId: session.id,
          playerId: player.id,
          seekRevision,
          targetMs,
          initialSeek,
          bufferedUntilMs: progressive(source) ? source.bufferedUntilMs : undefined,
          publishedUntilMs: progressive(source) ? source.publishedUntilMs : undefined,
          startMs: progressive(source) ? source.startMs : undefined,
        })
        if (progressive(source)) {
          const trackId = queue[trackIndex]?.id
          const outsideRange =
            targetMs < source.startMs - (initialSeek ? 2000 : 100) ||
            (targetMs >= source.bufferedUntilMs - 100 && !source.complete)
          if (outsideRange || (!initialSeek && trackId && getCachedPlaybackAudio(trackId))) {
            diagnostic('playback', 'seek_rebuild_source', {
              playbackId: session.id,
              playerId: player.id,
              targetMs,
              outsideRange,
            })
            release()
            cancelUpcoming()
            usePlayerStore.setState({
              isPlaying: false,
            })
            reconcile()
            return
          }
        }
        const offset = progressive(source) ? source.startMs : 0
        const relativeMs = Math.max(0, targetMs - offset)
        // EVENT playback starts at zero. An initial seek to zero can make
        // AVPlayer wait for a seekable range before starting audio.
        if (!initialSeek || relativeMs > 50) {
          await player.seekTo(relativeMs / 1000, 0, 0)
          diagnostic('playback', 'seek_completed', {
            playbackId: session.id,
            playerId: player.id,
            targetMs,
            nativePositionMs: player.currentStatus.currentTime * 1000,
            relativeMs,
          })
          if (
            current(session) &&
            progressive(source) &&
            !initialSeek &&
            session.seekRevision === usePlayerStore.getState().seekRevision &&
            Math.abs(player.currentStatus.currentTime * 1000 - relativeMs) > 1500
          ) {
            release()
            cancelUpcoming()
            usePlayerStore.setState({
              isPlaying: false,
            })
            reconcile()
            return
          }
        }
      } while (current(session) && session.seekRevision !== usePlayerStore.getState().seekRevision)
      if (!current(session)) return
      session.seeking = false
      session.lastProgressAt = Date.now()
      applyIntent(session)
      onStatus(session, player.currentStatus)
    } catch (error) {
      fail(session, error)
    }
  }

  function promoteCompleted(session: Active, reason: 'stall') {
    if (
      !current(session) ||
      !session.ready ||
      session.seeking ||
      session.promotionAttempted ||
      !progressive(session.source) ||
      !session.player
    )
      return
    const source = getCompleteProgressiveAudio(
      providerTrackId(usePlayerStore.getState().queue[usePlayerStore.getState().trackIndex]) ?? '',
    )
    if (!source || Math.abs(source.durationMs - session.source.durationMs) > 2000) return
    session.promotionAttempted = true
    const oldPlayer = session.player
    const oldSource = session.source
    let candidate: SoriPlayer
    try {
      candidate = createAudioPlayer(
        {
          uri: source.file.uri,
        },
        {
          updateInterval: 250,
          keepAudioSessionActive: true,
        },
      ) as SoriPlayer
    } catch (error) {
      diagnosticFailure(
        'playback',
        'promotion_failed',
        error,
        {
          playbackId: session.id,
          reason,
        },
        'warn',
      )
      return
    }
    session.promotion = candidate
    const started = Date.now()
    const lastProgressAt = session.lastProgressAt
    const check = () => {
      if (!current(session) || session.promotion !== candidate) return
      if (!usePlayerStore.getState().playRequested || session.lastProgressAt > lastProgressAt) {
        session.promotion = undefined
        session.promotionAttempted = false
        retirePlayer(candidate)
        return
      }
      const status = candidate.currentStatus
      if (status.error || status.playbackState === 'failed' || Date.now() - started > 10000) {
        session.promotion = undefined
        retirePlayer(candidate)
        if (status.error || status.playbackState === 'failed')
          invalidateCompleteProgressiveAudio(
            providerTrackId(
              usePlayerStore.getState().queue[usePlayerStore.getState().trackIndex],
            ) ?? '',
            source.file,
          )
        diagnostic(
          'playback',
          'promotion_failed',
          {
            playbackId: session.id,
            playerId: candidate.id,
            reason,
          },
          'warn',
        )
        return
      }
      if (!status.isLoaded) {
        setTimeout(check, 200)
        return
      }
      if (Math.abs(status.duration * 1000 - source.durationMs) > 2000) {
        session.promotion = undefined
        retirePlayer(candidate)
        invalidateCompleteProgressiveAudio(
          providerTrackId(usePlayerStore.getState().queue[usePlayerStore.getState().trackIndex]) ??
            '',
          source.file,
        )
        diagnostic(
          'playback',
          'promotion_failed',
          {
            playbackId: session.id,
            playerId: candidate.id,
            reason: 'duration_mismatch',
          },
          'warn',
        )
        return
      }
      if (session.seeking || (oldPlayer.currentStatus as NativeStatus).interrupted) {
        setTimeout(check, 200)
        return
      }
      const state = usePlayerStore.getState()
      const nativePositionMs =
        Math.round(oldPlayer.currentStatus.currentTime * 1000) + oldSource.startMs
      const positionMs = Math.min(
        state.durationMs,
        Number.isFinite(nativePositionMs) && nativePositionMs >= state.positionMs - 1500
          ? Math.max(0, nativePositionMs)
          : state.positionMs,
      )
      session.promotion = undefined
      session.subscription?.remove()
      session.remoteSubscription?.remove()
      oldPlayer.pause()
      retirePlayer(oldPlayer, oldSource)
      session.source = source
      session.ready = false
      session.commanded = undefined
      session.seekRevision = -1
      session.lastPositionMs = undefined
      session.lastProgressAt = Date.now()
      usePlayerStore.setState({
        positionMs,
        isPlaying: false,
      })
      diagnostic('playback', 'source_promoted', {
        playbackId: session.id,
        playerId: candidate.id,
        previousPlayerId: oldPlayer.id,
        positionMs,
        reason,
        sourceId: oldSource.sourceId,
      })
      bindPlayer(session, candidate, state.queue[state.trackIndex], source)
    }
    setTimeout(check, 0)
  }

  function onStatus(session: Active, status: NativeStatus) {
    if (!current(session) || !session.player || status.id !== session.player.id) return
    const source = session.source
    const streaming = progressive(source) ? source : undefined
    const stateForDiagnostics = usePlayerStore.getState()
    const diagnosticState = [
      status.playing,
      status.isLoaded,
      status.isBuffering,
      status.playbackState,
      status.timeControlStatus,
      status.reasonForWaitingToPlay,
      !!status.error,
      status.didJustFinish,
      status.interrupted,
      status.resumeRecommended,
      streaming?.complete,
      !!streaming?.error,
      stateForDiagnostics.playRequested,
    ].join(':')
    const now = Date.now()
    if (
      diagnosticState !== session.lastDiagnosticState ||
      now - (session.lastDiagnosticAt ?? 0) >= 5000
    ) {
      diagnostic(
        'playback',
        diagnosticState !== session.lastDiagnosticState ? 'status_changed' : 'sample',
        {
          playbackId: session.id,
          playerId: session.player.id,
          trackId: stateForDiagnostics.queue[stateForDiagnostics.trackIndex]?.id,
          providerId: source?.providerId,
          sourceId: streaming?.sourceId,
          manifestId: streaming?.manifestId,
          playing: status.playing,
          playRequested: stateForDiagnostics.playRequested,
          loaded: status.isLoaded,
          buffering: status.isBuffering,
          playbackState: status.playbackState,
          timeControlStatus: status.timeControlStatus,
          waitingReason: status.reasonForWaitingToPlay,
          nativePositionMs: status.currentTime * 1000,
          nativeDurationMs: status.duration * 1000,
          positionMs: stateForDiagnostics.positionMs,
          durationMs: stateForDiagnostics.durationMs,
          bufferedUntilMs: streaming?.bufferedUntilMs,
          publishedUntilMs: streaming?.publishedUntilMs,
          sourceComplete: streaming?.complete,
          sourceError: !!streaming?.error,
          didJustFinish: status.didJustFinish,
          interrupted: status.interrupted,
          resumeRecommended: status.resumeRecommended,
          appState: AppState.currentState,
          timeSinceProgressMs: now - session.lastProgressAt,
          timeSinceSampleMs:
            session.lastDiagnosticAt === undefined ? undefined : now - session.lastDiagnosticAt,
        },
        status.error || status.playbackState === 'failed' ? 'error' : 'info',
      )
      session.lastDiagnosticAt = now
      session.lastDiagnosticState = diagnosticState
    }
    if (status.error || status.playbackState === 'failed') {
      if (session.promotion) return
      fail(session, new Error('Error del motor de audio'))
      return
    }
    if (status.interrupted) {
      session.lastProgressAt = now
      if (
        session.ready &&
        !session.seeking &&
        session.seekRevision === stateForDiagnostics.seekRevision
      ) {
        const positionMs = Math.round(status.currentTime * 1000) + (streaming?.startMs ?? 0)
        if (Number.isFinite(positionMs) && positionMs >= 0) {
          stateForDiagnostics.reportPlayback(
            false,
            Math.min(positionMs, stateForDiagnostics.durationMs),
            stateForDiagnostics.durationMs,
          )
        }
      }
      return
    }
    if (streaming?.error && (!session.ready || !status.playing)) {
      fail(session, streaming.error)
      return
    }
    if (!status.isLoaded) {
      if (
        session.ready &&
        usePlayerStore.getState().playRequested &&
        Date.now() - session.lastProgressAt >= 30000
      ) {
        fail(session, new Error('El motor dejó de cargar audio'))
      }
      return
    }
    const nativeDuration = Math.round(status.duration * 1000)
    const durationMs = streaming?.durationMs || nativeDuration
    if (!Number.isFinite(durationMs) || durationMs <= 0) return
    if (!session.ready) {
      const expected = source?.durationMs ?? 0
      if (!streaming && expected > 0 && Math.abs(durationMs - expected) > 2000) {
        fail(session, new Error('Duración del audio incompleta'))
        return
      }
      clearTimeout(session.timeout)
      session.ready = true
      session.lastProgressAt = Date.now()
      const state = usePlayerStore.getState()
      usePlayerStore.setState({
        durationMs,
        playbackProviderId: source?.providerId,
        positionMs: Math.min(state.positionMs, durationMs),
      })
      void applySeek(session)
      return
    }
    if (session.seeking || session.seekRevision !== usePlayerStore.getState().seekRevision) return
    if (
      status.resumeRecommended === false &&
      !status.playing &&
      stateForDiagnostics.playRequested &&
      (session.player.currentStatus as NativeStatus).resumeRecommended === false
    ) {
      usePlayerStore.setState({
        playRequested: false,
      })
    }
    const state = usePlayerStore.getState()
    if (!Number.isFinite(status.currentTime)) return
    const positionMs = Math.max(
      0,
      Math.min(durationMs, Math.round(status.currentTime * 1000) + (streaming?.startMs ?? 0)),
    )
    if (
      status.playing &&
      (session.lastPositionMs === undefined || positionMs > session.lastPositionMs)
    ) {
      session.lastProgressAt = Date.now()
      if (session.startupAt !== undefined) {
        const elapsedMs = session.lastProgressAt - session.startupAt
        session.startupAt = undefined
        diagnostic(
          'playback',
          elapsedMs >= 5000 ? 'startup_slow' : 'started',
          {
            playbackId: session.id,
            playerId: session.player.id,
            elapsedMs,
            positionMs,
          },
          elapsedMs >= 5000 ? 'warn' : 'info',
        )
      }
      session.progressStartMs ??= positionMs
      if (positionMs - session.progressStartMs >= 10000) retryAttempts = 0
    }
    session.lastPositionMs = positionMs
    const canFinish = isExpectedPlaybackEnd(
      positionMs,
      durationMs,
      !streaming || streaming.complete,
    )
    if (status.didJustFinish && !canFinish) {
      diagnostic(
        'playback',
        'premature_finish',
        {
          playbackId: session.id,
          playerId: session.player.id,
          positionMs,
          durationMs,
        },
        'warn',
      )
      state.reportPlayback(false, positionMs, durationMs)
      if (state.playRequested) {
        if (
          streaming &&
          getCompleteProgressiveAudio(providerTrackId(state.queue[state.trackIndex]) ?? '')
        ) {
          promoteCompleted(session, 'stall')
        } else {
          fail(session, new Error('La reproducción dejó de avanzar'))
        }
      }
      return
    }
    if (
      canFinish &&
      (status.didJustFinish ||
        (!status.playing &&
          !status.isBuffering &&
          state.playRequested &&
          positionMs >= durationMs - 30))
    ) {
      diagnostic('playback', 'track_finished', {
        playbackId: session.id,
        playerId: session.player.id,
        positionMs,
        durationMs,
        playRequested: state.playRequested,
        didJustFinish: status.didJustFinish,
      })
      release()
      if (state.playRequested) state.finishTrack()
      else state.reportPlayback(false, durationMs, durationMs)
      if (!usePlayerStore.getState().playRequested) cancelUpcoming()
      return
    }
    const promotionReason = completedSourceReason(now - session.lastProgressAt, state.playRequested)
    if (streaming && promotionReason) promoteCompleted(session, promotionReason)
    const waitingForStart =
      session.commanded === true &&
      state.playRequested &&
      !status.playing &&
      (status.isBuffering ||
        status.timeControlStatus === 'waitingToPlayAtSpecifiedRate' ||
        status.reasonForWaitingToPlay === 'noItemToPlay')
    const pendingCommand =
      session.commanded !== undefined && Date.now() - session.commandTime < 1500
    const waitingForSegments =
      streaming &&
      !streaming.complete &&
      (status.didJustFinish || positionMs >= streaming.bufferedUntilMs - 250)
    if (
      state.playRequested &&
      (status.isBuffering ||
        waitingForSegments ||
        status.playing ||
        pendingCommand ||
        waitingForStart ||
        Platform.OS === 'ios') &&
      Date.now() - session.lastProgressAt >= 30000
    ) {
      fail(session, new Error('La reproducción dejó de avanzar'))
      return
    }
    if (
      !pendingCommand &&
      !waitingForStart &&
      !status.isBuffering &&
      !waitingForSegments &&
      status.playing !== state.playRequested &&
      (Platform.OS !== 'ios' || status.resumeRecommended === false)
    ) {
      session.commanded = undefined
      usePlayerStore.setState({
        playRequested: status.playing,
      })
    }
    if (
      state.isPlaying !== status.playing ||
      state.positionMs !== positionMs ||
      state.durationMs !== durationMs
    )
      state.reportPlayback(status.playing, positionMs, durationMs, source?.recentAlbum)
    if (status.playing) {
      if (!session.recentLookupStarted) {
        session.recentLookupStarted = true
        const track = state.queue[state.trackIndex]
        if (
          !local(source) &&
          track &&
          !track.albumId &&
          !source?.recentAlbum &&
          !readTrackItem(track.id)?.album
        ) {
          // Older search/playlist results can omit an album. Resolve it without delaying playback.
          const id = providerTrackId(track)
          void CatalogService.search(
            `${musicalTitle(track.title)} ${track.artist}`,
            'song',
            session.controller.signal,
          )
            .then((songs) => {
              if (!current(session)) return
              const song =
                songs.find((entry) => entry.id === id && entry.album) ??
                songs.find((entry) => entry.id === source?.providerId && entry.album)
              const album = albumFromSong(song)
              if (album) usePlayerStore.getState().rememberPlayedAlbum(session.id, album)
            })
            .catch(() => undefined)
        }
      }
      if (!state.isPlaying || !session.prefetchPrepared) prepareUpcoming()
    }
  }

  function pollStatus(session: Active) {
    if (!current(session) || !session.player) return
    try {
      onStatus(session, session.player.currentStatus)
    } catch (error) {
      fail(session, error)
    }
  }

  async function load(session: Active) {
    const state = usePlayerStore.getState()
    const track = state.queue[state.trackIndex]
    if (!track) return
    diagnostic('playback', 'session_loading', {
      playbackId: session.id,
      trackId: track.id,
      positionMs: state.positionMs,
      appState: AppState.currentState,
    })
    try {
      const modeStart = performance.now()
      await setAudioModeAsync({
        playsInSilentMode: true,
        shouldPlayInBackground: true,
        interruptionMode: 'doNotMix',
      })
      const modeMs = performance.now() - modeStart
      await selectProgressiveResumeTrack(providerTrackId(track))
      if (!current(session)) return
      let source: Source | undefined =
        acquireDownloadedAudio(track) ?? getCachedPlaybackAudio(track.id)
      if (source) {
        if (__DEV__) console.log('[Playback] Caché de sesión:', track.id)
        cancelUpcoming()
      } else {
        if (upcoming?.trackId === track.id) {
          const request = upcoming
          upcoming = undefined
          request.controller.abort()
          diagnostic('playback', 'prefetch_adopted', {
            playbackId: session.id,
            trackId: track.id,
          })
          source = await request.result
        } else {
          cancelUpcoming()
        }
        if (!source && current(session)) {
          const currentState = usePlayerStore.getState()
          const requested =
            currentState.durationMs > 0
              ? Math.min(currentState.positionMs, Math.max(0, currentState.durationMs - 20))
              : currentState.positionMs
          source = await resolve(track, session.controller.signal, requested)
        }
      }
      if (!source || !current(session)) {
        if (progressive(source)) source.dispose()
        if (local(source)) source.release()
        return
      }
      session.source = source
      diagnostic('playback', 'source_selected', {
        playbackId: session.id,
        trackId: track.id,
        providerId: source.providerId,
        sourceType: local(source) ? 'download' : progressive(source) ? 'hls' : 'session_file',
        sourceId: progressive(source) ? source.sourceId : undefined,
        manifestId: progressive(source) ? source.manifestId : undefined,
        sourceDurationMs: source.durationMs,
      })
      if (progressive(source)) {
        currentProgressive = {
          trackId: track.id,
          source,
        }
        source.activate()
      }
      const createStart = performance.now()
      const player = createAudioPlayer(
        {
          uri: progressive(source) ? source.uri : source.file.uri,
        },
        {
          updateInterval: 250,
          keepAudioSessionActive: true,
        },
      )
      diagnostic('playback', 'engine_ready', {
        engine: 'single_player',
        playbackId: session.id,
        modeMs,
        createMs: performance.now() - createStart,
      })
      bindPlayer(session, player, track, source)
    } catch (error) {
      fail(session, error)
    }
  }

  function bindPlayer(session: Active, player: SoriPlayer, track: PlayerTrack, source: Source) {
    session.player = player
    player.configureSoriSource?.(progressive(source) ? source.startMs : 0, source.durationMs)
    diagnostic('playback', 'player_bound', {
      playbackId: session.id,
      playerId: player.id,
      trackId: track.id,
      providerId: source.providerId,
      sourceId: progressive(source) ? source.sourceId : undefined,
      manifestId: progressive(source) ? source.manifestId : undefined,
    })
    session.subscription = player.addListener('playbackStatusUpdate', (status) => {
      if (session.player === player) onStatus(session, status)
    })
    session.remoteSubscription = player.addListener('remoteTrackCommand', (command) => {
      const { direction, positionMs } = command as {
        direction: string
        positionMs?: number
      }
      if (!current(session) || session.player !== player) return
      diagnostic('playback', 'remote_command', {
        playbackId: session.id,
        playerId: player.id,
        direction,
      })
      const state = usePlayerStore.getState()
      if (direction === 'next') state.next()
      else if (direction === 'previous') state.previousOrRestart()
      else if (direction === 'seek' && positionMs !== undefined)
        state.seek(track.id, positionMs, session.id)
      else if (direction === 'play' || direction === 'pause')
        usePlayerStore.setState({
          playRequested: direction === 'play',
        })
    })
    // AVPlayer may stop emitting periodic time updates when paused, including
    // a pause from the lock screen before the first progress event.
    clearInterval(session.statusPoll)
    session.statusPoll = setInterval(() => pollStatus(session), 500)
    player.setActiveForLockScreen(
      true,
      {
        title: track.title,
        artist: track.artist,
        albumTitle: track.albumTitle,
        artworkUrl: local(source)
          ? track.catalogItem?.artworkUri
            ? getCachedArtwork(track.catalogItem.artworkUri)
            : undefined
          : track.catalogItem?.artworkUri,
      },
      {
        showNextTrack: true,
        showPreviousTrack: true,
        isLiveStream: false,
      },
    )
    clearTimeout(session.timeout)
    session.timeout = setTimeout(() => fail(session, new Error('Tiempo de carga agotado')), 30000)
    onStatus(session, player.currentStatus)
  }

  function reconcile() {
    const state = usePlayerStore.getState()
    const switching = active !== undefined && active.id !== state.playbackId
    if (switching) {
      release()
      if (upcoming?.trackId !== state.queue[state.trackIndex]?.id) cancelUpcoming()
    }
    const track = state.queue[state.trackIndex]
    void selectProgressiveResumeTrack(track ? providerTrackId(track) : undefined)
    if (retryTimer !== undefined || !track || (!state.playRequested && !active && !switching))
      return
    if (!active) {
      const session: Active = {
        id: state.playbackId,
        controller: new AbortController(),
        ready: false,
        seeking: false,
        seekRevision: -1,
        commandTime: 0,
        startupAt: state.playRequested ? Date.now() : undefined,
        lastProgressAt: Date.now(),
      }
      active = session
      session.timeout = setTimeout(
        () => fail(session, new Error('Tiempo de resolución agotado')),
        150000,
      )
      void load(session)
      return
    }
    if (active.ready && active.seekRevision !== state.seekRevision) void applySeek(active)
    else applyIntent(active)
  }

  try {
    initializePlaybackCache()
  } catch (error) {
    if (__DEV__) console.warn('[Playback] Cache', error)
  }
  const unsubscribe = usePlayerStore.subscribe((state, previous) => {
    if (
      state.playbackId !== previous.playbackId ||
      state.playRequested !== previous.playRequested
    ) {
      diagnostic('playback', 'intent_changed', {
        playbackId: state.playbackId,
        trackId: state.queue[state.trackIndex]?.id,
        playRequested: state.playRequested,
        positionMs: state.positionMs,
      })
      cancelRetry()
      if (!state.playRequested && retryAttempts > 0 && active && !state.isPlaying) release()
      retryAttempts = 0
    }
    if (
      state.playbackId !== previous.playbackId ||
      state.playRequested !== previous.playRequested ||
      state.seekRevision !== previous.seekRevision
    )
      reconcile()
    if (
      state.queue !== previous.queue ||
      state.shuffleOrder !== previous.shuffleOrder ||
      state.repeatMode !== previous.repeatMode ||
      state.trackIndex !== previous.trackIndex
    ) {
      diagnostic('queue', 'changed', {
        playbackId: state.playbackId,
        trackIndex: state.trackIndex,
        trackCount: state.queue.length,
        shuffle: !!state.shuffleOrder,
        repeatMode: state.repeatMode,
      })
      if (active) active.prefetchPrepared = false
      prepareUpcoming()
    }
  })
  const appStateSubscription = AppState.addEventListener('change', (state) => {
    if (state !== 'active') flushPlayerProgress()
    diagnostic('playback', 'app_state_changed', {
      state,
      playbackId: active?.id,
      playerId: active?.player?.id,
      positionMs: usePlayerStore.getState().positionMs,
    })
    if (state === 'active' && active) {
      // Suspended JavaScript time does not count as an active playback stall.
      active.lastProgressAt = Date.now()
      const session = active
      pollStatus(session)
      if (progressive(session.source)) {
        void verifyProgressiveTransport(session.source).then((valid) => {
          if (!valid && current(session)) fail(session, new Error('Conexión local no disponible'))
        })
      }
    }
  })
  reconcile()
  return () => {
    unsubscribe()
    appStateSubscription.remove()
    cancelRetry()
    release()
    cancelUpcoming()
  }
}
