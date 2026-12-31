import { Database } from 'bun:sqlite'
import { afterEach, expect, mock, spyOn, test } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createStore } from 'zustand/vanilla'
import { fullArtworkUri } from '../src/lib/artworkUrl'
import { withMusicPersistence } from '../src/lib/musicDb/persistence'
import { MusicRepository } from '../src/lib/musicDb/repository'
import { sortSongs } from '../src/lib/musicSorting'

// Keep native diagnostics and catalog storage outside the SQLite test runtime.
mock.module('../src/lib/diagnostics', () => ({
  diagnosticsAvailable: false,
  diagnostic: () => undefined,
  diagnosticFailure: () => undefined,
}))
mock.module('../src/lib/artworkCache', () => ({
  refreshLibraryArtwork: () => undefined,
  getCachedArtwork: () => undefined,
}))
mock.module('../src/api/Catalog/Catalog.ReleaseCache', () => ({
  releaseOptions: () => ({}),
}))
mock.module('../src/lib/qc', () => ({
  queryClient: {
    fetchQuery: async () => ({
      items: [],
      appearances: [],
    }),
  },
}))

const connections = []
const temporaryDirs = []
const remoteArtist = {
  provider: 'youtube-music',
  kind: 'artist',
  id: 'UCtest',
  title: 'Artista remoto',
}
const remoteAlbum = {
  provider: 'youtube-music',
  kind: 'album',
  id: 'MPREtest',
  title: 'Álbum remoto',
  subtitle: remoteArtist.title,
  artists: [
    {
      id: remoteArtist.id,
      title: remoteArtist.title,
    },
  ],
}
const remoteTrack = {
  provider: 'youtube-music',
  kind: 'song',
  id: 'test-track',
  title: 'Canción remota',
  subtitle: remoteArtist.title,
  durationMs: 105000,
  artworkUri: 'https://example.com/cover.jpg',
  artists: [
    {
      id: remoteArtist.id,
      title: remoteArtist.title,
    },
  ],
  album: {
    id: remoteAlbum.id,
    title: remoteAlbum.title,
  },
}
const remoteTrackId = 'youtube-music:test-track'
const remotePlaylist = {
  provider: 'youtube-music',
  kind: 'playlist',
  id: 'VLtest',
  title: 'Playlist remota',
}

function connect(filename = ':memory:') {
  const db = new Database(filename)
  connections.push(db)
  const adapter = {
    execSync: (sql) => db.exec(sql),
    runSync: (sql, ...args) => db.query(sql).run(...args),
    getAllSync: (sql, ...args) => db.query(sql).all(...args),
    getFirstSync: (sql, ...args) => db.query(sql).get(...args),
    withTransactionSync: (task) => db.transaction(task)(),
  }
  const repository = new MusicRepository(adapter)
  return {
    db,
    repository,
    adapter,
  }
}

test('favorite downloads include pending equivalents and exclude unrelated transfers', async () => {
  const { repository } = connect()
  mock.module('../src/lib/musicDb/database', () => ({
    getMusicRepository: () => repository,
  }))
  const { getLibraryRecordingIndex } = await import('../src/lib/musicData')
  const { pendingTransferRows } = await import('../src/lib/transferRows')
  const equivalent = {
    ...remoteTrack,
    id: 'equivalent',
    equivalentSongIds: [
      remoteTrack.id,
    ],
  }
  const unrelated = {
    ...remoteTrack,
    id: 'unrelated',
    title: 'Other recording',
  }
  repository.rememberCatalogItems([
    remoteTrack,
    equivalent,
    unrelated,
  ])
  const index = getLibraryRecordingIndex(
    {},
    {
      favoriteIds: [
        remoteTrackId,
      ],
      membershipById: {},
      addedAtById: {},
    },
  )
  const records = [
    {
      trackId: 'youtube-music:equivalent',
      status: 'queued',
    },
    {
      trackId: 'youtube-music:unrelated',
      status: 'downloading',
    },
  ]
  expect(pendingTransferRows(repository, records).map((row) => row.key)).toEqual([
    'youtube-music:equivalent',
    'youtube-music:unrelated',
  ])
  expect(pendingTransferRows(repository, records, index).map((row) => row.key)).toEqual([
    'youtube-music:equivalent',
  ])
})

afterEach(() => {
  for (const db of connections.splice(0)) db.close()
  for (const dir of temporaryDirs.splice(0))
    rmSync(dir, {
      recursive: true,
      force: true,
    })
})

test('a fresh installation starts with empty catalog and library', () => {
  const { db, repository } = connect()
  expect(repository.readAlbumLibrary()).toEqual({
    addedAtById: {},
    favoriteIds: [],
  })
  expect(repository.readArtistLibrary()).toEqual({
    addedAtById: {},
    favoriteIds: [],
  })
  expect(repository.readTrackLibrary()).toEqual({
    membershipById: {},
    addedAtById: {},
    favoriteIds: [],
  })
  expect(repository.readPlaylists()).toEqual({
    playlists: [],
  })
  expect(repository.readSearchHistory()).toEqual({
    catalogRecent: [],
  })
  expect(repository.readCatalogItems('album')).toEqual([])
  expect(repository.readCatalogItems('song')).toEqual([])
  expect(db.query('PRAGMA user_version').get().user_version).toBe(12)
  expect(db.query('PRAGMA foreign_key_check').all()).toEqual([])
})

test('catalog metadata, ordered album tracks, library and playlists persist across reopen', () => {
  const dir = mkdtempSync(join(tmpdir(), 'sori-music-db-test-'))
  temporaryDirs.push(dir)
  const filename = join(dir, 'music.db')
  const { db, repository } = connect(filename)
  repository.rememberCatalogItem(remoteArtist)
  repository.rememberAlbum(remoteAlbum, [
    remoteTrack,
  ])
  const albums = {
    addedAtById: {
      [remoteAlbum.id]: 100,
    },
    favoriteIds: [
      remoteAlbum.id,
    ],
  }
  const tracks = {
    membershipById: {
      [remoteTrackId]: false,
    },
    addedAtById: {},
    favoriteIds: [
      remoteTrackId,
    ],
  }
  const artists = {
    addedAtById: {
      [remoteArtist.id]: 101,
    },
    favoriteIds: [
      remoteArtist.id,
    ],
  }
  const playlists = {
    playlists: [
      {
        id: 'local',
        title: 'Local',
        trackIds: [
          remoteTrackId,
          remoteTrackId,
        ],
        addedAt: 1,
        updatedAt: 2,
        lastPlayedAt: 0,
      },
    ],
  }
  repository.writeAlbumLibrary(albums)
  repository.writeTrackLibrary(tracks)
  repository.writeArtistLibrary(artists)
  repository.writePlaylists(playlists, {
    playlists: [],
  })
  repository.writeSearchHistory({
    catalogRecent: [
      remotePlaylist,
      remoteTrack,
    ],
  })
  expect(repository.readAlbumCatalogTracks(remoteAlbum.id)).toEqual([
    remoteTrack,
  ])
  const originalEntries = repository.readPlaylistEntries('local')
  expect(originalEntries.map((entry) => entry.trackId)).toEqual([
    remoteTrackId,
    remoteTrackId,
  ])
  db.close()
  connections.splice(connections.indexOf(db), 1)
  const { repository: reopened, db: reopenedDb } = connect(filename)
  expect(reopened.readAlbumLibrary()).toEqual(albums)
  expect(reopened.readTrackLibrary()).toEqual(tracks)
  expect(reopened.readArtistLibrary()).toEqual(artists)
  expect(reopened.readPlaylists()).toMatchObject(playlists)
  expect(reopened.readSearchHistory()).toEqual({
    catalogRecent: [
      remotePlaylist,
      remoteTrack,
    ],
  })
  expect(reopened.readPlaylistEntries('local')).toEqual(originalEntries)
  expect(reopened.readTrack(remoteTrackId)).toMatchObject({
    albumId: remoteAlbum.id,
    artistIds: [
      remoteArtist.id,
    ],
  })
  expect(reopenedDb.query('PRAGMA foreign_key_check').all()).toEqual([])
})

test('playlist edits preserve occurrence IDs and roll back an invalid track', () => {
  const { repository } = connect()
  const second = {
    ...remoteTrack,
    id: 'second',
    title: 'Second',
  }
  repository.rememberCatalogItems([
    remoteTrack,
    second,
  ])
  const first = {
    playlists: [
      {
        id: 'local',
        title: 'Local',
        trackIds: [
          remoteTrackId,
          'youtube-music:second',
        ],
        addedAt: 1,
        updatedAt: 2,
        lastPlayedAt: 0,
      },
    ],
  }
  repository.writePlaylists(first, {
    playlists: [],
  })
  const original = repository.readPlaylistEntries('local')
  const changed = {
    playlists: [
      {
        ...first.playlists[0],
        trackIds: [
          'youtube-music:second',
          remoteTrackId,
        ],
      },
    ],
  }
  repository.writePlaylists(changed, first)
  expect(repository.readPlaylistEntries('local').map((entry) => entry.id)).toEqual([
    original[1].id,
    original[0].id,
  ])
  const invalid = {
    playlists: [
      {
        ...changed.playlists[0],
        trackIds: [
          'invalid',
        ],
      },
    ],
  }
  expect(() => repository.writePlaylists(invalid, changed)).toThrow()
  expect(repository.readPlaylists()).toMatchObject(changed)
})

test('a locally created playlist keeps edited metadata, cover and manual order after reopen', () => {
  const directory = mkdtempSync(join(tmpdir(), 'sori-playlist-test-'))
  temporaryDirs.push(directory)
  const filename = join(directory, 'music.db')
  const { db, repository } = connect(filename)
  const second = {
    ...remoteTrack,
    id: 'second-local',
    title: 'Second',
  }
  repository.rememberCatalogItems([
    remoteTrack,
    second,
  ])
  const initial = {
    playlists: [
      {
        id: 'local:playlist:example',
        title: 'Nueva playlist',
        trackIds: [
          remoteTrackId,
          'youtube-music:second-local',
        ],
        addedAt: 1,
        updatedAt: 1,
        lastPlayedAt: 0,
      },
    ],
  }
  repository.writePlaylists(initial, {
    playlists: [],
  })
  const originalEntries = repository.readPlaylistEntries(initial.playlists[0].id)
  const edited = {
    playlists: [
      {
        ...initial.playlists[0],
        title: 'Mi selección',
        artworkUri: 'playlist-cover:cover.jpg',
        isFavorite: true,
        updatedAt: 2,
        trackIds: [
          'youtube-music:second-local',
          remoteTrackId,
        ],
      },
    ],
  }
  repository.writePlaylists(edited, initial)
  db.close()
  connections.splice(connections.indexOf(db), 1)
  const { db: reopenedDb, repository: reopened } = connect(filename)
  expect(reopenedDb.query('PRAGMA user_version').get().user_version).toBe(12)
  expect(
    reopenedDb
      .query('PRAGMA table_info(playlists)')
      .all()
      .map((column) => column.name),
  ).not.toContain('description')
  expect(reopenedDb.query('PRAGMA foreign_key_check').all()).toEqual([])
  expect(reopened.readPlaylists()).toMatchObject(edited)
  expect(reopened.readPlaylistEntries(edited.playlists[0].id).map((entry) => entry.id)).toEqual([
    originalEntries[1].id,
    originalEntries[0].id,
  ])
  const cleared = {
    playlists: [
      {
        ...edited.playlists[0],
        artworkUri: undefined,
        updatedAt: 3,
      },
    ],
  }
  reopened.writePlaylists(cleared, edited)
  expect(reopened.readPlaylists().playlists[0].artworkUri).toBeUndefined()
})

test('refreshing a saved album promotes its audio and retains saved video occurrences', async () => {
  const { repository } = connect()
  const album = {
    ...remoteAlbum,
    artworkUri: 'https://example.com/album.jpg',
  }
  const video = {
    ...remoteTrack,
    title: `${remoteTrack.title} (Official Lyric Video)`,
    musicVideoType: 'MUSIC_VIDEO_TYPE_OMV',
  }
  const audio = {
    ...remoteTrack,
    id: 'album-audio',
    artworkUri: 'https://example.com/audio.jpg',
    musicVideoType: 'MUSIC_VIDEO_TYPE_ATV',
  }
  repository.rememberAlbum(album, [
    video,
  ])
  repository.writeAlbumLibrary({
    addedAtById: {
      [remoteAlbum.id]: 100,
    },
    favoriteIds: [],
  })
  repository.writePlaylists(
    {
      playlists: [
        {
          id: 'local',
          title: 'Local',
          trackIds: [
            remoteTrackId,
            remoteTrackId,
          ],
          addedAt: 1,
          updatedAt: 1,
          lastPlayedAt: 0,
        },
      ],
    },
    {
      playlists: [],
    },
  )
  const occurrences = repository.readPlaylistEntries('local')

  mock.module('../src/lib/musicDb/database', () => ({
    getMusicRepository: () => repository,
  }))
  const { catalogTrack, getAlbumTracks, getLibraryTracks } = await import('../src/lib/musicData')
  const libraryTracks = () =>
    getLibraryTracks(
      repository.readAlbumLibrary().addedAtById,
      repository.readTrackLibrary(),
      false,
    )
  expect(libraryTracks()[0].title).toBe(video.title)
  repository.rememberCatalogItem(audio)
  expect(libraryTracks()[0]).toMatchObject({
    id: remoteTrackId,
    title: audio.title,
    artwork: {
      uri: album.artworkUri,
    },
  })
  expect(getAlbumTracks(album.id)[0]).toMatchObject({
    id: 'youtube-music:album-audio',
    title: audio.title,
    artwork: {
      uri: album.artworkUri,
    },
  })
  expect(catalogTrack(audio).artwork).toEqual({
    uri: audio.artworkUri,
  })

  repository.rememberAlbum(album, [
    audio,
  ])
  expect(repository.readAlbumCatalogTracks(remoteAlbum.id)).toEqual([
    {
      ...audio,
      equivalentSongIds: [
        video.id,
      ],
    },
  ])
  expect(repository.readPlaylists().playlists[0].trackIds).toEqual([
    remoteTrackId,
    remoteTrackId,
  ])
  expect(repository.readPlaylistEntries('local')).toEqual(occurrences)
  expect(repository.readAlbumLibrary().addedAtById[remoteAlbum.id]).toBe(100)

  const version = repository.getCatalogVersion()
  repository.rememberAlbum(album, [
    video,
  ])
  expect(repository.readAlbumCatalogTracks(remoteAlbum.id)[0].id).toBe(audio.id)
  expect(repository.getCatalogVersion()).toBe(version)
})

