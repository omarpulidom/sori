import { Directory, File, Paths } from 'expo-file-system'
import { Alert } from 'react-native'
import { z } from 'zod'
import { create } from 'zustand'
import { type CatalogItem, CatalogItemSchema } from '@/api/Catalog/Catalog.Schemas'
import { beginWork, measureWork } from '@/lib/diagnostics/performance'
import { downloadDatesBySet, downloadIndex, transferIndex, warmIndex } from '@/lib/downloadIndex'
import { DownloadRecordings, downloadIdentity } from '@/lib/downloadRecordings'
import { knownMessage, translateNow } from '@/lib/i18n'
import { type PlayerTrack, readTrackItem } from '@/lib/musicData'
import { getMusicRepository } from '@/lib/musicDb/database'
import type { DownloadRecord } from '@/lib/musicDb/models'
import { MUSIC_TRACK_PREFIX } from '@/lib/musicDb/models'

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

export function findDownload(
  records: readonly DownloadRecord[],
  trackId: string,
  item?: CatalogItem,
) {
  if (!records.length) return
  const index = downloadIndex(records)
  const direct = index.byId.get(trackId)
  if (direct) return direct
  const alias = trackId.startsWith(MUSIC_TRACK_PREFIX)
    ? index.linked(trackId.slice(MUSIC_TRACK_PREFIX.length))
    : undefined
  const song = alias ?? item ?? readTrackItem(trackId)
  const match = alias ?? (song && index.match(downloadIdentity(song)))
  return match ? index.byId.get(MUSIC_TRACK_PREFIX + match.id) : undefined
}

type Refresh = 'refresh' | 'delta' | 'missing_file' | 'hydrate'
type Snapshot = {
  records: DownloadRecord[]
  readyRecords: DownloadRecord[]
  trackIds: ReadonlySet<string>
  progress: Record<string, number | undefined>
}
let cursor:
  | {
      repository: ReturnType<typeof getMusicRepository>
      records: DownloadRecord[]
      revision: number
      external?: number
    }
  | undefined

function refreshState(previous: Snapshot, mode: Refresh = 'delta') {
  const repository = getMusicRepository()
  const last =
    cursor?.repository === repository && cursor.records === previous.records ? cursor : undefined
  const external =
    mode === 'delta' && last
      ? last.external
      : mode === 'delta'
        ? repository.initialDataVersion
        : repository.dataVersion()
  const changes = last && repository.downloadChangesSince(last.revision)
  const reason =
    mode === 'hydrate' || mode === 'missing_file'
      ? mode
      : !last
        ? 'hydrate'
        : last.external !== undefined && last.external !== external
          ? 'external'
          : !changes
            ? 'revision_gap'
            : 'delta'
  return measureWork(
    'download_refresh',
    (fields) => {
      const ids = reason === 'delta' ? changes : undefined
      const rows = repository.readDownloads(
        ids && [
          ...ids,
        ],
      )
      let records = rows
      if (ids) {
        const replacements = new Map(
          rows.map((r) => [
            r.trackId,
            r,
          ]),
        )
        records = previous.records
        if (ids.size) {
          const merged: DownloadRecord[] = []
          for (const old of records) {
            if (!ids.has(old.trackId)) {
              merged.push(old)
              continue
            }
            const next = replacements.get(old.trackId)
            replacements.delete(old.trackId)
            if (next) merged.push(JSON.stringify(next) === JSON.stringify(old) ? old : next)
          }
          merged.push(...replacements.values())
          if (replacements.size) merged.sort((a, b) => a.requestedAt - b.requestedAt)
          if (merged.length !== records.length || merged.some((r, i) => r !== records[i]))
            records = merged
        }
      }
      let readyRecords = previous.readyRecords
      let trackIds = previous.trackIds
      let progress = previous.progress
      if (records !== previous.records) {
        const ready = records.filter((r) => r.status === 'ready')
        if (
          !ids ||
          ready.length !== readyRecords.length ||
          ready.some((r, i) => r !== readyRecords[i])
        ) {
          if (
            !ids ||
            ready.length !== readyRecords.length ||
            ready.some(
              (r, i) =>
                r.trackId !== readyRecords[i].trackId ||
                r.requestedAt !== readyRecords[i].requestedAt,
            )
          ) {
            trackIds = new Set(ready.map((r) => r.trackId))
            downloadDatesBySet.set(
              trackIds,
              new Map(
                ready.map((r) => [
                  r.trackId,
                  r.requestedAt,
                ]),
              ),
            )
          }
          readyRecords = ready
        }
        if (ids) {
          const updated = records.filter((record) => ids.has(record.trackId))
          transferIndex(previous.records, records, ids, updated)
          transferIndex(
            previous.readyRecords,
            readyRecords,
            ids,
            updated.filter((record) => record.status === 'ready'),
          )
        }
      }
      for (const id of Object.keys(progress)) {
        if (ids && !ids.has(id)) continue
        if (rows.some((r) => r.trackId === id && r.status === 'downloading')) continue
        if (progress === previous.progress)
          progress = {
            ...progress,
          }
        delete progress[id]
      }
      cursor = {
        repository,
        records,
        revision: repository.getDownloadRevision(),
        external,
      }
      if (reason === 'external' || reason === 'revision_gap') repository.invalidateCatalog()
      fields.count = rows.length
      fields.ready = readyRecords.length
      fields.cacheHit = records === previous.records
      fields.incremental = !!ids
      return {
        records,
        readyRecords,
        trackIds,
        progress,
      }
    },
    reason,
  )
}

