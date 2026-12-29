import { Directory, File, Paths } from 'expo-file-system'
import { Image as ExpoImage } from 'expo-image'
import { createMMKV } from 'react-native-mmkv'
import { readNewReleaseArtistArtwork } from '@/api/Catalog/Catalog.NewReleasesCache'
import { diagnostic, diagnosticFailure } from '@/lib/diagnostics'
import { measureWork } from '@/lib/diagnostics/performance'
import { readSongArtworkUris } from '@/store/songArtwork'
import { ARTWORK_MAX_PIXELS, fullArtworkUri } from './artworkUrl'
import { getMusicRepository } from './musicDb/database'

const sessionDirectory = new Directory(Paths.cache, 'sori-artwork-session')
const libraryDirectory = new Directory(Paths.document, 'sori-library-artwork')
const libraryIndex = createMMKV({
  id: 'sori-library-artwork',
})
const files = new Map<string, File>()
const legacySources = new Map<
  string,
  {
    key: string
    file: File
  }
>()
const pending = new Map<
  string,
  {
    artworkAttemptId: number
    result: Promise<string | undefined>
  }
>()
let libraryUris = new Map<string, string>()
let releaseArtistKeys = new Set<string>()
let initialization: Promise<void> | undefined
let libraryRevision = 0
let libraryWorker: Promise<void> | undefined
let fileSequence = 0
let nextArtworkAttemptId = 0

export function artworkKey(uri: string) {
  return `artwork-v2:${fullArtworkUri(uri)}`
}

export function isRemoteArtwork(uri?: string): uri is string {
  return !!uri && /^https?:\/\//i.test(uri)
}

function fileName() {
  return `${Date.now().toString(36)}-${++fileSequence}-${Math.random().toString(36).slice(2)}.img`
}

function persistentFile(key: string) {
  const name = libraryIndex.getString(key)
  return name && /^[a-z0-9-]+\.img$/.test(name) ? new File(libraryDirectory, name) : undefined
}

function cachedFile(key: string) {
  const cached = files.get(key)
  if (cached?.exists && cached.size > 0) return cached
  const persisted = persistentFile(key)
  if (persisted?.exists && persisted.size > 0) {
    files.set(key, persisted)
    return persisted
  }
  files.delete(key)
  if (libraryIndex.contains(key)) libraryIndex.remove(key)
}

export function getCachedArtwork(uri: string) {
  const key = artworkKey(uri)
  return files.get(key)?.uri ?? cachedFile(key)?.uri
}

let activeOptimizations = 0
let nativeCleanup: Promise<boolean> | undefined
let cleanupTimer: ReturnType<typeof setTimeout> | undefined

async function optimizeArtwork(file: File, enterStage: (stage: string) => void): Promise<File> {
  clearTimeout(cleanupTimer)
  activeOptimizations++
  try {
    await nativeCleanup
    enterStage('decode')
    const original = await ExpoImage.loadAsync(file.uri)
    const maxPixels = Math.max(original.width, original.height) * original.scale
    original.release()
    if (maxPixels <= ARTWORK_MAX_PIXELS) return file

    enterStage('resize')
    const resized = await ExpoImage.loadAsync(file.uri, {
      maxWidth: ARTWORK_MAX_PIXELS,
      maxHeight: ARTWORK_MAX_PIXELS,
    })
    const intermediateKey = `sori-resized-${fileName()}`
    try {
      if (Math.max(resized.width, resized.height) * resized.scale > ARTWORK_MAX_PIXELS)
        throw new Error('Portada excede la resolución de caché')
      enterStage('write_resized')
      await ExpoImage.writeToCacheAsync(resized, intermediateKey)
    } finally {
      resized.release()
    }
    const path = await ExpoImage.getCachePathAsync(intermediateKey)
    if (!path) throw new Error('No se pudo guardar la portada redimensionada')
    const intermediate = new File(path.startsWith('file://') ? path : `file://${path}`)
    const optimized = new File(sessionDirectory, fileName())
    try {
      await intermediate.copy(optimized)
      if (!optimized.size) throw new Error('Portada redimensionada vacía')
      return optimized
    } catch (error) {
      if (optimized.exists) optimized.delete()
      throw error
    }
  } finally {
    activeOptimizations--
    if (activeOptimizations === 0) {
      // Only our local files survive; clear Expo Image's intermediate disk copies
      // after the active resize operations have completed.
      cleanupTimer = setTimeout(() => {
        if (activeOptimizations === 0) nativeCleanup = ExpoImage.clearDiskCache().catch(() => false)
      }, 500)
    }
  }
}

