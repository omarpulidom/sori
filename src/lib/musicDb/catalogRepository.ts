import { preferAlbumTrackAudio } from '@/api/Catalog/Catalog.AlbumTracks'
import {
  type CatalogItem,
  CatalogItemSchema,
  type CatalogKind,
} from '@/api/Catalog/Catalog.Schemas'
import { albumFromSong } from '@/lib/recentMusic'
import {
  type Album,
  type Artist,
  MUSIC_TRACK_PREFIX,
  type MusicProvider,
  musicTrackId,
  type Track,
} from './models'
import type { MusicDatabase } from './schema'

const catalogTables = {
  song: 'tracks',
  album: 'albums',
  artist: 'artists',
  playlist: 'catalog_playlists',
} as const

// Stay below the SQLite host parameter limit on older devices.
function* batches(ids: Iterable<string>) {
  const unique = Array.from(new Set(ids))
  for (let i = 0; i < unique.length; i += 500) yield unique.slice(i, i + 500)
}

export class CatalogRepository {
  constructor(private readonly db: MusicDatabase) {}

  readArtist(id: string): Artist | undefined {
    const row = this.db.getFirstSync<{
      id: string
      provider: MusicProvider
      provider_id: string
      name: string | null
      artwork_uri: string | null
    }>('SELECT id, provider, provider_id, name, artwork_uri FROM artists WHERE id = ?', id)
    return row
      ? {
          id: row.id,
          source: {
            provider: row.provider,
            externalId: row.provider_id,
          },
          name: row.name,
          artworkUri: row.artwork_uri ?? undefined,
        }
      : undefined
  }

  readAlbum(id: string): Album | undefined {
    const row = this.db.getFirstSync<{
      id: string
      provider: MusicProvider
      provider_id: string
      title: string | null
      artist: string | null
      year: number | null
      release_type: Album['releaseType'] | null
      artwork_uri: string | null
    }>(
      'SELECT id, provider, provider_id, title, artist, year, release_type, artwork_uri FROM albums WHERE id = ?',
      id,
    )
    if (!row) return undefined
    const artistIds = this.db
      .getAllSync<{
        artist_id: string
      }>('SELECT artist_id FROM album_artists WHERE album_id = ? ORDER BY position', id)
      .map((artist) => artist.artist_id)
    return {
      id: row.id,
      source: {
        provider: row.provider,
        externalId: row.provider_id,
      },
      title: row.title,
      artist: row.artist,
      year: row.year ?? undefined,
      releaseType: row.release_type ?? undefined,
      artworkUri: row.artwork_uri ?? undefined,
      artistIds,
    }
  }

  readTrack(id: string): Track | undefined {
    const row = this.db.getFirstSync<{
      id: string
      provider: MusicProvider
      provider_id: string
      title: string | null
      artist: string | null
      album_id: string | null
      duration_ms: number | null
      artwork_uri: string | null
    }>(
      `SELECT tracks.id, track_sources.provider, track_sources.provider_id, tracks.title, tracks.artist,
       tracks.album_id, tracks.duration_ms, tracks.artwork_uri
       FROM tracks JOIN track_sources ON tracks.id = track_sources.track_id WHERE tracks.id = ?
       ORDER BY CASE track_sources.provider WHEN 'youtube-music' THEN 0 ELSE 1 END, track_sources.provider_id LIMIT 1`,
      id,
    )
    if (!row) return undefined
    const artistIds = this.db
      .getAllSync<{
        artist_id: string
      }>('SELECT artist_id FROM track_artists WHERE track_id = ? ORDER BY position', id)
      .map((artist) => artist.artist_id)
    return {
      id: row.id,
      source: {
        provider: row.provider,
        externalId: row.provider_id,
      },
      title: row.title,
      artist: row.artist,
      albumId: row.album_id ?? undefined,
      durationMs: row.duration_ms ?? undefined,
      artworkUri: row.artwork_uri ?? undefined,
      artistIds,
    }
  }

  ensureArtist(id: string, name?: string) {
    this.db.runSync(
      'INSERT INTO artists (id, provider, provider_id, name) VALUES (?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET name = COALESCE(artists.name, excluded.name)',
      id,
      'youtube-music',
      id,
      name ?? null,
    )
  }

  ensureAlbum(id: string, title?: string) {
    this.db.runSync(
      'INSERT INTO albums (id, provider, provider_id, title) VALUES (?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET title = COALESCE(albums.title, excluded.title)',
      id,
      'youtube-music',
      id,
      title ?? null,
    )
  }