type Input = Pick<PlayerTrack, 'id' | 'catalogItem'>
type Batch = {
  tracks: readonly Input[]
  scope?: string
  id?: number
  restored: boolean
  cancelled: boolean
  work: ReturnType<typeof beginWork>
  started: number
}
const jobs = new Map<Batch, Promise<void>>()
const sliceSize = 128

// Index existing recordings first, then known durations, then incomplete
// search results. Resolve output in original selection order.
function* prepare(batch: Batch) {
  const { tracks, work } = batch
  const fields = work.fields
  const repository = getMusicRepository()
  const records = useTrackDownloads.getState().records
  const single = tracks.length === 1 ? warmIndex(records) : undefined
  const index = new DownloadRecordings<CatalogItem>()
  const existing = new Set<string>()
  const identities: ReturnType<typeof downloadIdentity>[] = []
  const resolved = new Map<string, CatalogItem>()
  const baselineComparisons = single?.comparisons ?? 0
  let normalizeMs = 0,
    compareMs = 0
  for (let i = 0; !single && i < records.length; i += sliceSize) {
    const start = performance.now()
    const page = records.slice(i, i + sliceSize)
    const items = repository.readCatalogByIds(
      'song',
      page.map((r) => r.trackId),
    )
    for (const record of page) {
      const song = items.get(record.trackId)
      if (!song) continue
      existing.add(song.id)
      index.add(downloadIdentity(song), song)
    }
    normalizeMs += performance.now() - start
    yield
  }
  for (let i = 0; i < tracks.length; i += sliceSize) {
    const start = performance.now()
    const page = tracks.slice(i, i + sliceSize)
    const missing = repository.readCatalogByIds(
      'song',
      page.filter((t) => !t.catalogItem).map((t) => t.id),
    )
    for (const track of page) {
      const song = track.catalogItem ?? missing.get(track.id)
      if (song?.kind === 'song') {
        const identity = downloadIdentity(song)
        index.considerAlbum(identity)
        identities.push(identity)
      }
    }
    normalizeMs += performance.now() - start
    yield
  }
  for (const known of [
    true,
    false,
  ]) {
    for (let i = 0; i < identities.length; i += sliceSize) {
      const start = performance.now()
      for (const identity of identities.slice(i, i + sliceSize)) {
        const { song } = identity
        if (Boolean(song.durationMs) !== known || resolved.has(song.id)) continue
        const cached = single?.match(identity)
        if (cached) existing.add(cached.id)
        const match = cached ?? index.match(identity)
        if (!match) index.add(identity, song)
        else index.link(song, match)
        resolved.set(song.id, match ?? song)
      }
      compareMs += performance.now() - start
      yield
    }
  }
  const selected = new Map<string, CatalogItem>()
  for (const { song } of identities) {
    const target = resolved.get(song.id)
    if (target) selected.set(target.id, target)
  }
  if (!selected.size) throw new Error('No hay canciones disponibles para descargar.')
  fields.comparisons = index.comparisons + ((single?.comparisons ?? 0) - baselineComparisons)
  fields.normalizeMs = normalizeMs
  fields.compareMs = compareMs
  fields.uniqueCount = selected.size
  const songs = Array.from(selected.values())
  let writeMs = 0
  if (batch.id !== undefined) {
    const additions = songs.filter((song) => !existing.has(song.id))
    for (let i = 0; i < additions.length; i += sliceSize) {
      const start = performance.now()
      repository.rememberCatalogSongs(additions.slice(i, i + sliceSize))
      writeMs += performance.now() - start
      yield
    }
  }
  if (batch.cancelled) return
  const commit = performance.now()
  repository.requestDownloads(songs, batch.scope, batch.id)
  fields.writeMs = writeMs + performance.now() - commit
  const publish = performance.now()
  const store = useTrackDownloads
  const state = refreshState(store.getState())
  const requestedIds = state.records
    .filter(
      (record) =>
        record.status !== 'ready' && selected.has(record.trackId.slice(MUSIC_TRACK_PREFIX.length)),
    )
    .map((record) => record.trackId)
  fields.pending = requestedIds.length
  store.setState({
    ...state,
    ...(!batch.restored && requestedIds.length
      ? {
          requestedIds,
          requestStarted: batch.started,
        }
      : {}),
  })
  fields.publishMs = performance.now() - publish
}

