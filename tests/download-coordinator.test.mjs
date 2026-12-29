import { Database } from 'bun:sqlite'
import { afterEach, beforeEach, expect, mock, test } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { MusicRepository } from '../src/lib/musicDb/repository'

let db, repo, root, stop, network, lifecycle, online, hold, attempts, events
const files = new Map()
const paths = {
  document: 'mock',
  availableDiskSpace: 1e9,
}
const app = {
  currentState: 'active',
  addEventListener: (_, fn) => {
    lifecycle = fn
    return {
      remove() {},
    }
  },
}
class File {
  constructor(_, name) {
    this.name = name
  }
  get exists() {
    return files.has(this.name)
  }
  get size() {
    return files.get(this.name)?.byteSize
  }
  get md5() {
    return files.get(this.name)?.checksum
  }
  delete() {
    files.delete(this.name)
  }
}
mock.module('expo-file-system', () => ({
  File,
  Directory: class {
    exists = true
    list() {
      return [
        ...files.keys(),
      ].map((n) => new File(null, n))
    }
  },
  Paths: paths,
}))
mock.module('expo-audio', () => ({
  createAudioPlayer: () => {
    throw Error('unexpected player')
  },
}))
mock.module('react-native', () => ({
  AppState: app,
  Platform: {
    OS: 'ios',
    Version: '26',
  },
  Alert: {
    alert: () => {
      throw Error('unexpected alert')
    },
  },
}))
mock.module('react-native-nitro-modules', () => ({
  NitroModules: {
    hasHybridObject: () => false,
  },
}))
mock.module('../src/lib/mmkv/stores', () => ({
  storageMMKV: {
    getString: () => undefined,
    set() {},
    remove() {},
  },
}))
mock.module('../src/lib/mmkv', () => ({
  zustandMMKVStorage: {
    getItem: () => null,
    setItem() {},
    removeItem() {},
  },
}))
mock.module('../src/lib/musicDb/database', () => ({
  getMusicRepository: () => repo,
}))
mock.module('../src/lib/diagnostics', () => ({
  diagnosticsAvailable: false,
  diagnostic: (_, name, data) =>
    events.push({
      name,
      data,
    }),
  diagnosticFailure: (_, name) =>
    events.push({
      name,
    }),
}))
mock.module('../src/lib/i18n', () => ({
  translateNow: (x) => x,
  knownMessage: (_, m) => m,
}))
mock.module('../src/store/viewPreferences', () => ({
  useViewPreferences: {
    getState: () => ({
      autoDownloadLibrary: false,
    }),
  },
}))
mock.module('../src/lib/audio/libraryDownloads', () => ({
  startLibraryDownloads: () => () => {},
}))
mock.module('../src/lib/audio/playback', () => ({
  getCachedPlaybackAudio: () => undefined,
  getActiveProgressiveAudio: () => undefined,
}))
mock.module('../src/lib/audio/nativeAudioRegistry', () => ({
  configureNativeAudioRegistry() {},
  nativeAudioRegistry: {
    downloadNetworkConnected: () => online,
    addListener: (_, fn) => {
      network = fn
      return {
        remove() {},
      }
    },
    planDownload: async (ids, deferred, blocked) =>
      blocked ? undefined : ids.find((id) => !deferred.includes(id)),
    persistDownload: async (id, _, name) => {
      const asset = {
        durationMs: 180000,
        byteSize: 256,
        checksum: id,
      }
      files.set(name, asset)
      return asset
    },
  },
}))
mock.module('../src/lib/audio/sabrAudio', () => ({
  resolveSabrAudio: async (id, signal, _mint, _item, progress) => {
    attempts.push(id)
    progress(128, 256)
    if (hold)
      await new Promise((_, reject) =>
        signal.addEventListener('abort', () => reject(Error('cancelled')), {
          once: true,
        }),
      )
    return {
      providerId: id,
      registrySourceId: id,
      file: {
        size: 256,
      },
      durationMs: 180000,
    }
  },
}))
const { startDownloads } = await import('../src/lib/audio/downloads')
const { useTrackDownloads: store, acquireDownloadedAudio } = await import(
  '../src/store/trackDownloads'
)
const { usePlayerStore: player } = await import('../src/store/player')
const state = store.getState
function open() {
  db = new Database(join(root, 'music.db'))
  repo = new MusicRepository({
    execSync: (s) => db.exec(s),
    runSync: (s, ...args) => {
      const v = db.query(s).run(...args)
      return {
        changes: v.changes,
        lastInsertRowId: v.lastInsertRowid,
      }
    },
    getAllSync: (s, ...args) => db.query(s).all(...args),
    getFirstSync: (s, ...args) => db.query(s).get(...args),
    withTransactionSync: (task) => db.transaction(task)(),
  })
}
function tracks(n) {
  return Array.from(
    {
      length: n,
    },
    (_, i) => ({
      id: `youtube-music:${i}`,
      durationMs: 180000,
      catalogItem: {
        kind: 'song',
        provider: 'youtube-music',
        id: String(i),
        title: `Song ${i}`,
        subtitle: 'Test',
        durationMs: 180000,
      },
    }),
  )
}
function start() {
  stop = startDownloads(async () => new Uint8Array())
}
function connect(value) {
  online = value
  network({
    connected: value,
  })
}
async function until(predicate) {
  const deadline = performance.now() + 3000
  while (!predicate()) {
    if (performance.now() > deadline) throw Error(`timeout: ${JSON.stringify(events.slice(-5))}`)
    await Bun.sleep(2)
  }
}
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'sori-p02-'))
  open()
  files.clear()
  events = []
  attempts = []
  online = true
  hold = false
  paths.availableDiskSpace = 1e9
  app.currentState = 'active'
  player.setState(player.getInitialState(), true)
  store.setState(store.getInitialState(), true)
})
afterEach(() => {
  stop?.()
  stop = undefined
  db.close()
  rmSync(root, {
    recursive: true,
    force: true,
  })
})

