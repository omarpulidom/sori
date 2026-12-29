import { Database } from 'bun:sqlite'
import { afterEach, beforeEach, expect, mock, test } from 'bun:test'
import { connectPerformance } from '../src/lib/diagnostics/performance'
import { DownloadRecordings, downloadIdentity } from '../src/lib/downloadRecordings'
import { MusicRepository } from '../src/lib/musicDb/repository'
import { sameRecording } from '../src/lib/recordingIdentity'

let db, repo, adapter, reads, alerts, rows
const events = []
connectPerformance((component, event, fields) =>
  events.push({
    component,
    event,
    fields,
  }),
)
mock.module('../src/lib/musicDb/database', () => ({
  getMusicRepository: () => repo,
}))
mock.module('expo-file-system', () => ({
  Directory: class {},
  File: class {},
  Paths: {
    document: '',
  },
}))
mock.module('react-native', () => ({
  Alert: {
    alert: () => {
      alerts++
    },
  },
}))
mock.module('../src/lib/i18n', () => ({
  translateNow: (x) => x,
  knownMessage: (_, message) => message,
}))
mock.module('../src/lib/diagnostics', () => ({
  diagnostic: () => {},
  diagnosticFailure: () => {},
  diagnosticsAvailable: false,
}))
const {
  useTrackDownloads: store,
  resumeDownloadBatches,
  findDownload,
} = await import('../src/store/trackDownloads')
const state = store.getState
function song(id, extra = {}) {
  return {
    provider: 'youtube-music',
    kind: 'song',
    id: String(id),
    title: 'Song',
    durationMs: 101999,
    artists: [
      {
        id: 'artist',
        title: 'Artista',
      },
    ],
    album: {
      id: 'album',
      title: 'Álbum',
    },
    ...extra,
  }
}
function track(item) {
  return {
    id: `youtube-music:${item.id}`,
    catalogItem: item,
  }
}
function many(n) {
  return Array.from(
    {
      length: n,
    },
    (_, i) =>
      track(
        song(i, {
          title: `Title ${i}`,
        }),
      ),
  )
}
beforeEach(() => {
  db = new Database(':memory:')
  adapter = {
    execSync: (s) => db.exec(s),
    runSync: (s, ...args) => {
      const result = db.query(s).run(...args)
      return {
        changes: result.changes,
        lastInsertRowId: result.lastInsertRowid,
      }
    },
    getAllSync: (s, ...args) => {
      reads++
      const result = db.query(s).all(...args)
      rows += result.length
      return result
    },
    getFirstSync: (s, ...args) => {
      reads++
      const result = db.query(s).get(...args)
      if (result) rows++
      return result
    },
    withTransactionSync: (task) => db.transaction(task)(),
  }
  repo = new MusicRepository(adapter)
  store.setState({
    records: [],
    requestedIds: [],
    readyRecords: [],
    trackIds: new Set(),
  })
  rows = reads = alerts = 0
  events.length = 0
})
afterEach(() => db.close())

test('known durations cross bins, honor credits, aliases and the first match in batch order', async () => {
  const items = [
    song('first'),
    song('edge', {
      durationMs: 104999,
    }),
    song('outside', {
      durationMs: 105000,
    }),
    song('other', {
      artists: [
        {
          id: 'other',
          title: 'Artista',
        },
      ],
    }),
    song('text', {
      artists: undefined,
      subtitle: 'Artista',
    }),
    song('video', {
      title: 'Video',
      equivalentSongIds: [
        'first',
      ],
    }),
    song('repeat', {
      title: 'Other recording',
      equivalentSongIds: [
        'video',
      ],
    }),
  ]
  await state().request(items.map(track), 'playlist:one')
  expect(state().records.map((r) => r.trackId)).toEqual([
    'youtube-music:first',
    'youtube-music:outside',
    'youtube-music:other',
  ])
  expect(alerts).toBe(0)
})

test('missing duration needs one album recording with complete credits regardless of order', async () => {
  const partial = song('missing', {
    durationMs: undefined,
    album: undefined,
  })
  const one = song('one')
  const two = song('two', {
    durationMs: 120000,
  })
  await state().request(
    [
      partial,
      one,
      two,
    ].map(track),
    'playlist:two',
  )
  expect(state().records).toHaveLength(3)
  state().remove('playlist', 'two')
  await state().request(
    [
      partial,
      one,
    ].map(track),
    'album:one',
  )
  expect(state().records.map((r) => r.trackId)).toEqual([
    'youtube-music:one',
  ])
  expect(findDownload(state().records, track(partial).id, partial)?.trackId).toBe(track(one).id)
  await state().request([
    track({
      ...partial,
      id: 'text',
      artists: undefined,
      subtitle: 'Artista',
    }),
  ])
  expect(state().records).toHaveLength(2)
})

