import {
  type AudioPlayer,
  type AudioStatus,
  createAudioPlayer,
  setAudioModeAsync,
} from 'expo-audio'
import { Alert, AppState } from 'react-native'
import { CatalogService } from '@/api/Catalog/Catalog.Service'
import { musicalTitle } from '@/api/Catalog/Catalog.Versions'
import { type PlayerTrack, readTrackItem } from '@/lib/musicData'
import { MUSIC_TRACK_PREFIX } from '@/lib/musicDb/models'
import { albumFromSong } from '@/lib/recentMusic'
import { getUpcomingQueueIndices, usePlayerStore } from '@/store/player'
import {
  getCompleteProgressiveAudio,
  openProgressiveSabrAudio,
  type ProgressiveSource,
  supportsProgressiveAudio,
} from './progressiveSabr'
import { initializePlaybackCache, resolveSabrAudio } from './sabrAudio'

type MintToken = (
  trackId: string,
  signal: AbortSignal,
  onStage: (line: string) => void,
) => Promise<Uint8Array>
type FileSource = Awaited<ReturnType<typeof resolveSabrAudio>>
type Source = FileSource | ProgressiveSource
const cachedSources = new Map<string, FileSource>()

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

function cachedSource(trackId: string) {
  const source = cachedSources.get(trackId)
  if (source?.file.exists) return source
  cachedSources.delete(trackId)
  if (trackId.startsWith(MUSIC_TRACK_PREFIX))
    return getCompleteProgressiveAudio(trackId.slice(MUSIC_TRACK_PREFIX.length))
}

function discardSource(trackId: string, source: FileSource) {
  if (cachedSources.get(trackId) === source) cachedSources.delete(trackId)
  if (source.file.exists) source.file.delete()
}
type Active = {
  id: number
  controller: AbortController
  player?: AudioPlayer
  source?: Source
  adoptedController?: AbortController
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
  timeout?: ReturnType<typeof setTimeout>
  statusPoll?: ReturnType<typeof setInterval>
  prefetchPrepared?: boolean
}

