import type { AudioPlayer } from 'expo-audio'
import { nativeAudioRegistry } from '@/lib/audio/nativeAudioRegistry'
import { openProgressiveSabrAudio, type ProgressiveSource } from '@/lib/audio/progressiveSabr'
import { configureProbeAudio } from './media'

async function waitFor(predicate: () => boolean, signal: AbortSignal, timeoutMs = 30000) {
  const deadline = Date.now() + timeoutMs
  while (!predicate()) {
    signal.throwIfAborted()
    if (Date.now() > deadline) throw new Error('Tiempo de espera del motor progresivo')
    await new Promise<void>((resolve) => setTimeout(resolve, 100))
  }
}

export async function verifyProgressiveSabr(
  player: AudioPlayer,
  trackId: string,
  signal: AbortSignal,
  mintToken: () => Promise<Uint8Array>,
  report: (line: string) => void,
  verifyBytes = false,
) {
  const started = Date.now()
  let source: ProgressiveSource | undefined
  const controller = new AbortController()
  const abort = () => controller.abort()
  signal.addEventListener('abort', abort, {
    once: true,
  })
  let allowTransfer!: () => void
  const gate = new Promise<void>((resolve) => {
    allowTransfer = resolve
  })
  try {
    await configureProbeAudio()
    source = await openProgressiveSabrAudio(trackId, 0, controller.signal, mintToken, {
      report,
      verifyBytes,
      // Hold later segments until the native engine audibly advances.
      onSegment: async () => {
        if (source) await gate
      },
    })
    report(`HLS listo · ${Date.now() - started} ms`)
    player.pause()
    player.replace({
      uri: source.uri,
    })
    player.play()
    await waitFor(
      () => player.currentStatus.playing && player.currentStatus.currentTime > 0.5,
      signal,
    )
    if (source.complete) throw new Error('El motor esperó a que terminara toda la transferencia')
    report(
      `Audio en curso · ${Date.now() - started} ms · buffer ${source.bufferedUntilMs} de ${source.durationMs} ms`,
    )
    allowTransfer()
    const completed = await source.completed
    if (!completed?.exists || !source.complete)
      throw source.error ?? new Error('Audio no completado')
    report(`Transferencia completa · ${Date.now() - started} ms`)
    const duration = source.durationMs / 1000
    player.pause()
    player.replace({
      uri: completed.uri,
    })
    await waitFor(() => player.currentStatus.isLoaded, signal)
    await player.seekTo(Math.max(0, duration - 2))
    await waitFor(() => player.currentStatus.currentTime > duration - 3, signal)
    report('Seek real sobre el archivo completo en caché')
  } finally {
    allowTransfer()
    controller.abort()
    signal.removeEventListener('abort', abort)
    player.pause()
    player.replace(null)
    source?.dispose()
  }
}

export async function verifyProgressiveSeek(
  player: AudioPlayer,
  trackId: string,
  signal: AbortSignal,
  mintToken: () => Promise<Uint8Array>,
  report: (line: string) => void,
  transport?: 'native' | 'javascript',
) {
  let source: ProgressiveSource | undefined
  let controller = new AbortController()
  const abort = () => controller.abort()
  signal.addEventListener('abort', abort)
  async function closeSource() {
    controller.abort()
    player.pause()
    player.replace(null)
    source?.dispose()
    await source?.completed
    source = undefined
    controller = new AbortController()
  }
  try {
    await configureProbeAudio()
    source = await openProgressiveSabrAudio(trackId, 0, controller.signal, mintToken, {
      prefetch: true,
      transport,
      report,
    })
    if (source.bufferedUntilMs >= 60000) throw new Error('Se esperaba una caché parcial')
    await closeSource()
    signal.throwIfAborted()
    source = await openProgressiveSabrAudio(trackId, 60000, controller.signal, mintToken, {
      prefetch: true,
      transport,
      report,
    })
    if (source.startMs < 45000 || source.bufferedUntilMs <= 60000)
      throw new Error('El salto SABR no obtuvo el intervalo solicitado')
    player.replace({
      uri: source.uri,
    })
    await waitFor(() => player.currentStatus.isLoaded, signal)
    await player.seekTo(Math.max(0, 60000 - source.startMs) / 1000, 0, 0)
    player.play()
    await waitFor(
      () => player.currentStatus.playing && player.currentStatus.currentTime > 0.5,
      signal,
    )
    const position = source.startMs + player.currentStatus.currentTime * 1000
    if (position < 59000 || position > 70000) throw new Error(`Posición inesperada: ${position}`)
    report(
      `Seek SABR directo · ${Math.round(position)} ms · buffer hasta ${source.bufferedUntilMs} ms`,
    )
    await closeSource()
    signal.throwIfAborted()
    source = await openProgressiveSabrAudio(
      trackId,
      0,
      controller.signal,
      async () => {
        throw new Error('La caché parcial solicitó otra acreditación')
      },
      {
        prefetch: true,
        transport,
        report,
      },
    )
    if (source.startMs > 150 || source.bufferedUntilMs < 8000)
      throw new Error('No se reutilizó el buffer inicial')
    report('Caché parcial · buffer inicial reutilizado')
  } finally {
    signal.removeEventListener('abort', abort)
    await closeSource()
  }
}

export async function verifyNativeRegistry(
  player: AudioPlayer,
  trackId: string,
  signal: AbortSignal,
  mintToken: () => Promise<Uint8Array>,
  report: (line: string) => void,
) {
  if (!nativeAudioRegistry) throw new Error('Recompila el cliente para probar N03')
  await verifyProgressiveSeek(player, trackId, signal, mintToken, report)
  report('N03 · intervalos separados y reutilización del buffer nativo')
  await verifyProgressiveSabr(player, trackId, signal, mintToken, report, true)
  report('N03 · reproducción, ensamblado y seek sobre el mismo audio')
}