test('the song artwork picker offers release covers and excludes linked video thumbnails', async () => {
  const { repository } = connect()
  const album = {
    ...remoteAlbum,
    releaseType: 'album',
    artworkUri: 'https://example.com/album.jpg',
  }
  const single = {
    ...album,
    id: 'MPREsingle',
    title: remoteTrack.title,
    releaseType: 'single',
    artworkUri: 'https://example.com/single.jpg',
  }
  const audio = {
    ...remoteTrack,
    equivalentSongIds: [
      'video',
    ],
    artworkUri: album.artworkUri,
  }
  const video = {
    ...audio,
    id: 'video',
    title: `${audio.title} (Official Video)`,
    musicVideoType: 'MUSIC_VIDEO_TYPE_OMV',
    artworkUri: 'https://example.com/video.jpg',
  }
  repository.rememberAlbum(single, [
    audio,
  ])
  repository.rememberAlbum(album, [
    audio,
  ])
  const library = repository.readTrackLibrary()
  mock.module('../src/lib/musicDb/database', () => ({
    getMusicRepository: () => repository,
  }))
  const { getLibraryTracks } = await import('../src/lib/musicData')
  const { songArtworkChoices } = await import('../src/lib/songArtworkChoices')
  const [song] = getLibraryTracks(
    {
      [single.id]: 10,
      [album.id]: 20,
    },
    library,
    false,
  )
  const unrelated = {
    ...single,
    id: 'other',
    artists: [
      {
        id: 'UCother',
        title: 'Otro',
      },
    ],
  }
  const options = songArtworkChoices(
    song,
    [
      album,
      single,
      video,
      unrelated,
    ],
    single.artworkUri,
  )
  expect(options.defaultUri).toBe(album.artworkUri)
  expect(options.selectedUri).toBe(single.artworkUri)
  expect(options.choices.map((item) => item.uri)).toEqual([
    album.artworkUri,
    single.artworkUri,
  ])
  expect(options.confirmedIds).toContain('youtube-music:video')
  const previousVideoOverride = songArtworkChoices(
    song,
    [
      album,
      video,
    ],
    video.artworkUri,
  )
  expect(previousVideoOverride.choices.map((item) => item.uri)).toEqual([
    album.artworkUri,
  ])
  expect(previousVideoOverride.selectedUri).toBeUndefined()
  expect(previousVideoOverride.hasVideoOverride).toBe(true)
  expect(repository.getCatalogItem('song', audio.id)?.album?.id).toBe(single.id)
})

test('incomplete later metadata retains available metadata', () => {
  const { repository } = connect()
  repository.rememberAlbum(remoteAlbum, [
    remoteTrack,
  ])
  repository.rememberCatalogItem({
    provider: 'youtube-music',
    kind: 'song',
    id: remoteTrack.id,
    title: remoteTrack.title,
  })
  expect(repository.getCatalogItem('song', remoteTrack.id)).toEqual(remoteTrack)
})

test('album metadata is filled from a played song and library artwork is retained', () => {
  const { repository, db, adapter } = connect()
  repository.rememberCatalogItem(remoteTrack)
  expect(repository.getCatalogItem('album', remoteAlbum.id).artworkUri).toBe(remoteTrack.artworkUri)
  expect(repository.getCatalogItem('album', remoteAlbum.id).subtitle).toBe(remoteTrack.subtitle)

  // Existing installs may already have an album with only its title.
  const incomplete = {
    provider: 'youtube-music',
    kind: 'album',
    id: remoteAlbum.id,
    title: remoteAlbum.title,
  }
  db.query(
    'UPDATE albums SET artwork_uri = NULL, artist = NULL, catalog_json = ? WHERE id = ?',
  ).run(JSON.stringify(incomplete), remoteAlbum.id)
  const reopened = new MusicRepository(adapter)
  expect(reopened.getCatalogItem('album', remoteAlbum.id).artworkUri).toBe(remoteTrack.artworkUri)

  expect(reopened.readLibraryArtworkUris()).toEqual([])
  reopened.writeAlbumLibrary({
    addedAtById: {
      [remoteAlbum.id]: 1,
    },
    favoriteIds: [],
  })
  expect(reopened.readLibraryArtworkUris()).toEqual([
    remoteTrack.artworkUri,
  ])
  reopened.writeAlbumLibrary({
    addedAtById: {},
    favoriteIds: [],
  })
  reopened.writeTrackLibrary({
    addedAtById: {},
    membershipById: {},
    favoriteIds: [
      remoteTrackId,
    ],
  })
  expect(reopened.readLibraryArtworkUris()).toEqual([
    remoteTrack.artworkUri,
  ])
})

test('Google Music artwork requests reuse full resolution with their original aspect ratio', () => {
  expect(fullArtworkUri('https://lh3.googleusercontent.com/cover=w60-h60-l90-rj')).toBe(
    'https://lh3.googleusercontent.com/cover=w1024-h1024-l90-rj',
  )
  expect(fullArtworkUri('https://lh3.googleusercontent.com/cover=w300-h100-rj')).toBe(
    'https://lh3.googleusercontent.com/cover=w1024-h341-rj',
  )
  expect(fullArtworkUri('https://example.com/cover=w60-h60')).toBe(
    'https://example.com/cover=w60-h60',
  )
})

test('Zustand publishes changes only after the database write succeeds', () => {
  let fail = false
  let persisted = {
    count: 1,
  }
  const store = createStore(
    withMusicPersistence(
      (set) => ({
        count: 0,
        increment: () =>
          set((state) => ({
            count: state.count + 1,
          })),
      }),
      {
        read: () => persisted,
        select: (state) => ({
          count: state.count,
        }),
        write: (next) => {
          if (fail) throw Error('write failed')
          persisted = next
        },
      },
    ),
  )
  expect(store.getState().count).toBe(1)
  store.getState().increment()
  expect(persisted.count).toBe(2)
  fail = true
  expect(() => store.getState().increment()).toThrow()
  expect(store.getState().count).toBe(2)
})

test('production library, playlist and search history actions persist after restart', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'sori-store-restart-'))
  temporaryDirs.push(directory)
  const filename = join(directory, 'music.db')
  const { db, repository } = connect(filename)
  let activeRepository = repository
  mock.module('../src/lib/musicDb/database', () => ({
    getMusicRepository: () => activeRepository,
  }))
  const { useTrackLibrary } = await import('../src/store/trackLibrary')
  const { useAlbumLibrary } = await import('../src/store/albumLibrary')
  const { usePlaylistStore } = await import('../src/store/playlists')
  const { useSearchHistory } = await import('../src/store/searchHistory')
  const { getLibraryTracks } = await import('../src/lib/musicData')
  const standalone = {
    ...remoteTrack,
    id: 'standalone',
    title: 'Standalone',
    album: undefined,
  }
  const standaloneId = 'youtube-music:standalone'
  const favorite = {
    ...remoteTrack,
    id: 'favorite-only',
    title: 'Favorite',
    album: undefined,
  }
  const favoriteId = 'youtube-music:favorite-only'
  const secondAlbum = {
    ...remoteAlbum,
    id: 'MPREsecond',
    title: 'Second album',
  }
  const shared = {
    ...remoteTrack,
    id: 'shared',
    title: 'Shared',
  }
  const sharedId = 'youtube-music:shared'
  const { startLibraryDownloads } = await import('../src/lib/audio/libraryDownloads')
  let enabled = true
  const requests = []
  const stopDownloads = startLibraryDownloads(
    () => enabled,
    (tracks, scope) =>
      requests.push({
        ids: tracks.map((track) => track.id),
        scope,
      }),
  )
  const dates = spyOn(Date, 'now').mockReturnValue(1000)
  try {
    useAlbumLibrary.getState().addAlbum(remoteAlbum.id, remoteAlbum, [
      remoteTrack,
      shared,
    ])
    expect(repository.readAlbumCatalogTracks(remoteAlbum.id).map((track) => track.id)).toEqual([
      remoteTrack.id,
      shared.id,
    ])
    dates.mockReturnValue(1500)
    useAlbumLibrary.getState().addAlbum(secondAlbum.id, secondAlbum, [
      shared,
    ])
    expect(repository.isTrackInSavedAlbum(sharedId)).toBe(true)
    dates.mockReturnValue(2000)
    useTrackLibrary.getState().setMembership(standaloneId, true, standalone)
    expect(repository.isTrackInSavedAlbum(standaloneId)).toBe(false)
    dates.mockReturnValue(2500)
    useTrackLibrary.getState().setMembership(standaloneId, true, standalone)
    expect(useTrackLibrary.getState().addedAtById[standaloneId]).toBe(2000)
    useTrackLibrary.getState().toggleFavorite(favoriteId, favorite)
    useTrackLibrary.getState().toggleFavorite(sharedId, shared)
    expect(requests).toEqual([
      {
        ids: [
          remoteTrackId,
          sharedId,
        ],
        scope: `album:${remoteAlbum.id}`,
      },
      {
        ids: [
          standaloneId,
        ],
      },
      {
        ids: [
          favoriteId,
        ],
      },
    ])
    enabled = false
    const addedAscending = {
      criterion: 'addedAt',
      direction: 'asc',
    }
    const addedDescending = {
      criterion: 'addedAt',
      direction: 'desc',
    }
    const libraryTracks = () =>
      getLibraryTracks(useAlbumLibrary.getState().addedAtById, useTrackLibrary.getState(), false)
    expect(libraryTracks().find((track) => track.id === sharedId).addedAt).toBe(1000)
    expect(sortSongs(libraryTracks(), addedDescending, false)[0].id).toBe(favoriteId)
    const favorites = getLibraryTracks(
      useAlbumLibrary.getState().addedAtById,
      useTrackLibrary.getState(),
      true,
    )
    expect(sortSongs(favorites, addedAscending, false).map((track) => track.id)).toEqual([
      sharedId,
      favoriteId,
    ])
    expect(sortSongs(favorites, addedDescending, false).map((track) => track.id)).toEqual([
      favoriteId,
      sharedId,
    ])
    useTrackLibrary.getState().setMembership(standaloneId, false, standalone)
    expect(repository.readTrackLibrary().addedAtById[standaloneId]).toBeUndefined()
    dates.mockReturnValue(2800)
    useTrackLibrary.getState().setMembership(standaloneId, true, standalone)
    expect(repository.readTrackLibrary().addedAtById[standaloneId]).toBe(2800)
    useTrackLibrary.getState().setMembership(remoteTrackId, false, remoteTrack)
    expect(libraryTracks().some((track) => track.id === remoteTrackId)).toBe(false)
    dates.mockReturnValue(3000)
    useTrackLibrary.getState().setMembership(remoteTrackId, true, remoteTrack)
    expect(libraryTracks().find((track) => track.id === remoteTrackId).addedAt).toBe(3000)

    enabled = true
    expect(requests).toHaveLength(3)
    dates.mockReturnValue(4000)
    const id = usePlaylistStore.getState().createPlaylist(
      {
        title: 'Nueva playlist',
      },
      [
        remoteTrack,
        standalone,
        shared,
      ],
    )
    const originalEntries = repository.readPlaylistEntries(id)
    expect(usePlaylistStore.getState().playlists[0].title).toBe('Nueva playlist')
    dates.mockReturnValue(5000)
    usePlaylistStore.getState().updatePlaylist(id, {
      title: 'Selección editada',
      artworkUri: 'playlist-cover:cover.jpg',
    })
    dates.mockReturnValue(6000)
    usePlaylistStore.getState().moveTrack(id, 2, 0)
    const expected = usePlaylistStore.getState().playlists[0]
    expect(expected.trackIds).toEqual([
      sharedId,
      remoteTrackId,
      standaloneId,
    ])
    expect(expected.updatedAt).toBe(6000)

    expect(requests).toHaveLength(3)
    const extra = {
      ...remoteTrack,
      id: 'auto-playlist',
      title: 'New playlist song',
    }
    usePlaylistStore.getState().addCatalogSongs(id, [
      extra,
      extra,
    ])
    expect(requests.slice(3)).toEqual([
      {
        ids: [
          'youtube-music:auto-playlist',
        ],
        scope: `playlist:${id}`,
      },
    ])
    usePlaylistStore.getState().removeTrack(id, 'youtube-music:auto-playlist')
    expect(requests).toHaveLength(4)
    for (const item of [
      remoteArtist,
      remoteTrack,
      remoteAlbum,
      remotePlaylist,
    ]) {
      useSearchHistory.getState().rememberCatalog(item)
    }
    useSearchHistory.getState().removeCatalog(remoteTrack)
    const remainingSearchIds = [
      remotePlaylist.id,
      remoteAlbum.id,
      remoteArtist.id,
    ]
    expect(useSearchHistory.getState().catalogRecent.map((item) => item.id)).toEqual(
      remainingSearchIds,
    )
    expect(repository.getCatalogItem('song', remoteTrack.id)).toEqual(remoteTrack)

    db.close()
    connections.splice(connections.indexOf(db), 1)
    const reopened = connect(filename)
    activeRepository = reopened.repository
    // Import the store modules again to run their initializers against the reopened database.
    const { usePlaylistStore: restoredPlaylists } = await import(
      '../src/store/playlists.ts?reopened'
    )
    const { useTrackLibrary: restoredTracks } = await import(
      '../src/store/trackLibrary.ts?reopened'
    )
    const { useAlbumLibrary: restoredAlbums } = await import(
      '../src/store/albumLibrary.ts?reopened'
    )
    const { useSearchHistory: restoredHistory } = await import(
      '../src/store/searchHistory.ts?reopened'
    )
    expect(restoredHistory.getState().catalogRecent.map((item) => item.id)).toEqual(
      remainingSearchIds,
    )
    expect(activeRepository.getCatalogItem('song', remoteTrack.id)).toEqual(remoteTrack)
    expect(restoredPlaylists.getState().playlists[0]).toMatchObject(expected)
    expect(activeRepository.readPlaylistEntries(id).map((entry) => entry.id)).toEqual([
      originalEntries[2].id,
      originalEntries[0].id,
      originalEntries[1].id,
    ])
    const restored = getLibraryTracks(
      restoredAlbums.getState().addedAtById,
      restoredTracks.getState(),
      false,
    )
    expect(sortSongs(restored, addedDescending, false).map((track) => track.id)).toEqual([
      remoteTrackId,
      standaloneId,
      favoriteId,
      sharedId,
    ])
    expect(restoredTracks.getState().addedAtById).toEqual({
      [remoteTrackId]: 3000,
      [standaloneId]: 2800,
    })
    const playlistTrack = {
      ...remoteTrack,
      id: 'playlist-only',
      title: 'Playlist recording',
      album: undefined,
    }
    const playlistTrackId = 'youtube-music:playlist-only'
    const offlineTrack = {
      ...remoteTrack,
      id: 'offline-only',
      title: 'Offline recording',
      album: undefined,
    }
    const offlineId = 'youtube-music:offline-only'
    activeRepository.rememberCatalogItem(offlineTrack)
    restoredPlaylists.getState().addCatalogSongs(id, [
      playlistTrack,
    ])
    // An explicit removal from individual saves does not remove a playlist occurrence.
    restoredTracks.getState().setMembership(playlistTrackId, false, playlistTrack)
    const currentLibraryIds = () =>
      getLibraryTracks(
        restoredAlbums.getState().addedAtById,
        restoredTracks.getState(),
        false,
        restoredPlaylists.getState().playlists,
        new Set([
          offlineId,
        ]),
      ).map((track) => track.id)
    expect(currentLibraryIds()).toContain(playlistTrackId)
    expect(currentLibraryIds()).toContain(offlineId)
    expect(currentLibraryIds()).toContain(favoriteId)
    const anotherPlaylistId = restoredPlaylists.getState().createPlaylist(
      {
        title: 'Otra selección',
      },
      [
        playlistTrack,
      ],
    )
    restoredPlaylists.getState().removeTrack(id, playlistTrackId)
    expect(currentLibraryIds()).toContain(playlistTrackId)
    restoredPlaylists.getState().removeFromLibrary(anotherPlaylistId)
    expect(currentLibraryIds()).not.toContain(playlistTrackId)
    restoredPlaylists.getState().restoreToLibrary(anotherPlaylistId)
    expect(currentLibraryIds()).toContain(playlistTrackId)
    restoredPlaylists.getState().removeFromLibrary(anotherPlaylistId)
    dates.mockReturnValue(7000)
    restoredTracks.getState().saveTracks([
      {
        id: playlistTrackId,
        catalogItem: playlistTrack,
      },
      {
        id: offlineId,
        catalogItem: offlineTrack,
      },
      {
        id: standaloneId,
        catalogItem: standalone,
      },
    ])
    expect(activeRepository.readTrackLibrary().addedAtById).toMatchObject({
      [playlistTrackId]: 7000,
      [offlineId]: 7000,
      [standaloneId]: 2800,
    })
    // The same recording can have different IDs in a single, album and video.
    const { getLibraryRecordingIndex, recordingStatus } = await import('../src/lib/musicData')
    const alternate = {
      ...remoteTrack,
      id: 'alternate-recording',
      album: {
        id: 'MPREsingle',
        title: 'Single',
      },
      durationMs: remoteTrack.durationMs + 1000,
    }
    const video = {
      ...remoteTrack,
      id: 'official-video',
      title: `${remoteTrack.title} (Video Oficial)`,
      durationMs: remoteTrack.durationMs + 19000,
      equivalentSongIds: [
        remoteTrack.id,
      ],
    }
    const remix = {
      ...remoteTrack,
      id: 'remix',
      title: `${remoteTrack.title} (Remix)`,
    }
    const alternateId = 'youtube-music:alternate-recording'
    const videoId = 'youtube-music:official-video'
    const remixId = 'youtube-music:remix'
    const index = () =>
      getLibraryRecordingIndex(
        restoredAlbums.getState().addedAtById,
        restoredTracks.getState(),
        restoredPlaylists.getState().playlists,
      )
    expect(recordingStatus(index().find(alternateId, alternate)).inLibrary).toBe(true)
    const incomplete = {
      ...remoteTrack,
      id: 'incomplete-search-result',
      durationMs: undefined,
      album: undefined,
    }
    expect(
      recordingStatus(index().find('youtube-music:incomplete-search-result', incomplete)).inLibrary,
    ).toBe(true)
    expect(recordingStatus(index().find(videoId, video)).inLibrary).toBe(true)
    expect(index().find(remixId, remix)).toBeUndefined()
    activeRepository.rememberCatalogItems([
      alternate,
      video,
      remix,
    ])
    restoredPlaylists.getState().addCatalogSongs(id, [
      alternate,
      video,
      remix,
    ])
    const occurrencesBefore = activeRepository.readPlaylistEntries(id)
    const matching = index().find(alternateId, alternate)
    expect(matching.map((entry) => entry.id)).toContain(remoteTrackId)
    expect(matching.map((entry) => entry.id)).toContain(videoId)
    expect(
      currentLibraryIds().filter((trackId) =>
        [
          remoteTrackId,
          videoId,
          alternateId,
        ].includes(trackId),
      ),
    ).toEqual([
      remoteTrackId,
    ])
    expect(currentLibraryIds()).toContain(remixId)
    restoredTracks.getState().toggleFavorite(alternateId, alternate)
    expect(recordingStatus(index().find(videoId, video)).favorite).toBe(true)
    restoredTracks.getState().toggleFavorite(videoId, video)
    expect(recordingStatus(index().find(alternateId, alternate)).favorite).toBe(false)
    expect(activeRepository.readPlaylistEntries(id)).toEqual(occurrencesBefore)
    restoredTracks.getState().setMembership(videoId, false, video)
    expect(recordingStatus(index().find(alternateId, alternate)).explicitlySaved).toBe(false)
    expect(recordingStatus(index().find(alternateId, alternate)).inLibrary).toBe(true)
    restoredPlaylists.getState().removeTrack(id, alternateId)
    restoredPlaylists.getState().removeTrack(id, videoId)
    restoredPlaylists.getState().removeTrack(id, remoteTrackId)
    expect(recordingStatus(index().find(alternateId, alternate)).inLibrary).toBe(false)
    restoredTracks.getState().setMembership(alternateId, true, alternate)
    expect(recordingStatus(index().find(videoId, video)).inLibrary).toBe(true)
    expect(reopened.db.query('PRAGMA integrity_check').get().integrity_check).toBe('ok')
    expect(reopened.db.query('PRAGMA foreign_key_check').all()).toEqual([])
  } finally {
    stopDownloads()
    dates.mockRestore()
  }
})

