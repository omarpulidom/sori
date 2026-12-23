import { Directory, Paths } from 'expo-file-system'
import { AppState } from 'react-native'
import {
  getNativeQueueDiagnosticSnapshot,
  pauseNativeProjectionForDiagnostics,
} from '@/lib/audio/nativePlayback'
import { catalogTrack } from '@/lib/musicData'
import { getUpcomingQueueIndices, usePlayerStore } from '@/store/player'

function waitFor(
  predicate: (state: ReturnType<typeof usePlayerStore.getState>) => boolean,
  signal: AbortSignal,
  timeoutMs = 30000,
) {
  return new Promise<void>((resolve, reject) => {
    const finish = (error?: Error) => {
      clearTimeout(timeout)
      unsubscribe()
      signal.removeEventListener('abort', abort)
      if (error) reject(error)
      else resolve()
    }
    const abort = () => finish(new Error('Prueba cancelada'))
    const check = () => {
      if (predicate(usePlayerStore.getState())) finish()
    }
    const unsubscribe = usePlayerStore.subscribe(check)
    const timeout = setTimeout(
      () => finish(new Error('Tiempo de espera del reproductor')),
      timeoutMs,
    )
    signal.addEventListener('abort', abort, {
      once: true,
    })
    if (signal.aborted) abort()
    else check()
  })
}

export async function verifyPlayer(
  signal: AbortSignal,
  report: (message: string) => void,
  background = false,
  verifyLongPlayback = false,
) {
  const previous = usePlayerStore.getState()
  const track = catalogTrack({
    provider: 'youtube-music',
    kind: 'song',
    id: '2eZVbrO6Z1M',
    title: 'Monkeys Spinning Monkeys',
    subtitle: 'Kevin MacLeod',
    durationMs: 126663,
  })
  try {
    usePlayerStore.setState({
      repeatMode: 'off',
    })
    previous.playQueue([
      track,
      track,
      track,
    ])
    await waitFor((state) => state.isPlaying && state.positionMs > 500, signal, 150000)
    report('F03 · audio real y progreso')
    if (verifyLongPlayback) {
      const playbackId = usePlayerStore.getState().playbackId
      await waitFor(
        (state) => state.playbackId === playbackId && state.isPlaying && state.positionMs > 75000,
        signal,
        100000,
      )
      report('N01 · reproducción continua más allá de 1:10')
    }
    if (background) {
      report('F03 · esperando segundo plano')
      await waitFor(
        (current) => AppState.currentState === 'background' && current.isPlaying,
        signal,
        45000,
      )
      const position = usePlayerStore.getState().positionMs
      await waitFor((current) => current.isPlaying && current.positionMs > position + 3000, signal)
      report('F03 · progreso real en segundo plano')
    }
    usePlayerStore.getState().togglePlaying()
    await waitFor((state) => !state.isPlaying && !state.playRequested, signal)
    const paused = usePlayerStore.getState().positionMs
    await new Promise<void>((resolve) => setTimeout(resolve, 800))
    if (Math.abs(usePlayerStore.getState().positionMs - paused) > 100)
      throw new Error('El progreso no se detuvo')
    usePlayerStore.getState().seek(track.id, 30000)
    usePlayerStore.getState().togglePlaying()
    await waitFor(
      (state) => state.isPlaying && state.positionMs > 30000 && state.positionMs < 33000,
      signal,
    )
    report('F03 · pausa, seek y reanudación')
    const state = usePlayerStore.getState()
    state.toggleShuffle()
    state.playNext([
      track,
    ])
    if (getUpcomingQueueIndices(usePlayerStore.getState()).length !== 3)
      throw new Error('Cola incorrecta')
    state.moveUpcomingTrack(0, 2)
    state.toggleShuffle()
    state.next()
    state.previous()
    await waitFor((current) => current.isPlaying && current.trackIndex === 0, signal)
    report('F03 · shuffle, inserción, reordenamiento, anterior y siguiente')
    const before = usePlayerStore.getState()
    before.seek(track.id, before.durationMs - 1000)
    await waitFor((current) => current.trackIndex === 1 && current.isPlaying, signal)
    report('F03 · avance por finalización real')
    usePlayerStore.setState({
      repeatMode: 'one',
    })
    const repeating = usePlayerStore.getState()
    repeating.seek(track.id, repeating.durationMs - 1000)
    await waitFor(
      (current) =>
        current.playbackId > repeating.playbackId && current.isPlaying && current.trackIndex === 1,
      signal,
    )
    report('F03 · repetición real')
    usePlayerStore.getState().togglePlaying()
    await waitFor((current) => !current.isPlaying && !current.playRequested, signal)
    const saved = usePlayerStore.getState()
    await usePlayerStore.persist.rehydrate()
    const restored = usePlayerStore.getState()
    if (
      restored.trackIndex !== saved.trackIndex ||
      restored.queue.length !== saved.queue.length ||
      restored.positionMs !== saved.positionMs ||
      restored.repeatMode !== saved.repeatMode ||
      restored.playRequested
    )
      throw new Error('Snapshot no restaurado')
    report('F03 · sesión restaurada en pausa')
    const shortTrack = catalogTrack({
      provider: 'youtube-music',
      kind: 'song',
      id: 'YCQFQk0CER8',
      title: 'Doh De Oh',
      subtitle: 'Kevin MacLeod',
      durationMs: 29687,
    })
    usePlayerStore.setState({
      repeatMode: 'off',
    })
    usePlayerStore.getState().playQueue([
      shortTrack,
      track,
    ])
    await waitFor(
      (current) =>
        current.isPlaying &&
        current.queue[current.trackIndex]?.id === shortTrack.id &&
        current.positionMs > 500,
      signal,
      150000,
    )
    report('F03 · segunda fuente de YouTube Music')
    const short = usePlayerStore.getState()
    short.seek(shortTrack.id, short.durationMs - 1000)
    await waitFor(
      (current) => current.isPlaying && current.queue[current.trackIndex]?.id === track.id,
      signal,
      150000,
    )
    report('F03 · cambio automático entre fuentes distintas')
    const directory = new Directory(Paths.cache, 'sori-playback')
    const beforeReturn = directory
      .list()
      .map((file) => file.name)
      .filter((name) => name.endsWith('.m4a'))
      .sort()
      .join(',')
    usePlayerStore.getState().previous()
    await waitFor(
      (current) => current.isPlaying && current.queue[current.trackIndex]?.id === shortTrack.id,
      signal,
    )
    const afterReturn = directory
      .list()
      .map((file) => file.name)
      .filter((name) => name.endsWith('.m4a'))
      .sort()
      .join(',')
    if (beforeReturn !== afterReturn) throw new Error('La pista anterior se volvió a descargar')
    report('Caché · pista anterior reutilizada sin descargar')
  } finally {
    usePlayerStore.setState({
      ...previous,
      playbackId: usePlayerStore.getState().playbackId + 1,
      isPlaying: false,
      playRequested: previous.playRequested,
    })
  }
}

