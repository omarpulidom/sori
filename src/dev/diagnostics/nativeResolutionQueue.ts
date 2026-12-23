import { AppState } from 'react-native'
import { CatalogService } from '@/api/Catalog/Catalog.Service'
import { getNativeQueueDiagnosticSnapshot } from '@/lib/audio/nativePlayback'
import { diagnostic } from '@/lib/diagnostics'
import { catalogTrack } from '@/lib/musicData'
import { usePlayerStore } from '@/store/player'
import { getDownloadedRecord } from '@/store/trackDownloads'

export async function verifyResolutionQueue(
  signal: AbortSignal,
  report: (message: string) => void,
) {
  const previous = usePlayerStore.getState()
  const remote = previous.queue.filter(
    (track) => track.id.startsWith('youtube-music:') && !getDownloadedRecord(track.id),
  )
  const distinct = new Map(
    remote.map((track) => [
      track.id,
      track,
    ]),
  )
  // Prefer the user's real queue of remote tracks; otherwise prepare a musical
  // catalogue sample with distinct sources.
  if (distinct.size < 10) {
    for (const query of [
      'Kevin MacLeod',
      'instrumental acoustic guitar',
    ]) {
      const items = await CatalogService.search(query, 'song', signal)
      for (const item of items) {
        if (item.kind !== 'song' || !item.durationMs || item.durationMs < 180_000) continue
        const track = catalogTrack(item)
        if (!getDownloadedRecord(track.id)) distinct.set(track.id, track)
      }
      if (distinct.size >= 10) break
    }
  }
  const tracks = [
    ...distinct.values(),
  ].slice(0, 10)
  if (tracks.length < 10)
    throw new Error('Prepara una cola con diez canciones remotas distintas y repite N06')
  const totalMs = tracks.reduce((sum, track) => sum + track.durationMs, 0)
  const observationMs = Math.max(30 * 60_000, totalMs + 60_000)
  const startedAt = Date.now()
  let lastIndex = -1
  let wasBackground = false
  const subscription = AppState.addEventListener('change', (state) => {
    if (state === 'background') wasBackground = true
    diagnostic('queue', 'n06_probe_app_state', {
      appState: state,
    })
  })
  try {
    usePlayerStore.setState({
      repeatMode: 'off',
      shuffleOrder: null,
    })
    usePlayerStore.getState().playQueue(tracks)
    report(`N06 · diez fuentes distintas · ${Math.round(totalMs / 60_000)} minutos`)
    let instructed = false
    while (Date.now() - startedAt < observationMs) {
      signal.throwIfAborted()
      const state = usePlayerStore.getState()
      const native = getNativeQueueDiagnosticSnapshot()
      if (state.trackIndex !== lastIndex) {
        lastIndex = state.trackIndex
        report(`N06 · pista ${lastIndex + 1}/10 · fuentes preparadas ${native?.preparedCount ?? 0}`)
      }
      if (state.isPlaying && !instructed && native && native.preparedCount >= 3) {
        instructed = true
        report(
          'N06 · bloquea el iPhone y deja avanzar la cola; exporta la observabilidad al volver.',
        )
      }
      if (
        state.trackIndex === tracks.length - 1 &&
        !state.playRequested &&
        state.positionMs >= state.durationMs - 1500
      ) {
        report(
          wasBackground
            ? 'N06 · final de cola observado tras segundo plano'
            : 'N06 · final de cola observado en primer plano',
        )
        return
      }
      if (
        !state.playRequested &&
        state.trackIndex < tracks.length - 1 &&
        Date.now() - startedAt > 150_000
      )
        throw new Error('La cola dejó de solicitar reproducción antes del final')
      await new Promise<void>((resolve) => setTimeout(resolve, 1000))
    }
    report(
      'N06 · intervalo de observación finalizado; revisar las transiciones y reposición en el diario nativo',
    )
  } finally {
    subscription.remove()
    usePlayerStore.setState({
      ...previous,
      playbackId: usePlayerStore.getState().playbackId + 1,
      isPlaying: false,
      playRequested: previous.playRequested,
    })
  }
}