test('dense titles have bounded candidates and agree with the linear comparator', () => {
  const index = new DownloadRecordings()
  const reference = []
  for (let i = 0; i < 1000; i++) {
    const item = song(i, {
      durationMs: 100000 + i * 4000,
    })
    const key = downloadIdentity(item)
    expect(index.match(key)).toBeUndefined()
    index.add(key, item)
    reference.push(item)
  }
  expect(index.comparisons).toBeLessThan(2000)
  for (let i = 0; i < 30; i++) {
    const item = song(`probe-${i}`, {
      durationMs: 100000 + i * 1973,
    })
    expect(index.match(downloadIdentity(item))).toBe(
      reference.find((candidate) => sameRecording(candidate, item)),
    )
  }
})

test('double taps share one job, other scopes share assets and failed records retry', async () => {
  const tracks = many(1000)
  repo.rememberCatalogItems(tracks.map((t) => t.catalogItem))
  const version = repo.getCatalogVersion()
  reads = 0
  const first = state().request(tracks, 'playlist:one')
  const second = state().request(
    [
      ...tracks,
    ],
    'playlist:one',
  )
  expect(first).toBe(second)
  expect(state().preparing).toHaveLength(1)
  expect(state().requestedIds).toEqual([])
  await first
  expect(reads).toBeLessThanOrEqual(10)
  expect(state().requestedIds).toEqual(tracks.map((t) => t.id))
  expect(repo.getCatalogVersion()).toBe(version)
  expect(repo.pendingDownloadBatches()).toHaveLength(0)
  expect(state().preparing).toHaveLength(0)
  const id = tracks[0].id
  repo.completeDownload(id, {
    fileName: 'sori-a.m4a',
    providerId: '0',
    durationMs: 100000,
    byteSize: 100,
    checksum: 'hash',
  })
  repo.updateDownloadStatus(tracks[1].id, 'failed', 'storage')
  state().refresh()
  await state().request(tracks, 'album:two')
  expect(state().requestedIds).toHaveLength(999)
  expect(state().records[1].status).toBe('queued')
  state().remove('playlist', 'one')
  expect(state().records[0]).toMatchObject({
    fileName: 'sori-a.m4a',
    status: 'ready',
    scopes: [
      'album:two',
    ],
  })
  expect(alerts).toBe(0)
})

test('cancel while queued never resurrects the scope and other batches still run', async () => {
  const tracks = many(200)
  const first = state().request(tracks, 'playlist:one')
  const next = state().request(tracks, 'playlist:two')
  state().remove('playlist', 'one')
  await Promise.all([
    first,
    next,
  ])
  expect(state().records).toHaveLength(200)
  expect(state().records.every((r) => r.scopes.join() === 'playlist:two')).toBe(true)
  expect(repo.pendingDownloadBatches()).toHaveLength(0)
  expect(
    events.some((e) => e.event === 'download_prepare' && e.fields.outcome === 'cancelled'),
  ).toBe(true)
})

test('resume a staged job after a partial catalog commit without submitting another iOS task', async () => {
  const tracks = many(250)
  repo.stageDownloadBatch(tracks, 'playlist:resume')
  repo.rememberCatalogSongs(tracks.slice(0, 128).map((t) => t.catalogItem))
  repo = new MusicRepository(adapter)
  await resumeDownloadBatches()
  await resumeDownloadBatches()
  expect(repo.pendingDownloadBatches()).toHaveLength(0)
  expect(state().records.map((r) => r.trackId)).toEqual(tracks.map((t) => t.id))
  expect(state().requestedIds).toEqual([])
  expect(db.query('PRAGMA foreign_key_check').all()).toEqual([])
  expect(alerts).toBe(0)
})

test('SQL failure rolls back all references and surfaces one error', async () => {
  db.exec(
    "CREATE TRIGGER fail BEFORE INSERT ON download_requests WHEN new.track_id='youtube-music:151' BEGIN SELECT RAISE(ABORT,'disk full'); END",
  )
  await state().request(many(200), 'playlist:fail')
  expect(repo.readDownloads()).toHaveLength(0)
  expect(state().records).toHaveLength(0)
  expect(repo.pendingDownloadBatches()).toHaveLength(0)
  expect(alerts).toBe(1)
  expect(events.at(-1).fields.outcome).toBe('error')
})