export async function verifyNativeQueue(signal: AbortSignal, report: (message: string) => void) {
  const previous = usePlayerStore.getState()
  const sample = catalogTrack({
    provider: 'youtube-music',
    kind: 'song',
    id: 'YCQFQk0CER8',
    title: 'Doh De Oh',
    subtitle: 'Kevin MacLeod',
    durationMs: 29687,
  })
  try {
    usePlayerStore.setState({
      repeatMode: 'off',
    })
    previous.playQueue(
      Array.from(
        {
          length: 5,
        },
        () => sample,
      ),
    )
    await waitFor((state) => state.isPlaying, signal, 150000)
    const deadline = Date.now() + 150000
    while (true) {
      signal.throwIfAborted()
      const native = getNativeQueueDiagnosticSnapshot()
      if (native?.preparedCount === 5 && native.sourceKind !== 'hls') break
      if (Date.now() > deadline) throw new Error('No se prepararon las cinco ocurrencias nativas')
      await new Promise<void>((resolve) => setTimeout(resolve, 250))
    }
    if (usePlayerStore.getState().trackIndex !== 0) {
      usePlayerStore.getState().playQueueTrack(0)
      await waitFor((state) => state.trackIndex === 0 && state.isPlaying, signal)
    }
    report('N02 · cinco ocurrencias preparadas en AVQueuePlayer')
    const initial = usePlayerStore.getState()
    if (new Set(initial.queueOccurrenceIds).size !== 5)
      throw new Error('Identidades de cola repetidas')
    initial.seek(sample.id, Math.max(0, initial.durationMs - 2000), initial.playbackId)
    await waitFor((state) => state.positionMs >= initial.durationMs - 2500, signal)
    pauseNativeProjectionForDiagnostics(135000)
    report('N02 · proyección JavaScript detenida durante 135 segundos. Puedes bloquear el iPhone.')
    await waitFor(
      (state) =>
        state.trackIndex === 4 &&
        state.playbackId > initial.playbackId &&
        (!state.playRequested || state.positionMs > 1000),
      signal,
      200000,
    )
    report('N02 · avance nativo de cinco ocurrencias y reconciliación del snapshot')
  } finally {
    pauseNativeProjectionForDiagnostics(0)
    usePlayerStore.setState({
      ...previous,
      playbackId: usePlayerStore.getState().playbackId + 1,
      isPlaying: false,
      playRequested: previous.playRequested,
    })
  }
}
