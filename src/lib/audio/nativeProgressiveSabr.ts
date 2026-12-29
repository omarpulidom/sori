import { File } from 'expo-file-system'
import type { CatalogItem } from '@/api/Catalog/Catalog.Schemas'
import { CatalogService } from '@/api/Catalog/Catalog.Service'
import { diagnostic, diagnosticFailure } from '@/lib/diagnostics'
import { diagnosticCrash } from '@/lib/diagnostics/events'
import { getMusicRepository } from '@/lib/musicDb/database'
import {
  type AudioSegmentInfo,
  type AudioSupplySnapshot,
  audioCacheDirectory,
  configureNativeAudioRegistry,
  getRegisteredAudioFile,
  type NativeSabrSnapshot,
  nativeSabrAvailable,
  type RegisteredAudioFile,
  readSourceAlbum,
  registeredAudioFile,
  rememberSourceAlbum,
  requireNativeAudioRegistry,
} from './nativeAudioRegistry'
import type { ProgressiveSource } from './progressiveSabr'
import { createSabrPoll } from './sabrPoll'
import type { SabrMint, SourcePurpose } from './sourceResolution'

type Options = {
  catalogItem?: CatalogItem
  prefetch?: boolean
  onSegment?: () => Promise<void>
  report?: (line: string) => void
  onProgress?: (received: number, total?: number) => void
  verifyBytes?: boolean
  transport?: 'native' | 'javascript'
  purpose?: SourcePurpose
  audioAttemptId?: number
}

type Mint = SabrMint

type ResolvedSabr = Awaited<ReturnType<typeof CatalogService.resolveSabrDescriptor>>

// A concrete native protocol incompatibility can use the reference producer
// for the remainder of this process. Connection failures and attestation
// renewal stay on the native recovery path.
const referenceFallbacks = new Set<string>()

