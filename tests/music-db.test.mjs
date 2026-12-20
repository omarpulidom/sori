import { Database } from 'bun:sqlite'
import { afterEach, expect, test } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createStore } from 'zustand/vanilla'
import { withMusicPersistence } from '../src/lib/musicDb/persistence'
import { MusicRepository } from '../src/lib/musicDb/repository'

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
  expect(db.query('PRAGMA user_version').get().user_version).toBe(4)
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

test('a locally created playlist keeps edited metadata, cover and manual order after schema migration', () => {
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
  db.exec('ALTER TABLE playlists ADD COLUMN description TEXT; PRAGMA user_version = 3')
  db.query('UPDATE playlists SET description = ? WHERE id = ?').run(
    'Legacy',
    edited.playlists[0].id,
  )
  db.close()
  connections.splice(connections.indexOf(db), 1)
  const { db: reopenedDb, repository: reopened } = connect(filename)
  expect(reopenedDb.query('PRAGMA user_version').get().user_version).toBe(4)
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
