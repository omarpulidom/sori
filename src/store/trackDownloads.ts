import { Directory, File, Paths } from 'expo-file-system'
import { Alert } from 'react-native'
import { create } from 'zustand'
import type { CatalogItem } from '@/api/Catalog/Catalog.Schemas'
import { measureWork } from '@/lib/diagnostics/performance'
import { knownMessage, translateNow } from '@/lib/i18n'
import { type PlayerTrack, readTrackItem } from '@/lib/musicData'
import { getMusicRepository } from '@/lib/musicDb/database'
import type { DownloadRecord } from '@/lib/musicDb/models'
import { recordingTitle, sameRecording } from '@/lib/recordingIdentity'

export const downloadDirectory = new Directory(Paths.document, 'track-downloads')
const pinned = new Map<string, number>()
const deferredDeletes = new Set<string>()

export function downloadFile(name?: string) {
  return name && /^[a-z0-9-]+(?:\.part)?\.m4a$/.test(name)
    ? new File(downloadDirectory, name)
    : undefined
}

export function deleteDownloadFile(name?: string) {
  if (!name) return
  if (pinned.has(name)) {
    deferredDeletes.add(name)
    return
  }
  try {
    const file = downloadFile(name)
    if (file?.exists) file.delete()
  } catch (error) {
    if (__DEV__) console.warn('[Downloads]', error instanceof Error ? error.name : 'Error')
  }
}

type IndexedDownload = {
  record: DownloadRecord
  song: CatalogItem
}
const indexes = new WeakMap<
  readonly DownloadRecord[],
  {
    version: number
    byId: Map<string, DownloadRecord>
    byTitle: Map<string, IndexedDownload[]>
  }
>()

export function findDownload(
  records: readonly DownloadRecord[],
  trackId: string,
  item?: CatalogItem,
) {
  if (!records.length) return undefined
  const version = getMusicRepository().getCatalogVersion()
  let index = indexes.get(records)
  if (!index || index.version !== version) {
    const byId = new Map<string, DownloadRecord>()
    const byTitle = new Map<string, IndexedDownload[]>()
    for (const record of records) {
      byId.set(record.trackId, record)
      const song = readTrackItem(record.trackId)
      if (!song) continue
      for (const alias of song.equivalentSongIds ?? []) {
        if (!byId.has(`youtube-music:${alias}`)) byId.set(`youtube-music:${alias}`, record)
      }
      const title = recordingTitle(song)
      const entries = byTitle.get(title) ?? []
      entries.push({
        record,
        song,
      })
      byTitle.set(title, entries)
    }
    index = {
      version,
      byId,
      byTitle,
    }
    indexes.set(records, index)
  }
  const exact = index.byId.get(trackId)
  if (exact) return exact
  const song = item ?? readTrackItem(trackId)
  if (!song) return undefined
  for (const alias of song.equivalentSongIds ?? []) {
    const match = index.byId.get(`youtube-music:${alias}`)
    if (match) return match
  }
  return index.byTitle.get(recordingTitle(song))?.find((entry) => sameRecording(song, entry.song))
    ?.record
}

function refreshState(previous?: ReadonlySet<string>) {
  return measureWork(
    'download_refresh',
    (fields) => {
      const records = getMusicRepository().readDownloads()
      const ready = records
        .filter((record) => record.status === 'ready')
        .map((record) => record.trackId)
      const trackIds =
        previous && previous.size === ready.length && ready.every((id) => previous.has(id))
          ? previous
          : new Set(ready)
      fields.count = records.length
      fields.ready = ready.length
      fields.cacheHit = trackIds === previous
      return {
        records,
        readyRecords: records.filter((record) => record.status === 'ready'),
        trackIds,
      }
    },
    'refresh',
  )
}

