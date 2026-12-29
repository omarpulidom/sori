import { Database } from 'bun:sqlite'
import { afterEach, beforeEach, expect, mock, spyOn, test } from 'bun:test'
import { QueryClient } from '@tanstack/react-query'
import { createStore } from 'zustand/vanilla'
import { MusicRepository } from '../src/lib/musicDb/repository'

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      retry: false,
      gcTime: Infinity,
    },
  },
})
const player = createStore(() => ({
  queue: [],
  trackIndex: 0,
}))
const downloads = createStore(() => ({
  readyRecords: [],
}))
const storage = new Map()
const instrumental = {
  kind: 'instrumental',
  source: 'fixture',
}
let db, repo, reads, requests, lookup, listener, stop
const app = {
  currentState: 'active',
  addEventListener: (_, fn) => {
    listener = fn
    return {
      remove: () => {
        listener = undefined
      },
    }
  },
}
mock.module('react-native', () => ({
  AppState: app,
}))
mock.module('../src/lib/qc', () => ({
  queryClient,
}))
mock.module('../src/lib/musicDb/database', () => ({
  getMusicRepository: () => repo,
}))
mock.module('../src/lib/mmkv', () => ({
  clientStorage: {
    getItem: (k) => storage.get(k),
    setItem: (k, v) => storage.set(k, v),
    removeItem: (k) => storage.delete(k),
  },
}))
mock.module('../src/store/player', () => ({
  usePlayerStore: player,
}))
mock.module('../src/store/trackDownloads', () => ({
  useTrackDownloads: downloads,
  findDownload: (records, id) => records.find((row) => row.trackId === id),
}))
mock.module('../src/lib/musicData', () => ({
  catalogTrack: (item) => ({
    ...item,
    id: `youtube-music:${item.id}`,
    catalogItem: item,
  }),
}))
mock.module('../src/api/Lyrics/Lyrics.Service', () => ({
  LyricsService: {
    get: async (input) => {
      requests.push(input.providerId)
      return lookup(input)
    },
  },
}))
const { startLyricsPrefetch } = await import('../src/api/Lyrics/Lyrics.Prefetch')
const { currentLyricsInput } = await import('../src/api/Lyrics/Lyrics.Cache')
const id = (i) => `youtube-music:t${i}`
const song = (i) => ({
  provider: 'youtube-music',
  kind: 'song',
  id: `t${i}`,
  title: 'Test',
  durationMs: 10000,
  artworkUri: `https://example.com/${i}`,
})
function seed(n, cached = true) {
  const songs = Array.from(
    {
      length: n,
    },
    (_, i) => song(i),
  )
  repo.requestDownloads(songs, 'playlist:one')
  const ready = db.query(
    "UPDATE audio_downloads SET status='ready', file_name=track_id,provider_id=track_id,duration_ms=10000,byte_size=1,checksum='fixture'",
  )
  ready.run()
  if (cached)
    db.query('INSERT INTO download_lyrics SELECT track_id,provider_id,? FROM audio_downloads').run(
      JSON.stringify(instrumental),
    )
  downloads.setState({
    readyRecords: repo.readDownloads(),
  })
  reads = []
}
function foreground() {
  app.currentState = 'background'
  listener('background')
  app.currentState = 'active'
  listener('active')
}
const tick = () => new Promise((resolve) => setImmediate(resolve))
async function wait(fn) {
  const until = Date.now() + 2000
  while (!fn()) {
    if (Date.now() > until) throw Error('lyrics did not settle')
    await Bun.sleep(2)
  }
}
beforeEach(() => {
  reads = []
  requests = []
  db = new Database(':memory:')
  repo = new MusicRepository({
    execSync: (sql) => db.exec(sql),
    runSync: (sql, ...args) => db.query(sql).run(...args),
    async *getEachAsync(sql) {
      yield* db.query(sql).iterate()
    },
    getAllSync: (sql, ...args) => {
      reads.push(sql)
      return db.query(sql).all(...args)
    },
    getFirstSync: (sql, ...args) => {
      reads.push(sql)
      return db.query(sql).get(...args)
    },
    withTransactionSync: (fn) => db.transaction(fn)(),
  })
  player.setState({
    queue: [],
    trackIndex: 0,
    playRequested: false,
    isPlaying: false,
    playbackProviderId: undefined,
  })
  lookup = () => instrumental
  app.currentState = 'active'
})
afterEach(() => {
  stop?.()
  stop = undefined
  queryClient.clear()
  storage.clear()
  db.close()
})