async function persistArtwork(
  key: string,
  file: File,
  artworkAttemptId: number,
  unpublished = false,
) {
  if ((!libraryUris.has(key) && !releaseArtistKeys.has(key)) || persistentFile(key)?.exists) return
  const startedAt = performance.now()
  libraryDirectory.create({
    idempotent: true,
    intermediates: true,
  })
  const destination = new File(libraryDirectory, fileName())
  try {
    // An unpublished session file has no active view pointing to its URI.
    if (unpublished) await file.move(destination)
    else await file.copy(destination)
    if (!destination.size) throw new Error('Portada vacía')
    libraryIndex.set(key, destination.name)
    files.set(key, destination)
    diagnostic('artwork', 'library_write_finished', {
      artworkAttemptId,
      outcome: 'ready',
      elapsedMs: performance.now() - startedAt,
    })
  } catch (error) {
    diagnosticFailure(
      'artwork',
      'library_write_failed',
      error,
      {
        artworkAttemptId,
        elapsedMs: performance.now() - startedAt,
      },
      'warn',
    )
    if (destination.exists) destination.delete()
    if (__DEV__)
      console.log(
        '[Artwork] No se pudo guardar la portada',
        error instanceof Error ? error.name : '',
      )
    return
  }
  const legacy = legacySources.get(key)
  if (legacy) {
    libraryIndex.remove(legacy.key)
    legacySources.delete(key)
    // The new file is already indexed; an old file that cannot be removed is
    // cleaned up during the next cold start.
    try {
      if (legacy.file.exists && legacy.file.uri !== destination.uri) legacy.file.delete()
    } catch (error) {
      if (__DEV__)
        console.log(
          '[Artwork] No se pudo eliminar la portada anterior',
          error instanceof Error ? error.name : '',
        )
    }
  }
}

async function downloadArtwork(
  uri: string,
  key: string,
  artworkAttemptId: number,
  useLegacy = true,
): Promise<string | undefined> {
  const started = performance.now()
  let stage = 'lookup'
  let stageStartedAt = started
  const stageTimes: Record<string, number> = {}
  function enterStage(next: string) {
    const now = performance.now()
    stageTimes[`${stage}Ms`] = now - stageStartedAt
    stage = next
    stageStartedAt = now
  }
  let download: File | undefined
  const legacy = useLegacy ? legacySources.get(key) : undefined
  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), 20000)
  let optimized: File | undefined
  try {
    const existing = cachedFile(key)
    if (existing) {
      enterStage('library_write')
      await persistArtwork(key, existing, artworkAttemptId)
      diagnostic('artwork', 'cache_hit', {
        artworkAttemptId,
        elapsedMs: performance.now() - started,
      })
      return files.get(key)?.uri ?? existing.uri
    }
    enterStage('create_directory')
    sessionDirectory.create({
      idempotent: true,
      intermediates: true,
    })
    download = new File(sessionDirectory, fileName())
    if (legacy?.file.exists) {
      enterStage('legacy_copy')
      await legacy.file.copy(download)
    } else {
      enterStage('download')
      const requestedUri = fullArtworkUri(uri)
      try {
        await File.downloadFileAsync(requestedUri, download, {
          signal: controller.signal,
        })
      } catch (error) {
        if (uri === requestedUri || controller.signal.aborted) throw error
        diagnosticFailure(
          'artwork',
          'cache_retry',
          error,
          {
            artworkAttemptId,
            stage,
            fallback: 'original_image',
            stageMs: performance.now() - stageStartedAt,
          },
          'info',
        )
        if (download.exists) download.delete()
        enterStage('download_original')
        await File.downloadFileAsync(uri, download, {
          signal: controller.signal,
        })
      }
    }
    if (!download.size) throw new Error('Portada vacía')
    optimized = await optimizeArtwork(download, enterStage)
    if (optimized.uri !== download.uri && download.exists) download.delete()
    // The image is decoded and verified locally before we publish it.
    enterStage('library_write')
    await persistArtwork(key, optimized, artworkAttemptId, true)
    enterStage('publish')
    const stored = files.get(key) ?? optimized
    if (!stored.exists) throw new Error('Portada no disponible')
    files.set(key, stored)
    diagnostic('artwork', 'cached', {
      artworkAttemptId,
      bytes: stored.size,
      elapsedMs: performance.now() - started,
      legacy: !!legacy,
      ...stageTimes,
    })
    return stored.uri
  } catch (error) {
    diagnosticFailure(
      'artwork',
      'cache_failed',
      error,
      {
        artworkAttemptId,
        stage,
        stageMs: performance.now() - stageStartedAt,
        elapsedMs: performance.now() - started,
        timedOut: controller.signal.aborted,
        legacy: !!legacy,
        ...stageTimes,
      },
      'warn',
    )
    if (download?.exists) download.delete()
    if (optimized?.exists && optimized.uri !== download?.uri) optimized.delete()
    if (legacy && download) return downloadArtwork(uri, key, artworkAttemptId, false)
    return undefined
  } finally {
    clearTimeout(timeout)
  }
}

export function requestArtwork(uri: string) {
  const key = artworkKey(uri)
  const existing = pending.get(key)
  if (existing) return existing
  const artworkAttemptId = ++nextArtworkAttemptId
  const startedAt = performance.now()
  const result = downloadArtwork(uri, key, artworkAttemptId)
    .catch(() => undefined)
    .then((local) => {
      diagnostic('artwork', 'cache_attempt_finished', {
        artworkAttemptId,
        outcome: local ? 'local_ready' : 'unavailable',
        elapsedMs: performance.now() - startedAt,
      })
      return local
    })
    .finally(() => pending.delete(key))
  const request = {
    artworkAttemptId,
    result,
  }
  pending.set(key, request)
  return request
}

