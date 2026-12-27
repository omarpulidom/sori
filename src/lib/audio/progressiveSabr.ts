import { requireOptionalNativeModule } from 'expo'
import { Directory, File, FileMode, Paths } from 'expo-file-system'
import type { CatalogItem } from '@/api/Catalog/Catalog.Schemas'
import { CatalogService } from '@/api/Catalog/Catalog.Service'
import { diagnostic, diagnosticFailure } from '@/lib/diagnostics'
import { storageMMKV } from '@/lib/mmkv/stores'
import { getMusicRepository } from '@/lib/musicDb/database'
import { hasInitialHlsBuffer } from './hlsBuffer'
import { normalizeSabrMp4Duration } from './mp4'
import {
  getRegisteredAudioFile,
  invalidateRegisteredAudioFile,
  nativeAudioRegistry,
} from './nativeAudioRegistry'
import { openNativeProgressiveAudio } from './nativeProgressiveSabr'
import { coversCompleteAudio } from './playbackRecovery'
import { initializePlaybackCache } from './sabrAudio'
import type { SabrMint, SourcePurpose } from './sourceResolution'

type StreamingModule = {
  start: (root: string) => Promise<string>
  reset?: () => Promise<void>
  listenerState?: () => Promise<{
    generation: number
    ready: boolean
  }>
  publishPlaylist: (path: string, text: string) => Promise<void>
}

const server = requireOptionalNativeModule<StreamingModule>('SoriStreaming')
export const supportsProgressiveAudio = server !== null

const directory = new Directory(Paths.cache, 'sori-playback')
let serverAddress: string | undefined
let serverOperation: Promise<unknown> = Promise.resolve()

function serializeServer<T>(action: () => Promise<T>): Promise<T> {
  const operation = serverOperation.then(action)
  serverOperation = operation.catch(() => undefined)
  return operation
}

export function resetProgressiveTransport(after?: Promise<void>) {
  return serializeServer(async () => {
    await after
    serverAddress = undefined
    diagnostic('hls', 'transport_reset')
    await server?.reset?.()
  }).catch(() => undefined)
}

async function getServerAddress(transport: StreamingModule) {
  return serializeServer(async () => {
    let address = await transport.start(directory.uri)
    if (serverAddress === address && transport.listenerState) {
      const state = await transport.listenerState()
      if (!state.ready || !(await probeServer(`${address}/health`))) {
        diagnostic(
          'hls',
          'listener_unavailable',
          {
            generation: state.generation,
          },
          'warn',
        )
        await transport.reset?.()
        address = await transport.start(directory.uri)
      }
    }
    if (serverAddress && serverAddress !== address) diagnostic('hls', 'listener_changed')
    serverAddress = address
    return address
  })
}

export async function verifyProgressiveTransport(source: ProgressiveSource) {
  if (!server) return false
  try {
    if (nativeAudioRegistry && source.sessionId) {
      await serverOperation
      return await nativeAudioRegistry.verifyAudioSupply(source.sessionId)
    }
    const address = await getServerAddress(server)
    if (!source.uri.startsWith(`${address}/`)) return false
    return await probeServer(source.uri)
  } catch {
    return false
  }
}
async function probeServer(uri: string) {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 2500)
  try {
    const response = await fetch(uri, {
      method: 'HEAD',
      signal: controller.signal,
    })
    return response.ok
  } catch {
    return false
  } finally {
    clearTimeout(timer)
  }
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
const resumeDirectory = new Directory(Paths.document, 'sori-playback-resume')
const resumeKey = 'sori-playback-resume'
type ResumeFile = {
  name: string
  size: number
}
type ResumeCheckpoint = Pick<
  TrackCache,
  'providerId' | 'formatKey' | 'durationMs' | 'targetDuration' | 'endSegmentNum'
> & {
  trackId: string
  complete?: ResumeFile
  init?: ResumeFile
  segments: (SegmentMetadata & {
    file: ResumeFile
  })[]
}

let resumeTrackId: string | undefined
let resumeSelected = false
let checkpointOperation = Promise.resolve()
let pendingCheckpoint: TrackCache | undefined

function runCheckpoint(action: () => Promise<void>) {
  checkpointOperation = checkpointOperation.then(action).catch(() => {
    diagnostic('audio_cache', 'resume_checkpoint_failed', {}, 'warn')
  })
  return checkpointOperation
}

function discardCheckpoint() {
  storageMMKV.remove(resumeKey)
  if (resumeDirectory.exists) resumeDirectory.delete()
}