export const useTrackDownloads = create<{
  offline: boolean
  requestedIds: string[]
  records: DownloadRecord[]
  readyRecords: DownloadRecord[]
  trackIds: ReadonlySet<string>
  progress: Record<string, number | undefined>
  refresh: () => void
  setProgress: (id: string, progress?: number) => void
  request: (tracks: readonly PlayerTrack[], scope?: string) => void
  retry: (id: string) => void
  remove: (kind: 'track' | 'album' | 'playlist' | 'songs', id: string) => void
}>((set, get) => ({
  offline: false,
  requestedIds: [],
  records: [],
  readyRecords: [],
  trackIds: new Set(),
  progress: {},
  refresh: () => set(refreshState(get().trackIds)),
  setProgress: (id, progress) =>
    set((state) => ({
      progress: {
        ...state.progress,
        [id]: progress,
      },
    })),
  request: (tracks, scope) => {
    try {
      measureWork('download_prepare', (fields) => {
        fields.count = tracks.length
        const repository = getMusicRepository()
        const records = get().records
        let comparisons = 0
        const songs = new Map<string, CatalogItem>()
        for (const track of tracks) {
          const item = track.catalogItem ?? readTrackItem(track.id)
          if (item?.kind !== 'song') continue
          const existing = findDownload(records, track.id, item)
          const existingItem = existing && readTrackItem(existing.trackId)
          const target =
            existingItem ??
            [
              ...songs.values(),
            ].find((song) => {
              comparisons++
              return sameRecording(song, item)
            }) ??
            item
          songs.set(target.id, target)
        }
        fields.comparisons = comparisons
        fields.uniqueCount = songs.size
        if (!songs.size) throw new Error('No hay canciones disponibles para descargar.')
        if (scope)
          repository.requestDownloads(
            [
              ...songs.values(),
            ],
            scope,
          )
        else
          for (const song of songs.values())
            repository.requestDownloads(
              [
                song,
              ],
              `track:${song.id}`,
            )
        const state = refreshState(get().trackIds)
        const requestedIds = state.records
          .filter(
            (record) =>
              record.status !== 'ready' && songs.has(record.trackId.replace(/^youtube-music:/, '')),
          )
          .map((record) => record.trackId)
        set({
          ...state,
          requestedIds,
        })
        fields.pending = requestedIds.length
      })
    } catch (error) {
      Alert.alert(
        translateNow('No se pudo iniciar la descarga'),
        translateNow(knownMessage(error, 'Inténtalo de nuevo.')),
      )
    }
  },
  retry: (id) => {
    getMusicRepository().updateDownloadStatus(id, 'queued')
    get().setProgress(id)
    set({
      ...refreshState(get().trackIds),
      requestedIds: [
        id,
      ],
    })
  },
  remove: (kind, id) => {
    try {
      const record = kind === 'track' ? findDownload(get().records, id) : undefined
      const removed =
        kind === 'track'
          ? record
            ? getMusicRepository().removeDownloads(undefined, record.trackId)
            : []
          : getMusicRepository().removeDownloads(`${kind}:${id}`)
      for (const item of removed) {
        deleteDownloadFile(item.fileName)
        get().setProgress(item.trackId)
      }
      get().refresh()
    } catch {
      Alert.alert(
        translateNow('No se pudo eliminar la descarga'),
        translateNow('Inténtalo de nuevo.'),
      )
    }
  },
}))

export function getDownloadedRecord(trackId: string, item?: CatalogItem) {
  return findDownload(useTrackDownloads.getState().readyRecords, trackId, item)
}

export function acquireDownloadedAudio(track: PlayerTrack) {
  const record = getDownloadedRecord(track.id, track.catalogItem)
  if (!record) return undefined
  const file = downloadFile(record.fileName)
  if (
    !file?.exists ||
    file.size !== record.byteSize ||
    !record.fileName ||
    !record.providerId ||
    !record.durationMs
  ) {
    getMusicRepository().updateDownloadStatus(record.trackId, 'queued')
    deleteDownloadFile(record.fileName)
    useTrackDownloads.getState().refresh()
    return undefined
  }
  const name = record.fileName
  pinned.set(name, (pinned.get(name) ?? 0) + 1)
  let released = false
  return {
    file,
    providerId: record.providerId,
    durationMs: record.durationMs,
    recentAlbum: record.recentAlbum,
    local: true as const,
    release: () => {
      if (released) return
      released = true
      const count = (pinned.get(name) ?? 1) - 1
      if (count) pinned.set(name, count)
      else {
        pinned.delete(name)
        if (deferredDeletes.delete(name)) deleteDownloadFile(name)
      }
    },
  }
}

export function initializeDownloads() {
  const repository = getMusicRepository()
  for (const record of repository.readDownloads()) {
    if (record.status === 'ready') {
      const file = downloadFile(record.fileName)
      if (!file?.exists || file.size !== record.byteSize) {
        repository.updateDownloadStatus(record.trackId, 'queued')
        deleteDownloadFile(record.fileName)
      }
    } else if (record.status === 'downloading' || record.status === 'waiting') {
      repository.updateDownloadStatus(record.trackId, 'queued')
    }
  }
  if (downloadDirectory.exists) {
    const names = new Set(repository.readDownloads().map((record) => record.fileName))
    // Only clean files created by this manager; older directory-based assets are untouched.
    for (const file of downloadDirectory.list()) {
      if (
        file instanceof File &&
        /^sori-[a-z0-9-]+(?:\.part)?\.m4a$/.test(file.name) &&
        !names.has(file.name)
      )
        deleteDownloadFile(file.name)
    }
  }
  useTrackDownloads.getState().refresh()
}

export function verifyDownloadedFiles() {
  const records = useTrackDownloads.getState().readyRecords
  let index = 0
  let stopped = false
  let handle: ReturnType<typeof setTimeout> | undefined
  function verifyNext() {
    if (stopped || index >= records.length) return
    const record = records[index++]
    const current = useTrackDownloads
      .getState()
      .readyRecords.find((item) => item.trackId === record.trackId)
    if (current && current.fileName === record.fileName) {
      const file = downloadFile(record.fileName)
      let valid = false
      try {
        valid = !!file?.exists && file.md5 === record.checksum
      } catch {}
      if (!valid) {
        getMusicRepository().updateDownloadStatus(record.trackId, 'queued')
        deleteDownloadFile(record.fileName)
        useTrackDownloads.getState().refresh()
      }
    }
    handle = setTimeout(verifyNext, 25)
  }
  handle = setTimeout(verifyNext, 250)
  return () => {
    stopped = true
    clearTimeout(handle)
  }
}
