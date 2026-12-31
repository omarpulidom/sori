import { afterEach, beforeEach, expect, mock, test } from 'bun:test'

const library = 'file:///document/sori-library-artwork/'
const session = 'file:///cache/sori-artwork-session/'
const uri = (n) => `https://example.com/${n}.jpg`
const disk = new Map()
const index = new Map()
let retained, queue, releases, overrides, calls, scans, lists, deleted, failures, stop
let allowed, failDelete, failCopy, offline, afterList, afterRead
globalThis.__DEV__ = false

class File {
  constructor(parent, name) {
    this.uri = name ? `${parent.uri}/${name}` : parent
    this.name = this.uri.split('/').at(-1)
  }
  get exists() {
    return disk.has(this.uri)
  }
  get size() {
    return disk.get(this.uri)?.size ?? 0
  }
  delete() {
    if (failDelete) throw Error('read only')
    disk.delete(this.uri)
    deleted.push(this.uri)
  }
  async copy(destination) {
    if (failCopy && destination.uri.startsWith(library)) {
      disk.set(destination.uri, {
        size: 1,
      })
      throw Error('interrupted')
    }
    disk.set(destination.uri, disk.get(this.uri))
  }
  static async downloadFileAsync(remote, destination) {
    calls.push(remote)
    if (offline) throw Error('offline')
    await Bun.sleep(1)
    disk.set(destination.uri, {
      size: 128,
      remote,
    })
  }
}
class Directory {
  constructor(root, name) {
    this.uri = `${root}/${name}`
  }
  create() {}
  get exists() {
    return true
  }
  list() {
    lists++
    const files = [
      ...disk.keys(),
    ]
      .filter((key) => key.startsWith(this.uri))
      .map((path) => new File(path))
    afterList?.(this.uri)
    return files
  }
}
mock.module('expo-file-system', () => ({
  Directory,
  File,
  Paths: {
    document: 'file:///document',
    cache: 'file:///cache',
  },
}))
mock.module('expo-image', () => ({
  Image: {
    loadAsync: async (path, options) => {
      const blob = disk.get(path)
      if (!blob || blob.corrupt) throw Error('decode failed')
      return {
        ...blob,
        width: options?.maxWidth ?? 2048,
        height: options?.maxHeight ?? 2048,
        scale: 1,
        release() {},
      }
    },
    writeToCacheAsync: async (image, key) => disk.set(`file:///${key}`, image),
    getCachePathAsync: async (key) => `file:///${key}`,
    clearDiskCache: async () => true,
  },
}))
mock.module('react-native-mmkv', () => ({
  createMMKV: () => ({
    getString: (key) => index.get(key),
    contains: (key) => index.has(key),
    set: (key, value) => index.set(key, value),
    remove: (key) => index.delete(key),
    getAllKeys: () => [
      ...index.keys(),
    ],
  }),
}))
mock.module('../src/lib/diagnostics', () => ({
  diagnostic: () => {},
  diagnosticFailure: (_, event) => failures.push(event),
}))
mock.module('../src/api/Catalog/Catalog.NewReleasesCache', () => ({
  readNewReleaseArtistArtwork: () =>
    releases.map((artworkUri) => ({
      artworkUri,
    })),
}))
mock.module('../src/store/songArtwork', () => ({
  readSongArtworkUris: () => overrides,
}))
mock.module('../src/lib/musicDb/database', () => ({
  getMusicRepository: () => ({
    async *libraryArtworkPages() {
      scans++
      const snapshot = retained.slice()
      for (let i = 0; i < snapshot.length; i += 64) {
        yield snapshot.slice(i, i + 64)
        afterRead?.()
      }
    },
  }),
}))
const wait = async (fn) => {
  const deadline = performance.now() + 3000
  while (!fn()) {
    if (performance.now() > deadline) throw Error('maintenance did not settle')
    await Bun.sleep(5)
  }
}
function seed(cache, n) {
  const name = `old-${n}.img`
  index.set(cache.artworkKey(uri(n)), name)
  disk.set(library + name, {
    size: 128,
    remote: uri(n),
  })
  return library + name
}
function start(cache) {
  cache.initializeArtworkCache()
  stop = cache.startArtworkMaintenance({
    canRun: () => allowed,
    queue: () => queue,
  })
}
beforeEach(() => {
  disk.clear()
  index.clear()
  retained = []
  queue = []
  releases = []
  overrides = []
  calls = []
  deleted = []
  failures = []
  allowed = true
  scans = lists = 0
  failDelete = failCopy = offline = false
  afterList = afterRead = undefined
})
afterEach(() => stop?.())