test('overlapping playlists transfer once and the remaining offline file survives until released', async () => {
  start()
  const items = tracks(3)
  await state().request(items.slice(0, 2), 'playlist:a')
  await state().request(items.slice(1), 'playlist:b')
  await until(() => state().readyRecords.length === 3)
  expect(attempts).toEqual([
    '0',
    '1',
    '2',
  ])
  connect(false)
  state().remove('playlist', 'a')
  const local = acquireDownloadedAudio(items[1])
  expect(local?.local).toBe(true)
  expect(state().records[0].scopes).toEqual([
    'playlist:b',
  ])
  state().remove('playlist', 'b')
  expect(local.file.exists).toBe(true)
  local.release()
  expect(files.size).toBe(0)
  expect(attempts).toHaveLength(3)
})

test('interrupted transfer waits offline and resumes once on foreground connectivity', async () => {
  hold = true
  start()
  await state().request(tracks(2), 'playlist:test')
  await until(() => attempts.length === 1)
  app.currentState = 'background'
  lifecycle('background')
  connect(false)
  await until(() => state().records[0].status === 'waiting')
  expect(files.size).toBe(0)
  hold = false
  online = true
  app.currentState = 'active'
  lifecycle('active')
  await until(() => state().readyRecords.length === 2)
  expect(attempts).toEqual([
    '0',
    '0',
    '1',
  ])
  expect(files.size).toBe(2)
  expect(events.some((e) => e.name === 'download_first_transfer')).toBe(true)
})

test('removal aborts in-flight work without resurrecting the file or queue', async () => {
  hold = true
  start()
  await state().request(tracks(1), 'playlist:test')
  await until(() => attempts.length === 1)
  state().remove('playlist', 'test')
  await until(() => events.some((e) => e.name === 'transfer_cancelled'))
  expect(repo.readDownloads()).toEqual([])
  expect(files.size).toBe(0)
})