test('an explicit album release corrects an earlier single classification', () => {
  const { repository, db } = connect()
  repository.rememberCatalogItem({
    ...remoteAlbum,
    releaseType: 'single',
  })
  repository.rememberCatalogItem({
    ...remoteAlbum,
    releaseType: 'album',
  })
  expect(repository.getCatalogItem('album', remoteAlbum.id).releaseType).toBe('album')
  expect(
    db.query('SELECT release_type FROM albums WHERE id = ?').get(remoteAlbum.id).release_type,
  ).toBeNull()
  repository.rememberCatalogItem(remoteAlbum)
  expect(repository.getCatalogItem('album', remoteAlbum.id).releaseType).toBe('album')
})

test('playing a song records its album and artist immediately and restores recent history', async () => {
  const { repository } = connect()
  const storage = new Map()
  mock.module('../src/lib/musicDb/database', () => ({
    getMusicRepository: () => repository,
  }))
  mock.module('../src/lib/mmkv', () => ({
    zustandMMKVStorage: {
      getItem: (key) => storage.get(key) ?? null,
      setItem: (key, value) => storage.set(key, value),
      removeItem: (key) => storage.delete(key),
    },
  }))
  const { usePlayerStore } = await import('../src/store/player')
  const { catalogTrack } = await import('../src/lib/musicData')
  const original = catalogTrack(remoteTrack)
  const missingAlbum = catalogTrack({
    ...remoteTrack,
    id: 'no-album',
    album: undefined,
  })
  const recovered = {
    ...remoteAlbum,
    id: 'MPRErecovered',
    title: 'Recovered album',
  }
  repository.rememberCatalogItem(remoteArtist)
  const artistEntry = {
    kind: 'artist',
    id: remoteArtist.id,
  }
  const albumEntry = {
    kind: 'album',
    id: remoteAlbum.id,
  }
  const recoveredEntry = {
    kind: 'album',
    id: recovered.id,
  }
  const state = () => usePlayerStore.getState()

  state().playQueue(
    [
      original,
      missingAlbum,
    ],
    0,
    artistEntry,
  )
  expect(state().recentlyPlayed).toEqual([])
  state().reportPlayback(true, 1, original.durationMs)
  expect(state().recentlyPlayed).toEqual([
    albumEntry,
    artistEntry,
  ])
  state().reportPlayback(false, 10, original.durationMs)
  state().reportPlayback(true, 20, original.durationMs)
  expect(state().recentlyPlayed).toEqual([
    albumEntry,
    artistEntry,
  ])
  const previousPlaybackId = state().playbackId
  state().next()
  state().rememberPlayedAlbum(previousPlaybackId, recovered)
  expect(state().recentlyPlayed).toEqual([
    albumEntry,
    artistEntry,
  ])
  state().reportPlayback(true, 1, missingAlbum.durationMs, recovered)
  expect(state().recentlyPlayed).toEqual([
    recoveredEntry,
    albumEntry,
    artistEntry,
  ])
  expect(repository.getCatalogItem('album', recovered.id)).toMatchObject(recovered)

  const { usePlayerStore: restoredPlayer } = await import('../src/store/player.ts?reopened')
  expect(restoredPlayer.getState().recentlyPlayed).toEqual([
    recoveredEntry,
    albumEntry,
    artistEntry,
  ])
  expect(restoredPlayer.getState().playRequested).toBe(false)
})

let makeNativeQueue

test('playback retries recover at the last position and stop after a bounded number of failures', async () => {
  const { repository } = connect()
  mock.module('../src/lib/musicDb/database', () => ({
    getMusicRepository: () => repository,
  }))
  const alerts = []
  const resolutions = []
  const diagnosticEvents = []
  mock.module('../src/lib/diagnostics', () => ({
    diagnostic: (component, event, fields) =>
      diagnosticEvents.push({
        component,
        event,
        fields,
      }),
    diagnosticFailure: (component, event, _error, fields) =>
      diagnosticEvents.push({
        component,
        event,
        fields,
      }),
  }))
  let failedResolutions = 1
  let nativePlayer
  let resets = 0
  let appStateListener
  let localTrackId
  let localReleases = 0
  let metadataRequests = 0
  let completeAvailable = false
  let nextPlayerId = 0
  let disposals = 0
  let detachConfirmation
  const completeAudio = {
    file: {
      uri: 'file:///complete.m4a',
      exists: true,
    },
    durationMs: 105000,
    providerId: remoteTrack.id,
  }
  const playerUris = []
  mock.module('../src/store/trackDownloads', () => ({
    useTrackDownloads: {
      subscribe: () => () => {},
    },
    getDownloadedRecord: (id) =>
      id === localTrackId
        ? {
            trackId: id,
          }
        : undefined,
    acquireDownloadedAudio: (track) =>
      track.id === localTrackId
        ? {
            file: {
              uri: 'file:///offline.m4a',
              exists: true,
            },
            providerId: 'offline-audio',
            durationMs: 105000,
            local: true,
            release: () => localReleases++,
          }
        : undefined,
  }))
  mock.module('../src/lib/i18n', () => ({
    knownMessage: (_, fallback) => fallback,
    translateNow: (message) => message,
  }))
  mock.module('react-native', () => ({
    Platform: {
      OS: 'ios',
    },
    Alert: {
      alert: (...args) => alerts.push(args),
    },
    AppState: {
      currentState: 'active',
      addEventListener: (_event, listener) => {
        appStateListener = listener
        return {
          remove() {},
        }
      },
    },
  }))
  mock.module('expo-audio', () => ({
    setAudioModeAsync: async () => {},
    createAudioPlaylist: () =>
      makeNativeQueue?.() ?? {
        destroy() {},
      },
    createAudioPlayer: (source) => {
      playerUris.push(source.uri)
      const listeners = new Map()
      const id = String(++nextPlayerId)
      const status = {
        id,
        isLoaded: true,
        playing: false,
        currentTime: 0,
        duration: 105,
        isBuffering: false,
      }
      nativePlayer = {
        id,
        currentStatus: status,
        get playing() {
          return status.playing
        },
        play: () => {
          status.playing = true
        },
        pause: () => {
          status.playing = false
        },
        seekTo: async (position) => {
          status.currentTime = position
        },
        addListener: (type, listener) => {
          listeners.set(type, listener)
          return {
            remove: () => listeners.delete(type),
          }
        },
        setActiveForLockScreen() {},
        clearLockScreenControls() {},
        remove() {},
        detachSource: () => detachConfirmation ?? Promise.resolve(),
        emit: (next) => {
          Object.assign(status, next)
          listeners.get('playbackStatusUpdate')?.(status)
        },
      }
      return nativePlayer
    },
  }))
  mock.module('../src/api/Catalog/Catalog.Service', () => ({
    CatalogService: {
      resetPlaybackSession: () => {
        resets++
      },
      search: async () => {
        metadataRequests++
        return []
      },
    },
  }))
  mock.module('../src/lib/audio/playerScript', () => ({
    resetPlayerScriptEvaluator() {},
  }))
  mock.module('../src/lib/audio/sabrAudio', () => ({
    initializePlaybackCache() {},
    resolveSabrAudio: async () => {
      throw new Error('Unexpected file resolution')
    },
  }))
  mock.module('../src/lib/audio/progressiveSabr', () => ({
    supportsProgressiveAudio: true,
    getCompleteProgressiveAudio: () => (completeAvailable ? completeAudio : undefined),
    invalidateCompleteProgressiveAudio: () => {
      completeAvailable = false
    },
    verifyProgressiveTransport: async () => true,
    resetProgressiveTransport: async () => {},
    selectProgressiveResumeTrack: async () => {},
    openProgressiveSabrAudio: async (id, position) => {
      resolutions.push({
        id,
        position,
      })
      if (failedResolutions > 0) {
        failedResolutions--
        throw new Error('Temporary provider failure')
      }
      return {
        uri: 'http://127.0.0.1/audio.m3u8',
        startMs: 0,
        durationMs: 105000,
        bufferedUntilMs: 105000,
        publishedUntilMs: 105000,
        sourceId: 'segments-test',
        manifestId: 'playlist-test.m3u8',
        complete: true,
        activate() {},
        dispose() {
          disposals++
        },
        completed: Promise.resolve(undefined),
      }
    },
  }))
  const { usePlayerStore } = await import('../src/store/player')
  const { catalogTrack } = await import('../src/lib/musicData')
  const { startPlayback } = await import('../src/lib/audio/playback')
  const previousDev = globalThis.__DEV__
  globalThis.__DEV__ = false
  usePlayerStore.setState({
    queue: [],
    trackIndex: 0,
    playRequested: false,
    isPlaying: false,
    shuffleOrder: null,
    repeatMode: 'off',
  })
  const stop = startPlayback(
    async () => new Uint8Array(),
    () => {},
  )
  const waitFor = async (condition) => {
    const end = Date.now() + 3500
    while (!condition()) {
      if (Date.now() > end) throw new Error('Playback recovery did not finish')
      await new Promise((resolve) => setTimeout(resolve, 10))
    }
  }
  try {
    usePlayerStore.getState().playQueue([
      catalogTrack(remoteTrack),
    ])
    await waitFor(() => usePlayerStore.getState().isPlaying)
    expect(resolutions).toHaveLength(2)
    expect(alerts).toHaveLength(0)
    nativePlayer.emit({
      currentTime: 32,
      playing: true,
    })
    expect(usePlayerStore.getState().positionMs).toBe(32000)
    const { zustandMMKVStorage } = await import('../src/lib/mmkv')
    const savedPosition = () =>
      JSON.parse(zustandMMKVStorage.getItem('sori-recently-played:progress')).positionMs
    nativePlayer.emit({
      currentTime: 32.25,
      playing: true,
    })
    expect(savedPosition()).toBe(32000)
    appStateListener('background')
    expect(savedPosition()).toBe(32250)
    nativePlayer.emit({
      currentTime: 32,
      playing: true,
    })
    // A native failure noticed on foreground should recover even without an error event.
    Object.assign(nativePlayer.currentStatus, {
      playbackState: 'failed',
      playing: false,
      isLoaded: false,
    })
    appStateListener('active')
    await waitFor(() => usePlayerStore.getState().isPlaying)
    expect(resolutions.at(-1).position).toBe(32000)
    expect(alerts).toHaveLength(0)
    expect(diagnosticEvents).toContainEqual(
      expect.objectContaining({
        component: 'playback',
        event: 'retry_scheduled',
        fields: expect.objectContaining({
          positionMs: 32000,
        }),
      }),
    )
    expect(diagnosticEvents).toContainEqual(
      expect.objectContaining({
        component: 'playback',
        event: 'status_changed',
        fields: expect.objectContaining({
          bufferedUntilMs: 105000,
          publishedUntilMs: 105000,
        }),
      }),
    )

    nativePlayer.emit({
      currentTime: 43,
      playing: true,
    })
    failedResolutions = 3
    const beforeFailure = resolutions.length
    nativePlayer.emit({
      error: 'Temporary stream failure',
      playing: false,
    })
    await waitFor(() => alerts.length === 1)
    expect(resolutions.length - beforeFailure).toBe(2)
    expect(usePlayerStore.getState().playRequested).toBe(false)
    failedResolutions = 0
    usePlayerStore.getState().togglePlaying()
    await waitFor(() => usePlayerStore.getState().isPlaying)
    expect(resolutions.at(-1).position).toBe(43000)

    failedResolutions = 5
    const beforePause = resolutions.length
    nativePlayer.emit({
      error: 'Temporary stream failure',
      playing: false,
    })
    await waitFor(() => resolutions.length === beforePause + 1)
    usePlayerStore.getState().togglePlaying()
    await new Promise((resolve) => setTimeout(resolve, 1100))
    expect(resolutions.length).toBe(beforePause + 1)
    expect(alerts).toHaveLength(1)
    expect(resets).toBeGreaterThan(0)

    const localTrack = catalogTrack({
      ...remoteTrack,
      id: 'offline-song',
      album: undefined,
    })
    localTrackId = localTrack.id
    failedResolutions = 0
    const beforeLocal = resolutions.length
    const beforeReset = resets
    usePlayerStore.getState().playQueue([
      localTrack,
      catalogTrack(remoteTrack),
    ])
    await waitFor(() => usePlayerStore.getState().isPlaying)
    expect(playerUris.at(-1)).toBe('file:///offline.m4a')
    usePlayerStore.getState().seek(localTrack.id, 40000)
    await waitFor(() => nativePlayer.currentStatus.currentTime === 40)
    await new Promise((resolve) => setTimeout(resolve, 150))
    expect(resolutions).toHaveLength(beforeLocal + 1)
    expect(metadataRequests).toBe(0)
    expect(resets).toBe(beforeReset)
    expect(localReleases).toBe(0)

    // False end notifications from the actual status handler must never advance the queue.
    usePlayerStore.getState().playQueue([
      catalogTrack(remoteTrack),
    ])
    await waitFor(() => usePlayerStore.getState().isPlaying)
    const playbackId = usePlayerStore.getState().playbackId
    nativePlayer.emit({
      currentTime: 22.773,
      playing: false,
      interrupted: true,
      didJustFinish: true,
    })
    expect(usePlayerStore.getState().playbackId).toBe(playbackId)
    expect(usePlayerStore.getState().positionMs).toBe(22773)
    expect(usePlayerStore.getState().playRequested).toBe(true)
    nativePlayer.emit({
      currentTime: 22.773,
      interrupted: false,
      playing: true,
      didJustFinish: false,
    })
    nativePlayer.emit({
      currentTime: 43,
      playing: false,
      didJustFinish: true,
    })
    await waitFor(() => usePlayerStore.getState().isPlaying)
    expect(usePlayerStore.getState().playbackId).toBe(playbackId)
    expect(resolutions.at(-1).position).toBe(43000)

    // Stall with a completed file, promotion and native detachment are independent.
    const old = nativePlayer
    const beforeDispose = disposals
    let confirmDetach
    detachConfirmation = new Promise((resolve) => {
      confirmDetach = resolve
    })
    old.emit({
      currentTime: 69.767,
      playing: false,
      isBuffering: true,
    })
    completeAvailable = true
    await waitFor(
      () => playerUris.at(-1) === 'file:///complete.m4a' && usePlayerStore.getState().isPlaying,
    )
    expect(usePlayerStore.getState().playbackId).toBe(playbackId)
    expect(usePlayerStore.getState().positionMs).toBe(69767)
    expect(disposals).toBe(beforeDispose)
    old.emit({
      currentTime: 105,
      didJustFinish: true,
      playing: false,
    })
    expect(usePlayerStore.getState().playbackId).toBe(playbackId)
    confirmDetach()
    detachConfirmation = undefined
    await waitFor(() => disposals > beforeDispose)
    expect(diagnosticEvents).toContainEqual(
      expect.objectContaining({
        event: 'source_promoted',
        fields: expect.objectContaining({
          reason: 'stall',
          positionMs: 69767,
        }),
      }),
    )
  } finally {
    stop()
    globalThis.__DEV__ = previousDev
  }
}, 20000)