function showRequestError(error: unknown) {
  Alert.alert(
    translateNow('No se pudo iniciar la descarga'),
    translateNow(knownMessage(error, 'Inténtalo de nuevo.')),
  )
}

function updatePreparing() {
  useTrackDownloads.setState({
    preparing: Array.from(jobs.keys())
      .filter((job) => !job.cancelled)
      .map(({ scope, tracks }) => ({
        scope,
        tracks,
      })),
  })
}

function submit(tracks: readonly Input[], scope?: string, restoredId?: number): Promise<void> {
  for (const [job, pending] of jobs) {
    if (job.cancelled || job.scope !== scope) continue
    if (
      restoredId !== undefined
        ? job.id === restoredId
        : job.tracks === tracks ||
          (job.tracks.length === tracks.length &&
            tracks.every((track, i) => track.id === job.tracks[i].id))
    )
      return pending
  }
  const work = beginWork('download_prepare')
  work.fields.count = tracks.length
  work.fields.restored = restoredId !== undefined
  const batch: Batch = {
    tracks,
    scope,
    id: restoredId,
    restored: restoredId !== undefined,
    cancelled: false,
    work,
    started: performance.now(),
  }
  const previous = Array.from(jobs.values()).at(-1)
  const records = useTrackDownloads.getState().records
  const deferred =
    !!previous ||
    batch.restored ||
    tracks.length > 32 ||
    (records.length > sliceSize && !(tracks.length === 1 && warmIndex(records)))
  async function execute() {
    let outcome: 'ok' | 'error' | 'cancelled' = 'ok'
    try {
      if (deferred) {
        if (batch.id === undefined) {
          const stage = performance.now()
          batch.id = work.run(() => getMusicRepository().stageDownloadBatch(tracks, scope))
          work.fields.stageMs = performance.now() - stage
        }
        if (previous) await previous
        await new Promise((resolve) => setTimeout(resolve, 0))
      }
      let inputs = batch.tracks
      let plan = prepare(batch)
      while (!batch.cancelled) {
        // A track removed during a yield also disappears from the durable input.
        if (batch.tracks !== inputs) {
          inputs = batch.tracks
          plan = prepare(batch)
        }
        const done = work.run(() => {
          const start = performance.now()
          do {
            if (plan.next().done) return true
          } while (!deferred || performance.now() - start < 8)
          return false
        })
        if (done) return
        await new Promise((resolve) => setTimeout(resolve, 0))
      }
      outcome = 'cancelled'
    } catch (error) {
      outcome = 'error'
      if (batch.id !== undefined) {
        try {
          getMusicRepository().cancelDownloadBatch(batch.id)
        } catch {
          /* A failed rollback can be retried at launch. */
        }
      }
      showRequestError(error)
    } finally {
      work.finish(outcome)
      if (jobs.delete(batch)) updatePreparing()
    }
  }
  const pending = execute()
  if (deferred && batch.id !== undefined) {
    jobs.set(batch, pending)
    updatePreparing()
  }
  return pending
}

const batchSchema = z.array(
  z.object({
    id: z.string(),
    catalogItem: CatalogItemSchema.optional(),
  }),
)

export function resumeDownloadBatches() {
  return Promise.all(
    getMusicRepository()
      .pendingDownloadBatches()
      .map((row) => {
        try {
          const tracks = batchSchema.parse(JSON.parse(row.tracks_json))
          return submit(tracks, row.scope ?? undefined, row.id)
        } catch (error) {
          getMusicRepository().cancelDownloadBatch(row.id)
          showRequestError(error)
          return Promise.resolve()
        }
      }),
  )
}