  ensureTrack(id: string) {
    if (!id.startsWith(MUSIC_TRACK_PREFIX)) throw new Error('Identificador de canción inválido')
    this.db.runSync('INSERT OR IGNORE INTO tracks (id) VALUES (?)', id)
    this.db.runSync(
      'INSERT OR IGNORE INTO track_sources (track_id, provider, provider_id) VALUES (?, ?, ?)',
      id,
      'youtube-music',
      id.slice(MUSIC_TRACK_PREFIX.length),
    )
  }

  // Only live during a synchronous batch. Nested album and artist writes see
  // the latest merged snapshot even when several songs share a release.
  private batch?: Partial<Record<CatalogKind, Map<string, CatalogItem>>>

  prepareDownloadSongs(songs: readonly CatalogItem[]) {
    if (!songs.length) return
    const previous = this.readByIds(
      'song',
      songs.map((song) => musicTrackId(song.id)),
    )
    const changed = songs.filter((song) => {
      const stored = previous.get(musicTrackId(song.id))
      return !stored || JSON.stringify(stored) !== JSON.stringify(CatalogItemSchema.parse(song))
    })
    if (!changed.length) return
    const albums = new Set<string>()
    const artists = new Set<string>()
    for (const song of changed) {
      const stored = previous.get(musicTrackId(song.id))
      for (const source of [
        stored,
        song,
      ]) {
        if (source?.album) albums.add(source.album.id)
        for (const artist of source?.artists ?? []) artists.add(artist.id)
      }
    }
    const album = this.readByIds('album', albums)
    for (const item of album.values())
      for (const artist of item.artists ?? []) artists.add(artist.id)
    const batch = {
      song: previous,
      album,
      artist: this.readByIds('artist', artists),
    }
    // The repository applies this plan synchronously, without yielding between
    // reading the snapshots and opening the transaction.
    return () => {
      this.batch = batch
      try {
        let wrote = false
        for (const song of changed) if (this.put(song)) wrote = true
        return wrote
      } finally {
        this.batch = undefined
      }
    }
  }

  get(kind: CatalogKind, id: string): CatalogItem | undefined {
    const storageId = kind === 'song' ? musicTrackId(id) : id
    if (this.batch?.[kind]) return this.batch[kind].get(storageId)
    const row = this.db.getFirstSync<{
      catalog_json: string | null
    }>(`SELECT catalog_json FROM ${catalogTables[kind]} WHERE id = ?`, storageId)
    return row?.catalog_json ? CatalogItemSchema.parse(JSON.parse(row.catalog_json)) : undefined
  }

  // Keys are database IDs, including the provider prefix for songs.
  readByIds(kind: CatalogKind, ids: Iterable<string>) {
    const result = new Map<string, CatalogItem>()
    for (const batch of batches(ids)) {
      const rows = this.db.getAllSync<{
        id: string
        catalog_json: string
      }>(
        `SELECT id,catalog_json FROM ${catalogTables[kind]} WHERE catalog_json IS NOT NULL AND id IN (${batch.map(() => '?').join(',')})`,
        ...batch,
      )
      for (const row of rows)
        result.set(row.id, CatalogItemSchema.parse(JSON.parse(row.catalog_json)))
    }
    return result
  }

  readTracksByAlbum(ids: Iterable<string>) {
    const result = new Map<string, CatalogItem[]>()
    for (const batch of batches(ids)) {
      const rows = this.db.getAllSync<{
        album_id: string
        catalog_json: string
      }>(
        `SELECT album_tracks.album_id,tracks.catalog_json FROM album_tracks JOIN tracks ON tracks.id=album_tracks.track_id
        WHERE album_tracks.album_id IN (${batch.map(() => '?').join(',')}) AND tracks.catalog_json IS NOT NULL
        ORDER BY album_tracks.album_id,album_tracks.position`,
        ...batch,
      )
      for (const row of rows) {
        const list = result.get(row.album_id) ?? []
        list.push(CatalogItemSchema.parse(JSON.parse(row.catalog_json)))
        result.set(row.album_id, list)
      }
    }
    return result
  }

  readItems(kind: CatalogKind): CatalogItem[] {
    return this.db
      .getAllSync<{
        catalog_json: string
      }>(`SELECT catalog_json FROM ${catalogTables[kind]} WHERE catalog_json IS NOT NULL`)
      .map((row) => CatalogItemSchema.parse(JSON.parse(row.catalog_json)))
  }

