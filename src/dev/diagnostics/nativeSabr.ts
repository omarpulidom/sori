import type { AudioPlayer } from 'expo-audio'
import {
  nativeAudioRegistry,
  nativeSabrAvailable,
  readAudioSupply,
} from '@/lib/audio/nativeAudioRegistry'
import { openProgressiveSabrAudio, type ProgressiveSource } from '@/lib/audio/progressiveSabr'
import { configureProbeAudio } from './media'
import { verifyProgressiveSeek } from './progressive'

async function waitFor(predicate: () => boolean, signal: AbortSignal, timeoutMs = 30000) {
  const deadline = Date.now() + timeoutMs
  while (!predicate()) {
    signal.throwIfAborted()
    if (Date.now() >= deadline) throw new Error('Tiempo de espera del motor SABR')
    await new Promise<void>((resolve) => setTimeout(resolve, 100))
  }
}

export async function verifyNativeSabr(
  player: AudioPlayer,
  shortId: string,
  longId: string,
  signal: AbortSignal,
  mint: (providerId: string) => Promise<Uint8Array>,
  report: (line: string) => void,
) {
  const registry = nativeAudioRegistry
  if (!nativeSabrAvailable || !registry?.invalidateAudioTrack)
    throw new Error('Recompila el cliente para probar N04')

  async function measure(trackId: string, transport: 'native' | 'javascript') {
    const controller = new AbortController()
    const abort = () => controller.abort()
    signal.addEventListener('abort', abort, {
      once: true,
    })
    if (signal.aborted) abort()
    let source: ProgressiveSource | undefined
    let releaseGate = () => {}
    const gate = new Promise<void>((resolve) => {
      releaseGate = resolve
    })
    const started = Date.now()
    try {
      source = await openProgressiveSabrAudio(trackId, 0, controller.signal, mint, {
        transport,
        report,
        onSegment: async () => {
          if (source) await gate
        },
      })
      player.pause()
      player.replace({
        uri: source.uri,
      })
      player.play()
      await waitFor(
        () => player.currentStatus.playing && player.currentStatus.currentTime > 0.5,
        signal,
      )
      report(
        `N04 · ${transport === 'native' ? 'Swift' : 'JavaScript'} · audio desde buffer en ${Date.now() - started} ms`,
      )
      releaseGate()
      const file = await source.completed
      if (
        source.transport !== transport ||
        !file?.exists ||
        !file.md5 ||
        !source.complete ||
        !source.sessionId
      )
        throw source.error ?? new Error('La transferencia no usó el transporte solicitado')
      const supply = await readAudioSupply(source.sessionId)
      const format = supply?.format
      if (!format) throw new Error('No se identificó el formato real de la fuente')
      const durationMs = source.durationMs
      player.pause()
      player.replace({
        uri: file.uri,
      })
      await waitFor(() => player.currentStatus.isLoaded, signal)
      const nativeDurationMs = player.currentStatus.duration * 1000
      if (Math.abs(nativeDurationMs - durationMs) > 2000)
        throw new Error('Duración de archivo incorrecta')
      const target = Math.max(0, durationMs / 1000 - 2)
      await player.seekTo(target, 0, 0)
      await waitFor(() => Math.abs(player.currentStatus.currentTime - target) <= 1, signal)
      report(
        `N04 · ${transport === 'native' ? 'Swift' : 'JavaScript'} · archivo verificado, ${file.size} bytes, ${Math.round(nativeDurationMs)} ms`,
      )
      return {
        format,
        durationMs,
        size: file.size,
        checksum: file.md5,
      }
    } finally {
      releaseGate()
      controller.abort()
      signal.removeEventListener('abort', abort)
      player.pause()
      player.replace(null)
      source?.dispose()
      await source?.completed
    }
  }

  await configureProbeAudio()
  for (const trackId of [
    shortId,
    longId,
  ]) {
    registry.invalidateAudioTrack(trackId)
    if (trackId === longId) {
      await verifyProgressiveSeek(player, trackId, signal, () => mint(trackId), report, 'native')
      report('N04 · seek SABR nativo, cancelación y reutilización de intervalos')
    }
    const native = await measure(trackId, 'native')
    registry.invalidateAudioTrack(trackId)
    const reference = await measure(trackId, 'javascript')
    if (
      native.format.providerId !== reference.format.providerId ||
      native.format.itag !== reference.format.itag ||
      native.format.version !== reference.format.version ||
      native.format.xtags !== reference.format.xtags
    )
      throw new Error('El proveedor cambió la variante entre las dos transferencias')
    if (
      native.size !== reference.size ||
      native.checksum !== reference.checksum ||
      Math.abs(native.durationMs - reference.durationMs) > 150
    )
      throw new Error('La transferencia Swift difiere de la referencia JavaScript')
    report('N04 · misma variante, mismos bytes y duración equivalente')
  }
}