test('native playback projects autonomous transitions, preserves duplicate occurrences and queues cached sources', async () => {
  const { repository } = connect()
  const queueObservations = []
  mock.module('../src/lib/diagnostics', () => ({
    diagnostic: (component, event, fields) =>
      queueObservations.push({
        component,
        event,
        fields,
      }),
    diagnosticFailure: () => undefined,
  }))
  mock.module('../src/lib/musicDb/database', () => ({
    getMusicRepository: () => repository,
  }))
  const { usePlayerStore } = await import('../src/store/player')
  const { catalogTrack } = await import('../src/lib/musicData')
  const { AppState } = await import('react-native')
  const { startNativePlayback, upcomingNativeOccurrences, nextSourceReserve } = await import(
    '../src/lib/audio/nativePlayback'
  )
  const commands = []
  const configurations = []
  const sources = new Map()
  const transferred = []
  let runningTransfers = 0
  let maxTransfers = 0
  let rejectCurrent = false
  let sourceFailures = 0
  let progressiveSignal
  let progressiveDisposals = 0
  let listener
  let nativeState = {
    revision: 0,
    sequence: 0,
    generation: 0,
    request: 0,
    occurrenceId: '',
    positionMs: 0,
    durationMs: 105000,
    playing: false,
    intent: false,
    interrupted: false,
    state: 'idle',
    reason: 'initial',
    sourceId: '',
    providerId: '',
    retainedSourceIds: [],
    preparedOccurrenceIds: [],
    order: [],
    starts: [],
  }
  const serialize = () =>
    JSON.stringify({
      ...nativeState,
      retainedSourceIds: [
        ...sources.values(),
      ].map((source) => source.id),
      preparedOccurrenceIds: [
        ...sources.keys(),
      ],
    })
  const publish = () => {
    nativeState.sequence++
    const snapshot = serialize()
    listener?.({
      snapshot,
    })
    return snapshot
  }
  function select(id, positionMs = 0) {
    const source = sources.get(id)
    nativeState = {
      ...nativeState,
      occurrenceId: id,
      positionMs,
      generation: nativeState.generation + 1,
      request: nativeState.request + 1,
      sourceId: source?.id ?? '',
      providerId: source?.providerId ?? '',
      state: source ? 'playing' : 'waitingSource',
      playing: Boolean(source),
    }
    if (source)
      nativeState.starts.push({
        generation: nativeState.generation,
        occurrenceId: id,
        sourceId: source.id,
      })
  }
  makeNativeQueue = () => ({
    id: 'native-queue-test',
    soriEnable: async () => serialize(),
    soriApplyQueue: async (json) => {
      const config = JSON.parse(json)
      configurations.push(config)
      nativeState.revision = config.revision
      const order = config.entries.map((entry) => entry.id)
      if (!config.select && nativeState.occurrenceId && !order.includes(nativeState.occurrenceId)) {
        const previousIndex = nativeState.order.indexOf(nativeState.occurrenceId)
        order.splice(Math.min(previousIndex, order.length), 0, nativeState.occurrenceId)
      }
      nativeState.order = order
      for (const id of sources.keys()) if (!order.includes(id)) sources.delete(id)
      if (config.select) {
        nativeState.intent = config.intent
        select(config.selected ?? '', config.positionMs)
      }
      return publish()
    },
    soriSupplySource: async (id, revision, request, json) => {
      if (revision !== nativeState.revision) return 'stale'
      const source = JSON.parse(json)
      sources.set(id, source)
      if (id === nativeState.occurrenceId && request === nativeState.request) {
        nativeState.sourceId = source.id
        nativeState.providerId = source.providerId
        nativeState.state = 'playing'
        nativeState.playing = true
        nativeState.starts.push({
          generation: nativeState.generation,
          occurrenceId: id,
          sourceId: source.id,
        })
      }
      publish()
      return 'accepted'
    },
    soriSourceFailed: async () => {
      sourceFailures++
    },
    soriUpdateSource: async () => {},
    soriQueueCommand: async (json) => {
      const command = JSON.parse(json)
      commands.push(command)
      if (command.command === 'seek') nativeState.positionMs = command.positionMs
      return publish()
    },
    soriSnapshot: async () => serialize(),
    soriAcknowledge: async (through) => {
      nativeState.starts = nativeState.starts.filter((start) => start.generation > through)
    },
    soriClose: async () => {
      sources.clear()
    },
    pause() {},
    clearLockScreenControls() {},
    setActiveForLockScreen() {},
    addListener: (_event, callback) => {
      listener = callback
      return {
        remove() {
          listener = undefined
        },
      }
    },
  })
  const previousDev = globalThis.__DEV__
  globalThis.__DEV__ = false
  usePlayerStore.setState({
    queue: [],
    queueOccurrenceIds: [],
    trackIndex: 0,
    isPlaying: false,
    playRequested: false,
    shuffleOrder: null,
    repeatMode: 'off',
  })
  const stop = startNativePlayback({
    extendedReserve: true,
    resolve: async (track, signal, _position, prefetch) => {
      runningTransfers++
      maxTransfers = Math.max(maxTransfers, runningTransfers)
      transferred.push({
        trackId: track.id,
        prefetch,
      })
      try {
        await new Promise((resolve) => setTimeout(resolve, 30))
        signal.throwIfAborted()
        if (!prefetch && rejectCurrent) throw new Error('Contexto WebPO suspendido')
        if (
          track.id ===
          catalogTrack({
            ...remoteTrack,
            id: 'progressive-live',
          }).id
        ) {
          progressiveSignal = signal
          return {
            uri: 'http://127.0.0.1:1234/fixture.m3u8',
            providerId: 'progressive-live',
            durationMs: 105000,
            startMs: 0,
            bufferedUntilMs: 20000,
            publishedUntilMs: 20000,
            complete: false,
            completed: new Promise(() => {}),
            dispose: () => {
              progressiveDisposals++
            },
          }
        }
        return {
          file: {
            uri: 'file:///prefetched.m4a',
            exists: true,
          },
          durationMs: 105000,
          providerId: track.id,
        }
      } finally {
        runningTransfers--
      }
    },
    cached: (trackId) =>
      trackId === remoteTrackId
        ? {
            file: {
              uri: 'file:///prepared.m4a',
              exists: true,
            },
            durationMs: 105000,
            providerId: remoteTrack.id,
          }
        : undefined,
    clearCached() {},
    setActiveProgressive() {},
  })
  expect(typeof stop).toBe('function')
  const waitFor = async (condition) => {
    const deadline = Date.now() + 3500
    while (!condition()) {
      if (Date.now() > deadline) throw new Error('Native queue did not converge')
      await new Promise((resolve) => setTimeout(resolve, 10))
    }
  }
  try {
    const track = catalogTrack(remoteTrack)
    usePlayerStore.getState().playQueue([
      track,
      track,
      track,
      track,
      track,
    ])
    await waitFor(() => sources.size === 5 && usePlayerStore.getState().isPlaying)
    const ids = usePlayerStore.getState().queueOccurrenceIds
    expect(new Set(ids).size).toBe(5)
    expect(upcomingNativeOccurrences(ids, ids[4], 'all')).toEqual(ids.slice(0, 4))
    expect(upcomingNativeOccurrences(ids, ids[0], 'one')).toEqual([])
    const initialPlaybackId = usePlayerStore.getState().playbackId
    const stale = serialize()
    // Simulate multiple native transitions before JavaScript receives an event.
    select(ids[1], 1000)
    select(ids[2], 2500)
    publish()
    await waitFor(() => usePlayerStore.getState().trackIndex === 2)
    expect(usePlayerStore.getState().positionMs).toBe(2500)
    expect(usePlayerStore.getState().playbackId).toBeGreaterThan(initialPlaybackId)
    const transitioned = usePlayerStore.getState().playbackId
    listener({
      snapshot: stale,
    })
    expect(usePlayerStore.getState().trackIndex).toBe(2)
    expect(usePlayerStore.getState().playbackId).toBe(transitioned)
    expect(commands).toEqual([])
    // Reordering upcoming entries must preserve identity and avoid selecting the audible item.
    usePlayerStore.getState().moveUpcomingTrack(0, 1)
    await waitFor(() => configurations.at(-1).entries[3].id === ids[4])
    expect(configurations.at(-1).select).toBe(false)
    expect(usePlayerStore.getState().queueOccurrenceIds).toEqual([
      ids[0],
      ids[1],
      ids[2],
      ids[4],
      ids[3],
    ])
    expect(usePlayerStore.getState().playbackId).toBe(transitioned)
    usePlayerStore.getState().seek(track.id, 50000, transitioned)
    await waitFor(() => usePlayerStore.getState().positionMs === 50000)
    expect(commands.at(-1)).toEqual({
      command: 'seek',
      commandId: 1,
      origin: 'app',
      occurrenceId: ids[2],
      positionMs: 50000,
    })
    const { zustandMMKVStorage } = await import('../src/lib/mmkv')
    const persistedPosition = () =>
      JSON.parse(zustandMMKVStorage.getItem('sori-recently-played:progress')).positionMs
    await usePlayerStore.getState().seek(track.id, 50234, transitioned)
    expect(persistedPosition()).toBe(50234)
    nativeState.positionMs = 50321
    nativeState.interrupted = true
    nativeState.playing = false
    publish()
    await waitFor(() => usePlayerStore.getState().positionMs === 50321)
    expect(persistedPosition()).toBe(50321)
    nativeState.interrupted = false
    nativeState.playing = true
    publish()
    usePlayerStore.getState().removeFromQueue(4)
    await waitFor(() => !sources.has(ids[3]))
    expect(usePlayerStore.getState().queueOccurrenceIds).toEqual([
      ids[0],
      ids[1],
      ids[2],
      ids[4],
    ])
    // Explicit selection followed immediately by a queue edit must reach native.
    usePlayerStore.getState().playQueueTrack(1)
    usePlayerStore.getState().addToQueue([
      track,
    ])
    await waitFor(
      () => nativeState.occurrenceId === ids[1] && usePlayerStore.getState().trackIndex === 1,
    )
    expect(configurations.at(-1).select).toBe(true)

    // A lock-screen advance can race an edit based on the old UI position.
    const beforeRace = usePlayerStore.getState()
    const audible = beforeRace.queueOccurrenceIds[2]
    select(audible, 500)
    beforeRace.removeFromQueue(2)
    await waitFor(
      () =>
        usePlayerStore.getState().queueOccurrenceIds[usePlayerStore.getState().trackIndex] ===
        audible,
    )
    expect(nativeState.occurrenceId).toBe(audible)
    expect(configurations.at(-1).select).toBe(false)

    // N06 extends the short-track reserve to six, with one transfer at a time.
    const future = Array.from(
      {
        length: 7,
      },
      (_, index) => `future-${index}`,
    ).map((id) =>
      catalogTrack({
        ...remoteTrack,
        id,
      }),
    )
    usePlayerStore.getState().playQueue([
      track,
      ...future,
    ])
    await waitFor(() => transferred.length === 6 && sources.size === 7)
    expect(transferred.map((item) => item.trackId)).toEqual(
      future.slice(0, 6).map((item) => item.id),
    )
    expect(transferred.every((item) => item.prefetch)).toBe(true)
    expect(maxTransfers).toBe(1)
    const remoteIds = usePlayerStore.getState().queueOccurrenceIds
    select(remoteIds[1], 1000)
    publish()
    await waitFor(() => transferred.length === 7 && sources.size === 8)
    expect(transferred.at(-1).trackId).toBe(future[6].id)
    expect(nextSourceReserve(remoteIds, () => 10 * 60_000, true)).toEqual(remoteIds.slice(0, 2))
    expect(nextSourceReserve(remoteIds, () => 100_000, false)).toEqual(remoteIds.slice(0, 2))
    expect(maxTransfers).toBe(1)
    // A depleted reserve in the background retains its current occurrence and
    // intent until foreground resolution can succeed.
    const deferred = catalogTrack({
      ...remoteTrack,
      id: 'deferred-source',
    })
    rejectCurrent = true
    AppState.currentState = 'background'
    usePlayerStore.getState().playQueue([
      deferred,
    ])
    await waitFor(() => transferred.length === 8 && runningTransfers === 0)
    await new Promise((resolve) => setTimeout(resolve, 75))
    expect(nativeState.state).toBe('waitingSource')
    expect(nativeState.intent).toBe(true)
    expect(sourceFailures).toBe(0)
    expect(transferred.length).toBe(8)
    rejectCurrent = false
    AppState.currentState = 'active'
    publish()
    await waitFor(() => usePlayerStore.getState().isPlaying && transferred.length === 9)
    expect(transferred.at(-1)).toEqual({
      trackId: deferred.id,
      prefetch: false,
    })
    expect(nativeState.occurrenceId).toBe(usePlayerStore.getState().queueOccurrenceIds[0])
    expect(sourceFailures).toBe(0)

    // The native snapshot can synchronously acknowledge the HLS source before
    // soriSupplySource resolves. The producer belongs to the accepted lease.
    const progressive = catalogTrack({
      ...remoteTrack,
      id: 'progressive-live',
    })
    usePlayerStore.getState().playQueue([
      progressive,
    ])
    await waitFor(() => progressiveSignal && usePlayerStore.getState().isPlaying)
    await new Promise((resolve) => setTimeout(resolve, 75))
    expect(progressiveSignal.aborted).toBe(false)
    expect(progressiveDisposals).toBe(0)
    usePlayerStore.getState().playQueue([
      track,
    ])
    await waitFor(() => progressiveSignal.aborted && progressiveDisposals === 1)

    // Reconcile a native rejection while the visible queue shows a successor.
    const { describeQueue, setDisplayedQueue } = await import('../src/lib/audio/queueDiagnostics')
    usePlayerStore.getState().playQueue([
      track,
      track,
    ])
    await waitFor(() => sources.size === 2 && usePlayerStore.getState().isPlaying)
    const visible = describeQueue(usePlayerStore.getState())
    const clearDisplayed = setDisplayedQueue(visible)
    try {
      nativeState.navigation = {
        sequence: 1,
        revision: nativeState.revision,
        fromOccurrenceId: nativeState.occurrenceId,
        command: 'next',
        origin: 'media_controls',
        result: 'no_destination',
      }
      publish()
      publish()
      const incidents = queueObservations.filter(({ event }) => event === 'next_disagreement')
      expect(incidents).toHaveLength(1)
      expect(incidents[0].fields).toMatchObject({
        snapshotOrigin: 'displayed',
        pendingCount: 1,
        nextOccurrenceId: visible.nextOccurrenceId,
        commandSequence: 1,
      })
    } finally {
      clearDisplayed()
    }
  } finally {
    AppState.currentState = 'active'
    stop?.()
    makeNativeQueue = undefined
    globalThis.__DEV__ = previousDev
  }
}, 12000)