test('implicit scopes, ID-only inputs and identical retries preserve stored metadata', async () => {
  const tracks = many(5)
  repo.rememberCatalogItems(tracks.map((t) => t.catalogItem))
  await state().request(
    tracks.map(({ id }) => ({
      id,
    })),
  )
  expect(state().records.map((r) => r.scopes[0])).toEqual(
    tracks.map((t) => `track:${t.catalogItem.id}`),
  )
  const before = db.query('SELECT total_changes() AS n').get().n
  await state().request(tracks)
  expect(db.query('SELECT total_changes() AS n').get().n).toEqual(before)
  expect(alerts).toBe(0)
})

test('an earlier incomplete download cannot absorb different album recordings', async () => {
  const partial = song('unknown', {
    durationMs: undefined,
    album: undefined,
  })
  await state().request([
    track(partial),
  ])
  await state().request(
    [
      track(song('one')),
      track(
        song('two', {
          durationMs: 180000,
        }),
      ),
    ],
    'album:test',
  )
  expect(state().records).toHaveLength(3)
  expect(state().records[0].scopes).toEqual([
    'track:unknown',
  ])
})

test('a single request reuses the warm index and a provider alias without an additional download', async () => {
  const tracks = many(150)
  tracks[0].catalogItem.equivalentSongIds = [
    'alias',
  ]
  await state().request(tracks, 'playlist:main')
  expect(findDownload(state().records, 'youtube-music:alias').trackId).toBe(tracks[0].id)
  reads = 0
  await state().request(
    [
      track(
        song('alias', {
          title: 'Video',
        }),
      ),
    ],
    'album:extra',
  )
  expect(state().records).toHaveLength(150)
  expect(state().records[0].scopes).toEqual([
    'album:extra',
    'playlist:main',
  ])
  expect(reads).toBeLessThanOrEqual(3)
})

test('an invalid pending row is isolated from later resumable jobs', async () => {
  db.exec("INSERT INTO download_batches(scope,tracks_json) VALUES('invalid','not json')")
  repo.stageDownloadBatch(many(2), 'album:valid')
  await resumeDownloadBatches()
  expect(alerts).toBe(1)
  expect(state().records).toHaveLength(2)
  expect(repo.pendingDownloadBatches()).toHaveLength(0)
})

test('removing one pending track retains the rest of a durable multi-song request', async () => {
  const tracks = many(150)
  const pending = state().request(tracks)
  state().remove('track', tracks[20].id)
  expect(JSON.parse(repo.pendingDownloadBatches()[0].tracks_json)).toHaveLength(149)
  await pending
  expect(state().records.map((r) => r.trackId)).toEqual(
    tracks.filter((_, i) => i !== 20).map((t) => t.id),
  )
})