export function startPlayback(mintToken: MintToken) {
  let active: Active | undefined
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
  ): Promise<Source> {
    const existing = cachedSource(track.id)
    if (existing) return existing
    const providerId = providerTrackId(track)
    if (!providerId) throw new Error('Fuente musical no disponible')
    const catalogItem = track.catalogItem ?? {
      id: providerId,
      provider: 'youtube-music' as const,
      kind: 'song' as const,
      title: track.title,
      subtitle: track.artist,
      durationMs: track.durationMs,
    }
    const mint = (sourceId: string) => mintToken(sourceId, signal, () => undefined)
    if (supportsProgressiveAudio) {
      return openProgressiveSabrAudio(providerId, positionMs, signal, mint, {
        catalogItem,
        prefetch,
        report: __DEV__ ? (line) => console.log('[Playback]', line) : undefined,
      })
    }
    const source = await resolveSabrAudio(providerId, signal, mint, catalogItem)
    const alreadyCached = cachedSource(track.id)
    if (alreadyCached) {
      source.file.delete()
      return alreadyCached
    }
    cachedSources.set(track.id, source)
    return source
  }

  function cancelUpcoming() {
    const previous = upcoming
    upcoming = undefined
    previous?.controller.abort()
    if (previous)
      void previous.result.then((source) => {
        if (progressive(source)) source.dispose()
      })
  }

  function prepareUpcoming() {
    const state = usePlayerStore.getState()
    if (!active?.ready) return
    if (
      progressive(active.source) &&
      !active.source.complete &&
      active.source.bufferedUntilMs - state.positionMs < 12000
    )
      return
    active.prefetchPrepared = true
    const nextIndex =
      getUpcomingQueueIndices(state)[0] ??
      (state.repeatMode === 'all' ? (state.shuffleOrder?.[0] ?? 0) : undefined)
    const track =
      nextIndex === undefined || state.repeatMode === 'one' ? undefined : state.queue[nextIndex]
    if (!track || track.id === state.queue[state.trackIndex]?.id || cachedSource(track.id)) {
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
    request.result = Promise.resolve()
      .then(() => resolve(track, controller.signal, 0, true))
      .catch(() => undefined)
  }

  function release() {
    const previous = active
    active = undefined
    if (!previous) return
    clearTimeout(previous.timeout)
    clearInterval(previous.statusPoll)
    previous.controller.abort()
    previous.adoptedController?.abort()
    previous.subscription?.remove()
    previous.remoteSubscription?.remove()
    if (previous.player) {
      previous.player.pause()
      previous.player.clearLockScreenControls()
      previous.player.remove()
    }
    if (progressive(previous.source)) previous.source.dispose()
  }

  function current(session: Active) {
    return active === session && usePlayerStore.getState().playbackId === session.id
  }

  function fail(session: Active, error: unknown) {
    if (!current(session)) return
    if (__DEV__)
      console.log(
        '[Playback]',
        error instanceof Error
          ? error.message.replace(/https?:\/\/\S+/g, '[proveedor]').slice(0, 220)
          : 'Error',
      )
    const state = usePlayerStore.getState()
    const trackId = state.queue[state.trackIndex]?.id
    release()
    cancelUpcoming()
    if (trackId && session.source && !progressive(session.source))
      discardSource(trackId, session.source)
    usePlayerStore.setState({
      isPlaying: false,
      playRequested: false,
    })
    if (AppState.currentState === 'active') {
      Alert.alert(
        'No se pudo reproducir la canción',
        'La fuente de audio no está disponible. Inténtalo de nuevo.',
      )
    }
  }

  function applyIntent(session: Active) {
    if (!current(session) || !session.ready || session.seeking || !session.player) return
    const { playRequested } = usePlayerStore.getState()
    if (
      session.commanded === playRequested ||
      (session.commanded === undefined && session.player.playing === playRequested)
    )
      return
    session.commanded = playRequested
    session.commandTime = Date.now()
    if (playRequested) session.player.play()
    else session.player.pause()
  }

  async function applySeek(session: Active) {
    const player = session.player
    if (!player || !session.ready || session.seeking || !current(session)) return
    session.seeking = true
    try {
      // Serialize native seeks. A newer gesture always wins over a pending one.
      do {
        const { seekRevision, positionMs, durationMs, queue, trackIndex } =
          usePlayerStore.getState()
        const initialSeek = session.seekRevision < 0
        session.seekRevision = seekRevision
        const source = session.source
        const targetMs = Math.min(positionMs, Math.max(0, durationMs - 20))
        if (progressive(source)) {
          const trackId = queue[trackIndex]?.id
          const outsideRange =
            targetMs < source.startMs - (initialSeek ? 2000 : 100) ||
            (targetMs >= source.bufferedUntilMs - 100 && !source.complete)
          if (outsideRange || (!initialSeek && trackId && cachedSource(trackId))) {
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
      applyIntent(session)
      onStatus(session, player.currentStatus)
    } catch (error) {
      fail(session, error)
    }
  }

  function onStatus(session: Active, status: AudioStatus) {
    if (!current(session) || !session.player) return
    const source = session.source
    const streaming = progressive(source) ? source : undefined
    if (status.error) {
      fail(session, new Error('Error del motor de audio'))
      return
    }
    if (streaming?.error && (!session.ready || !status.playing)) {
      fail(session, streaming.error)
      return
    }
    if (!status.isLoaded) return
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
    const state = usePlayerStore.getState()
    const positionMs = Math.max(
      0,
      Math.min(durationMs, Math.round(status.currentTime * 1000) + (streaming?.startMs ?? 0)),
    )
    const canFinish = !streaming || streaming.complete
    if (
      canFinish &&
      (status.didJustFinish ||
        (!status.playing &&
          !status.isBuffering &&
          state.playRequested &&
          positionMs >= durationMs - 30))
    ) {
      release()
      if (state.playRequested) state.finishTrack()
      else state.reportPlayback(false, durationMs, durationMs)
      if (!usePlayerStore.getState().playRequested) cancelUpcoming()
      return
    }
    if (session.commanded === status.playing) session.commanded = undefined
    const pendingCommand =
      session.commanded !== undefined && Date.now() - session.commandTime < 1500
    const waitingForSegments =
      streaming &&
      !streaming.complete &&
      (status.didJustFinish || positionMs >= streaming.bufferedUntilMs - 250)
    if (
      !pendingCommand &&
      !status.isBuffering &&
      !waitingForSegments &&
      status.playing !== state.playRequested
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
        if (track && !track.albumId && !source?.recentAlbum && !readTrackItem(track.id)?.album) {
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

  async function load(session: Active) {
    const state = usePlayerStore.getState()
    const track = state.queue[state.trackIndex]
    if (!track) return
    try {
      await setAudioModeAsync({
        playsInSilentMode: true,
        shouldPlayInBackground: true,
        interruptionMode: 'doNotMix',
      })
      if (!current(session)) return
      let source: Source | undefined = cachedSource(track.id)
      if (source) {
        if (__DEV__) console.log('[Playback] Caché de sesión:', track.id)
        cancelUpcoming()
      } else {
        if (upcoming?.trackId === track.id) {
          const request = upcoming
          upcoming = undefined
          session.adoptedController = request.controller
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
        return
      }
      session.source = source
      if (progressive(source)) source.activate()
      const player = createAudioPlayer(
        {
          uri: progressive(source) ? source.uri : source.file.uri,
        },
        {
          updateInterval: 250,
          keepAudioSessionActive: true,
        },
      )
      session.player = player
      session.subscription = player.addListener('playbackStatusUpdate', (status) =>
        onStatus(session, status),
      )
      session.remoteSubscription = player.addListener('remoteTrackCommand', ({ direction }) => {
        if (!current(session)) return
        const state = usePlayerStore.getState()
        if (direction === 'next') state.next()
        else state.previousOrRestart()
      })
      // AVPlayer may stop emitting periodic time updates when paused, including
      // a pause from the lock screen before the first progress event.
      session.statusPoll = setInterval(() => {
        if (current(session)) onStatus(session, player.currentStatus)
      }, 500)
      player.setActiveForLockScreen(
        true,
        {
          title: track.title,
          artist: track.artist,
          albumTitle: track.albumTitle,
          artworkUrl: track.catalogItem?.artworkUri,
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
    } catch (error) {
      fail(session, error)
    }
  }

  function reconcile() {
    const state = usePlayerStore.getState()
    const switching = active !== undefined && active.id !== state.playbackId
    if (switching) {
      release()
      if (upcoming?.trackId !== state.queue[state.trackIndex]?.id) cancelUpcoming()
    }
    const track = state.queue[state.trackIndex]
    if (!track || (!state.playRequested && !active && !switching)) return
    if (!active) {
      const session: Active = {
        id: state.playbackId,
        controller: new AbortController(),
        ready: false,
        seeking: false,
        seekRevision: -1,
        commandTime: 0,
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
      if (active) active.prefetchPrepared = false
      prepareUpcoming()
    }
  })
  const appStateSubscription = AppState.addEventListener('change', (state) => {
    if (state === 'active' && active?.player) onStatus(active, active.player.currentStatus)
  })
  reconcile()
  return () => {
    unsubscribe()
    appStateSubscription.remove()
    release()
    cancelUpcoming()
  }
}