  // Include songs learned outside an ordered album response.
  readReleaseSongs(ids: Iterable<string>) {
    const result = new Map<string, CatalogItem[]>()
    for (const batch of batches(ids)) {
      const rows = this.db.getAllSync<{
        album_id: string
        catalog_json: string
      }>(
        `WITH candidates(id) AS (SELECT value FROM json_each(?)),
        songs(album_id,track_id) AS (
          SELECT album_id,id FROM tracks WHERE album_id IN candidates
          UNION SELECT album_id,track_id FROM album_tracks WHERE album_id IN candidates
        )
        SELECT songs.album_id,tracks.catalog_json FROM songs JOIN tracks ON tracks.id=songs.track_id
        WHERE tracks.catalog_json IS NOT NULL`,
        JSON.stringify(batch),
      )
      for (const row of rows) {
        const tracks = result.get(row.album_id) ?? []
        tracks.push(CatalogItemSchema.parse(JSON.parse(row.catalog_json)))
        result.set(row.album_id, tracks)
      }
    }
    return result
  }

  readAlbumTracks(id: string): CatalogItem[] {
    return this.db
      .getAllSync<{
        catalog_json: string
      }>(
        `SELECT tracks.catalog_json FROM album_tracks
       JOIN tracks ON tracks.id = album_tracks.track_id
       WHERE album_tracks.album_id = ? AND tracks.catalog_json IS NOT NULL ORDER BY album_tracks.position`,
        id,
      )
      .map((row) => CatalogItemSchema.parse(JSON.parse(row.catalog_json)))
  }

  repairAlbumMetadata() {
    const albums = this.db.getAllSync<{
      id: string
      catalog_json: string
    }>(
      `SELECT id, catalog_json FROM albums
       WHERE catalog_json IS NOT NULL AND (artwork_uri IS NULL OR (artist IS NULL AND EXISTS (
         SELECT 1 FROM tracks WHERE tracks.album_id=albums.id AND json_array_length(tracks.catalog_json,'$.artists')=1
       )))`,
    )
    for (const album of albums) {
      const track = this.db.getFirstSync<{
        catalog_json: string
      }>(
        `SELECT catalog_json FROM tracks WHERE album_id = ?
         AND catalog_json IS NOT NULL AND (artwork_uri IS NOT NULL OR artist IS NOT NULL)
         ORDER BY json_array_length(catalog_json,'$.artists')=1 DESC, artwork_uri IS NULL, artist IS NULL LIMIT 1`,
        album.id,
      )
      if (track) this.completeAlbum(CatalogItemSchema.parse(JSON.parse(track.catalog_json)))
    }
  }

  private completeAlbum(track: CatalogItem) {
    const album = albumFromSong(track)
    if (!album) return
    const existing = this.get('album', album.id)
    if (existing?.artworkUri && existing.subtitle) return
    this.put({
      ...album,
      title: existing?.title ?? album.title,
      artworkUri: existing?.artworkUri ?? album.artworkUri,
      subtitle: existing?.subtitle ?? album.subtitle,
      artists: existing?.artists?.length ? existing.artists : album.artists,
    })
  }

  putAlbum(item: CatalogItem, tracks: readonly CatalogItem[], modified?: string[]) {
    if (item.kind !== 'album') throw new Error('Selecciona un álbum')
    let changed = this.put(item)
    const previous = this.readAlbumTracks(item.id)
    const preferred = tracks
      .filter((track) => track.kind === 'song')
      .map((track) => preferAlbumTrackAudio(track, previous))
    if (!preferred.length) return changed

    const byId = new Map(
      preferred.map((track) => [
        track.id,
        track,
      ]),
    )
    for (const track of previous) {
      const replacement = preferAlbumTrackAudio(track, preferred)
      const current = byId.get(replacement.id)
      if (replacement === track || !current) continue
      byId.set(replacement.id, {
        ...current,
        equivalentSongIds: [
          ...new Set([
            ...(current.equivalentSongIds ?? []),
            ...(replacement.equivalentSongIds ?? []),
          ]),
        ],
      })
    }
    for (const entry of preferred) {
      const track = byId.get(entry.id) ?? entry
      const album = {
        id: item.id,
        title: item.title,
      }
      const single = [
        track.album,
        this.get('song', track.id)?.album,
      ].find((release) => release && this.get('album', release.id)?.releaseType === 'single')
      if (
        this.put({
          ...track,
          album: item.releaseType === 'single' ? album : (single ?? album),
        })
      ) {
        modified?.push(musicTrackId(track.id))
        changed = true
      }
    }
    if (
      previous.length === preferred.length &&
      previous.every((track, index) => track.id === preferred[index].id)
    )
      return changed

    this.db.runSync('DELETE FROM album_tracks WHERE album_id = ?', item.id)
    preferred.forEach((track, position) => {
      this.db.runSync(
        'INSERT INTO album_tracks (album_id, position, track_id) VALUES (?, ?, ?)',
        item.id,
        position,
        musicTrackId(track.id),
      )
    })
    return true
  }