async function restoreCheckpoint(trackId: string) {
  const raw = storageMMKV.getString(resumeKey)
  if (!raw) {
    discardCheckpoint()
    return
  }
  const checkpoint = JSON.parse(raw) as ResumeCheckpoint
  if (checkpoint.trackId !== trackId) {
    discardCheckpoint()
    return
  }
  const trackDirectory = new Directory(directory, nextName('segments'))
  trackDirectory.create({
    intermediates: true,
  })
  async function restore(saved: ResumeFile, location: Directory) {
    if (
      !/^(?:(?:segments-[\d-]+-)?init\.mp4|audio-[\d-]+\.m4a|segment-[\d-]+\.m4s)$/.test(saved.name)
    )
      throw new Error('Invalid resume file name')
    const source = new File(resumeDirectory, saved.name)
    if (!source.exists || !saved.size || source.size !== saved.size)
      throw new Error('Incomplete resume file')
    const file = new File(location, saved.name.endsWith('init.mp4') ? 'init.mp4' : saved.name)
    await source.copy(file)
    return file
  }

  try {
    const cache: TrackCache = {
      providerId: checkpoint.providerId,
      durationMs: checkpoint.durationMs,
      formatKey: checkpoint.formatKey,
      targetDuration: checkpoint.targetDuration,
      endSegmentNum: checkpoint.endSegmentNum,
      directory: trackDirectory,
      segments: new Map(),
      users: 0,
    }
    if (checkpoint.complete) {
      cache.completeFile = await restore(checkpoint.complete, directory)
    } else if (checkpoint.init) {
      cache.init = await restore(checkpoint.init, trackDirectory)
      for (const { file, ...segment } of checkpoint.segments) {
        cache.segments.set(segment.number, {
          ...segment,
          file: await restore(file, trackDirectory),
        })
      }
    }
    if (resumeTrackId === trackId && !caches.has(trackId)) {
      caches.set(trackId, cache)
      diagnostic('audio_cache', 'resume_checkpoint_restored', {
        complete: !!cache.completeFile,
        segmentCount: cache.segments.size,
      })
    } else {
      trackDirectory.delete()
    }
  } catch (error) {
    trackDirectory.delete()
    discardCheckpoint()
    throw error
  }
}

export function selectProgressiveResumeTrack(trackId?: string) {
  if (nativeAudioRegistry || (resumeSelected && resumeTrackId === trackId))
    return checkpointOperation
  const firstSelection = !resumeSelected
  resumeSelected = true
  resumeTrackId = trackId
  return runCheckpoint(async () => {
    if (firstSelection && trackId) await restoreCheckpoint(trackId)
    else {
      discardCheckpoint()
      const cache = trackId && caches.get(trackId)
      if (cache) await saveCheckpoint(trackId, cache)
    }
  })
}

function scheduleCheckpoint(trackId: string, cache: TrackCache) {
  if (pendingCheckpoint === cache) return
  pendingCheckpoint = cache
  void runCheckpoint(async () => {
    if (pendingCheckpoint === cache) pendingCheckpoint = undefined
    await saveCheckpoint(trackId, cache)
  })
}

async function saveCheckpoint(trackId: string, cache: TrackCache) {
  if (resumeTrackId !== trackId || caches.get(trackId) !== cache) return
  const complete = cache.completeFile
  if (!complete && (!cache.init || !cache.segments.size)) return
  resumeDirectory.create({
    idempotent: true,
    intermediates: true,
  })
  async function save(source: File): Promise<ResumeFile> {
    const size = source.size
    if (!size) throw new Error('Incomplete resume file')
    // Initialization can change if the same recording switches formats.
    const name = source === cache.init ? `${cache.directory.name}-init.mp4` : source.name
    const destination = new File(resumeDirectory, name)
    if (destination.size !== size || !destination.exists) {
      if (destination.exists) destination.delete()
      await source.copy(destination)
    }
    return {
      name,
      size,
    }
  }

  const { providerId, formatKey, durationMs, targetDuration, endSegmentNum } = cache
  const checkpoint: ResumeCheckpoint = {
    trackId,
    providerId,
    formatKey,
    durationMs,
    targetDuration,
    endSegmentNum,
    segments: [],
  }
  if (complete) checkpoint.complete = await save(complete)
  else if (cache.init) {
    checkpoint.init = await save(cache.init)
    for (const { file, ...segment } of Array.from(cache.segments.values())) {
      checkpoint.segments.push({
        ...segment,
        file: await save(file),
      })
    }
  }
  if (resumeTrackId !== trackId || caches.get(trackId) !== cache) return
  storageMMKV.set(resumeKey, JSON.stringify(checkpoint))
  if (checkpoint.complete) {
    diagnostic('audio_cache', 'resume_file_saved', {
      trackId,
      providerId,
      durationMs,
      bytes: checkpoint.complete.size,
    })
    if (__DEV__) {
      console.log(
        '[Sori][AudioCache] resume_file_saved: M4A completo guardado en caché persistente',
        checkpoint.complete.size,
        'bytes',
      )
    }
  }
  const retained = new Set([
    checkpoint.complete?.name,
    checkpoint.init?.name,
    ...checkpoint.segments.map(({ file }) => file.name),
  ])
  for (const file of resumeDirectory.list()) {
    if (!retained.has(file.name)) file.delete()
  }
}