for (const n of [
  1000,
  5000,
])
  test(`P07 ${n} instrumentals use one indexed query per foreground and no catalog lookups`, async () => {
    seed(n)
    for (let i = 0; i < 10; i++) {
      const end = startLyricsPrefetch()
      foreground()
      end()
    }
    expect(reads).toHaveLength(20)
    expect(requests).toEqual([])
    const plan = db
      .query(`EXPLAIN QUERY PLAN ${reads[0]}`)
      .all('', 32)
      .map((r) => r.detail)
    console.log('P07 plan', plan)
    expect(plan.join(' ')).toContain('sqlite_autoindex_download_lyrics')
    expect(plan.join(' ')).toContain('sqlite_autoindex_audio_downloads')
    expect(plan.join(' ')).not.toContain('TEMP B-TREE')
    db.query('UPDATE audio_downloads SET provider_id=? WHERE track_id=?').run('variant', id(3))
    stop = startLyricsPrefetch()
    await tick()
    expect(requests).toEqual([
      'variant',
    ])
    expect(repo.readDownloadLyrics(id(3), 'variant')).toEqual(instrumental)
    foreground()
    expect(requests).toHaveLength(1)
    const pages = []
    for await (const page of repo.libraryArtworkPages()) pages.push(page)
    expect(pages.every((page) => page.length <= 64)).toBe(true)
    expect(pages.flat()).toEqual(repo.readLibraryArtworkUris())
    expect(pages.flat()).toHaveLength(n)
  })

test('P07 paginates misses, defers until playback starts and prioritizes the active variant', async () => {
  seed(73, false)
  const track = {
    ...song(9),
    id: id(9),
  }
  player.setState({
    queue: [
      track,
    ],
    playRequested: true,
    playbackProviderId: id(9),
  })
  stop = startLyricsPrefetch()
  expect(requests).toEqual([])
  player.setState({
    isPlaying: true,
  })
  await wait(() => repo.readPendingLyrics('', 1).length === 0)
  expect(requests[0]).toBe(id(9))
  expect(new Set(requests).size).toBe(73)
  expect(requests).toHaveLength(73)
  expect(JSON.parse(storage.get('sori-current-lyrics-v1')).trackId).toBe(id(9))
  expect(
    currentLyricsInput(track, undefined, 10000, [
      {
        trackId: id(9),
        providerId: 'replacement',
      },
    ]).providerId,
  ).toBe('replacement')
  db.query("UPDATE download_lyrics SET lyrics_json='{' WHERE track_id=?").run(id(4))
  expect(repo.readPendingLyrics('', 1)[0].trackId).toBe(id(4))
  foreground()
  await tick()
  expect(repo.readDownloadLyrics(id(4), id(4))).toEqual(instrumental)
})

test('P07 negative responses and offline errors retry only when due', async () => {
  seed(2, false)
  lookup = ({ id: trackId }) => {
    if (trackId === id(0)) throw Error('offline')
    return null
  }
  let now = Date.now()
  const clock = spyOn(Date, 'now').mockImplementation(() => now)
  try {
    stop = startLyricsPrefetch()
    await tick()
    expect(requests).toEqual([
      id(0),
      id(1),
    ])
    foreground()
    await tick()
    expect(requests).toHaveLength(2)
    lookup = () => instrumental
    now += 61000
    foreground()
    await tick()
    expect(requests).toEqual([
      id(0),
      id(1),
      id(0),
    ])
    now += 240000
    foreground()
    await tick()
    expect(requests.at(-1)).toBe(id(1))
    expect(repo.readPendingLyrics('', 10)).toEqual([])
  } finally {
    clock.mockRestore()
  }
})

test('P07 a removed shared download cannot be recreated by a late response', async () => {
  seed(1, false)
  repo.requestDownloads(
    [
      song(0),
    ],
    'album:two',
  )
  let finish
  lookup = () =>
    new Promise((resolve) => {
      finish = resolve
    })
  stop = startLyricsPrefetch()
  await tick()
  repo.removeDownloads('playlist:one')
  expect(repo.readDownloads()).toHaveLength(1)
  repo.removeDownloads('album:two')
  downloads.setState({
    readyRecords: [],
  })
  finish(instrumental)
  await tick()
  expect(db.query('SELECT * FROM download_lyrics').all()).toEqual([])
})
