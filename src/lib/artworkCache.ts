import { Directory, File, Paths } from 'expo-file-system'
import { Image as ExpoImage } from 'expo-image'
import { createMMKV } from 'react-native-mmkv'
import { readNewReleaseArtistArtwork } from '@/api/Catalog/Catalog.NewReleasesCache'
import { diagnostic, diagnosticFailure } from '@/lib/diagnostics'
import { measureWork } from '@/lib/diagnostics/performance'
import { readSongArtworkUris } from '@/store/songArtwork'
import { ARTWORK_MAX_PIXELS, fullArtworkUri } from './artworkUrl'
import type { PlayerTrack } from './musicData'
import { getMusicRepository } from './musicDb/database'
import { SessionCache } from './sessionCache'

const sessionDirectory = new Directory(Paths.cache, 'sori-artwork-session')
const libraryDirectory = new Directory(Paths.document, 'sori-library-artwork')
const libraryIndex = createMMKV({
  id: 'sori-library-artwork',
})
const files = new SessionCache<File>(512, 45 * 60_000)
const artworkListeners = new Map<string, Set<() => void>>()
// The initial inventory may still be inspecting a previously indexed image.
const openedDuringInventory = new Set<string>()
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
const sessionPrefix = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}-`
let libraryRevision = 0
let fileSequence = 0
let nextArtworkAttemptId = 0

export function artworkKey(uri: string) {
  return `artwork-v2:${fullArtworkUri(uri)}`
}

export function isRemoteArtwork(uri?: string): uri is string {
  return !!uri && /^https?:\/\//i.test(uri)
}

function fileName() {
  return `${sessionPrefix}${++fileSequence}.img`
}

// Failed housekeeping must not hide an already decoded image. Only the
// inventory pass treats a deletion error as a reason to disable further purging.
function removeUnindexed(file?: File) {
  try {
    if (file?.exists) file.delete()
  } catch {
    // The next cold inventory can retry files left behind.
  }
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
    if (purgePending) openedDuringInventory.add(key)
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

export function subscribeCachedArtwork(uri: string, listener: () => void) {
  const key = artworkKey(uri)
  const listeners = artworkListeners.get(key) ?? new Set<() => void>()
  artworkListeners.set(key, listeners)
  listeners.add(listener)
  return () => {
    if (listeners.delete(listener) && !listeners.size) artworkListeners.delete(key)
  }
}

function notifyCachedArtwork(key: string) {
  const listeners = artworkListeners.get(key)
  if (!listeners) return
  for (const listener of listeners) listener()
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
      removeUnindexed(optimized)
      throw error
    }
  } finally {
    activeOptimizations--
    if (activeOptimizations === 0) {
      // Only our local files survive; clear Expo Image's intermediate disk copies
      // after the active resize operations have completed.
      cleanupTimer = setTimeout(() => {
        if (activeOptimizations === 0 && maintenance?.canRun())
          nativeCleanup = ExpoImage.clearDiskCache().catch(() => false)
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
  const destination = new File(libraryDirectory, fileName())
  try {
    libraryDirectory.create({
      idempotent: true,
      intermediates: true,
    })
    // Publish the index last. A partial copy must never replace the visible file.
    await file.copy(destination)
    if (!destination.size || destination.size !== file.size) throw new Error('Portada vacía')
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
    removeUnindexed(destination)
    if (__DEV__)
      console.log(
        '[Artwork] No se pudo guardar la portada',
        error instanceof Error ? error.name : '',
      )
    return
  }
  try {
    if (unpublished) removeUnindexed(file)
    const legacy = legacySources.get(key)
    if (legacy) {
      libraryIndex.remove(legacy.key)
      legacySources.delete(key)
    }
  } catch {
    // The indexed copy is already valid. Leave temporary files for the next launch.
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
    if (optimized.uri !== download.uri) removeUnindexed(download)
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
    removeUnindexed(download)
    if (optimized?.uri !== download?.uri) removeUnindexed(optimized)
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
      if (local) notifyCachedArtwork(key)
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
  removeUnindexed(cached)
  if (persistent?.uri !== cached.uri) removeUnindexed(persistent)
  notifyCachedArtwork(key)
}

type Maintenance = {
  canRun: () => boolean
  queue: () => readonly PlayerTrack[]
}
let maintenance: Maintenance | undefined
let timer: ReturnType<typeof setTimeout> | undefined
let running = false
let dirty = false
let purgePending = true
const pageSize = 32
const yieldPage = () => new Promise<void>((resolve) => setTimeout(resolve, 0))

export function initializeArtworkCache() {
  // The MMKV index is already open. Resolve individual visible covers on demand.
  releaseArtistKeys = new Set(
    readNewReleaseArtistArtwork().map(({ artworkUri }) => artworkKey(artworkUri)),
  )
}

export function startArtworkMaintenance(options: Maintenance) {
  maintenance = options
  refreshLibraryArtwork()
  return () => {
    if (maintenance !== options) return
    maintenance = undefined
    ++libraryRevision
    clearTimeout(timer)
    timer = undefined
  }
}

export function refreshLibraryArtwork() {
  ++libraryRevision
  dirty = true
  resumeArtworkMaintenance()
}

export function resumeArtworkMaintenance() {
  if (running || timer || !dirty || !maintenance?.canRun()) return
  timer = setTimeout(() => {
    timer = undefined
    if (!maintenance?.canRun()) return
    running = true
    dirty = false
    const revision = libraryRevision
    const valid = () => revision === libraryRevision && !!maintenance?.canRun()
    void maintainLibrary(maintenance, valid)
      .catch((error) => {
        diagnosticFailure('artwork', 'maintenance_failed', error, {}, 'warn')
      })
      .finally(() => {
        running = false
        if (!valid()) dirty = true
        resumeArtworkMaintenance()
      })
  }, 100)
}

async function maintainLibrary(options: Maintenance, valid: () => boolean) {
  const next = new Map<string, string>()
  for await (const page of getMusicRepository().libraryArtworkPages()) {
    if (!valid()) return
    measureWork(
      'artwork_maintenance',
      (fields) => {
        fields.count = page.length
        for (const uri of page) if (isRemoteArtwork(uri)) next.set(artworkKey(uri), uri)
      },
      'refresh',
    )
    await yieldPage()
  }
  if (!valid()) return
  let overrides = 0
  for (const uri of readSongArtworkUris()) {
    if (!valid()) return
    if (isRemoteArtwork(uri)) next.set(artworkKey(uri), uri)
    if (++overrides % pageSize === 0) await yieldPage()
  }
  if (!valid()) return
  libraryUris = next
  if (purgePending) {
    try {
      const queued = new Set<string>()
      let count = 0
      for (const track of options.queue()) {
        if (!valid()) return
        const uri = track.catalogItem?.artworkUri
        if (isRemoteArtwork(uri)) queued.add(artworkKey(uri))
        const artwork = track.artwork
        if (
          artwork &&
          typeof artwork === 'object' &&
          'uri' in artwork &&
          isRemoteArtwork(artwork.uri)
        )
          queued.add(artworkKey(artwork.uri))
        if (++count % pageSize === 0) await yieldPage()
      }
      if (!valid()) return
      await purgeOldFiles(queued, valid)
      if (valid()) purgePending = false
    } catch (error) {
      purgePending = false
      diagnosticFailure('artwork', 'purge_failed', error, {}, 'warn')
    } finally {
      if (!purgePending) openedDuringInventory.clear()
    }
  }
  let count = 0
  for (const [key, uri] of next) {
    if (!valid()) return
    const file = persistentFile(key)
    if (!file?.exists || !file.size) await cacheArtwork(uri)
    if (++count % pageSize === 0) await yieldPage()
  }
}

async function purgeOldFiles(queued: Set<string>, valid: () => boolean) {
  const indexed = new Map<string, string[]>()
  const keys = measureWork(
    'artwork_maintenance',
    (fields) => {
      const keys = libraryIndex.getAllKeys()
      fields.count = keys.length
      return keys
    },
    'init',
  )
  for (let i = 0; i < keys.length; i += pageSize) {
    if (!valid()) return
    for (const key of keys.slice(i, i + pageSize)) {
      const file = persistentFile(key)
      if (!file?.exists || !file.size) {
        if (!pending.has(key)) libraryIndex.remove(key)
        continue
      }
      const aliases = indexed.get(file.name) ?? []
      aliases.push(key)
      indexed.set(file.name, aliases)
      if (isRemoteArtwork(key)) {
        const updatedKey = artworkKey(key)
        if (
          libraryUris.has(updatedKey) &&
          !persistentFile(updatedKey)?.exists &&
          !legacySources.has(updatedKey)
        ) {
          legacySources.set(updatedKey, {
            key,
            file,
          })
        }
      }
    }
    await yieldPage()
  }

  function referenced(key: string) {
    const current = isRemoteArtwork(key) ? artworkKey(key) : key
    return (
      libraryUris.has(current) ||
      queued.has(current) ||
      releaseArtistKeys.has(current) ||
      pending.has(current) ||
      openedDuringInventory.has(current) ||
      files.get(current) !== undefined ||
      legacySources.has(current)
    )
  }

  for (const directory of [
    sessionDirectory,
    libraryDirectory,
  ]) {
    if (!valid()) return
    if (!directory.exists) continue
    const entries = measureWork(
      'artwork_maintenance',
      (fields) => {
        const entries = directory.list()
        fields.count = entries.length
        return entries
      },
      'init',
    )
    for (let i = 0; i < entries.length; i += pageSize) {
      if (!valid()) return
      measureWork(
        'artwork_maintenance',
        (fields) => {
          let deleted = 0
          const page = entries.slice(i, i + pageSize)
          for (const file of page) {
            if (!(file instanceof File) || file.name.startsWith(sessionPrefix)) continue
            const aliases = directory === libraryDirectory ? (indexed.get(file.name) ?? []) : []
            // No await between the final reference check, deletion and index update.
            if (!valid() || aliases.some(referenced)) continue
            file.delete()
            for (const key of aliases)
              if (libraryIndex.getString(key) === file.name) libraryIndex.remove(key)
            deleted++
          }
          fields.count = page.length
          fields.deleted = deleted
        },
        'init',
      )
      await yieldPage()
    }
  }
}