test('downloads migrate from version 5 and share an asset between collections', () => {
  const { db, repository, adapter } = connect()
  repository.rememberCatalogItem(remoteTrack)
  db.exec(
    'DROP TABLE library_track_dates; DROP TABLE catalog_collection_cache; DROP TABLE download_lyrics; DROP TABLE download_requests; DROP TABLE audio_downloads; DROP TABLE playlist_imports; PRAGMA user_version = 5;',
  )
  const migrated = new MusicRepository(adapter)
  expect(db.query('PRAGMA user_version').get().user_version).toBe(12)
  expect(migrated.getCatalogItem('song', remoteTrack.id)).toEqual(remoteTrack)
  migrated.requestDownloads(
    [
      remoteTrack,
      remoteTrack,
    ],
    'album:one',
  )
  migrated.requestDownloads(
    [
      remoteTrack,
    ],
    'playlist:two',
  )
  expect(migrated.readDownloads()).toHaveLength(1)
  expect(migrated.readDownloads()[0].scopes).toEqual([
    'album:one',
    'playlist:two',
  ])
  migrated.updateDownloadStatus(remoteTrackId, 'downloading')
  migrated.completeDownload(remoteTrackId, {
    fileName: 'sori-test.m4a',
    providerId: 'actual-audio',
    durationMs: 105000,
    byteSize: 1234,
    checksum: 'hash',
    recentAlbum: remoteAlbum,
  })
  const reopened = new MusicRepository(adapter)
  expect(reopened.readDownloads()[0]).toMatchObject({
    status: 'ready',
    byteSize: 1234,
    providerId: 'actual-audio',
  })
  expect(reopened.removeDownloads('album:one')).toEqual([])
  expect(reopened.readDownloads()[0].scopes).toEqual([
    'playlist:two',
  ])
  expect(reopened.removeDownloads('playlist:two')[0].fileName).toBe('sori-test.m4a')
  expect(reopened.readDownloads()).toEqual([])
  expect(reopened.getCatalogItem('song', remoteTrack.id)).toEqual(remoteTrack)
  expect(db.query('PRAGMA foreign_key_check').all()).toEqual([])
})

test('download lyrics migrate from version 7 and follow the verified download', () => {
  const { db, repository, adapter } = connect()
  const asset = {
    fileName: 'sori-test.m4a',
    providerId: 'actual-audio',
    durationMs: 105000,
    byteSize: 1234,
    checksum: 'hash',
  }
  const lyrics = {
    kind: 'synced',
    source: 'Fixture',
    lines: [
      {
        startMs: 1200,
        text: 'Test line',
      },
    ],
  }
  repository.requestDownloads(
    [
      remoteTrack,
    ],
    'album:one',
  )
  repository.requestDownloads(
    [
      remoteTrack,
    ],
    'playlist:two',
  )
  repository.completeDownload(remoteTrackId, asset)
  db.exec(
    'DROP TABLE library_track_dates; DROP TABLE catalog_collection_cache; DROP TABLE download_lyrics; PRAGMA user_version = 7;',
  )

  const migrated = new MusicRepository(adapter)
  expect(migrated.readDownloads()[0]).toMatchObject(asset)
  migrated.writeDownloadLyrics(remoteTrackId, asset.providerId, lyrics)
  migrated.writeDownloadLyrics(remoteTrackId, 'wrong-variant', {
    kind: 'instrumental',
    source: 'Fixture',
  })
  const reopened = new MusicRepository(adapter)
  expect(reopened.readDownloadLyrics(remoteTrackId, asset.providerId)).toEqual(lyrics)
  expect(reopened.readDownloadLyrics(remoteTrackId, 'wrong-variant')).toBeUndefined()
  reopened.updateDownloadStatus(remoteTrackId, 'queued')
  expect(reopened.readDownloadLyrics(remoteTrackId, asset.providerId)).toBeUndefined()
  reopened.completeDownload(remoteTrackId, asset)
  expect(reopened.removeDownloads('album:one')).toEqual([])
  expect(reopened.readDownloadLyrics(remoteTrackId, asset.providerId)).toEqual(lyrics)
  reopened.removeDownloads('playlist:two')
  reopened.writeDownloadLyrics(remoteTrackId, asset.providerId, lyrics)
  expect(db.query('SELECT * FROM download_lyrics').all()).toEqual([])
})

test('version 8 migrates album detail snapshots independently of downloads', () => {
  const dir = mkdtempSync(join(tmpdir(), 'sori-album-cache-test-'))
  temporaryDirs.push(dir)
  const filename = join(dir, 'music.sqlite')
  const { db, repository, adapter } = connect(filename)
  repository.rememberAlbum(remoteAlbum, [
    remoteTrack,
  ])
  db.exec(
    'DROP TABLE library_track_dates; DROP TABLE catalog_collection_cache; PRAGMA user_version = 8;',
  )

  const migrated = new MusicRepository(adapter)
  const key = 'detail:album:MPREtest'
  const snapshot = JSON.stringify({
    item: remoteAlbum,
    items: [
      remoteTrack,
    ],
  })
  migrated.writeCollectionCache(key, snapshot, 200)
  migrated.writeCollectionCache(key, '{}', 100)
  const reopened = connect(filename).repository
  expect(reopened.readAlbumCatalogTracks(remoteAlbum.id)).toHaveLength(1)
  expect(reopened.readDownloads()).toEqual([])
  expect(reopened.readCollectionCache(key)).toEqual({
    payload: snapshot,
    updated_at: 200,
  })
  for (let index = 0; index < 256; index++) {
    reopened.writeCollectionCache(`cache:${index}`, snapshot, 201 + index)
  }
  expect(reopened.readCollectionCache(key)).toBeNull()
  expect(db.query('SELECT count(*) AS count FROM catalog_collection_cache').get().count).toBe(256)
})

test('import finalization keeps duplicate occurrences, order and is idempotent', () => {
  const { repository, db } = connect()
  repository.writePlaylistImport(
    'draft',
    JSON.stringify({
      title: 'Playlist importada',
    }),
  )
  const other = {
    ...remoteTrack,
    id: 'other',
    title: 'Otra canción',
  }
  const songs = [
    remoteTrack,
    other,
    remoteTrack,
  ]
  const id = repository.finishPlaylistImport(
    'draft',
    {
      title: 'Playlist importada',
    },
    songs,
  )
  const entries = repository.readPlaylistEntries(id)
  expect(entries.map((entry) => entry.trackId)).toEqual([
    remoteTrackId,
    'youtube-music:other',
    remoteTrackId,
  ])
  expect(new Set(entries.map((entry) => entry.id)).size).toBe(3)
  expect(
    repository.finishPlaylistImport(
      'draft',
      {
        title: 'Playlist importada',
      },
      songs,
    ),
  ).toBe(id)
  expect(repository.readPlaylists().playlists).toHaveLength(1)
  expect(repository.readPlaylistEntries(id)).toEqual(entries)
  expect(repository.readPlaylistImports()[0].playlistId).toBe(id)
  expect(db.query('PRAGMA foreign_key_check').all()).toEqual([])
})

test('saved songs contribute their albums without saving every song in those albums', async () => {
  const { repository } = connect()
  mock.module('../src/lib/musicDb/database', () => ({
    getMusicRepository: () => repository,
  }))
  const {
    catalogTrack,
    getAlbumTracks,
    getLibraryAlbums,
    getLibraryRecordingIndex,
    libraryAlbumTracksFromIndex,
    recentLibraryAlbums,
  } = await import('../src/lib/musicData')
  const another = {
    ...remoteTrack,
    id: 'another',
    title: 'Another song',
  }
  const otherAlbum = {
    ...remoteAlbum,
    id: 'MPREother',
    title: 'Other album',
  }
  const otherSong = {
    ...remoteTrack,
    id: 'other-song',
    title: 'Other song',
    album: {
      id: otherAlbum.id,
      title: otherAlbum.title,
    },
  }
  repository.rememberAlbum(remoteAlbum, [
    remoteTrack,
    another,
  ])
  // This song was saved directly from search, without fetching its album.
  repository.rememberCatalogItem(otherSong)
  const otherId = 'youtube-music:other-song'
  const saved = {
    membershipById: {
      [remoteTrackId]: true,
      [otherId]: true,
    },
    addedAtById: {
      [remoteTrackId]: 1000,
      [otherId]: 2000,
    },
    favoriteIds: [],
  }
  const albums = getLibraryAlbums({}, saved)
  expect(albums.map((album) => album.id)).toEqual([
    remoteAlbum.id,
    otherAlbum.id,
  ])
  expect(recentLibraryAlbums(albums).map((album) => album.id)).toEqual([
    otherAlbum.id,
    remoteAlbum.id,
  ])
  expect(albums.every((album) => album.collectionView === 'library')).toBe(true)
  const index = getLibraryRecordingIndex({}, saved)
  expect(
    libraryAlbumTracksFromIndex(remoteAlbum.id, {}, index, [
      catalogTrack(remoteTrack),
      catalogTrack(another),
    ]).map((track) => track.id),
  ).toEqual([
    remoteTrackId,
  ])
  expect(libraryAlbumTracksFromIndex(otherAlbum.id, {}, index).map((track) => track.id)).toEqual([
    otherId,
  ])

  const laterTrack = 'youtube-music:another'
  const onlyLater = getLibraryRecordingIndex(
    {},
    {
      membershipById: {
        [laterTrack]: true,
      },
      addedAtById: {
        [laterTrack]: 1000,
      },
      favoriteIds: [],
    },
  )
  expect(
    libraryAlbumTracksFromIndex(remoteAlbum.id, {}, onlyLater, getAlbumTracks(remoteAlbum.id)).map(
      ({ id, albumTrackNumber }) => ({
        id,
        albumTrackNumber,
      }),
    ),
  ).toEqual([
    {
      id: laterTrack,
      albumTrackNumber: 2,
    },
  ])

  const removed = {
    ...saved,
    membershipById: {
      ...saved.membershipById,
      [remoteTrackId]: false,
    },
  }
  expect(getLibraryAlbums({}, removed).map((album) => album.id)).toEqual([
    otherAlbum.id,
  ])
  const entireAlbum = {
    [remoteAlbum.id]: 3000,
  }
  const fullIndex = getLibraryRecordingIndex(entireAlbum, removed)
  expect(
    libraryAlbumTracksFromIndex(remoteAlbum.id, entireAlbum, fullIndex).map((track) => track.id),
  ).toEqual([
    'youtube-music:another',
  ])
  expect(
    getLibraryAlbums(entireAlbum, removed).find((album) => album.id === remoteAlbum.id)?.addedAt,
  ).toBe(3000)
})

test('a playlist track covers a single without explicitly saving its album', async () => {
  const { repository } = connect()
  mock.module('../src/lib/musicDb/database', () => ({
    getMusicRepository: () => repository,
  }))
  const { catalogAlbumTrack, getLibraryAlbums, getLibraryRecordingIndex } = await import(
    '../src/lib/musicData'
  )
  const { isAlbumCatalogInLibrary } = await import('../src/store/trackLibrary')
  const alternate = {
    ...remoteTrack,
    id: 'playlist-version',
    equivalentSongIds: [
      remoteTrack.id,
    ],
  }
  repository.rememberAlbum(remoteAlbum, [
    remoteTrack,
  ])
  repository.rememberCatalogItem(alternate)
  const playlist = {
    id: 'local:playlist:single',
    title: 'Songs',
    trackIds: [
      'youtube-music:playlist-version',
    ],
    addedAt: 1000,
    updatedAt: 1000,
    lastPlayedAt: 0,
  }
  const library = {
    membershipById: {},
    addedAtById: {},
    favoriteIds: [],
  }
  const dates = repository.readAlbumLibrary().addedAtById
  const index = getLibraryRecordingIndex(dates, library, [
    playlist,
  ])
  const singleTrack = catalogAlbumTrack(remoteTrack, remoteAlbum)
  const missingTrack = catalogAlbumTrack(
    {
      ...remoteTrack,
      id: 'bonus-track',
      title: 'Bonus',
    },
    remoteAlbum,
  )
  expect(
    getLibraryAlbums(dates, library, [
      playlist,
    ]).map(({ id }) => id),
  ).toEqual([
    remoteAlbum.id,
  ])
  expect(dates[remoteAlbum.id]).toBeUndefined()
  expect(
    isAlbumCatalogInLibrary(
      [
        singleTrack,
      ],
      index,
      dates,
    ),
  ).toBe(true)
  expect(
    isAlbumCatalogInLibrary(
      [
        singleTrack,
        missingTrack,
      ],
      index,
      dates,
    ),
  ).toBe(false)
  expect(isAlbumCatalogInLibrary([], index, dates)).toBe(false)
  expect(
    isAlbumCatalogInLibrary(
      [
        singleTrack,
      ],
      getLibraryRecordingIndex(dates, library),
      dates,
    ),
  ).toBe(false)
})