test('a waiting cover sees local availability without starting a request', async () => {
  const cache = await import('../src/lib/artworkCache.ts?watch')
  const cover = uri(1)
  const changes = []
  const stopWatching = cache.subscribeCachedArtwork(cover, () => {
    changes.push(cache.getCachedArtwork(cover))
  })
  expect(cache.getCachedArtwork(cover)).toBeUndefined()
  expect(calls).toEqual([])

  await cache.cacheArtwork(uri(2))
  expect(changes).toEqual([])
  const local = await cache.cacheArtwork(cover)
  expect(changes).toEqual([
    local,
  ])

  cache.discardArtwork(cover, local)
  expect(changes).toEqual([
    local,
    undefined,
  ])
  stopWatching()
  await cache.cacheArtwork(cover)
  expect(changes).toEqual([
    local,
    undefined,
  ])
})

test('P07 first frame skips inventory, bursts coalesce and referenced covers survive purge', async () => {
  const cache = await import('../src/lib/artworkCache.ts?first')
  for (let i = 0; i < 1000; i++) seed(cache, i)
  retained = [
    uri(0),
  ]
  queue = [
    {
      catalogItem: {
        artworkUri: uri(1),
      },
    },
  ]
  releases = [
    uri(2),
  ]
  overrides = [
    uri(3),
  ]
  disk.set(`${session}abandoned.img`, {
    size: 0,
  })
  cache.initializeArtworkCache()
  expect(cache.getCachedArtwork(uri(4))).toBe(`${library}old-4.img`)
  expect([
    scans,
    lists,
  ]).toEqual([
    0,
    0,
  ])
  allowed = false
  start(cache)
  for (let i = 0; i < 100; i++) cache.refreshLibraryArtwork()
  await Bun.sleep(130)
  expect(scans).toBe(0)
  allowed = true
  cache.resumeArtworkMaintenance()
  for (let i = 0; i < 100; i++) cache.refreshLibraryArtwork()
  await wait(() => deleted.length === 996)
  expect(scans).toBe(1)
  expect(lists).toBe(2)
  expect(index.size).toBe(5)
  expect(calls).toEqual([])
  for (let i = 0; i < 5; i++) expect(disk.get(cache.getCachedArtwork(uri(i))).remote).toBe(uri(i))
})

test('P07 late queue references invalidate a purge and critical playback suspends later pages', async () => {
  const cache = await import('../src/lib/artworkCache.ts?references')
  const path = seed(cache, 9)
  const orphan = seed(cache, 10)
  retained = [
    uri(0),
  ]
  seed(cache, 0)
  afterList = (dir) => {
    if (!dir.includes('library')) return
    afterList = undefined
    queue = [
      {
        catalogItem: {
          artworkUri: uri(9),
        },
      },
    ]
    cache.refreshLibraryArtwork()
    allowed = false
  }
  start(cache)
  await wait(() => !allowed)
  expect(deleted).toEqual([])
  allowed = true
  cache.resumeArtworkMaintenance()
  await wait(() => !disk.has(orphan))
  expect(disk.has(path)).toBe(true)
  expect(scans).toBe(2)
})