export const useTrackDownloads = create<{
  offline: boolean
  requestedIds: string[]
  requestStarted?: number
  preparing: readonly Pick<Batch, 'scope' | 'tracks'>[]
  records: DownloadRecord[]
  readyRecords: DownloadRecord[]
  trackIds: ReadonlySet<string>
  progress: Record<string, number | undefined>
  refresh: (mode?: Refresh) => void
  setProgress: (id: string, progress?: number) => void
  request: (tracks: readonly PlayerTrack[], scope?: string) => Promise<void>
  retry: (id: string) => void
  cancelPreparation: (tracks: readonly Input[]) => void
  remove: (
    kind: 'track' | 'album' | 'playlist' | 'songs',
    id: string,
    mode?: 'ready' | 'pending',
  ) => void
}>((set, get) => ({
  offline: false,
  requestedIds: [],
  preparing: [],
  records: [],
  readyRecords: [],
  trackIds: new Set(),
  progress: {},
  refresh: (mode = 'refresh') => {
    const previous = get()
    const next = refreshState(previous, mode)
    if (next.records !== previous.records || next.progress !== previous.progress) set(next)
  },
  setProgress: (id, progress) =>
    set((state) =>
      state.progress[id] === progress
        ? state
        : {
            progress: {
              ...state.progress,
              [id]: progress,
            },
          },
    ),
  request: (tracks, scope) => submit(tracks, scope),
  retry: (id) => {
    getMusicRepository().updateDownloadStatus(id, 'queued')
    set({
      ...refreshState(get()),
      requestStarted: performance.now(),
      requestedIds: [
        id,
      ],
    })
  },
  cancelPreparation: (tracks) => {
    const batch = Array.from(jobs.keys()).find((job) => job.tracks === tracks && !job.cancelled)
    if (batch?.id === undefined) return
    try {
      getMusicRepository().cancelDownloadBatch(batch.id)
      batch.cancelled = true
      updatePreparing()
    } catch {
      Alert.alert(
        translateNow('No se pudo eliminar la descarga'),
        translateNow('Inténtalo de nuevo.'),
      )
    }
  },
  remove: (kind, id, mode) => {
    try {
      if (mode !== 'ready')
        for (const batch of jobs.keys()) {
          if (batch.cancelled || batch.id === undefined) continue
          if (kind === 'track') {
            const remaining = batch.tracks.filter((track) => track.id !== id)
            if (remaining.length === batch.tracks.length) continue
            if (remaining.length) {
              getMusicRepository().updateDownloadBatch(batch.id, remaining)
              batch.tracks = remaining
              continue
            }
          } else if (batch.scope !== `${kind}:${id}`) continue
          getMusicRepository().cancelDownloadBatch(batch.id)
          batch.cancelled = true
        }
      if (jobs.size) updatePreparing()
      const record = kind === 'track' ? findDownload(get().records, id) : undefined
      const removed =
        kind === 'track'
          ? record
            ? getMusicRepository().removeDownloads(undefined, record.trackId, mode)
            : []
          : getMusicRepository().removeDownloads(`${kind}:${id}`, undefined, mode)
      for (const item of removed) {
        deleteDownloadFile(item.fileName)
      }
      get().refresh('delta')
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
    useTrackDownloads.getState().refresh('missing_file')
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
  // The splash preload may already have hydrated this repository. Check the
  // revision before validating files without replacing an identical ready set.
  useTrackDownloads.getState().refresh()
  const initial = useTrackDownloads.getState().records
  let invalid = false
  let interrupted = false
  for (const record of initial) {
    if (record.status === 'ready') {
      const file = downloadFile(record.fileName)
      if (!file?.exists || file.size !== record.byteSize) {
        invalid = true
        repository.updateDownloadStatus(record.trackId, 'queued')
        deleteDownloadFile(record.fileName)
      }
    } else if (record.status === 'downloading' || record.status === 'waiting') {
      interrupted = true
      repository.updateDownloadStatus(record.trackId, 'queued')
    }
  }
  if (invalid || interrupted)
    useTrackDownloads.getState().refresh(invalid ? 'missing_file' : 'delta')
  const snapshot = useTrackDownloads.getState()
  if (downloadDirectory.exists) {
    const names = new Set(snapshot.records.map((record) => record.fileName))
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
  void resumeDownloadBatches()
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
        useTrackDownloads.getState().refresh('missing_file')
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