test('library album editions share one recent cover and all saved recordings', async () => {
  const { repository } = connect()
  mock.module('../src/lib/musicDb/database', () => ({
    getMusicRepository: () => repository,
  }))
  const {
    catalogTrack,
    getLibraryAlbums,
    getLibraryRecordingIndex,
    libraryAlbumTracksFromIndex,
    recentLibraryAlbums,
  } = await import('../src/lib/musicData')
  const firstAlbum = {
    ...remoteAlbum,
    id: 'MPREfirst-edition',
    title: 'Love And Sex',
    year: 2014,
  }
  const secondAlbum = {
    ...firstAlbum,
    id: 'MPREsecond-edition',
    title: 'Love and Sex',
  }
  const differentRelease = {
    ...firstAlbum,
    id: 'MPREdifferent-release',
    year: 2020,
  }
  function song(album, id, title) {
    return {
      ...remoteTrack,
      id,
      title,
      album: {
        id: album.id,
        title: album.title,
      },
    }
  }
  const candy = song(firstAlbum, 'candy', 'Candy')
  const choca = song(firstAlbum, 'choca', 'Choca')
  const fanatica = song(firstAlbum, 'fanatica', 'Fanática Sensual')
  const unsaved = song(firstAlbum, 'unsaved', 'Unsaved song')
  const alternateChoca = song(secondAlbum, 'choca-edition', 'Choca')
  const alternateFanatica = song(secondAlbum, 'fanatica-edition', 'Fanatica Sensual')
  const differentSong = song(differentRelease, 'different-song', 'Different song')
  repository.rememberCatalogItems([
    firstAlbum,
    secondAlbum,
    differentRelease,
    candy,
    choca,
    fanatica,
    unsaved,
    alternateChoca,
    alternateFanatica,
    differentSong,
  ])
  const playlists = [
    {
      id: 'local:playlist:editions',
      title: 'Songs',
      trackIds: [
        'youtube-music:candy',
        'youtube-music:choca-edition',
        'youtube-music:fanatica-edition',
        'youtube-music:different-song',
      ],
      addedAt: 1000,
      updatedAt: 1000,
      lastPlayedAt: 0,
    },
  ]
  const library = {
    membershipById: {},
    addedAtById: {},
    favoriteIds: [],
  }
  const albumDates = {}
  const albums = getLibraryAlbums(albumDates, library, playlists)
  expect(albums.map((album) => album.id)).toEqual([
    firstAlbum.id,
    differentRelease.id,
  ])
  expect(recentLibraryAlbums(albums)).toHaveLength(2)
  expect(albums[0].equivalentAlbumIds).toEqual([
    firstAlbum.id,
    secondAlbum.id,
  ])
  const index = getLibraryRecordingIndex(albumDates, library, playlists)
  expect(
    libraryAlbumTracksFromIndex(
      firstAlbum.id,
      albumDates,
      index,
      [
        candy,
        choca,
        fanatica,
        unsaved,
      ].map(catalogTrack),
    ).map((track) => track.title),
  ).toEqual([
    'Candy',
    'Choca',
    'Fanática Sensual',
  ])
  expect(
    libraryAlbumTracksFromIndex(
      secondAlbum.id,
      albumDates,
      index,
      [
        alternateChoca,
        alternateFanatica,
      ].map(catalogTrack),
    ).map((track) => track.title),
  ).toEqual([
    'Choca',
    'Fanatica Sensual',
    'Candy',
  ])
  expect(libraryAlbumTracksFromIndex(firstAlbum.id, albumDates, index)).toHaveLength(3)
})

test('Songs keeps first membership and original batch order through playlist edits, downloads and favorites', async () => {
  const { repository, adapter } = connect()
  mock.module('../src/lib/musicDb/database', () => ({
    getMusicRepository: () => repository,
  }))
  const { getLibraryTracks } = await import('../src/lib/musicData')
  const songs = [
    'Zeta',
    'Alpha',
    'Beta',
  ].map((title) => ({
    ...remoteTrack,
    title,
    id: title,
  }))
  const [z, a, b] = songs.map((song) => `youtube-music:${song.id}`)
  repository.rememberCatalogItems(songs)
  const playlist = (trackIds, updatedAt) =>
    repository.writePlaylists(
      {
        playlists: [
          {
            id: 'local:original',
            title: 'Test',
            addedAt: 100,
            updatedAt,
            lastPlayedAt: 0,
            trackIds,
          },
        ],
      },
      repository.readPlaylists(),
    )
  const favorites = (...favoriteIds) =>
    repository.writeTrackLibrary({
      favoriteIds,
      addedAtById: {},
      membershipById: {},
    })
  const sorted = (direction) =>
    sortSongs(
      getLibraryTracks(
        {},
        repository.readTrackLibrary(),
        false,
        repository.readPlaylists().playlists,
        new Set(
          repository
            .readDownloads()
            .filter((item) => item.status === 'ready')
            .map((item) => item.trackId),
        ),
      ),
      {
        criterion: 'addedAt',
        direction,
      },
      false,
    ).map((track) => track.title)
  const clock = spyOn(Date, 'now').mockReturnValue(300)
  try {
    playlist(
      [
        z,
        a,
      ],
      100,
    )
    playlist(
      [
        a,
        z,
        b,
      ],
      200,
    )
    favorites(z)
    expect(sorted('desc')).toEqual([
      'Beta',
      'Zeta',
      'Alpha',
    ])
    expect(sorted('asc')).toEqual([
      'Zeta',
      'Alpha',
      'Beta',
    ])
    playlist(
      [
        b,
        a,
      ],
      300,
    )
    expect(repository.readLibraryDates().get(z).added_at).toBe(100)
    repository.requestDownloads(
      [
        songs[0],
      ],
      'songs:library',
    )
    clock.mockReturnValue(400)
    repository.completeDownload(z, {
      fileName: 'z.m4a',
      providerId: 'z',
      byteSize: 8,
      durationMs: 1000,
      checksum: 'ok',
    })
    favorites()
    expect(new MusicRepository(adapter).readLibraryDates().get(z).added_at).toBe(100)
    repository.removeDownloads('songs:library')
    expect(repository.readLibraryDates().has(z)).toBe(false)
    clock.mockReturnValue(500)
    favorites(z)
    expect(repository.readLibraryDates().get(z).added_at).toBe(500)
    expect(sorted('desc')).toEqual([
      'Zeta',
      'Beta',
      'Alpha',
    ])
    favorites()
    repository.requestDownloads(
      [
        songs[0],
      ],
      'songs:library',
    )
    expect(repository.readLibraryDates().has(z)).toBe(false)
    clock.mockReturnValue(600)
    repository.completeDownload(z, {
      fileName: 'z.m4a',
      providerId: 'z',
      byteSize: 8,
      durationMs: 1000,
      checksum: 'ok',
    })
    expect(repository.readLibraryDates().get(z).added_at).toBe(600)
  } finally {
    clock.mockRestore()
  }
})

test('v9 migration recovers the oldest available dates without dating unknown favorites', () => {
  const { db, repository, adapter } = connect()
  const songs = [
    'album',
    'playlist',
    'favorite',
    'offline',
  ].map((title) => ({
    ...remoteTrack,
    title,
    id: title,
  }))
  const [album, playlist, favorite, offline] = songs.map((song) => `youtube-music:${song.id}`)
  repository.rememberCatalogItems(songs)
  repository.rememberAlbum(remoteAlbum, [
    songs[0],
  ])
  repository.writeAlbumLibrary({
    addedAtById: {
      [remoteAlbum.id]: 100,
    },
    favoriteIds: [],
  })
  repository.writeTrackLibrary({
    membershipById: {
      [album]: true,
    },
    addedAtById: {
      [album]: 300,
    },
    favoriteIds: [
      favorite,
    ],
  })
  repository.writePlaylists(
    {
      playlists: [
        {
          title: 'Test',
          id: 'p',
          addedAt: 200,
          updatedAt: 300,
          lastPlayedAt: 0,
          trackIds: [
            playlist,
            album,
          ],
        },
      ],
    },
    {
      playlists: [],
    },
  )
  repository.requestDownloads(
    [
      songs[3],
    ],
    'songs:library',
  )
  repository.completeDownload(offline, {
    fileName: 'offline.m4a',
    providerId: 'o',
    byteSize: 8,
    durationMs: 1000,
    checksum: 'ok',
  })
  const requested = repository.readDownloads()[0].requestedAt
  db.exec('DROP TABLE library_track_dates; PRAGMA user_version = 9;')
  const migrated = new MusicRepository(adapter)
  const dates = migrated.readLibraryDates()
  expect(dates.get(album).added_at).toBe(100)
  expect(dates.get(playlist).added_at).toBe(200)
  expect(dates.get(offline).added_at).toBe(requested)
  expect(dates.has(favorite)).toBe(false)
  expect(migrated.readTrackLibrary().favoriteIds).toEqual([
    favorite,
  ])
  expect(migrated.readTrackLibrary().addedAtById[album]).toBe(300)
  expect(db.query('PRAGMA foreign_key_check').all()).toEqual([])
})

test('imports continue without a screen, save complete matches once and retain incomplete drafts', async () => {
  const { repository } = connect()
  mock.module('../src/lib/musicDb/database', () => ({
    getMusicRepository: () => repository,
  }))
  mock.module('../src/lib/i18n', () => ({
    translateNow: (message) => message,
    knownMessage: (_, fallback) => fallback,
  }))
  mock.module('../src/api/PlaylistImport/PlaylistImport.Service', () => ({
    PlaylistImportService: {
      resolve: async (track) =>
        track.title === 'Missing'
          ? {
              ...track,
              state: 'missing',
            }
          : {
              ...track,
              state: 'matched',
              match: remoteTrack,
            },
    },
  }))
  const { usePlaylistImports } = await import('../src/store/playlistImports')
  const draft = {
    id: 'import-active',
    source: 'spotify',
    title: 'First',
    tracks: [
      {
        title: 'Test',
        state: 'pending',
      },
    ],
  }
  const state = usePlaylistImports.getState
  state().load()
  const unsubscribe = usePlaylistImports.subscribe(() => {})
  const job = state().start(draft)
  expect(state().active).toBe(draft.id)
  unsubscribe()
  await job
  expect(state().active).toBeUndefined()
  expect(state().drafts).toHaveLength(0)
  expect(repository.readPlaylists().playlists[0].trackIds).toEqual([
    remoteTrackId,
  ])
  expect(state().completed.playlistId).toBe(repository.readPlaylists().playlists[0].id)
  await state().start(draft)
  expect(repository.readPlaylists().playlists).toHaveLength(1)

  const partial = {
    ...draft,
    id: 'partial',
    tracks: [
      ...draft.tracks,
      {
        title: 'Missing',
        state: 'pending',
      },
    ],
  }
  const started = state().start(partial)
  state().pause()
  await started
  expect(state().drafts[0].tracks[0].state).toBe('pending')
  await state().start(state().drafts[0])
  expect(state().drafts[0].tracks[1].state).toBe('missing')
  expect(repository.readPlaylists().playlists).toHaveLength(1)
  const { usePlaylistImports: restored } = await import('../src/store/playlistImports.ts?restored')
  restored.getState().load()
  expect(restored.getState().drafts).toEqual(state().drafts)
  restored.getState().save(restored.getState().drafts[0])
  expect(repository.readPlaylists().playlists).toHaveLength(2)
  expect(restored.getState().drafts).toHaveLength(0)
})

test('Home and Library reuse one recording index, bounded SQL reads and release credits', async () => {
  const { repository, adapter } = connect()
  mock.module('../src/lib/musicDb/database', () => ({
    getMusicRepository: () => repository,
  }))
  const {
    getLibraryRecordingIndex,
    getLibraryAlbums,
    recentLibraryAlbums,
    playlistSummary,
    getPlaylistTracks,
  } = await import('../src/lib/musicData')
  const { homeReleaseAudience } = await import('../src/lib/homeReleaseAudience')
  const songs = Array.from(
    {
      length: 1000,
    },
    (_, i) => ({
      ...remoteTrack,
      id: `song-${i}`,
      title: `Song ${i}`,
      artworkUri: `https://example.com/${i}.jpg`,
      album: {
        id: `a${Math.floor(i / 100)}`,
        title: `Album ${Math.floor(i / 100)}`,
      },
    }),
  )
  repository.rememberCatalogItems(songs)
  repository.writePlaylists(
    {
      playlists: Array.from(
        {
          length: 10,
        },
        (_, i) => ({
          id: `local:${i}`,
          title: `List ${i}`,
          addedAt: i + 1,
          updatedAt: i + 1,
          lastPlayedAt: 0,
          trackIds: songs.slice(i * 100, i * 100 + 100).map((song) => `youtube-music:${song.id}`),
        }),
      ),
    },
    repository.readPlaylists(),
  )
  const playlists = repository.readPlaylists().playlists
  const library = repository.readTrackLibrary()
  const dates = repository.readAlbumLibrary().addedAtById
  const all = spyOn(adapter, 'getAllSync')
  const first = spyOn(adapter, 'getFirstSync')
  const reads = () => all.mock.calls.length + first.mock.calls.length
  const downloads = new Set(
    repository
      .readDownloads()
      .filter((record) => record.status === 'ready')
      .map((record) => record.trackId),
  )
  expect(reads()).toBe(2)
  const albums = () => getLibraryAlbums(dates, library, playlists, downloads)
  const initial = albums()
  expect(initial).toHaveLength(10)
  expect(reads()).toBe(5)
  const recent = recentLibraryAlbums(initial)
  expect(recent).toHaveLength(6)
  expect(recentLibraryAlbums(albums())).toBe(recent)
  all.mockClear()
  first.mockClear()
  expect(albums()).toBe(initial)
  const index = getLibraryRecordingIndex(dates, library, playlists, downloads)
  for (const playlist of playlists.slice(0, 3)) {
    const summary = playlistSummary(index, playlist)
    expect(playlistSummary(index, playlist)).toBe(summary)
    expect(summary.count).toBe(100)
    expect(summary.artworks).toHaveLength(3)
  }
  const inputs = {
    addedArtists: {},
    addedAlbums: {},
    favoriteArtists: [],
    favoriteAlbums: [],
    history: [],
    catalogRecent: [],
  }
  const audience = homeReleaseAudience(index, inputs)
  expect(audience.artistIds).toEqual([
    remoteArtist.id,
  ])
  expect(audience.unresolvedArtistNames).toEqual([])
  expect(reads()).toBe(0)
  const withHistory = homeReleaseAudience(index, {
    ...inputs,
    history: [
      {
        kind: 'artist',
        id: 'missing',
      },
    ],
  })
  expect(withHistory.unresolvedArtistIds).toEqual([
    'missing',
  ])
  expect(reads()).toBe(1)
  const ids = playlists.flatMap((list) => list.trackIds)
  const list = {
    trackIds: [
      'youtube-music:missing',
      ids[9],
      ids[9],
      ...ids,
    ],
  }
  const summary = playlistSummary(index, list)
  expect(summary.count).toBe(1002)
  expect(summary.artworks.map((art) => art.uri)).toEqual([
    songs[9].artworkUri,
    songs[9].artworkUri,
    songs[0].artworkUri,
  ])
  const visibleTracks = getPlaylistTracks(list)
  expect(visibleTracks.map((track) => track.id)).toEqual(list.trackIds.slice(1))
  expect(visibleTracks.slice(0, 2).map((t) => t.playlistPosition)).toEqual([
    1,
    2,
  ])
  expect(reads()).toBe(4)
  all.mockClear()
  first.mockClear()
  const changed = getLibraryAlbums(
    dates,
    library,
    playlists,
    new Set([
      ids[0],
    ]),
  )
  expect(changed).not.toBe(initial)
  expect(reads()).toBeLessThanOrEqual(2)
  all.mockRestore()
  first.mockRestore()
})