test('low space stops before transfer, then manual retry succeeds', async () => {
  paths.availableDiskSpace = 100
  start()
  await state().request(tracks(1))
  await until(() => state().records[0].status === 'failed')
  expect(attempts).toHaveLength(0)
  paths.availableDiskSpace = 1e9
  state().retry(state().records[0].trackId)
  await until(() => state().readyRecords.length === 1)
  expect(attempts).toEqual([
    '0',
  ])
})

test('reopening SQLite restores a staged batch plus interrupted records and preserves verified assets', async () => {
  const items = tracks(4)
  repo.requestDownloads(
    items.slice(0, 2).map((t) => t.catalogItem),
    'playlist:a',
  )
  repo.updateDownloadStatus(items[0].id, 'downloading')
  const asset = {
    fileName: 'sori-existing.m4a',
    durationMs: 180000,
    byteSize: 256,
    checksum: '1',
    providerId: '1',
  }
  files.set(asset.fileName, asset)
  repo.completeDownload(items[1].id, asset)
  repo.stageDownloadBatch(items.slice(1), 'playlist:b')
  db.close()
  open()
  start()
  await until(() => state().readyRecords.length === 4)
  expect(attempts).toEqual([
    '0',
    '2',
    '3',
  ])
  expect(repo.pendingDownloadBatches()).toEqual([])
  expect(repo.readDownloads()[1].scopes).toEqual([
    'playlist:a',
    'playlist:b',
  ])
  expect(db.query('PRAGMA foreign_key_check').all()).toEqual([])
})

test('pause, next and seek execute while a large request is pending', async () => {
  online = false
  start()
  const items = tracks(1000)
  repo.rememberCatalogItems(items.map((t) => t.catalogItem))
  player.getState().playQueue(items.slice(0, 3))
  player.getState().reportPlayback(true, 1000, 180000)
  const started = performance.now()
  const control = new Promise((resolve) =>
    setTimeout(() => {
      const pending = state().preparing.length
      player.getState().togglePlaying()
      const paused = !player.getState().playRequested
      player.getState().next()
      player.getState().seek(items[1].id, 25000)
      resolve({
        pending,
        paused,
        delay: performance.now() - started,
      })
    }, 0),
  )
  const job = state().request(items, 'playlist:large')
  const afterTap = new Promise((resolve) =>
    setTimeout(() => resolve(performance.now() - started), 0),
  )
  expect(state().request(items, 'playlist:large')).toBe(job)
  const result = await control
  expect(result.pending).toBe(1)
  expect(result.paused).toBe(true)
  expect(player.getState().trackIndex).toBe(1)
  expect(player.getState().positionMs).toBe(25000)
  await job
  const total = performance.now() - started
  const nextTurn = await afterTap
  if (process.env.SORI_BENCH === '1')
    console.log(
      'P02_TIMES',
      JSON.stringify({
        controls: result.delay,
        nextTurn,
        total,
      }),
    )
  expect(state().records.length).toBe(1000)
  expect(attempts).toHaveLength(0)
})

test('a new playback selection preempts an active transfer and allows it to resume once playing', async () => {
  hold = true
  start()
  const items = tracks(3)
  await state().request(
    [
      items[0],
    ],
    'playlist:active',
  )
  await until(() => attempts.length === 1)
  player.getState().playQueue(items.slice(1))
  await until(() => events.some((e) => e.name === 'transfer_cancelled'))
  expect(state().records[0].status).toBe('queued')
  expect(player.getState().queue[0].id).toBe(items[1].id)
  hold = false
  player.getState().reportPlayback(true, 500, 180000)
  await until(() => state().readyRecords.length === 1)
  expect(attempts).toEqual([
    '0',
    '0',
  ])
  expect(player.getState().isPlaying).toBe(true)
  expect(files.size).toBe(1)
})