const { getLibraryRecordingIndex, getLibraryTracks, getLibraryAlbums } = await import(
  '../src/lib/musicData'
)
function asset(i) {
  return {
    fileName: `sori-${i}.m4a`,
    providerId: String(i),
    durationMs: 101999,
    byteSize: 256,
    checksum: 'hash',
  }
}
for (const visible of [
  true,
  false,
]) {
  test(`P03 1000 downloads and 20 cycles with Home ${visible ? 'visible' : 'hidden'}`, () => {
    const tracks = many(1000)
    for (const [i, t] of tracks.entries()) {
      t.catalogItem.artworkUri = 'https://example.com/album.jpg'
      const id = String(Math.floor(i / 10))
      t.catalogItem.album = {
        id,
        title: `Album ${id}`,
      }
    }
    repo.requestDownloads(
      tracks.map((t) => t.catalogItem),
      'playlist:initial',
    )
    for (const [i, t] of tracks.entries()) repo.completeDownload(t.id, asset(i))
    state().refresh()
    const dates = {}
    const playlists = [
      {
        trackIds: tracks.slice(0, 980).map((t) => t.id),
        addedAt: 12,
      },
    ]
    const library = {
      favoriteIds: [
        tracks[999].id,
      ],
      membershipById: {},
      addedAtById: {},
    }
    function snapshot(key, ids) {
      const index = getLibraryRecordingIndex(key, library, playlists, ids)
      const songs = getLibraryTracks(key, library, false, playlists, ids)
      const albums = getLibraryAlbums(key, library, playlists, ids)
      return {
        index,
        songs,
        albums,
      }
    }
    let current = snapshot(dates, state().trackIds)
    const stable = current.index.find(tracks[0].id)
    for (const records of [
      state().records,
      state().readyRecords,
    ]) {
      reads = rows = 0
      findDownload(records, tracks[0].id)
      expect(reads).toBeLessThanOrEqual(2)
      expect(rows).toBe(1000)
      reads = rows = 0
      findDownload(records, tracks[0].id)
      expect(reads).toBe(0)
    }
    const first = state().records[0]
    let maxRows = 0
    function check(id) {
      const active = state()
      expect(active.records[0]).toBe(first)
      const lookup = findDownload(
        active.readyRecords,
        id,
        tracks[Number(id.split(':')[1])].catalogItem,
      )
      if (visible) {
        current = snapshot(dates, active.trackIds)
        expect(current.index.find(tracks[0].id)).toBe(stable)
      }
      maxRows = Math.max(maxRows, rows)
      expect(rows).toBeLessThan(25)
      const clean = repo.readDownloads()
      const ready = clean.filter((r) => r.status === 'ready')
      expect(active.records).toEqual(clean)
      expect(active.readyRecords).toEqual(ready)
      expect(lookup).toEqual(ready.find((r) => r.trackId === id))
      expect([
        ...active.trackIds,
      ]).toEqual(ready.map((r) => r.trackId))
      expect(active.progress[id]).toBeUndefined()
      if (visible) compare()
      rows = reads = 0
    }
    const compare = () => {
      const clean = snapshot({}, new Set(state().trackIds))
      expect(current.index.groups).toEqual(clean.index.groups)
      expect(current.songs).toEqual(clean.songs)
      expect(current.albums).toEqual(clean.albums)
    }
    rows = reads = 0
    state().refresh()
    expect(rows).toBeLessThanOrEqual(1)
    for (let i = 999; i >= 980; i--) {
      const id = tracks[i].id
      const original = state()
      repo.updateDownloadStatus(id, 'downloading')
      state().refresh('delta')
      const pending = state()
      for (let j = 0; j < 20; j++) state().setProgress(id, j / 20)
      expect(state().records).toBe(pending.records)
      expect(state().trackIds).toBe(pending.trackIds)
      expect(state().readyRecords).toBe(pending.readyRecords)
      expect(state().trackIds).not.toBe(original.trackIds)
      repo.updateDownloadStatus(id, 'failed', 'storage')
      state().refresh('delta')
      expect(state().trackIds).toBe(pending.trackIds)
      check(id)
      state().retry(id)
      expect(state().trackIds).toBe(pending.trackIds)
      check(id)
      repo.completeDownload(id, {
        ...asset(i),
        recentAlbum: {
          ...tracks[i].catalogItem.album,
          kind: 'album',
          provider: 'youtube-music',
          year: 2026,
          artworkUri: 'https://example.com/album.jpg',
        },
      })
      state().refresh('delta')
      check(id)
      state().remove('track', id)
      check(id)
    }
    current = snapshot(dates, state().trackIds)
    expect(current.index.find(tracks[0].id)).toBe(stable)
    expect(current.songs.some((t) => t.id === tracks[999].id)).toBe(true)
    compare()
    console.info('P03', {
      visible,
      maxRows,
    })
  }, 30000)
}

test('P03 credits and aliases replace old keys, retaining the unmodified recording', () => {
  const tracks = many(3)
  repo.requestDownloads(
    tracks.map((t) => t.catalogItem),
    'playlist:a',
  )
  state().refresh()
  const records = state().records
  const probe = song('probe', {
    title: 'Title 0',
  })
  expect(findDownload(records, track(probe).id, probe)).toBe(records[0])
  const library = repo.readTrackLibrary()
  const dates = {}
  const playlists = [
    {
      trackIds: tracks.map((t) => t.id),
    },
  ]
  const old = getLibraryRecordingIndex(dates, library, playlists)
  repo.rememberCatalogItem({
    ...tracks[0].catalogItem,
    artists: [
      {
        id: 'new',
        title: 'New',
      },
    ],
    equivalentSongIds: [
      '1',
      'alias',
    ],
  })
  rows = 0
  expect(findDownload(records, track(probe).id, probe)).toBeUndefined()
  expect(findDownload(records, 'youtube-music:alias')).toBe(records[0])
  expect(rows).toBe(1)
  const next = getLibraryRecordingIndex(dates, library, playlists)
  expect(next.find(tracks[2].id)).toBe(old.find(tracks[2].id))
  expect(next.groups).toEqual(getLibraryRecordingIndex({}, library, playlists).groups)
  expect(next.groups).toHaveLength(2)
  state().remove('track', tracks[0].id)
  expect(findDownload(state().records, 'youtube-music:alias', probe)).toBeUndefined()
  expect(findDownload(records, 'youtube-music:alias')).toBe(records[0])
})