class NativeSabrError extends Error {
  constructor(readonly status: NativeSabrSnapshot) {
    super(`SABR nativo · ${status.errorCategory ?? status.state}`)
  }
}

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
  let stage = 'registry_open'
  let stageStartedAt = performance.now()
  const startedAt = stageStartedAt
  let lastJobId: string | undefined
  const attempt = {
    audioAttemptId: options.audioAttemptId,
    purpose: options.purpose ?? (options.prefetch ? 'prefetch' : publish ? 'playback' : 'download'),
  }
  function enterStage(next: string) {
    stage = next
    stageStartedAt = performance.now()
  }
  let transportKind: 'native' | 'javascript' | 'cache' = 'cache'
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
    get transport() {
      return transportKind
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
    applySupply(JSON.parse(raw) as AudioSupplySnapshot)
  }

  function applySupply(supply: AudioSupplySnapshot) {
    snapshot = supply
    if (publish && !ready && snapshot.uri && !disposed && !signal.aborted) {
      boundUri = snapshot.uri
      ready = true
      diagnostic('sabr', 'native_supply_ready', {
        ...attempt,
        transferId: snapshot.sessionId,
        sourceId: snapshot.sourceId,
        bufferedUntilMs: snapshot.bufferedUntilMs,
        elapsedMs: performance.now() - startedAt,
      })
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

  function rememberResolution(resolution: ResolvedSabr) {
    if (options.catalogItem && resolution.equivalentSongIds?.length) {
      const repository = getMusicRepository()
      const item = repository.getCatalogItem('song', trackId) ?? options.catalogItem
      repository.rememberCatalogItem({
        ...item,
        equivalentSongIds: resolution.equivalentSongIds,
      })
    }
  }

  async function nativeTransfer(sessionId: string, resolution: ResolvedSabr) {
    const start = registry.startSabrTransfer
    const read = registry.sabrTransferSnapshot
    const resume = registry.resumeSabrTransfer
    const release = registry.releaseSabrTransfer
    if (!start || !read || !resume || !release)
      throw new Error('Recompila el cliente para usar SABR nativo')
    transportKind = 'native'
    const mode = options.prefetch ? 'initialBuffer' : options.onSegment ? 'waitAfterBuffer' : 'full'
    const jobId = await start.call(registry, sessionId, JSON.stringify(resolution.descriptor), mode)
    lastJobId = jobId
    enterStage('native_transfer')
    let gateResumed = false
    const format = resolution.selectedFormat
    const expectedBytes =
      format.contentLength ||
      Math.round(((format.averageBitrate ?? format.bitrate) * format.approxDurationMs) / 8000)
    diagnostic('sabr', 'native_job_bound', {
      transferId: sessionId,
      jobId,
      ...attempt,
      trackId,
      providerId: resolution.descriptor.providerId,
      itag: resolution.descriptor.format.itag,
      ...resolution.timing,
    })
    const poll = createSabrPoll(signal, jobId)
    let subscription:
      | {
          remove(): void
        }
      | undefined
    try {
      // Subscribe before the first snapshot, which also covers a buffer already published.
      if (publish && !ready && registry.supportsSabrBufferReadyEvent?.()) {
        subscription = registry.addListener?.('onSabrBufferReady', (event) => {
          if (poll.notify(event)) {
            diagnostic('sabr', 'native_buffer_notified', {
              ...attempt,
              jobId,
              transferId: sessionId,
            })
          }
        })
      }
      while (true) {
        signal.throwIfAborted()
        const raw = await read.call(registry, jobId)
        signal.throwIfAborted()
        if (!raw) throw new Error('Transferencia nativa no disponible')
        const status = JSON.parse(raw) as NativeSabrSnapshot
        if (status.supply) {
          rememberSourceAlbum(status.supply.sourceId, resolution.recentAlbum)
          applySupply(status.supply)
          options.onProgress?.(status.supply.downloadedBytes, expectedBytes || undefined)
        }
        if (status.state === 'completed' || status.state === 'bufferReady') {
          options.report?.(
            status.state === 'completed'
              ? 'Transferencia SABR completada · Swift'
              : 'Buffer SABR completado · Swift',
          )
          return status.file ? registeredAudioFile(status.file) : undefined
        }
        if (status.state === 'failed' || status.state === 'cancelled')
          throw new NativeSabrError(status)
        if (status.state === 'waitingResume' && !gateResumed) {
          gateResumed = true
          // Let the diagnostic bind its player before waiting for audible progress.
          await Promise.resolve()
          await options.onSegment?.()
          signal.throwIfAborted()
          resume.call(registry, jobId)
        }
        if (ready && subscription) {
          subscription.remove()
          subscription = undefined
        }
        await poll.wait()
      }
    } finally {
      subscription?.remove()
      await release.call(registry, jobId).catch(() => undefined)
    }
  }

  async function referenceTransfer(
    sessionId: string,
    resolution: ResolvedSabr,
  ): Promise<RegisteredAudioFile | undefined> {
    transportKind = 'javascript'
    let abortStream: (() => void) | undefined
    let result: RegisteredAudioFile | undefined
    try {
      const { stream, audioStream, format, providerId, recentAlbum, diagnosticStreamId } =
        await CatalogService.openResolvedSabrAudio(
          resolution,
          signal,
          options.report ?? (() => undefined),
          true,
          snapshot?.resumeAtMs ?? positionMs,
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
      applySnapshot(
        await registry.bindAudioSupply(
          sessionId,
          JSON.stringify({
            providerId,
            itag: format.itag,
            version: String(format.lastModified),
            xtags: format.xtags,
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
          applySnapshot(await registry.finishAudioSupply(sessionId, endTimeMs, endSegment ?? null))
          result = await assemble(sessionId)
          options.report?.('Transferencia SABR completada · registro nativo')
        }
      }
      return result
    } catch (error) {
      abortStream?.()
      throw error
    } finally {
      if (abortStream) signal.removeEventListener('abort', abortStream)
    }
  }

  function resolveDescriptor(resolutionSignal: AbortSignal) {
    return options.purpose
      ? CatalogService.resolvePreparedSabrDescriptor(
          trackId,
          resolutionSignal,
          options.purpose,
          mintToken,
          options.catalogItem,
          options.report,
        )
      : CatalogService.resolveSabrDescriptor(
          trackId,
          resolutionSignal,
          options.report ?? (() => undefined),
          mintToken,
          options.catalogItem,
        )
  }

  async function produce(sessionId: string, initialDescriptor?: Promise<ResolvedSabr>) {
    const forceNative = options.transport === 'native'
    const wantsReference = options.verifyBytes || options.transport === 'javascript'
    if (forceNative && !nativeSabrAvailable) throw new Error('Recompila el cliente para probar N04')
    let useNative =
      nativeSabrAvailable && !wantsReference && (forceNative || !referenceFallbacks.has(trackId))
    let renewed = false
    let pendingDescriptor = initialDescriptor
    while (true) {
      signal.throwIfAborted()
      enterStage('descriptor')
      const parallel = !!pendingDescriptor
      const resolution = await (pendingDescriptor ?? resolveDescriptor(signal))
      diagnostic('sabr', 'descriptor_ready', {
        ...attempt,
        transferId: sessionId,
        providerId: resolution.descriptor.providerId,
        parallel,
        waitMs: performance.now() - stageStartedAt,
        elapsedMs: performance.now() - startedAt,
      })
      pendingDescriptor = undefined
      signal.throwIfAborted()
      rememberResolution(resolution)
      if (!useNative) {
        enterStage('reference_transfer')
        return referenceTransfer(sessionId, resolution)
      }
      enterStage('native_start')
      try {
        return await nativeTransfer(sessionId, resolution)
      } catch (error) {
        signal.throwIfAborted()
        if (!(error instanceof NativeSabrError)) throw error
        const { status } = error
        if (status.renewDescriptor && !renewed) {
          renewed = true
          diagnostic(
            'sabr',
            'native_descriptor_renewal',
            {
              transferId: sessionId,
              jobId: lastJobId,
              ...attempt,
              trackId,
              reason: status.errorCategory,
              errorCode: status.errorCode,
            },
            'warn',
          )
          CatalogService.resetPlaybackSession(trackId)
          continue
        }
        const incompatible =
          status.referenceFallback || (renewed && status.errorCategory === 'format_changed')
        if (incompatible && !forceNative) {
          referenceFallbacks.add(trackId)
          diagnostic(
            'sabr',
            'native_reference_fallback',
            {
              transferId: sessionId,
              jobId: lastJobId,
              ...attempt,
              trackId,
              reason: status.errorCategory,
            },
            'warn',
          )
          options.report?.('SABR · recuperación mediante el transporte de referencia')
          // The same registry session keeps all confirmed media; a fresh
          // request starts at the remaining gap on the selected format.
          useNative = false
          enterStage('reference_transfer')
          return referenceTransfer(sessionId, resolution)
        }
        throw error
      }
    }
  }

  async function transfer(): Promise<RegisteredAudioFile | undefined> {
    let result: RegisteredAudioFile | undefined
    let outcome = 'failed'
    const descriptorController =
      publish && options.purpose === 'playback' ? new AbortController() : undefined
    const cancelDescriptor = () => descriptorController?.abort()
    try {
      signal.throwIfAborted()
      const supply = registry.openAudioSupply(audioCacheDirectory.uri, trackId, positionMs, publish)
      // Resolve metadata in parallel with the listener probe. The registry still
      // confirms its cached coverage before a transfer can start.
      signal.addEventListener('abort', cancelDescriptor, {
        once: true,
      })
      const descriptor = descriptorController && resolveDescriptor(descriptorController.signal)
      // A failed descriptor is observed by produce after the registry opens.
      void descriptor?.catch(() => undefined)
      applySnapshot(await supply)
      diagnostic('sabr', 'registry_opened', {
        ...attempt,
        transferId: snapshot?.sessionId,
        parallel: !!descriptor,
        elapsedMs: performance.now() - startedAt,
      })
      signal.throwIfAborted()
      if (!snapshot) throw new Error('Sesión de audio no disponible')
      const sessionId = snapshot.sessionId
      if (snapshot.completeFile) {
        cancelDescriptor()
        enterStage('cached_file')
        result = registeredAudioFile(snapshot.completeFile)
      } else if (snapshot.rangeComplete) {
        cancelDescriptor()
        enterStage('assemble_cached_range')
        applySnapshot(await registry.finishAudioSupply(sessionId, 0, null))
        result = await assemble(sessionId)
      } else if (!ready || !options.prefetch) {
        diagnostic('sabr', 'native_supply_requested', {
          transferId: sessionId,
          ...attempt,
          trackId,
          positionMs,
          resumeAtMs: snapshot.resumeAtMs,
          sourceId: snapshot.sourceId,
          prefetch: !!options.prefetch,
        })
        result = await produce(sessionId, descriptor)
      }
      signal.throwIfAborted()
      enterStage('publish')
      if (result && !publish) {
        const release = result.retain?.()
        if (!release) throw new Error('Archivo de audio no disponible')
        result.release = release
      }
      if (publish && !ready) throw new Error('No se publicó una fuente de audio')
      outcome = result ? 'file_ready' : 'buffer_ready'
      return result
    } catch (error) {
      result?.release?.()
      result = undefined
      failure = error instanceof Error ? error : new Error(String(error))
      outcome = signal.aborted || disposed ? 'cancelled' : 'failed'
      if (!signal.aborted && !disposed) {
        const nativeStatus = error instanceof NativeSabrError ? error.status : undefined
        diagnosticFailure('sabr', 'native_supply_failed', error, {
          ...(error instanceof TypeError || error instanceof ReferenceError
            ? diagnosticCrash(error)
            : undefined),
          ...attempt,
          stage,
          stageMs: performance.now() - stageStartedAt,
          elapsedMs: performance.now() - startedAt,
          transport: transportKind,
          jobId: nativeStatus?.jobId ?? lastJobId,
          nativeState: nativeStatus?.state,
          nativeCategory: nativeStatus?.errorCategory,
          nativeCode: nativeStatus?.errorCode,
          nativeRequests: nativeStatus?.requests,
          nativeBytes: nativeStatus?.receivedBytes,
          transferId: snapshot?.sessionId,
          trackId,
          sourceId: snapshot?.sourceId,
          bufferedUntilMs: snapshot?.bufferedUntilMs,
          ready,
        })
        options.report?.(`Streaming · ${failure.message}`)
      }
      if (publish && !ready) rejectReady(failure)
      return undefined
    } finally {
      signal.removeEventListener('abort', cancelDescriptor)
      cancelDescriptor()
      diagnostic('sabr', 'native_supply_finished', {
        ...attempt,
        transferId: snapshot?.sessionId,
        sourceId: snapshot?.sourceId,
        jobId: lastJobId,
        stage,
        outcome,
        elapsedMs: performance.now() - startedAt,
        bufferedUntilMs: snapshot?.bufferedUntilMs,
        transport: transportKind,
      })
      externalSignal.removeEventListener('abort', abort)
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
  purpose?: SourcePurpose,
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
      purpose,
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