test('P03 offline restart retains favorites, verifies files and reconciles external writes', () => {
  const items = tracks(3)
  const id = items[0].id
  repo.requestDownloads(
    items.map((t) => t.catalogItem),
    'playlist:test',
  )
  repo.writeTrackLibrary({
    favoriteIds: [
      id,
    ],
    membershipById: {},
    addedAtById: {},
  })
  for (const [i, t] of items.entries()) {
    const asset = {
      fileName: `sori-local-${i}.m4a`,
      durationMs: 180000,
      byteSize: 256,
      checksum: '1',
      providerId: String(i),
    }
    repo.completeDownload(t.id, asset)
    if (i !== 2) files.set(asset.fileName, asset)
  }
  db.close()
  open()
  online = false
  start()
  expect(state().offline).toBe(true)
  expect([
    ...state().trackIds,
  ]).toEqual([
    id,
    items[1].id,
  ])
  expect(state().records[2].status).toBe('queued')
  const local = acquireDownloadedAudio(items[0])
  expect(local?.file.exists).toBe(true)
  local.release()
  files.delete('sori-local-0.m4a')
  expect(acquireDownloadedAudio(items[0])).toBeUndefined()
  expect(state().trackIds.has(id)).toBe(false)
  expect(repo.readTrackLibrary().favoriteIds).toEqual([
    id,
  ])
  const external = new Database(join(root, 'music.db'))
  try {
    external.query("UPDATE audio_downloads SET status='failed' WHERE track_id=?").run(items[1].id)
  } finally {
    external.close()
  }
  lifecycle('active')
  expect(state().records).toEqual(repo.readDownloads())
  expect(state().readyRecords).toHaveLength(0)
  expect(attempts).toEqual([])
})

test('P04 splash preload, offline validation and first Home activation reuse one album snapshot', async () => {
  const [t] = tracks(1)
  t.catalogItem.album = {
    id: 'only',
    title: 'Offline',
  }
  t.catalogItem.artworkUri = 'https://example.com/only.jpg'
  repo.requestDownloads([
    t.catalogItem,
  ])
  const asset = {
    fileName: 'sori-only.m4a',
    durationMs: 180000,
    byteSize: 256,
    checksum: '1',
    providerId: '0',
  }
  files.set(asset.fileName, asset)
  repo.completeDownload(t.id, asset)
  const dates = {},
    library = repo.readTrackLibrary(),
    playlists = []
  const covers = []
  mock.module('../src/components/Elements/Artwork/Artwork', () => ({
    preloadArtworkSource: async (source) => {
      covers.push(source)
      return true
    },
  }))
  mock.module('../src/store/albumLibrary', () => ({
    useAlbumLibrary: {
      getState: () => ({
        addedAtById: dates,
      }),
    },
  }))
  mock.module('../src/store/trackLibrary', () => ({
    useTrackLibrary: {
      getState: () => library,
    },
  }))
  mock.module('../src/store/playlists', () => ({
    usePlaylistStore: {
      getState: () => ({
        playlists,
      }),
    },
  }))
  const { preloadInitialHomeAlbumArtwork, initialHomeAlbum } = await import(
    '../src/lib/homeAlbumArtwork'
  )
  const { getLibraryAlbums } = await import('../src/lib/musicData')
  const original = repo.readDownloads.bind(repo)
  let hydrations = 0
  repo.readDownloads = (ids) => {
    if (!ids) hydrations++
    return original(ids)
  }
  preloadInitialHomeAlbumArtwork()
  const before = initialHomeAlbum()
  const downloaded = state().trackIds
  expect(before.id).toBe('only')
  online = false
  start()
  expect(state().trackIds).toBe(downloaded)
  expect(initialHomeAlbum()).toBe(before)
  expect(getLibraryAlbums(dates, library, playlists, downloaded)[0]).toBe(before)
  expect(hydrations).toBe(1)
  expect(covers).toEqual([
    {
      uri: t.catalogItem.artworkUri,
    },
  ])
})