test('song details retain guests without assigning them to the release', async () => {
  const { repository, adapter } = connect()
  mock.module('../src/lib/musicDb/database', () => ({
    getMusicRepository: () => repository,
  }))
  const { songDetail } = await import('../src/lib/songDetail')
  const guest = {
    id: 'guest',
    title: 'Guest',
  }
  const collaboration = {
    ...remoteTrack,
    subtitle: `${remoteTrack.subtitle}, Guest`,
    artists: [
      ...remoteTrack.artists,
      guest,
    ],
  }
  repository.rememberCatalogItem(collaboration)
  const inferred = repository.getCatalogItem('album', remoteAlbum.id)
  expect(inferred.subtitle).toBeUndefined()
  expect(inferred.artists).toBeUndefined()
  const reopened = new MusicRepository(adapter)
  expect(reopened.getCatalogItem('album', remoteAlbum.id).artists).toBeUndefined()
  const artistImage = 'https://example.com/artist.jpg'
  const albumImage = 'https://example.com/album.jpg'
  reopened.rememberCatalogItems([
    {
      ...remoteArtist,
      artworkUri: artistImage,
    },
    {
      ...remoteAlbum,
      releaseType: 'album',
      artworkUri: albumImage,
    },
  ])
  reopened.rememberCatalogItem(collaboration)
  const { song, references } = songDetail(
    {
      ...collaboration,
      artists: undefined,
      album: undefined,
      artworkUri: undefined,
    },
    reopened,
  )
  expect(song.artworkUri).toBe(collaboration.artworkUri)
  expect(song.artists).toEqual(collaboration.artists)
  expect(references.map((entry) => entry.id)).toEqual([
    remoteArtist.id,
    guest.id,
    remoteAlbum.id,
  ])
  expect(references[0].artworkUri).toBe(artistImage)
  expect(references[1].artworkUri).toBeUndefined()
  expect(references[2].artworkUri).toBe(albumImage)
  expect(references[2].subtitle).toBe(remoteArtist.title)
  expect(references[2].artists).toEqual(remoteAlbum.artists)
  const joint = {
    ...remoteAlbum,
    releaseType: 'album',
    artists: collaboration.artists,
    subtitle: collaboration.subtitle,
  }
  reopened.rememberCatalogItem(joint)
  reopened.rememberCatalogItem(remoteTrack)
  expect(reopened.getCatalogItem('album', remoteAlbum.id).artists).toEqual(joint.artists)
})

test('version 10 adds durable batch staging without rewriting downloads or references', () => {
  const { db, adapter, repository } = connect()
  repository.requestDownloads(
    [
      remoteTrack,
    ],
    'playlist:retained',
  )
  const before = repository.readDownloads()
  db.exec('DROP TABLE download_batches; PRAGMA user_version=10;')
  const migrated = new MusicRepository(adapter)
  expect(migrated.pendingDownloadBatches()).toEqual([])
  expect(migrated.readDownloads()).toEqual(before)
  const reopened = new MusicRepository(adapter)
  expect(reopened.readDownloads()).toEqual(before)
  expect(db.query('PRAGMA user_version').get().user_version).toBe(12)
  expect(db.query('PRAGMA integrity_check').get().integrity_check).toBe('ok')
  expect(db.query('PRAGMA foreign_key_check').all()).toEqual([])
})

test('P04 batches 1000 tracks, caches missing appearances and reuses the shelf across ten tab changes', async () => {
  const { repository, adapter } = connect()
  mock.module('../src/lib/musicDb/database', () => ({
    getMusicRepository: () => repository,
  }))
  const {
    getLibraryRecordingIndex,
    getLibraryAlbums,
    playlistSummary,
    selectLibraryPlaylists,
    recentLibraryAlbums,
    libraryAlbumTracksFromIndex,
  } = await import('../src/lib/musicData')
  const albums = Array.from(
    {
      length: 100,
    },
    (_, i) => ({
      ...remoteAlbum,
      id: `release-${i}`,
      title: `Release ${i}`,
      releaseType: 'album',
      artworkUri: `https://example.com/${i}.jpg`,
    }),
  )
  const songs = Array.from(
    {
      length: 1000,
    },
    (_, i) => {
      const { id, title } = albums[Math.floor(i / 10)]
      return {
        ...remoteTrack,
        id: `track-${i}`,
        title: `Track ${i}`,
        album: {
          id,
          title,
        },
        albumAppearances: [
          {
            id,
            title,
          },
        ],
      }
    },
  )
  repository.rememberCatalogItems([
    ...albums,
    ...songs,
  ])
  const dates = {}
  const library = repository.readTrackLibrary()
  const lists = [
    {
      id: 'playlist',
      title: 'List',
      addedAt: 123,
      lastPlayedAt: 0,
      trackIds: songs.map((t) => `youtube-music:${t.id}`),
    },
  ]
  const all = spyOn(adapter, 'getAllSync')
  const first = spyOn(adapter, 'getFirstSync')
  const reads = () => all.mock.calls.length + first.mock.calls.length
  const clear = () => {
    all.mockClear()
    first.mockClear()
  }
  const offline = new Set(repository.readDownloads().map((r) => r.trackId))
  function shelf(playlists = lists) {
    return getLibraryAlbums(dates, library, playlists, offline)
  }
  const membership = selectLibraryPlaylists({
    playlists: lists,
  })
  const initial = shelf()
  expect(initial).toHaveLength(100)
  expect(reads()).toBeLessThanOrEqual(6)
  expect(initial.map((a) => a.id)).toEqual(albums.map((a) => a.id))
  expect(initial[0].artwork.uri).toBe(albums[0].artworkUri)
  const index = getLibraryRecordingIndex(dates, library, lists, offline)
  const card = playlistSummary(index, lists[0])
  expect(card.count).toBe(1000)
  expect(card.artworks).toHaveLength(3)
  const vinyls = recentLibraryAlbums(initial)
  expect(vinyls).toHaveLength(6)
  clear()
  for (let i = 1; i <= 10; i++) {
    const edited = [
      {
        ...lists[0],
        lastPlayedAt: i,
        title: `List ${i}`,
        artworkUri: `cover-${i}`,
      },
    ]
    expect(
      selectLibraryPlaylists({
        playlists: edited,
      }),
    ).toBe(membership)
    expect(shelf(edited)).toBe(initial)
    expect(recentLibraryAlbums(shelf())).toBe(vinyls)
    expect(getLibraryRecordingIndex(dates, library, edited, offline)).toBe(index)
    expect(playlistSummary(index, edited[0])).toBe(card)
  }
  expect(reads()).toBe(0)
  const dated = [
    {
      ...lists[0],
      addedAt: 456,
    },
  ]
  expect(
    selectLibraryPlaylists({
      playlists: dated,
    }),
  ).not.toBe(membership)
  expect(shelf(dated)[0].addedAt).toBe(456)
  expect(getLibraryRecordingIndex(dates, library, dated, offline)).toBe(index)
  expect(shelf()[0].addedAt).toBe(123)
  expect(reads()).toBe(0)
  repository.rememberCatalogItems(
    songs.map((s, i) => ({
      ...s,
      albumAppearances: [
        {
          id: `absent-${i}`,
          title: 'Missing',
        },
      ],
    })),
  )
  clear()
  const enriched = shelf()
  expect(enriched).toEqual(initial)
  // Two song batches and three batches of unique appearances, including misses.
  expect(reads()).toBeLessThanOrEqual(5)
  clear()
  expect(shelf()).toBe(enriched)
  expect(reads()).toBe(0)
  repository.rememberCatalogItem({
    ...songs[0],
    title: 'Correction',
    artworkUri: 'https://example.com/new.jpg',
  })
  const changed = getLibraryRecordingIndex(dates, library, lists, offline)
  expect(changed).not.toBe(index)
  expect(playlistSummary(changed, lists[0]).artworks[0].uri).toBe('https://example.com/new.jpg')
  expect(libraryAlbumTracksFromIndex(albums[0].id, dates, changed)[0].title).toBe('Correction')
  expect(
    shelf([
      {
        ...lists[0],
        trackIds: lists[0].trackIds.slice(10),
      },
    ]),
  ).toHaveLength(99)
  expect(
    shelf([
      {
        ...lists[0],
        removedFromLibrary: true,
      },
    ]),
  ).toEqual([])
  all.mockRestore()
  first.mockRestore()
})

test('P04 undated editions need shared recordings and matching credits, including ordered-only links', async () => {
  const { repository, adapter } = connect()
  mock.module('../src/lib/musicDb/database', () => ({
    getMusicRepository: () => repository,
  }))
  const { getLibraryAlbums, getLibraryRecordingIndex, libraryAlbumTracksFromIndex } = await import(
    '../src/lib/musicData'
  )
  const editions = [
    'a',
    'b',
    'c',
    'd',
  ].map((id) => ({
    ...remoteAlbum,
    id,
    title: 'Same Title',
    releaseType: 'album',
    artworkUri: `https://example.com/${id}.jpg`,
  }))
  editions[3].artists = [
    {
      id: 'other',
      title: 'Other',
    },
  ]
  const songs = editions.map(({ id, title, artists }, i) => ({
    ...remoteTrack,
    id: `track-${id}`,
    artists,
    title: i === 2 ? 'Unique' : 'Shared',
    album: {
      id,
      title,
    },
  }))
  repository.rememberCatalogItems([
    ...editions,
    ...songs,
  ])
  const extra = {
    ...songs[1],
    id: 'extra',
    title: 'Extra',
  }
  repository.rememberAlbum(editions[1], [
    songs[1],
    extra,
  ])
  repository.rememberCatalogItem({
    ...extra,
    album: {
      id: 'other-source',
      title: 'Other source',
    },
    albumAppearances: [
      {
        id: 'b',
        title: 'Same Title',
      },
    ],
  })
  const library = {
    membershipById: {},
    addedAtById: {},
    favoriteIds: [
      'youtube-music:track-c',
    ],
  }
  const lists = [
    {
      id: 'p',
      addedAt: 50,
      trackIds: [
        'youtube-music:track-a',
        'youtube-music:track-b',
        'youtube-music:track-d',
        'youtube-music:extra',
      ],
    },
  ]
  const dates = {}
  const reads = spyOn(adapter, 'getAllSync')
  const result = getLibraryAlbums(dates, library, lists)
  expect(result).toHaveLength(3)
  expect(result.find((a) => a.id === 'c')?.addedAt).toBeUndefined()
  expect(result.find((a) => a.id === 'd')?.equivalentAlbumIds).toEqual([
    'd',
  ])
  const merged = result.find((a) => a.equivalentAlbumIds.includes('a'))
  expect(merged.equivalentAlbumIds).toEqual([
    'a',
    'b',
  ])
  expect(merged.id).toBe('b')
  expect(merged.addedAt).toBe(50)
  expect(merged.artwork.uri).toBe(editions[1].artworkUri)
  expect(reads.mock.calls.filter(([sql]) => sql.includes('WITH candidates'))).toHaveLength(1)
  const index = getLibraryRecordingIndex(dates, library, lists)
  expect(libraryAlbumTracksFromIndex('b', dates, index).map((t) => t.title)).toEqual([
    'Shared',
    'Extra',
  ])
  reads.mockRestore()
})

test('P04 release history reuses saved credits and only reads new references', async () => {
  const { repository, adapter } = connect()
  mock.module('../src/lib/musicDb/database', () => ({
    getMusicRepository: () => repository,
  }))
  const { getLibraryRecordingIndex } = await import('../src/lib/musicData')
  const { homeReleaseAudience } = await import('../src/lib/homeReleaseAudience')
  repository.rememberCatalogItems([
    remoteArtist,
    remoteAlbum,
    remoteTrack,
  ])
  const index = getLibraryRecordingIndex({}, repository.readTrackLibrary(), [
    {
      trackIds: [
        remoteTrackId,
      ],
      addedAt: 1,
    },
  ])
  const inputs = {
    addedArtists: {
      [remoteArtist.id]: 1,
    },
    favoriteArtists: [],
    addedAlbums: {
      [remoteAlbum.id]: 2,
    },
    favoriteAlbums: [],
    catalogRecent: [],
    history: [
      {
        kind: 'artist',
        id: 'missing',
      },
      {
        kind: 'album',
        id: remoteAlbum.id,
      },
    ],
  }
  const reads = spyOn(adapter, 'getAllSync')
  const original = homeReleaseAudience(index, inputs)
  expect(reads.mock.calls.length).toBeLessThanOrEqual(2)
  expect(original.recentArtistIds).toEqual([
    'missing',
    remoteArtist.id,
  ])
  reads.mockClear()
  const next = homeReleaseAudience(index, {
    ...inputs,
    history: [
      ...inputs.history,
    ].reverse(),
  })
  expect(next.recentArtistIds).toEqual([
    remoteArtist.id,
    'missing',
  ])
  expect(next.artistIds).toEqual(original.artistIds)
  expect(next.priorityArtists).toEqual([
    {
      id: remoteArtist.id,
      title: remoteArtist.title,
    },
  ])
  expect(reads).not.toHaveBeenCalled()
  homeReleaseAudience(index, {
    ...inputs,
    history: [
      ...inputs.history,
      {
        kind: 'album',
        id: 'new',
      },
    ],
  })
  expect(reads).toHaveBeenCalledTimes(1)
  reads.mockRestore()
})