export type ProgressiveSource = {
  readonly sessionId?: string
  readonly transport?: 'native' | 'javascript' | 'cache'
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
  if (nativeAudioRegistry) return getRegisteredAudioFile(trackId)
  const cache = caches.get(trackId)
  if (!cache?.completeFile?.exists || !cache.completeFile.size) return undefined
  return {
    file: cache.completeFile,
    durationMs: cache.durationMs,
    providerId: cache.providerId,
    recentAlbum: cache.recentAlbum,
  }
}

export function invalidateCompleteProgressiveAudio(trackId: string, file: File) {
  if (nativeAudioRegistry) return invalidateRegisteredAudioFile(trackId, file)
  const cache = caches.get(trackId)
  if (cache?.completeFile?.uri === file.uri) {
    if (resumeTrackId === trackId) void runCheckpoint(async () => discardCheckpoint())
    cache.completeFile = undefined
    caches.delete(trackId)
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

async function assembleCompleteFile(trackId: string, cache: TrackCache) {
  if (cache.completeFile?.exists) return cache.completeFile
  if (cache.assembling) return cache.assembling
  const range = contiguousRange(cache, 0)
  if (
    !cache.init?.exists ||
    !reachesEnd(cache, range) ||
    !coversCompleteAudio(range[0].startTimeMs, range[range.length - 1].endTimeMs, cache.durationMs)
  )
    return undefined
  const init = cache.init
  const file = new File(directory, `${nextName('audio')}.m4a`)
  cache.assembling = (async () => {
    file.create()
    const handle = file.open(FileMode.WriteOnly)
    try {
      await handle.writeBytes(await init.bytes())
      for (const segment of range) await handle.writeBytes(await segment.file.bytes())
      if (!file.exists || !file.size) throw new Error('Audio incompleto')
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
    if (cache.completeFile && resumeTrackId === trackId) scheduleCheckpoint(trackId, cache)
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
  mintToken: SabrMint,
  options: {
    catalogItem?: CatalogItem
    prefetch?: boolean
    onSegment?: () => Promise<void>
    report?: (line: string) => void
    verifyBytes?: boolean
    transport?: 'native' | 'javascript'
    purpose?: SourcePurpose
    audioAttemptId?: number
  } = {},
): Promise<ProgressiveSource> {
  if (nativeAudioRegistry) {
    await serverOperation
    signal.throwIfAborted()
    return openNativeProgressiveAudio(trackId, positionMs, signal, mintToken, options)
  }
  if (!server) throw new Error('El cliente nativo de streaming no está disponible')
  const transport: StreamingModule = server
  initializePlaybackCache()
  directory.create({
    idempotent: true,
    intermediates: true,
  })
  signal.throwIfAborted()
  const address = await getServerAddress(transport)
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
    },
    dispose() {
      if (disposed) return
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

  async function transfer() {
    let abortStream: (() => void) | undefined
    try {
      if (cache?.init?.exists && range.length && reachesEnd(cache, range)) {
        await publish(true)
        resolveCompleted(await assembleCompleteFile(trackId, cache))
        return
      }
      if (cache?.init?.exists && range.length) await publish(false)
      if (ready && options.prefetch) {
        resolveCompleted(undefined)
        return
      }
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
            if (resumeTrackId === trackId) scheduleCheckpoint(trackId, trackCache)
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
          if (ready && options.prefetch) {
            abortStream()
            resolveCompleted(undefined)
            return
          }
          await options.onSegment?.()
        }
      } finally {
        reader.releaseLock()
      }
      signal.throwIfAborted()
      if (stream.isAborted || stream.isErrored || !reachesEnd(trackCache, range))
        throw new Error('Transferencia de audio incompleta')
      await publish(true)
      const file = await assembleCompleteFile(trackId, trackCache)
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
      if (disposed && manifest?.exists) manifest.delete()
      if (disposed || !ready) releaseCache()
      if (abortStream) signal.removeEventListener('abort', abortStream)
    }
  }
  void transfer()
  return readyPromise
}
