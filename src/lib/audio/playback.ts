import {
  type AudioPlayer,
  type AudioStatus,
  createAudioPlayer,
  setAudioModeAsync,
} from 'expo-audio'
import { Alert, AppState } from 'react-native'
import type { PlayerTrack } from '@/lib/musicData'
import { MUSIC_TRACK_PREFIX } from '@/lib/musicDb/models'
import { getUpcomingQueueIndices, usePlayerStore } from '@/store/player'
import { initializePlaybackCache, resolveSabrAudio } from './sabrAudio'

type MintToken = (
  trackId: string,
  signal: AbortSignal,
  onStage: (line: string) => void,
) => Promise<Uint8Array>
type Source = Awaited<ReturnType<typeof resolveSabrAudio>>
const cachedSources = new Map<string, Source>()

function cachedSource(trackId: string) {
  const source = cachedSources.get(trackId)
  if (source?.file.exists) return source
  cachedSources.delete(trackId)
}

function discardSource(trackId: string, source: Source) {
  if (cachedSources.get(trackId) === source) cachedSources.delete(trackId)
  if (source.file.exists) source.file.delete()
}
type Active = {
  id: number
  controller: AbortController
  player?: AudioPlayer
  source?: Source
  subscription?: {
    remove(): void
  }
  ready: boolean
  seeking: boolean
  seekRevision: number
  commanded?: boolean
  commandTime: number
  timeout?: ReturnType<typeof setTimeout>
  statusPoll?: ReturnType<typeof setInterval>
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

  async function resolve(track: PlayerTrack, signal: AbortSignal) {
    const existing = cachedSource(track.id)
    if (existing) return existing
    const providerId =
      track.catalogItem?.id ??
      (track.id.startsWith(MUSIC_TRACK_PREFIX)
        ? track.id.slice(MUSIC_TRACK_PREFIX.length)
        : undefined)
    if (!providerId) throw new Error('Fuente musical no disponible')
    const source = await resolveSabrAudio(providerId, signal, () =>
      mintToken(providerId, signal, () => undefined),
    )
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
  }

  function prepareUpcoming() {
    const state = usePlayerStore.getState()
    if (!active?.ready) return
    const nextIndex =
      getUpcomingQueueIndices(state)[0] ??
      (state.repeatMode === 'all' ? (state.shuffleOrder?.[0] ?? 0) : undefined)
    const track =
      nextIndex === undefined || state.repeatMode === 'one' ? undefined : state.queue[nextIndex]
    if (!track || cachedSource(track.id)) {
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
      .then(() => resolve(track, controller.signal))
      .catch(() => undefined)
  }

  function release() {
    const previous = active
    active = undefined
    if (!previous) return
    clearTimeout(previous.timeout)
    clearInterval(previous.statusPoll)
    previous.controller.abort()
    previous.subscription?.remove()
    if (previous.player) {
      previous.player.pause()
      previous.player.clearLockScreenControls()
      previous.player.remove()
    }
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
    if (trackId && session.source) discardSource(trackId, session.source)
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
        const { seekRevision, positionMs } = usePlayerStore.getState()
        session.seekRevision = seekRevision
        await player.seekTo(positionMs / 1000, 0, 0)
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
    if (status.error) {
      fail(session, new Error('Error del motor de audio'))
      return
    }
    if (!status.isLoaded || !Number.isFinite(status.duration) || status.duration <= 0) return
    const durationMs = Math.round(status.duration * 1000)
    if (!session.ready) {
      const expected = session.source?.durationMs ?? 0
      if (expected > 0 && Math.abs(durationMs - expected) > 2000) {
        fail(session, new Error('Duración del audio incompleta'))
        return
      }
      clearTimeout(session.timeout)
      session.ready = true
      const state = usePlayerStore.getState()
      usePlayerStore.setState({
        durationMs,
        positionMs: Math.min(state.positionMs, durationMs),
      })
      void applySeek(session)
      return
    }
    if (session.seeking || session.seekRevision !== usePlayerStore.getState().seekRevision) return
    if (
      status.didJustFinish ||
      (!status.playing &&
        !status.isBuffering &&
        usePlayerStore.getState().playRequested &&
        status.currentTime * 1000 >= durationMs - 30)
    ) {
      const state = usePlayerStore.getState()
      release()
      if (state.playRequested) state.finishTrack()
      else state.reportPlayback(false, durationMs, durationMs)
      if (!usePlayerStore.getState().playRequested) cancelUpcoming()
      return
    }
    const state = usePlayerStore.getState()
    if (session.commanded === status.playing) session.commanded = undefined
    const pendingCommand =
      session.commanded !== undefined && Date.now() - session.commandTime < 1500
    if (!pendingCommand && !status.isBuffering && status.playing !== state.playRequested) {
      session.commanded = undefined
      // Native controls and interruptions can change playback outside the app.
      usePlayerStore.setState({
        playRequested: status.playing,
      })
    }
    const positionMs = Math.max(0, Math.min(durationMs, Math.round(status.currentTime * 1000)))
    if (
      state.isPlaying !== status.playing ||
      state.positionMs !== positionMs ||
      state.durationMs !== durationMs
    )
      state.reportPlayback(status.playing, positionMs, durationMs)
    if (status.playing && !state.isPlaying) prepareUpcoming()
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
      let source = cachedSource(track.id)
      if (source) {
        if (__DEV__) console.log('[Playback] Caché de sesión:', track.id)
        cancelUpcoming()
      } else {
        if (upcoming?.trackId === track.id) {
          const request = upcoming
          upcoming = undefined
          const abort = () => request.controller.abort()
          session.controller.signal.addEventListener('abort', abort, {
            once: true,
          })
          try {
            source = await request.result
          } finally {
            session.controller.signal.removeEventListener('abort', abort)
          }
        } else {
          cancelUpcoming()
        }
        if (!source && current(session)) source = await resolve(track, session.controller.signal)
      }
      if (!source || !current(session)) return
      session.source = source
      const player = createAudioPlayer(
        {
          uri: session.source.file.uri,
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
          showSeekForward: true,
          showSeekBackward: true,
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
    if (active && active.id !== state.playbackId) {
      release()
      if (upcoming?.trackId !== state.queue[state.trackIndex]?.id) cancelUpcoming()
    }
    const track = state.queue[state.trackIndex]
    if (!track || (!state.playRequested && !active)) return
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
    )
      prepareUpcoming()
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