test('P05 batches saved queues and restores exact progress on pause, seek, background and interruption', async () => {
  const { repository, adapter } = connect()
  mock.module('../src/lib/musicDb/database', () => ({
    getMusicRepository: () => repository,
  }))
  const storage = new Map()
  const writes = []
  mock.module('../src/lib/mmkv', () => ({
    zustandMMKVStorage: {
      getItem: (key) => storage.get(key) ?? null,
      setItem: (key, value) => {
        writes.push(key)
        storage.set(key, value)
      },
      removeItem: (key) => storage.delete(key),
    },
  }))
  const { usePlayerStore: player, flushPlayerProgress } = await import('../src/store/player.ts?p05')
  const { catalogTrack } = await import('../src/lib/musicData')
  const state = player.getState
  const batch = spyOn(adapter, 'getAllSync')
  const single = spyOn(adapter, 'getFirstSync')
  const write = spyOn(adapter, 'runSync')
  for (const n of [
    100,
    1000,
    5000,
  ]) {
    const songs = Array.from(
      {
        length: n,
      },
      (_, i) => ({
        ...remoteTrack,
        id: `track-${i}`,
        album: undefined,
        artists: undefined,
      }),
    )
    repository.rememberCatalogSongs(songs)
    const tracks = songs.map(catalogTrack)
    for (const op of [
      () => state().playQueue(tracks),
      () => player.persist.rehydrate(),
    ]) {
      batch.mockClear()
      single.mockClear()
      write.mockClear()
      await op()
      expect(state().queue.length).toBe(n)
      expect(single).not.toHaveBeenCalled()
      expect(batch).toHaveBeenCalledTimes(Math.ceil(n / 500))
      expect(write).not.toHaveBeenCalled()
    }
    state().togglePlaying()
    state().reportPlayback(true, 100, 105000)
    writes.length = 0
    for (let i = 0; i < 100; i++) state().reportPlayback(true, 100 + i * 200, 105000)
    expect(writes).toHaveLength(19)
    expect(new Set(writes)).toEqual(
      new Set([
        'sori-recently-played:progress',
      ]),
    )
    expect(storage.get(writes[0]).length).toBeLessThan(256)
    await player.persist.rehydrate()
    expect(state().positionMs).toBe(19100)
    expect(state().isPlaying).toBe(false)
    expect(state().playRequested).toBe(false)
  }
  const progress = () => JSON.parse(storage.get('sori-recently-played:progress')).positionMs
  state().togglePlaying()
  state().reportPlayback(true, 19200, 105000)
  state().reportPlayback(true, 19333, 105000)
  flushPlayerProgress()
  expect(progress()).toBe(19333)
  state().seek(state().queue[0].id, 19444)
  expect(progress()).toBe(19444)
  state().reportPlayback(true, 19555, 105000)
  state().togglePlaying()
  expect(progress()).toBe(19555)
  state().reportPlayback(false, 19666, 105000)
  expect(progress()).toBe(19666)
  await player.persist.rehydrate()
  expect(state().positionMs).toBe(19666)
  const changed = catalogTrack({
    ...remoteTrack,
    title: 'Updated',
  })
  state().playQueue(
    [
      state().queue[0],
      changed,
      changed,
    ],
    2,
  )
  expect(repository.getCatalogItem('song', remoteTrack.id).title).toBe('Updated')
  const ids = state().queueOccurrenceIds
  expect(new Set(ids).size).toBe(3)
  state().cycleRepeat()
  state().cycleRepeat()
  state().finishTrack()
  await player.persist.rehydrate()
  expect(state().repeatMode).toBe('one')
  expect(state().trackIndex).toBe(2)
  state().cycleRepeat()
  state().cycleRepeat()
  state().finishTrack()
  state().moveUpcomingTrack(0, 1)
  await player.persist.rehydrate()
  expect(state().repeatMode).toBe('all')
  expect(state().trackIndex).toBe(0)
  expect(state().queueOccurrenceIds).toEqual([
    ids[0],
    ids[2],
    ids[1],
  ])
})

test('P05 migrates across builds, tolerates torn commits and remaps shuffled duplicates by occurrence', async () => {
  const { repository } = connect()
  repository.rememberCatalogItem(remoteTrack)
  mock.module('../src/lib/musicDb/database', () => ({
    getMusicRepository: () => repository,
  }))
  const name = 'sori-recently-played'
  const head = `${name}:head`
  const progress = `${name}:progress`
  const legacy = {
    queueIds: [
      'youtube-music:gone',
      remoteTrackId,
      remoteTrackId,
      'youtube-music:missing',
    ],
    queueOccurrenceIds: [
      'gone',
      'first',
      'second',
      'missing',
    ],
    trackIndex: 2,
    shuffleOrder: [
      1,
      3,
      2,
      0,
    ],
    positionMs: 7654,
    durationMs: 105000,
    repeatMode: 'all',
    recentlyPlayed: [
      null,
      {},
    ],
  }
  const storage = new Map()
  function seed(patch = {}) {
    storage.clear()
    storage.set(
      name,
      JSON.stringify({
        state: {
          ...legacy,
          ...patch,
        },
        version: 0,
      }),
    )
  }
  seed()
  let fail = true
  mock.module('../src/lib/mmkv', () => ({
    zustandMMKVStorage: {
      getItem: (key) => storage.get(key) ?? null,
      setItem: (key, value) => {
        if (fail && key === head) throw new Error('simulated shutdown')
        storage.set(key, value)
      },
      removeItem: (key) => storage.delete(key),
    },
  }))
  const { usePlayerStore: player } = await import('../src/store/player.ts?p05migration')
  expect(storage.has(name)).toBe(true)
  expect(storage.has(head)).toBe(false)
  fail = false
  const reopen = async () => {
    await player.persist.rehydrate()
    expect(player.persist.hasHydrated()).toBe(true)
    expect(player.getState().playRequested).toBe(false)
    expect(player.getState().isPlaying).toBe(false)
    return player.getState()
  }
  expect(await reopen()).toMatchObject({
    trackIndex: 1,
    positionMs: 7654,
    queueOccurrenceIds: [
      'first',
      'second',
    ],
    shuffleOrder: [
      0,
      1,
    ],
  })
  expect(storage.has(name)).toBe(false)
  expect(storage.has(head)).toBe(true)
  const upgraded = (await import('../src/store/player.ts?p05newbuild')).usePlayerStore
  expect(upgraded.getState().positionMs).toBe(7654)
  player.getState().seek(remoteTrackId, 7890)
  fail = true
  expect(() =>
    player.getState().addToQueue([
      player.getState().queue[0],
    ]),
  ).toThrow('simulated shutdown')
  fail = false
  expect(await reopen()).toMatchObject({
    positionMs: 7890,
    queueOccurrenceIds: [
      'first',
      'second',
    ],
  })
  storage.set(
    progress,
    JSON.stringify({
      revision: 'stale',
      trackIndex: 0,
      positionMs: 9999,
    }),
  )
  expect(await reopen()).toMatchObject({
    trackIndex: 1,
    positionMs: 7654,
  })
  storage.set(progress, '{')
  expect((await reopen()).positionMs).toBe(7654)
  seed({
    trackIndex: 3,
  })
  expect(await reopen()).toMatchObject({
    trackIndex: 1,
    positionMs: 0,
    queueOccurrenceIds: [
      'first',
      'second',
    ],
  })
  seed({
    trackIndex: 0,
    shuffleOrder: [
      1,
      2,
      3,
      0,
    ],
  })
  expect(await reopen()).toMatchObject({
    trackIndex: 0,
    positionMs: 0,
  })
  seed({
    queueIds: [
      'youtube-music:gone',
    ],
  })
  expect(await reopen()).toMatchObject({
    queue: [],
    trackIndex: 0,
    positionMs: 0,
  })
  seed({
    shuffleOrder: [
      0,
      0,
    ],
    queueOccurrenceIds: [
      'x',
      'x',
      'x',
      'x',
    ],
  })
  expect((await reopen()).shuffleOrder).toBeNull()
  expect(new Set(player.getState().queueOccurrenceIds).size).toBe(2)
  const slot = JSON.parse(storage.get(head)).slot
  storage.set(`${name}:queue:${slot}`, '{')
  expect((await reopen()).queue).toEqual([])
  storage.set(head, '{')
  storage.set(name, 'invalid')
  expect((await reopen()).queue).toEqual([])
})

test('P08 playlist edits preserve duplicate identities and roll back a staged move', async () => {
  const { editTrackOrder } = await import('../src/lib/musicDb/playlistOrder')
  const { repository, adapter, db } = connect()
  const ids = Array.from(
    {
      length: 1000,
    },
    (_, i) => `youtube-music:${i}`,
  )
  ids[2] = ids[0]
  let state = {
    playlists: [],
  }
  function apply(trackIds) {
    const next = {
      playlists: [
        {
          id: 'p',
          title: 'P',
          addedAt: 1,
          updatedAt: 2,
          lastPlayedAt: 0,
          trackIds,
        },
      ],
    }
    repository.writePlaylists(next, state)
    state = next
  }
  const entries = () => repository.readPlaylistEntries('p')
  apply(ids)
  const original = entries()
  const writes = spyOn(adapter, 'runSync')
  apply([
    ids[1],
    ids[0],
    ...ids.slice(2),
  ])
  expect(writes.mock.calls.length).toBeLessThanOrEqual(10)
  expect(entries().slice(2)).toEqual(original.slice(2))
  const order = () => state.playlists[0].trackIds
  apply(editTrackOrder(order(), 1, 2))
  expect(entries()[1].id).toBe(original[2].id)
  apply(editTrackOrder(order(), 1))
  expect(entries()[1].id).toBe(original[0].id)
  apply(editTrackOrder(order(), 0, order().length - 1))
  expect(entries().at(-1).id).toBe(original[1].id)
  apply([
    order()[0],
    'youtube-music:inserted',
    ...order().slice(1),
  ])
  const before = entries()
  expect(before.map((row) => row.position)).toEqual(ids.map((_, i) => i))
  expect(before.map((row) => row.trackId)).toEqual(order())
  db.exec(
    "CREATE TRIGGER stop_move BEFORE UPDATE OF position ON playlist_entries WHEN NEW.position=0 BEGIN SELECT RAISE(ABORT,'stop'); END",
  )
  expect(() => apply(editTrackOrder(order(), 0, 1))).toThrow('stop')
  expect(entries()).toEqual(before)
  expect(db.query('PRAGMA foreign_key_check').all()).toEqual([])
})

test('P08 migration, incremental imports, stale saves and interrupted commits survive reopening', async () => {
  const { importCheckpoint, chooseTrack } = await import(
    '../src/api/PlaylistImport/PlaylistImport.Progress'
  )
  const dir = mkdtempSync(join(tmpdir(), 'sori-p08-'))
  temporaryDirs.push(dir)
  const file = join(dir, 'import.db')
  const { db, repository } = connect(file)
  const draft = {
    id: 'p08',
    title: 'Álbum 🎧',
    source: 'file',
    tracks: [
      {
        title: 'Canción',
        state: 'pending',
      },
      {
        title: 'Canción',
        state: 'pending',
      },
    ],
  }
  repository.writePlaylistImport(draft.id, JSON.stringify(draft))
  db.exec('DROP TABLE playlist_import_rows; PRAGMA user_version=11')
  const reopen = () => connect(file).repository
  const read = () => JSON.parse(reopen().readPlaylistImports()[0].draft)
  expect(read()).toEqual(draft)
  const initial = importCheckpoint(draft, 0)
  const writer = reopen()
  writer.checkpointPlaylistImport(initial)
  expect(read().tracks).toEqual(draft.tracks)
  const manual = chooseTrack(draft, 1, remoteTrack).draft
  const change = importCheckpoint(manual, 1, draft)
  expect(JSON.parse(change.rows)).toHaveLength(1)
  db.exec(
    "CREATE TRIGGER fail_row BEFORE UPDATE ON playlist_import_rows BEGIN SELECT RAISE(ABORT,'disk'); END",
  )
  expect(() => writer.checkpointPlaylistImport(change)).toThrow('disk')
  expect(read().revision).toBe(1)
  expect(read().tracks).toEqual(draft.tracks)
  db.exec('DROP TRIGGER fail_row')
  writer.checkpointPlaylistImport(change)
  expect(read().tracks).toEqual(manual.tracks)
  expect(() => writer.checkpointPlaylistImport(change)).toThrow()
  const complete = chooseTrack(manual, 0, remoteTrack).draft
  writer.checkpointPlaylistImport(importCheckpoint(complete, 2, manual))
  expect(read().tracks).toEqual(complete.tracks)
  const finish = () =>
    reopen().finishPlaylistImport(
      draft.id,
      {
        title: draft.title,
      },
      [
        remoteTrack,
        remoteTrack,
      ],
    )
  db.exec(
    "CREATE TRIGGER fail_commit BEFORE UPDATE OF playlist_id ON playlist_imports BEGIN SELECT RAISE(ABORT,'commit'); END",
  )
  expect(finish).toThrow('commit')
  expect(reopen().readPlaylists().playlists).toHaveLength(0)
  expect(read().tracks).toEqual(complete.tracks)
  db.exec('DROP TRIGGER fail_commit')
  const id = finish()
  expect(finish()).toBe(id)
  expect(reopen().readPlaylists().playlists).toHaveLength(1)
  expect(reopen().readPlaylistEntries(id)).toHaveLength(2)
  expect(() => writer.checkpointPlaylistImport(importCheckpoint(complete, 3, complete))).toThrow()
  expect(db.query('PRAGMA foreign_key_check').all()).toEqual([])
})

test('P08 menu resolves known releases by ID and keeps recording credits separate', async () => {
  const { repository } = connect()
  const { trackMenuReleases } = await import('../src/lib/songArtworkChoices')
  const artist = {
    id: 'bad',
    title: 'Bad Bunny',
  }
  const album = {
    ...remoteAlbum,
    releaseType: 'album',
    title: 'Un Verano Sin Ti',
    subtitle: artist.title,
    artists: [
      artist,
    ],
    artworkUri: 'https://example.com/album',
  }
  const song = {
    ...remoteTrack,
    title: 'La Corriente',
    subtitle: 'Bad Bunny, Tony Dize',
    artists: [
      artist,
      {
        id: 'tony',
        title: 'Tony Dize',
      },
    ],
    album: {
      id: album.id,
      title: album.title,
    },
    albumAppearances: [
      {
        id: album.id,
        title: album.title,
      },
    ],
  }
  repository.rememberCatalogItems([
    album,
    {
      ...song,
      id: 'other',
      artists: [
        artist,
        {
          id: 'marias',
          title: 'The Marías',
        },
      ],
    },
    song,
  ])
  const global = spyOn(repository, 'readCatalogItems')
  const result = trackMenuReleases(repository, {
    ...song,
    albumAppearances: [],
  })
  expect(result.releases[0].artists).toEqual([
    artist,
  ])
  expect(result.storedSong.artists).toEqual(song.artists)
  expect(result.releases[0].artworkUri).toBe(album.artworkUri)
  expect(global).not.toHaveBeenCalled()
})

test('P08 cold edit reads one ordered entry list and at most one query per 500 unique tracks', async () => {
  const { repository, adapter } = connect()
  mock.module('../src/lib/musicDb/database', () => ({
    getMusicRepository: () => repository,
  }))
  const { getPlaylistEditRows, getPlaylistTracks } = await import('../src/lib/musicData')
  const songs = Array.from(
    {
      length: 5000,
    },
    (_, i) => ({
      ...remoteTrack,
      id: `row-${i}`,
    }),
  )
  const ids = songs.map((item) => `youtube-music:${item.id}`)
  const draft = {
    id: 'bulk',
    title: 'List',
    addedAt: 1,
    updatedAt: 1,
    lastPlayedAt: 0,
  }
  repository.rememberCatalogItems(songs)
  let previous = {
    playlists: [],
  }
  for (const n of [
    1000,
    5000,
  ]) {
    const trackIds = ids.slice(0, n)
    trackIds[n - 1] = trackIds[0]
    const playlist = {
      ...draft,
      trackIds,
    }
    const next = {
      playlists: [
        playlist,
      ],
    }
    repository.writePlaylists(next, previous)
    previous = next
    const all = spyOn(adapter, 'getAllSync')
    const first = spyOn(adapter, 'getFirstSync')
    const rows = getPlaylistEditRows(playlist.id, getPlaylistTracks(playlist))
    expect(all.mock.calls.length).toBe(1 + n / 500)
    expect(first).not.toHaveBeenCalled()
    expect(rows.map((row) => row.track.id)).toEqual(trackIds)
    expect(new Set(rows.map((row) => row.key)).size).toBe(n)
    expect(rows.at(-1).index).toBe(n - 1)
    all.mockRestore()
    first.mockRestore()
  }
})