export function cacheArtwork(uri: string): Promise<string | undefined> {
  return requestArtwork(uri).result
}

export function retainReleaseArtistArtwork(uri: string, retainedUris: readonly string[]) {
  releaseArtistKeys = new Set(retainedUris.map(artworkKey))
  if (releaseArtistKeys.has(artworkKey(uri))) void cacheArtwork(uri)
}

export function discardArtwork(uri: string, localUri: string) {
  const key = artworkKey(uri)
  const cached = cachedFile(key)
  if (!cached) return
  if (cached.uri !== localUri) return
  files.delete(key)
  const persistent = persistentFile(key)
  libraryIndex.remove(key)
  if (cached.exists) cached.delete()
  if (persistent?.exists) persistent.delete()
}

function readLibraryUris() {
  const uris = [
    ...getMusicRepository().readLibraryArtworkUris(),
    ...readSongArtworkUris(),
  ]
  return new Map(
    uris.filter(isRemoteArtwork).map((uri) => [
      artworkKey(uri),
      uri,
    ]),
  )
}

export function refreshLibraryArtwork() {
  const next = measureWork(
    'artwork_maintenance',
    (fields) => {
      const items = readLibraryUris()
      fields.count = items.size
      return items
    },
    'refresh',
  )
  const unchanged =
    next.size === libraryUris.size &&
    [
      ...next.keys(),
    ].every((key) => libraryUris.has(key))
  libraryUris = next
  if (libraryWorker && unchanged) return
  ++libraryRevision
  if (libraryWorker) return
  libraryWorker = (async () => {
    let revision: number
    do {
      revision = libraryRevision
      // Persist all known library covers, including items outside the visible list.
      for (const [key, uri] of libraryUris) {
        if (revision !== libraryRevision) break
        if (!persistentFile(key)?.exists) await cacheArtwork(uri)
      }
    } while (revision !== libraryRevision)
  })()
    .catch((error) => {
      if (__DEV__)
        console.log('[Artwork] Caché de biblioteca', error instanceof Error ? error.name : 'Error')
    })
    .finally(() => {
      libraryWorker = undefined
    })
}

export function initializeArtworkCache() {
  const startedAt = performance.now()
  let stage = 'session_cleanup'
  initialization ??= (async () => {
    const retained = new Set<string>()
    measureWork(
      'artwork_maintenance',
      (fields) => {
        try {
          if (sessionDirectory.exists) sessionDirectory.delete()
        } catch (error) {
          // Temporary files have unique names and can be left for the OS to purge.
          diagnosticFailure('artwork', 'session_cleanup_failed', error, {}, 'warn')
        }
        stage = 'read_library'
        libraryUris = readLibraryUris()
        releaseArtistKeys = new Set(
          readNewReleaseArtistArtwork().map(({ artworkUri }) => artworkKey(artworkUri)),
        )
        stage = 'reconcile_index'
        let inspected = 0,
          deleted = 0
        for (const key of libraryIndex.getAllKeys()) {
          inspected++
          const file = persistentFile(key)
          if (
            (libraryUris.has(key) || releaseArtistKeys.has(key)) &&
            file?.exists &&
            file.size > 0
          ) {
            retained.add(file.name)
          } else if (
            isRemoteArtwork(key) &&
            libraryUris.has(artworkKey(key)) &&
            file?.exists &&
            file.size > 0
          ) {
            const updatedKey = artworkKey(key)
            if (!persistentFile(updatedKey)?.exists && !legacySources.has(updatedKey)) {
              legacySources.set(updatedKey, {
                key,
                file,
              })
              retained.add(file.name)
            } else libraryIndex.remove(key)
          } else libraryIndex.remove(key)
        }
        stage = 'prune_files'
        if (libraryDirectory.exists) {
          for (const file of libraryDirectory.list()) {
            if (file instanceof File && !retained.has(file.name)) {
              file.delete()
              deleted++
            }
          }
        }
        fields.count = inspected
        fields.deleted = deleted
        fields.retained = retained.size
      },
      'init',
    )
    stage = 'clear_image_cache'
    const cleared = await Promise.allSettled([
      ExpoImage.clearMemoryCache(),
      ExpoImage.clearDiskCache(),
    ])
    stage = 'schedule_library_refresh'
    refreshLibraryArtwork()
    diagnostic('artwork', 'cache_initialized', {
      elapsedMs: performance.now() - startedAt,
      entries: libraryUris.size,
      retained: retained.size,
      memoryCleared: cleared[0].status === 'fulfilled' && cleared[0].value,
      diskCleared: cleared[1].status === 'fulfilled' && cleared[1].value,
    })
  })().catch((error: unknown) => {
    diagnosticFailure('artwork', 'cache_initialization_error', error, {
      stage,
      elapsedMs: performance.now() - startedAt,
    })
    throw error
  })
  return initialization
}
