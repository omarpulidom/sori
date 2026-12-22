import { Directory, File, FileMode, Paths } from 'expo-file-system'
import type { CatalogItem } from '@/api/Catalog/Catalog.Schemas'
import { CatalogService } from '@/api/Catalog/Catalog.Service'
import { getMusicRepository } from '@/lib/musicDb/database'
import { normalizeSabrMp4Duration } from './mp4'

const directory = new Directory(Paths.cache, 'sori-playback')
let nextFile = 0

let initialized = false

export function initializePlaybackCache() {
  if (initialized) return
  if (directory.exists) directory.delete()
  initialized = true
}

export async function resolveSabrAudio(
  trackId: string,
  signal: AbortSignal,
  mintToken: (providerId: string) => Promise<Uint8Array>,
  catalogItem?: CatalogItem,
  onProgress?: (received: number, total?: number) => void,
) {
  const { stream, audioStream, format, providerId, recentAlbum, equivalentSongIds } =
    await CatalogService.openSabrAudio(
      trackId,
      signal,
      () => undefined,
      false,
      mintToken,
      0,
      catalogItem,
    )
  const abort = () => {
    void stream.abort().catch(() => undefined)
  }
  signal.addEventListener('abort', abort, {
    once: true,
  })
  const timeout = setTimeout(abort, 90000)
  const file = new File(directory, `${Date.now()}-${++nextFile}.m4a`)
  let complete = false
  try {
    signal.throwIfAborted()
    if (catalogItem && equivalentSongIds?.length && !signal.aborted) {
      const repository = getMusicRepository()
      const item = repository.getCatalogItem('song', trackId) ?? catalogItem
      repository.rememberCatalogItem({
        ...item,
        equivalentSongIds,
      })
    }
    directory.create({
      idempotent: true,
      intermediates: true,
    })
    file.create()
    const handle = file.open(FileMode.WriteOnly)
    const reader = audioStream.getReader()
    let received = 0
    const expectedBytes =
      format.contentLength ||
      Math.round(((format.averageBitrate ?? format.bitrate) * format.approxDurationMs) / 8000)
    onProgress?.(received, expectedBytes || undefined)
    try {
      while (true) {
        signal.throwIfAborted()
        const { value, done } = await reader.read()
        if (done) break
        await handle.writeBytes(new Uint8Array(value.buffer, value.byteOffset, value.byteLength))
        received += value.byteLength
        onProgress?.(received, expectedBytes || undefined)
      }
    } finally {
      reader.releaseLock()
      handle.close()
    }
    signal.throwIfAborted()
    if (stream.isAborted || stream.isErrored || !file.size) throw new Error('Audio incompleto')
    await normalizeSabrMp4Duration(file)
    signal.throwIfAborted()
    complete = true
    return {
      file,
      durationMs: format.approxDurationMs,
      providerId,
      recentAlbum,
    }
  } finally {
    clearTimeout(timeout)
    signal.removeEventListener('abort', abort)
    if (!complete) {
      abort()
      if (file.exists) file.delete()
    }
  }
}
