import { Directory, File, Paths } from 'expo-file-system'
import { Image as ExpoImage } from 'expo-image'
import { createMMKV } from 'react-native-mmkv'
import { diagnostic, diagnosticFailure } from '@/lib/diagnostics'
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
const pending = new Map<string, Promise<string | undefined>>()
let libraryUris = new Map<string, string>()
let initialization: Promise<void> | undefined
let libraryRevision = 0
let libraryWorker: Promise<void> | undefined
let fileSequence = 0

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

async function optimizeArtwork(file: File): Promise<File> {
  clearTimeout(cleanupTimer)
  activeOptimizations++
  try {
    await nativeCleanup
    const original = await ExpoImage.loadAsync(file.uri)
    const maxPixels = Math.max(original.width, original.height) * original.scale
    original.release()
    if (maxPixels <= ARTWORK_MAX_PIXELS) return file

    const resized = await ExpoImage.loadAsync(file.uri, {
      maxWidth: ARTWORK_MAX_PIXELS,
      maxHeight: ARTWORK_MAX_PIXELS,
    })
    const intermediateKey = `sori-resized-${fileName()}`
    try {
      if (Math.max(resized.width, resized.height) * resized.scale > ARTWORK_MAX_PIXELS)
        throw new Error('Portada excede la resolución de caché')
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

async function persistArtwork(key: string, file: File, unpublished = false) {
  if (!libraryUris.has(key) || persistentFile(key)?.exists) return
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
  } catch (error) {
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
  useLegacy = true,
): Promise<string | undefined> {
  const started = Date.now()
  const existing = cachedFile(key)
  if (existing) {
    await persistArtwork(key, existing)
    diagnostic('artwork', 'cache_hit')
    return files.get(key)?.uri ?? existing.uri
  }
  sessionDirectory.create({
    idempotent: true,
    intermediates: true,
  })
  const download = new File(sessionDirectory, fileName())
  const legacy = useLegacy ? legacySources.get(key) : undefined
  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), 20000)
  let optimized: File | undefined
  try {
    if (legacy?.file.exists) {
      await legacy.file.copy(download)
    } else {
      const requestedUri = fullArtworkUri(uri)
      try {
        await File.downloadFileAsync(requestedUri, download, {
          signal: controller.signal,
        })
      } catch (error) {
        if (uri === requestedUri || controller.signal.aborted) throw error
        if (download.exists) download.delete()
        await File.downloadFileAsync(uri, download, {
          signal: controller.signal,
        })
      }
    }
    if (!download.size) throw new Error('Portada vacía')
    optimized = await optimizeArtwork(download)
    if (optimized.uri !== download.uri && download.exists) download.delete()
    // The image is decoded and verified locally before we publish it.
    await persistArtwork(key, optimized, true)
    const stored = files.get(key) ?? optimized
    if (!stored.exists) throw new Error('Portada no disponible')
    files.set(key, stored)
    diagnostic('artwork', 'cached', {
      bytes: stored.size,
      elapsedMs: Date.now() - started,
      legacy: !!legacy,
    })
    return stored.uri
  } catch (error) {
    diagnosticFailure(
      'artwork',
      'cache_failed',
      error,
      {
        elapsedMs: Date.now() - started,
      },
      'warn',
    )
    if (download.exists) download.delete()
    if (optimized?.exists && optimized.uri !== download.uri) optimized.delete()
    if (legacy) return downloadArtwork(uri, key, false)
    return undefined
  } finally {
    clearTimeout(timeout)
  }
}

export function cacheArtwork(uri: string): Promise<string | undefined> {
  const key = artworkKey(uri)
  const existing = pending.get(key)
  if (existing) return existing
  const request = downloadArtwork(uri, key)
    .catch(() => undefined)
    .finally(() => pending.delete(key))
  pending.set(key, request)
  return request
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
  const next = readLibraryUris()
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
  initialization ??= (async () => {
    try {
      if (sessionDirectory.exists) sessionDirectory.delete()
    } catch (error) {
      // Temporary files have unique names and can be left for the OS to purge.
      diagnosticFailure('artwork', 'session_cleanup_failed', error, {}, 'warn')
    }
    libraryUris = readLibraryUris()
    const retained = new Set<string>()
    for (const key of libraryIndex.getAllKeys()) {
      const file = persistentFile(key)
      if (libraryUris.has(key) && file?.exists && file.size > 0) {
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
    if (libraryDirectory.exists) {
      for (const file of libraryDirectory.list()) {
        if (file instanceof File && !retained.has(file.name)) file.delete()
      }
    }
    await Promise.allSettled([
      ExpoImage.clearMemoryCache(),
      ExpoImage.clearDiskCache(),
    ])
    refreshLibraryArtwork()
  })()
  return initialization
}