test('P07 interruption leaves the session copy usable, retries locally and rejects corrupt files', async () => {
  const cache = await import('../src/lib/artworkCache.ts?write')
  retained = [
    uri(0),
  ]
  failCopy = true
  start(cache)
  await wait(() => failures.includes('library_write_failed'))
  const local = cache.getCachedArtwork(uri(0))
  expect(local.startsWith(session)).toBe(true)
  expect(index.size).toBe(0)
  failCopy = false
  offline = true
  cache.refreshLibraryArtwork()
  await wait(() => index.size === 1)
  const persistent = cache.getCachedArtwork(uri(0))
  expect(disk.has(local)).toBe(true)
  expect(persistent.startsWith(library)).toBe(true)
  expect(calls).toHaveLength(1)
  cache.discardArtwork(uri(0), local)
  expect(cache.getCachedArtwork(uri(0))).toBe(persistent)
  disk.get(persistent).corrupt = true
  const { Image } = await import('expo-image')
  await expect(Image.loadAsync(persistent)).rejects.toThrow('decode failed')
  cache.discardArtwork(uri(0), persistent)
  expect(cache.getCachedArtwork(uri(0))).toBeUndefined()
  expect(await cache.cacheArtwork(uri(0))).toBeUndefined()
  offline = false
  const restored = await cache.cacheArtwork(uri(0))
  expect(restored).not.toBe(persistent)
  expect(disk.get(restored).width).toBe(1024)
})

test('P07 a failed purge leaves local lookup and fast repeated requests intact', async () => {
  const cache = await import('../src/lib/artworkCache.ts?purge')
  seed(cache, 0)
  seed(cache, 1)
  retained = [
    uri(0),
    uri(2),
  ]
  failDelete = true
  start(cache)
  await wait(() => failures.includes('purge_failed'))
  await wait(() => !!cache.getCachedArtwork(uri(2)))
  failDelete = false
  expect(cache.getCachedArtwork(uri(0))).toBe(`${library}old-0.img`)
  cache.refreshLibraryArtwork()
  await wait(() => scans === 2)
  expect(disk.has(`${library}old-1.img`)).toBe(true)
  const requested = Array.from(
    {
      length: 300,
    },
    (_, i) => uri(3 + (i % 20)),
  )
  const paths = await Promise.all(requested.map(cache.cacheArtwork))
  expect(new Set(paths).size).toBe(20)
  expect(paths.every((path, i) => disk.get(path)?.remote === requested[i])).toBe(true)
  expect(calls).toHaveLength(21)
})

test('P07 a stale inventory yields to an updated library before deleting anything', async () => {
  const cache = await import('../src/lib/artworkCache.ts?pages')
  retained = Array.from(
    {
      length: 128,
    },
    (_, i) => uri(i),
  )
  for (let i = 0; i < 130; i++) seed(cache, i)
  afterRead = () => {
    afterRead = undefined
    retained.push(uri(128))
    cache.refreshLibraryArtwork()
  }
  start(cache)
  await wait(() => deleted.length > 0)
  expect(deleted).toEqual([
    `${library}old-129.img`,
  ])
  expect(scans).toBe(2)
  expect(lists).toBe(2)
  expect(calls).toHaveLength(0)
})

test('P07 ten offline openings keep the persisted cover immediately available', async () => {
  const original = await import('../src/lib/artworkCache.ts?original')
  const path = seed(original, 0)
  retained = [
    uri(0),
  ]
  offline = true
  for (let i = 0; i < 10; i++) {
    const cache = await import(`../src/lib/artworkCache.ts?opening-${i}`)
    start(cache)
    expect(cache.getCachedArtwork(uri(0))).toBe(path)
    await wait(() => lists === 2 * (i + 1))
    stop()
  }
  expect(calls).toHaveLength(0)
  expect(deleted).toEqual([])
})

test('P09 offline library covers still resolve after eviction and the initial purge', async () => {
  const cache = await import('../src/lib/artworkCache.ts?retention')
  offline = true
  for (let i = 0; i < 1000; i++) {
    const path = seed(cache, i)
    expect(cache.getCachedArtwork(uri(i))).toBe(path)
  }
  const orphan = seed(cache, 1000)
  start(cache)
  await wait(() => deleted.includes(orphan))
  expect(deleted).toEqual([
    orphan,
  ])
  for (let i = 0; i < 1000; i++)
    expect(cache.getCachedArtwork(uri(i))).toBe(`${library}old-${i}.img`)
  expect(calls).toEqual([])
})
