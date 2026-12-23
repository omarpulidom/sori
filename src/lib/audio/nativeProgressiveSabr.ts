import { File } from 'expo-file-system'
import type { CatalogItem } from '@/api/Catalog/Catalog.Schemas'
import { CatalogService } from '@/api/Catalog/Catalog.Service'
import { diagnostic, diagnosticFailure } from '@/lib/diagnostics'
import { getMusicRepository } from '@/lib/musicDb/database'
import {
  type AudioSegmentInfo,
  type AudioSupplySnapshot,
  audioCacheDirectory,
  configureNativeAudioRegistry,
  getRegisteredAudioFile,
  type RegisteredAudioFile,
  readSourceAlbum,
  registeredAudioFile,
  rememberSourceAlbum,
  requireNativeAudioRegistry,
} from './nativeAudioRegistry'
import type { ProgressiveSource } from './progressiveSabr'

type Options = {
  catalogItem?: CatalogItem
  prefetch?: boolean
  onSegment?: () => Promise<void>
  report?: (line: string) => void
  onProgress?: (received: number, total?: number) => void
  verifyBytes?: boolean
}

type Mint = (providerId: string) => Promise<Uint8Array>

function createProducer(
  trackId: string,
  positionMs: number,
  externalSignal: AbortSignal,
  mintToken: Mint,
  options: Options,
  publish: boolean,
) {
  const registry = requireNativeAudioRegistry()
  configureNativeAudioRegistry()
  const controller = new AbortController()
  const signal = controller.signal
  const abort = () => controller.abort()
  externalSignal.addEventListener('abort', abort, {
    once: true,
  })
  if (externalSignal.aborted) abort()

  let snapshot: AudioSupplySnapshot | undefined
  let ready = false
  let disposed = false
  let failure: Error | undefined
  let boundUri = ''
  let resolveReady!: (source: ProgressiveSource) => void
  let rejectReady!: (error: unknown) => void
  let resolveCompleted!: (file: File | undefined) => void
  const readiness = publish
    ? new Promise<ProgressiveSource>((resolve, reject) => {
        resolveReady = resolve
        rejectReady = reject
      })
    : undefined
  const completed = new Promise<File | undefined>((resolve) => {
    resolveCompleted = resolve
  })
  const source: ProgressiveSource = {
    get sessionId() {
      return snapshot?.sessionId
    },
    get uri() {
      return boundUri
    },
    get providerId() {
      return snapshot?.providerId ?? trackId
    },
    get recentAlbum() {
      return readSourceAlbum(snapshot?.sourceId)
    },
    get durationMs() {
      return snapshot?.durationMs ?? 0
    },
    get startMs() {
      return snapshot?.startMs ?? positionMs
    },
    get bufferedUntilMs() {
      return snapshot?.bufferedUntilMs ?? positionMs
    },
    get publishedUntilMs() {
      return snapshot?.publishedUntilMs ?? positionMs
    },
    get sourceId() {
      return snapshot?.sourceId
    },
    get manifestId() {
      return snapshot?.manifestId
    },
    get complete() {
      return snapshot?.complete ?? false
    },
    get error() {
      return failure
    },
    activate() {
      diagnostic('sabr', 'transfer_activated', {
        transferId: snapshot?.sessionId,
        trackId,
        sourceId: snapshot?.sourceId,
      })
    },
    dispose() {
      if (disposed) return
      disposed = true
      abort()
      if (snapshot) registry.closeAudioConsumer(snapshot.sessionId)
    },
    completed,
  }

  function applySnapshot(raw: string) {
    snapshot = JSON.parse(raw) as AudioSupplySnapshot
    if (publish && !ready && snapshot.uri && !disposed && !signal.aborted) {
      boundUri = snapshot.uri
      ready = true
      options.report?.(`Buffer nativo · ${Math.round(snapshot.bufferedUntilMs - positionMs)} ms`)
      resolveReady(source)
    }
  }

  async function commit(
    sessionId: string,
    bytes: Uint8Array,
    metadata?: AudioSegmentInfo,
    endTimeMs = 0,
    endSegment?: number,
  ) {
    const uri = await registry.allocateAudioStage(sessionId)
    const stage = new File(uri)
    try {
      signal.throwIfAborted()
      stage.create()
      await stage.write(bytes)
      signal.throwIfAborted()
      const result = metadata
        ? await registry.commitAudioSegment(
            sessionId,
            uri,
            bytes.byteLength,
            JSON.stringify(metadata),
            endTimeMs,
            endSegment ?? null,
          )
        : await registry.commitAudioInitialization(sessionId, uri, bytes.byteLength)
      applySnapshot(result)
      if (__DEV__ && options.verifyBytes && !metadata && snapshot?.sourceId) {
        const { verifyNativeInitialization } = await import(
          '@/dev/diagnostics/nativeAudioReference'
        )
        await verifyNativeInitialization(snapshot.sourceId, bytes)
        options.report?.('N03 · normalización MP4 idéntica a JavaScript')
      }
      signal.throwIfAborted()
    } finally {
      // The native commit adopts or removes the staging file. Cancellation before
      // commit also goes through the registry so the file never enters its index.
      await registry.discardAudioStage(sessionId, uri).catch(() => undefined)
    }
  }

  async function assemble(sessionId: string) {
    const complete = await registry.assembleAudioSupply(sessionId)
    applySnapshot(await registry.audioSupplySnapshot(sessionId))
    const result = complete ? registeredAudioFile(JSON.parse(complete)) : undefined
    if (__DEV__ && options.verifyBytes && result && snapshot) {
      const { verifyNativeAssembly } = await import('@/dev/diagnostics/nativeAudioReference')
      await verifyNativeAssembly(snapshot, result.file)
      options.report?.('N03 · M4A nativo idéntico al ensamblado JavaScript')
    }
    return result
  }

  async function transfer(): Promise<RegisteredAudioFile | undefined> {
    let abortStream: (() => void) | undefined
    let result: RegisteredAudioFile | undefined
    try {
      signal.throwIfAborted()
      applySnapshot(
        await registry.openAudioSupply(audioCacheDirectory.uri, trackId, positionMs, publish),
      )
      signal.throwIfAborted()
      if (!snapshot) throw new Error('Sesión de audio no disponible')
      const sessionId = snapshot.sessionId
      if (snapshot.completeFile) {
        result = registeredAudioFile(snapshot.completeFile)
      } else if (snapshot.rangeComplete) {
        applySnapshot(await registry.finishAudioSupply(sessionId, 0, null))
        result = await assemble(sessionId)
      } else if (!ready || !options.prefetch) {
        diagnostic('sabr', 'native_supply_requested', {
          transferId: sessionId,
          trackId,
          positionMs,
          resumeAtMs: snapshot.resumeAtMs,
          sourceId: snapshot.sourceId,
          prefetch: !!options.prefetch,
        })
        const {
          stream,
          audioStream,
          format,
          providerId,
          recentAlbum,
          equivalentSongIds,
          diagnosticStreamId,
        } = await CatalogService.openSabrAudio(
          trackId,
          signal,
          options.report ?? (() => undefined),
          true,
          mintToken,
          snapshot.resumeAtMs,
          options.catalogItem,
        )
        abortStream = () => {
          void stream.abort().catch(() => undefined)
        }
        signal.addEventListener('abort', abortStream, {
          once: true,
        })
        const metadata: AudioSegmentInfo[] = []
        const seen = new Set<number>()
        let endTimeMs = 0
        let endSegment: number | undefined
        stream.on('trackStateUpdate', ({ audio }) => {
          if (audio.endTimeMs > 0) endTimeMs = audio.endTimeMs
          if (audio.endSegmentNum !== undefined) endSegment = audio.endSegmentNum
          for (const [number, segment] of audio.trackedSegments) {
            if (segment.mediaHeader.isInitializationSegment || seen.has(number)) continue
            seen.add(number)
            metadata.push({
              number,
              startMs: segment.startTimeMs,
              endMs: segment.endTimeMs,
              durationMs: segment.durationMs,
            })
          }
        })
        signal.throwIfAborted()
        if (options.catalogItem && equivalentSongIds?.length) {
          const repository = getMusicRepository()
          const item = repository.getCatalogItem('song', trackId) ?? options.catalogItem
          repository.rememberCatalogItem({
            ...item,
            equivalentSongIds,
          })
        }
        applySnapshot(
          await registry.bindAudioSupply(
            sessionId,
            JSON.stringify({
              providerId,
              itag: format.itag,
              version: String(format.lastModified),
            }),
            format.approxDurationMs,
            Math.max(6, Math.ceil(format.targetDurationSec ?? 5)),
          ),
        )
        rememberSourceAlbum(snapshot?.sourceId, recentAlbum)
        diagnostic('sabr', 'native_format_selected', {
          transferId: sessionId,
          trackId,
          providerId,
          sourceId: snapshot?.sourceId,
          diagnosticStreamId,
          itag: format.itag,
          durationMs: snapshot?.durationMs,
        })
        if (snapshot?.completeFile) {
          abortStream()
          result = registeredAudioFile(snapshot.completeFile)
        } else if (snapshot?.rangeComplete) {
          abortStream()
          applySnapshot(await registry.finishAudioSupply(sessionId, 0, null))
          result = await assemble(sessionId)
        } else if (ready && options.prefetch) {
          abortStream()
        } else {
          const expectedBytes =
            format.contentLength ||
            Math.round(((format.averageBitrate ?? format.bitrate) * format.approxDurationMs) / 8000)
          const reader = audioStream.getReader()
          let initial = true
          let stoppedAfterBuffer = false
          try {
            while (true) {
              signal.throwIfAborted()
              const { value, done } = await reader.read()
              if (done) break
              const bytes = new Uint8Array(value.buffer, value.byteOffset, value.byteLength)
              if (initial) {
                initial = false
                await commit(sessionId, bytes)
                continue
              }
              const segment = metadata.shift()
              if (!segment) throw new Error('Segmento SABR sin información de tiempo')
              await commit(sessionId, bytes, segment, endTimeMs, endSegment)
              options.onProgress?.(snapshot?.downloadedBytes ?? 0, expectedBytes || undefined)
              if (ready && options.prefetch) {
                stoppedAfterBuffer = true
                abortStream()
                break
              }
              await options.onSegment?.()
            }
          } finally {
            reader.releaseLock()
          }
          signal.throwIfAborted()
          if (!stoppedAfterBuffer) {
            if (stream.isAborted || stream.isErrored)
              throw new Error('Transferencia de audio incompleta')
            applySnapshot(
              await registry.finishAudioSupply(sessionId, endTimeMs, endSegment ?? null),
            )
            result = await assemble(sessionId)
            options.report?.('Transferencia SABR completada · registro nativo')
          }
        }
      }
      signal.throwIfAborted()
      if (result && !publish) {
        const release = result.retain?.()
        if (!release) throw new Error('Archivo de audio no disponible')
        result.release = release
      }
      if (publish && !ready) throw new Error('No se publicó una fuente de audio')
      return result
    } catch (error) {
      result?.release?.()
      result = undefined
      failure = error instanceof Error ? error : new Error(String(error))
      if (!signal.aborted && !disposed) {
        diagnosticFailure('sabr', 'native_supply_failed', error, {
          transferId: snapshot?.sessionId,
          trackId,
          sourceId: snapshot?.sourceId,
          bufferedUntilMs: snapshot?.bufferedUntilMs,
          ready,
        })
        options.report?.(`Streaming · ${failure.message}`)
      }
      if (publish && !ready) rejectReady(failure)
      abortStream?.()
      return undefined
    } finally {
      externalSignal.removeEventListener('abort', abort)
      if (abortStream) signal.removeEventListener('abort', abortStream)
      if (snapshot) {
        if (!ready || disposed) registry.closeAudioConsumer(snapshot.sessionId)
        await registry.closeAudioTransfer(snapshot.sessionId).catch(() => undefined)
      }
      resolveCompleted(result?.file)
    }
  }

  const outcome = transfer()
  return {
    readiness,
    outcome,
    getFailure: () => failure,
  }
}

export function openNativeProgressiveAudio(
  trackId: string,
  positionMs: number,
  signal: AbortSignal,
  mintToken: Mint,
  options: Options,
) {
  const producer = createProducer(trackId, positionMs, signal, mintToken, options, true)
  if (!producer.readiness) throw new Error('Sesión de audio no disponible')
  return producer.readiness
}

export async function resolveNativeAudioFile(
  trackId: string,
  signal: AbortSignal,
  mintToken: Mint,
  catalogItem?: CatalogItem,
  onProgress?: Options['onProgress'],
) {
  const cached = getRegisteredAudioFile(trackId)
  if (cached) {
    signal.throwIfAborted()
    const release = cached.retain?.()
    if (release)
      return {
        ...cached,
        release,
      }
  }
  const producer = createProducer(
    trackId,
    0,
    signal,
    mintToken,
    {
      catalogItem,
      onProgress,
    },
    false,
  )
  const result = await producer.outcome
  if (!result) throw producer.getFailure() ?? new Error('Audio incompleto')
  if (signal.aborted) {
    result.release?.()
    signal.throwIfAborted()
  }
  return result
}
