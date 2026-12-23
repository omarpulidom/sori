import { requireOptionalNativeModule } from 'expo'
import { Directory, File, FileMode, Paths } from 'expo-file-system'
import type { CatalogItem } from '@/api/Catalog/Catalog.Schemas'
import { CatalogService } from '@/api/Catalog/Catalog.Service'
import { diagnostic, diagnosticFailure } from '@/lib/diagnostics'
import { getMusicRepository } from '@/lib/musicDb/database'
import { hasInitialHlsBuffer } from './hlsBuffer'
import { normalizeSabrMp4Duration } from './mp4'
import { initializePlaybackCache } from './sabrAudio'

type StreamingModule = {
  start: (root: string) => Promise<string>
  reset?: () => Promise<void>
  publishPlaylist: (path: string, text: string) => Promise<void>
}

const server = requireOptionalNativeModule<StreamingModule>('SoriStreaming')
export const supportsProgressiveAudio = server !== null

const directory = new Directory(Paths.cache, 'sori-playback')
let serverAddress: Promise<string> | undefined
let serverReset: Promise<void> | undefined

export function resetProgressiveTransport() {
  serverAddress = undefined
  diagnostic('hls', 'transport_reset')
  if (!serverReset && server?.reset) {
    const operation = server
      .reset()
      .catch(() => undefined)
      .finally(() => {
        if (serverReset === operation) serverReset = undefined
      })
    serverReset = operation
  }
  return serverReset
}
let sequence = 0
const continuityToleranceMs = 150

type Segment = {
  number: number
  startTimeMs: number
  endTimeMs: number
  durationMs: number
  file: File
}

type TrackCache = {
  providerId: string
  recentAlbum?: CatalogItem
  directory: Directory
  formatKey: string
  durationMs: number
  targetDuration: number
  endSegmentNum?: number
  users: number
  init?: File
  segments: Map<number, Segment>
  completeFile?: File
  assembling?: Promise<File | undefined>
}

type SegmentMetadata = Omit<Segment, 'file'>

const caches = new Map<string, TrackCache>()

export type ProgressiveSource = {
  uri: string
  readonly providerId: string
  readonly recentAlbum?: CatalogItem
  readonly durationMs: number
  readonly startMs: number
  readonly bufferedUntilMs: number
  readonly publishedUntilMs: number
  readonly sourceId: string | undefined
  readonly manifestId: string | undefined
  readonly complete: boolean
  readonly error: Error | undefined
  activate: () => void
  dispose: () => void
  completed: Promise<File | undefined>
}

function nextName(prefix: string) {
  return `${prefix}-${Date.now()}-${++sequence}`
}

function contiguousRange(cache: TrackCache, positionMs: number) {
  const ordered = [
    ...cache.segments.values(),
  ]
    .filter((segment) => segment.file.exists)
    .sort((a, b) => a.number - b.number)
  const index = ordered.findIndex(
    (segment) =>
      positionMs >= segment.startTimeMs - continuityToleranceMs && positionMs < segment.endTimeMs,
  )
  if (index < 0) return []
  let first = index
  let last = index
  const adjacent = (a: Segment, b: Segment) =>
    b.number === a.number + 1 && Math.abs(b.startTimeMs - a.endTimeMs) <= continuityToleranceMs
  while (first > 0 && adjacent(ordered[first - 1], ordered[first])) first--
  while (last + 1 < ordered.length && adjacent(ordered[last], ordered[last + 1])) last++
  return ordered.slice(first, last + 1)
}

function reachesEnd(cache: TrackCache, range: Segment[]) {
  const last = range.at(-1)
  return !!last && cache.endSegmentNum !== undefined && last.number === cache.endSegmentNum
}

export function getCompleteProgressiveAudio(trackId: string) {
  const cache = caches.get(trackId)
  if (!cache?.completeFile?.exists) return undefined
  return {
    file: cache.completeFile,
    durationMs: cache.durationMs,
    providerId: cache.providerId,
    recentAlbum: cache.recentAlbum,
  }
}

function releaseSegments(cache: TrackCache) {
  if (
    cache.users === 0 &&
    cache.completeFile?.exists &&
    !cache.assembling &&
    cache.directory.exists
  ) {
    cache.directory.delete()
    cache.segments.clear()
  }
}

async function assembleCompleteFile(cache: TrackCache) {
  if (cache.completeFile?.exists) return cache.completeFile
  if (cache.assembling) return cache.assembling
  const range = contiguousRange(cache, 0)
  if (!cache.init?.exists || !reachesEnd(cache, range)) return undefined
  const init = cache.init
  const file = new File(directory, `${nextName('audio')}.m4a`)
  cache.assembling = (async () => {
    file.create()
    const handle = file.open(FileMode.WriteOnly)
    try {
      await handle.writeBytes(await init.bytes())
      for (const segment of range) await handle.writeBytes(await segment.file.bytes())
      cache.completeFile = file
      return file
    } catch (error) {
      if (file.exists) file.delete()
      throw error
    } finally {
      handle.close()
    }
  })().finally(() => {
    cache.assembling = undefined
    releaseSegments(cache)
  })
  return cache.assembling
}