test('P03 coalesced changes preserve shared references and reconcile an expired revision', () => {
  const tracks = many(3)
  const id = tracks[0].id
  repo.requestDownloads(
    tracks.map((t) => t.catalogItem),
    'playlist:a',
  )
  repo.requestDownloads(
    [
      tracks[0].catalogItem,
    ],
    'playlist:b',
  )
  repo.completeDownload(id, asset(0))
  state().refresh()
  const ready = state().trackIds
  state().remove('playlist', 'a')
  expect(state().trackIds).toBe(ready)
  expect(state().records[0].scopes).toEqual([
    'playlist:b',
  ])
  const cursor = repo.getDownloadRevision()
  for (let i = 0; i < 130; i++) repo.updateDownloadStatus(id, 'waiting')
  repo.updateDownloadStatus(id, 'failed', 'storage')
  expect(repo.downloadChangesSince(cursor)).toBeUndefined()
  state().refresh()
  expect(state().records).toEqual(repo.readDownloads())
  expect(state().trackIds.size).toBe(0)
  if (process.env.EXPO_PUBLIC_PERFORMANCE_MODE === 'qa')
    expect(events.some((e) => e.fields.reason === 'revision_gap')).toBe(true)
})

test('P03 album metadata only reloads changed offline songs and one terminal update clears progress', () => {
  const tracks = many(100)
  repo.requestDownloads(tracks.map((t) => t.catalogItem))
  const id = tracks[0].id
  repo.updateDownloadStatus(id, 'downloading')
  state().refresh()
  findDownload(state().records, id)
  repo.rememberAlbum(
    {
      kind: 'album',
      provider: 'youtube-music',
      id: 'release',
      title: 'Release',
    },
    [
      {
        ...tracks[0].catalogItem,
        equivalentSongIds: [
          'new-alias',
        ],
      },
    ],
  )
  rows = 0
  expect(findDownload(state().records, 'youtube-music:new-alias')?.trackId).toBe(id)
  expect(rows).toBe(1)
  const updates = []
  const stop = store.subscribe((s) =>
    updates.push([
      s.records[0].status,
      s.progress[id],
    ]),
  )
  try {
    state().setProgress(id, 0.5)
    state().setProgress(id, 0.5)
    repo.updateDownloadStatus(id, 'waiting')
    repo.completeDownload(id, asset(0))
    state().refresh('delta')
    state().refresh('delta')
    expect(updates).toEqual([
      [
        'downloading',
        0.5,
      ],
      [
        'ready',
        undefined,
      ],
    ])
  } finally {
    stop()
  }
})

test('cancel pending and remove ready act independently across overlapping scopes', async () => {
  const items = many(4)
  await state().request(items, 'playlist:a')
  await state().request(
    [
      items[1],
    ],
    'album:b',
  )
  repo.completeDownload(items[0].id, asset(0))
  repo.completeDownload(items[1].id, asset(1))
  state().refresh()
  state().remove('playlist', 'a', 'pending')
  expect(state().records.map((r) => r.trackId)).toEqual(items.slice(0, 2).map((t) => t.id))
  await state().request(
    [
      items[3],
    ],
    'playlist:a',
  )
  state().remove('playlist', 'a', 'ready')
  expect(state().records.map((r) => r.trackId)).toEqual([
    items[1].id,
    items[3].id,
  ])
  expect(state().records[0].scopes).toEqual([
    'album:b',
  ])
  expect(state().records[0].status).toBe('ready')
  expect(alerts).toBe(0)
})
test('a completion that wins the race against cancellation stays offline', async () => {
  const items = many(1)
  await state().request(items)
  repo.completeDownload(items[0].id, asset(0))
  state().remove('track', items[0].id, 'pending')
  state().refresh()
  expect(state().readyRecords).toHaveLength(1)
})
test('cancel preparation removes only the selected durable batch', async () => {
  const items = many(200)
  const first = state().request(items, 'playlist:first')
  const second = state().request(items, 'playlist:second')
  const laterBatch = state().preparing.find((batch) => batch.scope === 'playlist:second')
  expect(laterBatch).toBeDefined()
  state().remove('playlist', 'second', 'pending')
  await Promise.all([
    first,
    second,
  ])
  expect(repo.pendingDownloadBatches()).toHaveLength(0)
  expect(state().records).toHaveLength(200)
  expect(state().records.every((r) => r.scopes.join() === 'playlist:first')).toBe(true)
})