  // Only call inside a repository transaction. The canonical fields and the
  // provider snapshot are written together. Incomplete later responses retain
  // metadata already recovered from the provider.
  put(item: CatalogItem) {
    const incoming = CatalogItemSchema.parse(item)
    const previous = this.get(incoming.kind, incoming.id)
    const defined = Object.fromEntries(
      Object.entries(incoming).filter(([, value]) => value !== undefined && value !== ''),
    )
    const merged = CatalogItemSchema.parse({
      ...previous,
      ...defined,
      artists: incoming.artists?.length
        ? incoming.artists
        : (previous?.artists ?? incoming.artists),
      albumAppearances: incoming.albumAppearances?.length
        ? Array.from(
            new Map(
              [
                ...(previous?.albumAppearances ?? []),
                ...incoming.albumAppearances,
              ].map((album) => [
                album.id,
                album,
              ]),
            ).values(),
          )
        : previous?.albumAppearances,
      equivalentSongIds: incoming.equivalentSongIds?.length
        ? [
            ...new Set([
              ...(previous?.equivalentSongIds ?? []),
              ...incoming.equivalentSongIds,
            ]),
          ]
        : previous?.equivalentSongIds,
    })
    const json = JSON.stringify(merged)
    const { id, title, subtitle, artworkUri, year, releaseType, artists, album, durationMs } =
      merged
    if (previous && JSON.stringify(previous) === json) return false

    switch (merged.kind) {
      case 'artist':
        this.db.runSync(
          `INSERT INTO artists (id, provider, provider_id, name, artwork_uri, catalog_json)
           VALUES (?, 'youtube-music', ?, ?, ?, ?)
           ON CONFLICT(id) DO UPDATE SET name = excluded.name, artwork_uri = excluded.artwork_uri, catalog_json = excluded.catalog_json`,
          id,
          id,
          title,
          artworkUri ?? null,
          json,
        )
        break
      case 'album':
        this.db.runSync(
          `INSERT INTO albums (id, provider, provider_id, title, artist, year, release_type, artwork_uri, catalog_json)
           VALUES (?, 'youtube-music', ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(id) DO UPDATE SET title = excluded.title, artist = excluded.artist, year = excluded.year,
           release_type = excluded.release_type, artwork_uri = excluded.artwork_uri, catalog_json = excluded.catalog_json`,
          id,
          id,
          title,
          subtitle ?? null,
          year ?? null,
          releaseType === 'album' ? null : (releaseType ?? null),
          artworkUri ?? null,
          json,
        )
        this.replaceArtists('album_artists', 'album_id', id, artists)
        break
      case 'song': {
        const trackId = musicTrackId(id)
        this.completeAlbum(merged)
        this.ensureTrack(trackId)
        this.db.runSync(
          'UPDATE tracks SET title = ?, artist = ?, album_id = ?, duration_ms = ?, artwork_uri = ?, catalog_json = ? WHERE id = ?',
          title,
          subtitle ?? null,
          album?.id ?? null,
          durationMs ?? null,
          artworkUri ?? null,
          json,
          trackId,
        )
        this.replaceArtists('track_artists', 'track_id', trackId, artists)
        break
      }
      case 'playlist':
        this.db.runSync(
          `INSERT INTO catalog_playlists (id, title, artwork_uri, catalog_json) VALUES (?, ?, ?, ?)
           ON CONFLICT(id) DO UPDATE SET title = excluded.title, artwork_uri = excluded.artwork_uri, catalog_json = excluded.catalog_json`,
          id,
          title,
          artworkUri ?? null,
          json,
        )
        break
    }
    this.batch?.[merged.kind]?.set(merged.kind === 'song' ? musicTrackId(id) : id, merged)
    return true
  }

  private replaceArtists(
    table: 'album_artists' | 'track_artists',
    column: 'album_id' | 'track_id',
    id: string,
    artists: CatalogItem['artists'],
  ) {
    if (artists === undefined) return
    this.db.runSync(`DELETE FROM ${table} WHERE ${column} = ?`, id)
    artists.forEach((artist, position) => {
      if (!this.get('artist', artist.id))
        this.put({
          provider: 'youtube-music',
          kind: 'artist',
          id: artist.id,
          title: artist.title,
        })
      this.db.runSync(
        `INSERT INTO ${table} (${column}, artist_id, position) VALUES (?, ?, ?)`,
        id,
        artist.id,
        position,
      )
    })
  }
}