function playlistText(cache: TrackCache, range: Segment[], ended: boolean) {
  return [
    '#EXTM3U',
    '#EXT-X-VERSION:7',
    `#EXT-X-TARGETDURATION:${cache.targetDuration}`,
    `#EXT-X-MEDIA-SEQUENCE:${range[0]?.number ?? 0}`,
    '#EXT-X-PLAYLIST-TYPE:EVENT',
    '#EXT-X-START:TIME-OFFSET=0.0,PRECISE=YES',
    '#EXT-X-MAP:URI="init.mp4"',
    ...range.flatMap((segment) => [
      `#EXTINF:${(segment.durationMs / 1000).toFixed(6)},`,
      segment.file.name,
    ]),
    ...(ended
      ? [
          '#EXT-X-ENDLIST',
        ]
      : []),
    '',
  ].join('\n')
}

export async function openProgressiveSabrAudio(
  trackId: string,
  positionMs: number,
  signal: AbortSignal,
  mintToken: (providerId: string) => Promise<Uint8Array>,
  options: {
    catalogItem?: CatalogItem
    prefetch?: boolean
    onSegment?: () => Promise<void>
    report?: (line: string) => void
  } = {},
): Promise<ProgressiveSource> {
  if (!server) throw new Error('El cliente nativo de streaming no está disponible')
  const transport: StreamingModule = server
  initializePlaybackCache()
  directory.create({
    idempotent: true,
    intermediates: true,
  })
  await serverReset
  signal.throwIfAborted()
  if (!serverAddress) {
    const request = transport.start(directory.uri).catch((error) => {
      if (serverAddress === request) serverAddress = undefined
      throw error
    })
    serverAddress = request
  }
  const address = await serverAddress
  signal.throwIfAborted()

  let cache = caches.get(trackId)
  if (cache) cache.users++
  let released = false
  let transferSettled = false
  function releaseCache() {
    if (released || !transferSettled) return
    released = true
    if (cache) {
      cache.users--
      releaseSegments(cache)
    }
  }
  let range: Segment[] = cache
    ? contiguousRange(cache, positionMs).filter((segment) => segment.endTimeMs > positionMs)
    : []
  if (!cache?.init?.exists) range = []
  let startMs = positionMs
  let anchor: number | undefined
  let bufferedUntilMs = positionMs
  let publishedUntilMs = positionMs
  const transferId = nextName('transfer')
  diagnostic('sabr', 'transfer_started', {
    transferId,
    trackId,
    positionMs,
    prefetch: !!options.prefetch,
    cacheHit: !!cache,
  })
  let finished = false
  let error: Error | undefined
  let manifest: File | undefined
  let manifestPath = ''
  let ready = false
  let disposed = false
  let activated = !options.prefetch
  let activateTransfer: (() => void) | undefined
  let resolveReady!: (source: ProgressiveSource) => void
  let rejectReady!: (error: unknown) => void
  let resolveCompleted!: (file: File | undefined) => void
  const readyPromise = new Promise<ProgressiveSource>((resolve, reject) => {
    resolveReady = resolve
    rejectReady = reject
  })
  const completed = new Promise<File | undefined>((resolve) => {
    resolveCompleted = resolve
  })
  const source: ProgressiveSource = {
    get providerId() {
      return cache?.providerId ?? trackId
    },
    get recentAlbum() {
      return cache?.recentAlbum
    },
    get uri() {
      return `${address}/${manifestPath}`
    },
    get durationMs() {
      return cache?.durationMs ?? 0
    },
    get startMs() {
      return startMs
    },
    get bufferedUntilMs() {
      return bufferedUntilMs
    },
    get publishedUntilMs() {
      return publishedUntilMs
    },
    get sourceId() {
      return cache?.directory.name
    },
    get manifestId() {
      return manifest?.name
    },
    get complete() {
      return finished
    },
    get error() {
      return error
    },
    activate() {
      diagnostic('sabr', 'transfer_activated', {
        transferId,
        trackId,
        sourceId: cache?.directory.name,
        bufferedUntilMs,
      })
      activated = true
      activateTransfer?.()
    },
    dispose() {
      diagnostic('sabr', 'transfer_disposed', {
        transferId,
        trackId,
        sourceId: cache?.directory.name,
        bufferedUntilMs,
        publishedUntilMs,
        complete: finished,
      })
      disposed = true
      releaseCache()
      if (manifest?.exists) manifest.delete()
      activateTransfer?.()
    },
    completed,
  }

  async function publish(ended: boolean) {
    if (!cache?.init?.exists || disposed || signal.aborted) return
    // Keep the start of an already exposed EVENT playlist fixed.
    const requested = anchor === undefined ? positionMs : startMs
    let next = contiguousRange(cache, requested)
    if (!next.length) {
      // A SABR seek may start slightly after the requested millisecond.
      const nearest = [
        ...cache.segments.values(),
      ]
        .filter((entry) => entry.startTimeMs >= requested)
        .sort((a, b) => a.startTimeMs - b.startTimeMs)[0]
      if (nearest && nearest.startTimeMs - requested <= 2000)
        next = contiguousRange(cache, nearest.startTimeMs)
    }
    const firstNumber = anchor
    if (firstNumber !== undefined) next = next.filter((segment) => segment.number >= firstNumber)
    else next = next.filter((segment) => segment.endTimeMs > positionMs)
    if (!next.length) return
    range = next
    bufferedUntilMs = range[range.length - 1].endTimeMs
    if (!manifest) {
      cache.targetDuration = Math.max(
        cache.targetDuration,
        ...range.map((segment) => Math.ceil(segment.durationMs / 1000)),
      )
      if (
        !ended &&
        !hasInitialHlsBuffer(
          positionMs,
          bufferedUntilMs,
          cache.targetDuration,
          reachesEnd(cache, range),
        )
      )
        return
      anchor = range[0].number
      startMs = range[0].startTimeMs
      manifest = new File(cache.directory, `${nextName('playlist')}.m3u8`)
      manifestPath = `${cache.directory.name}/${manifest.name}`
    }
    await transport.publishPlaylist(manifestPath, playlistText(cache, range, ended))
    publishedUntilMs = bufferedUntilMs
    diagnostic('hls', 'manifest_published', {
      transferId,
      trackId,
      sourceId: cache.directory.name,
      manifest: manifest.name,
      firstSegment: range[0].number,
      lastSegment: range.at(-1)?.number,
      segmentCount: range.length,
      startMs,
      bufferedUntilMs,
      publishedUntilMs,
      targetDurationSec: cache.targetDuration,
      ended,
    })
    signal.throwIfAborted()
    if (disposed) {
      if (manifest.exists) manifest.delete()
      return
    }
    finished = ended
    if (!ready) {
      ready = true
      options.report?.(`Buffer inicial · ${Math.round(bufferedUntilMs - positionMs)} ms`)
      resolveReady(source)
    }
  }

  async function waitForActivation() {
    if (activated || disposed || signal.aborted) return
    diagnostic('sabr', 'prefetch_waiting', {
      transferId,
      trackId,
      bufferedUntilMs,
      publishedUntilMs,
    })
    await new Promise<void>((resolve) => {
      const resume = () => {
        signal.removeEventListener('abort', resume)
        resolve()
      }
      activateTransfer = resume
      signal.addEventListener('abort', resume, {
        once: true,
      })
      if (signal.aborted) resume()
    })
    activateTransfer = undefined
    signal.throwIfAborted()
  }

  async function transfer() {
    let abortStream: (() => void) | undefined
    try {
      if (cache?.init?.exists && range.length && reachesEnd(cache, range)) {
        await publish(true)
        resolveCompleted(await assembleCompleteFile(cache))
        return
      }
      if (cache?.init?.exists && range.length) await publish(false)
      if (ready) await waitForActivation()
      signal.throwIfAborted()
      const resumeAt = range.length
        ? Math.max(positionMs, range[range.length - 1].endTimeMs - 1)
        : positionMs
      diagnostic('sabr', 'open_requested', {
        transferId,
        trackId,
        resumeAtMs: resumeAt,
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
        resumeAt,
        options.catalogItem,
      )
      abortStream = () => {
        void stream.abort().catch(() => undefined)
      }
      signal.addEventListener('abort', abortStream, {
        once: true,
      })
      signal.throwIfAborted()
      if (options.catalogItem && equivalentSongIds?.length && !signal.aborted) {
        const repository = getMusicRepository()
        const item = repository.getCatalogItem('song', trackId) ?? options.catalogItem
        repository.rememberCatalogItem({
          ...item,
          equivalentSongIds,
        })
      }
      if (providerId !== trackId && format.approxDurationMs > 0) {
        positionMs = Math.min(positionMs, Math.max(0, format.approxDurationMs - 20))
      }
      const formatKey = `${providerId}:${format.itag}:${format.lastModified}`
      if (!cache || cache.formatKey !== formatKey || !cache.directory.exists) {
        if (ready) {
          caches.delete(trackId)
          throw new Error('El formato de audio cambió durante la sesión')
        }
        if (cache) {
          cache.users--
          releaseSegments(cache)
        }
        const trackDirectory = new Directory(directory, nextName('segments'))
        trackDirectory.create()
        cache = {
          providerId,
          recentAlbum,
          directory: trackDirectory,
          formatKey,
          durationMs: format.approxDurationMs,
          targetDuration: Math.max(6, Math.ceil(format.targetDurationSec ?? 5)),
          segments: new Map(),
          users: 1,
        }
        caches.set(trackId, cache)
      }
      const trackCache = cache
      diagnostic('sabr', 'format_selected', {
        transferId,
        trackId,
        providerId,
        diagnosticStreamId,
        sourceId: trackCache.directory.name,
        itag: format.itag,
        durationMs: trackCache.durationMs,
        targetDurationSec: trackCache.targetDuration,
      })
      trackCache.recentAlbum ??= recentAlbum
      const metadata: SegmentMetadata[] = []
      const seen = new Set<number>()
      stream.on('trackStateUpdate', ({ audio }) => {
        if (audio.endTimeMs > 0) trackCache.durationMs = audio.endTimeMs
        if (audio.endSegmentNum) trackCache.endSegmentNum = audio.endSegmentNum
        for (const [number, segment] of audio.trackedSegments) {
          if (segment.mediaHeader.isInitializationSegment || seen.has(number)) continue
          seen.add(number)
          metadata.push({
            number,
            startTimeMs: segment.startTimeMs,
            durationMs: segment.durationMs,
            endTimeMs: segment.endTimeMs,
          })
        }
      })
      const reader = audioStream.getReader()
      let initial = true
      try {
        while (true) {
          signal.throwIfAborted()
          const { value, done } = await reader.read()
          if (done) break
          const bytes = new Uint8Array(value.buffer, value.byteOffset, value.byteLength)
          if (initial) {
            initial = false
            if (!trackCache.init?.exists) {
              const file = new File(trackCache.directory, 'init.mp4')
              file.create({
                overwrite: true,
              })
              await file.write(bytes)
              await normalizeSabrMp4Duration(file)
              trackCache.init = file
            }
            continue
          }
          const segment = metadata.shift()
          if (!segment) throw new Error('Segmento SABR sin información de tiempo')
          if (!trackCache.segments.get(segment.number)?.file.exists) {
            const file = new File(trackCache.directory, `${nextName('segment')}.m4s`)
            file.create()
            try {
              await file.write(bytes)
              signal.throwIfAborted()
              trackCache.segments.set(segment.number, {
                ...segment,
                file,
              })
            } catch (error) {
              if (file.exists) file.delete()
              throw error
            }
          }
          diagnostic('sabr', 'segment_received', {
            transferId,
            trackId,
            sourceId: trackCache.directory.name,
            segmentNumber: segment.number,
            segmentFile: trackCache.segments.get(segment.number)?.file.name,
            startMs: segment.startTimeMs,
            endMs: segment.endTimeMs,
            durationMs: segment.durationMs,
            bytes: bytes.byteLength,
          })
          await publish(false)
          if (ready) await waitForActivation()
          await options.onSegment?.()
        }
      } finally {
        reader.releaseLock()
      }
      signal.throwIfAborted()
      if (stream.isAborted || stream.isErrored || !reachesEnd(trackCache, range))
        throw new Error('Transferencia de audio incompleta')
      await publish(true)
      const file = await assembleCompleteFile(trackCache)
      diagnostic('sabr', 'transfer_completed', {
        transferId,
        trackId,
        sourceId: trackCache.directory.name,
        bufferedUntilMs,
        publishedUntilMs,
        assembled: !!file,
      })
      options.report?.('Transferencia SABR completada')
      resolveCompleted(file)
    } catch (cause) {
      if (!signal.aborted && !disposed) {
        error = cause instanceof Error ? cause : new Error(String(cause))
        diagnosticFailure('sabr', 'transfer_failed', cause, {
          transferId,
          trackId,
          sourceId: cache?.directory.name,
          bufferedUntilMs,
          publishedUntilMs,
          ready,
        })
        options.report?.(`Streaming · ${error.message}`)
      }
      if (!ready) {
        if (manifest?.exists) manifest.delete()
        releaseCache()
        rejectReady(cause)
      }
      abortStream?.()
      resolveCompleted(undefined)
    } finally {
      transferSettled = true
      if (signal.aborted || disposed)
        diagnostic('sabr', 'transfer_cancelled', {
          transferId,
          trackId,
          bufferedUntilMs,
          publishedUntilMs,
        })
      if (disposed || !ready) releaseCache()
      if (abortStream) signal.removeEventListener('abort', abortStream)
    }
  }
  void transfer()
  return readyPromise
}
