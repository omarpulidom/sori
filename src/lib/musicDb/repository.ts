import type { CatalogItem, CatalogKind } from '@/api/Catalog/Catalog.Schemas'
import { type Lyrics, LyricsSchema } from '@/api/Lyrics/Lyrics.Schemas'
import type { importCheckpoint } from '@/api/PlaylistImport/PlaylistImport.Progress'
import { measureWork } from '@/lib/diagnostics/performance'
import { CatalogRepository } from './catalogRepository'
import { syncLibraryDates } from './libraryDates'
import type {
  AlbumLibraryData,
  ArtistLibraryData,
  DownloadAsset,
  DownloadRecord,
  DownloadStatus,
  MusicPlaylist,
  PlaylistData,
  PlaylistEntry,
  SearchHistoryData,
  TrackLibraryData,
} from './models'
import { MUSIC_TRACK_PREFIX, musicTrackId } from './models'
import { occurrenceOrder } from './playlistOrder'
import { initializeMusicSchema, type MusicDatabase } from './schema'

const libraryArtworkSql = `
  WITH library_tracks AS (
    SELECT track_id FROM saved_tracks WHERE membership = 1 OR favorite_position IS NOT NULL
    UNION
    SELECT track_id FROM audio_downloads
    UNION
    SELECT album_tracks.track_id FROM album_tracks
    JOIN saved_albums ON saved_albums.album_id = album_tracks.album_id
    LEFT JOIN saved_tracks ON saved_tracks.track_id = album_tracks.track_id
    WHERE (saved_albums.added_at IS NOT NULL OR saved_albums.favorite_position IS NOT NULL)
      AND COALESCE(saved_tracks.membership, 1) = 1
    UNION
    SELECT playlist_entries.track_id FROM playlist_entries
    JOIN playlists ON playlists.id = playlist_entries.playlist_id
    WHERE COALESCE(playlists.removed_from_library, 0) = 0
  )
  SELECT artwork_uri FROM albums JOIN saved_albums ON saved_albums.album_id = albums.id
  WHERE artwork_uri IS NOT NULL
  UNION
  SELECT artwork_uri FROM artists JOIN saved_artists ON saved_artists.artist_id = artists.id
  WHERE artwork_uri IS NOT NULL
  UNION
  SELECT artwork_uri FROM tracks JOIN library_tracks ON library_tracks.track_id = tracks.id
  WHERE artwork_uri IS NOT NULL
  UNION
  SELECT albums.artwork_uri FROM albums JOIN tracks ON tracks.album_id = albums.id
  JOIN library_tracks ON library_tracks.track_id = tracks.id
  WHERE albums.artwork_uri IS NOT NULL
  UNION
  SELECT albums.artwork_uri FROM tracks
  JOIN library_tracks ON library_tracks.track_id = tracks.id
  JOIN json_each(tracks.catalog_json, '$.albumAppearances') AS appearances
  JOIN albums ON albums.id = json_extract(appearances.value, '$.id')
  WHERE albums.artwork_uri IS NOT NULL
  UNION
  SELECT artwork_uri FROM playlists
  WHERE artwork_uri IS NOT NULL AND COALESCE(removed_from_library, 0) = 0`

const PLAYLIST_PREFIX = 'youtube-music:playlist:'

type SavedRow = {
  id: string
  value: number | null
  favorite_position: number | null
}
type SavedTable = 'saved_albums' | 'saved_tracks' | 'saved_artists'

const savedColumns = {
  saved_albums: {
    id: 'album_id',
    value: 'added_at',
  },
  saved_tracks: {
    id: 'track_id',
    value: 'membership',
  },
  saved_artists: {
    id: 'artist_id',
    value: 'added_at',
  },
} as const

function savedRows(
  values: Partial<Record<string, number | boolean>>,
  favorites: readonly string[],
) {
  const rows = new Map<string, SavedRow>()
  for (const [id, value] of Object.entries(values)) {
    if (value !== undefined)
      rows.set(id, {
        id,
        value: Number(value),
        favorite_position: null,
      })
  }
  for (const [position, id] of favorites.entries()) {
    const existing = rows.get(id)
    if (existing?.favorite_position != null) continue
    rows.set(id, {
      id,
      value: existing?.value ?? null,
      favorite_position: position,
    })
  }
  return rows
}

function favoriteIds(rows: SavedRow[]) {
  return rows
    .filter((row) => row.favorite_position !== null)
    .sort((a, b) => (a.favorite_position ?? 0) - (b.favorite_position ?? 0))
    .map((row) => row.id)
}

function optionalBool(value: number | null) {
  return value === null ? undefined : value === 1
}

type PlaylistRow = {
  id: string
  title: string
  artwork_uri: string | null
  added_at: number
  updated_at: number
  last_played_at: number
  is_favorite: number | null
  removed_from_library: number | null
}

type EntryRow = {
  playlist_id: string
  track_id: string
}

// Consumers may skip notifications while a tab is hidden. An expired cursor
// explicitly requests a fresh snapshot instead of applying an incomplete delta.
class ChangeLog {
  revision = 0
  private batches: (readonly string[] | undefined)[] = []
  append(ids?: readonly string[]) {
    this.revision++
    this.batches.push(ids)
    if (this.batches.length > 128) this.batches.shift()
  }
  since(cursor: number) {
    const start = this.batches.length - (this.revision - cursor)
    if (start < 0 || cursor > this.revision) return
    const changes = new Set<string>()
    for (let i = start; i < this.batches.length; i++) {
      const batch = this.batches[i]
      if (!batch) return
      for (const id of batch) changes.add(id)
    }
    return changes
  }
}

export class MusicRepository {
  private readonly catalog: CatalogRepository
  readonly initialDataVersion: number | undefined
  invalidateCatalog = () => this.catalogChanged()
  private readonly completionAlbums = new ChangeLog()
  completedAlbumsSince = (cursor: number) => this.completionAlbums.since(cursor)
  private readonly catalogLog = new ChangeLog()
  private readonly downloadLog = new ChangeLog()
  getDownloadRevision = () => this.downloadLog.revision
  downloadChangesSince = (cursor: number) => this.downloadLog.since(cursor)
  private albumRevision = 0
  songChangesSince = (cursor: number) => this.catalogLog.since(cursor)
  catalogChangesSince = (cursor: number) =>
    cursor < this.albumRevision ? undefined : this.songChangesSince(cursor)
  dataVersion = () =>
    this.db.getFirstSync<{
      data_version: number
    }>('PRAGMA data_version')?.data_version
  private readonly catalogListeners = new Set<() => void>()

  getCatalogVersion = () => this.catalogLog.revision

  subscribeCatalog = (listener: () => void) => {
    this.catalogListeners.add(listener)
    return () => {
      this.catalogListeners.delete(listener)
    }
  }

  private catalogChanged(ids?: readonly string[], completedAlbum?: string) {
    this.completionAlbums.append(
      completedAlbum
        ? [
            completedAlbum,
          ]
        : undefined,
    )
    this.catalogLog.append(ids)
    for (const listener of this.catalogListeners) listener()
  }

  constructor(private readonly db: MusicDatabase) {
    initializeMusicSchema(db)
    this.initialDataVersion = this.dataVersion()
    this.catalog = new CatalogRepository(db)
    db.withTransactionSync(() => this.catalog.repairAlbumMetadata())
  }

  readLibraryDates(ids?: readonly string[]) {
    const rows = this.db.getAllSync<{
      track_id: string
      added_at: number
      batch_position: number
    }>(
      'SELECT track_id, added_at, batch_position FROM library_track_dates WHERE added_at IS NOT NULL' +
        (ids ? ' AND track_id IN (SELECT value FROM json_each(?))' : ''),
      ...(ids
        ? [
            JSON.stringify(ids),
          ]
        : []),
    )
    return new Map(
      rows.map(
        (row) =>
          [
            row.track_id,
            row,
          ] as const,
      ),
    )
  }

  private albumTrackIds(albumId: string) {
    return this.db
      .getAllSync<{
        track_id: string
      }>('SELECT track_id FROM album_tracks WHERE album_id = ? ORDER BY position', albumId)
      .map((row) => row.track_id)
  }

  readArtist(id: string) {
    return this.catalog.readArtist(id)
  }

  readAlbum(id: string) {
    return this.catalog.readAlbum(id)
  }

  readTrack(id: string) {
    return this.catalog.readTrack(id)
  }

  readPlaylistEntries(id: string): PlaylistEntry[] {
    return this.db
      .getAllSync<{
        id: number
        position: number
        track_id: string
      }>(
        'SELECT id, position, track_id FROM playlist_entries WHERE playlist_id = ? ORDER BY position',
        id,
      )
      .map((row) => ({
        id: row.id,
        position: row.position,
        trackId: row.track_id,
      }))
  }

  getCatalogItem(kind: CatalogKind, id: string) {
    return this.catalog.get(kind, id)
  }

  rememberCatalogItem(item: CatalogItem) {
    let changed = false
    this.db.withTransactionSync(() => {
      changed = this.catalog.put(item)
    })
    if (changed)
      this.catalogChanged(
        item.kind === 'song'
          ? [
              musicTrackId(item.id),
            ]
          : [],
      )
  }

  readCatalogByIds(kind: CatalogKind, ids: Iterable<string>) {
    return this.catalog.readByIds(kind, ids)
  }

  readTracksByAlbum(ids: Iterable<string>) {
    return this.catalog.readTracksByAlbum(ids)
  }

  readReleaseSongs(ids: Iterable<string>) {
    return this.catalog.readReleaseSongs(ids)
  }

  readCatalogItems(kind: CatalogKind) {
    return this.catalog.readItems(kind)
  }

  readAlbumCatalogTracks(id: string) {
    return this.catalog.readAlbumTracks(id)
  }

  readCollectionCache(key: string) {
    return this.db.getFirstSync<{
      payload: string
      updated_at: number
    }>('SELECT payload, updated_at FROM catalog_collection_cache WHERE cache_key = ?', key)
  }

  writeCollectionCache(key: string, payload: string, updatedAt: number) {
    this.db.withTransactionSync(() => {
      const result = this.db.runSync(
        `INSERT INTO catalog_collection_cache (cache_key, payload, updated_at) VALUES (?, ?, ?)
         ON CONFLICT(cache_key) DO UPDATE SET
           payload = excluded.payload, updated_at = excluded.updated_at
         WHERE excluded.updated_at > catalog_collection_cache.updated_at`,
        key,
        payload,
        updatedAt,
      )
      if (result.changes > 0)
        this.db.runSync(
          `DELETE FROM catalog_collection_cache WHERE cache_key IN (
             SELECT cache_key FROM catalog_collection_cache
             ORDER BY updated_at DESC, cache_key LIMIT -1 OFFSET 256
           )`,
        )
    })
  }

  isTrackInSavedAlbum(trackId: string): boolean {
    return !!this.db.getFirstSync(
      `SELECT 1 FROM album_tracks
       JOIN saved_albums ON saved_albums.album_id = album_tracks.album_id
       WHERE album_tracks.track_id = ? AND saved_albums.added_at IS NOT NULL LIMIT 1`,
      trackId,
    )
  }

  rememberAlbum(item: CatalogItem, tracks: readonly CatalogItem[]) {
    const modified: string[] = []
    let changed = false
    this.db.withTransactionSync(() => {
      const saved = this.db.getFirstSync<{
        added_at: number
      }>('SELECT added_at FROM saved_albums WHERE album_id = ? AND added_at IS NOT NULL', item.id)
      const before = saved ? this.albumTrackIds(item.id) : []
      changed = this.catalog.putAlbum(item, tracks, modified)
      if (saved && changed)
        syncLibraryDates(
          this.db,
          [
            ...this.albumTrackIds(item.id),
            ...before,
          ],
          saved.added_at,
        )
    })
    if (changed) {
      // Album ordering can change Library without invalidating every offline song.
      this.albumRevision = this.getCatalogVersion() + 1
      this.catalogChanged(modified)
    }
    return changed
  }

  rememberCatalogItems(items: readonly CatalogItem[]) {
    if (!items.length) return
    let changed = false
    this.db.withTransactionSync(() => {
      for (const item of items) if (this.catalog.put(item)) changed = true
    })
    if (changed)
      this.catalogChanged(
        items.filter((item) => item.kind === 'song').map((item) => musicTrackId(item.id)),
      )
  }

  readDownloads(ids?: readonly string[]): DownloadRecord[] {
    if (ids && !ids.length) return []
    const where = ids ? ' WHERE track_id IN (SELECT value FROM json_each(?))' : ''
    const args = ids
      ? [
          JSON.stringify(ids),
        ]
      : []
    const scopes = this.db.getAllSync<{
      track_id: string
      scope: string
    }>(`SELECT track_id, scope FROM download_requests${where} ORDER BY scope`, ...args)
    const scopesByTrack = new Map<string, string[]>()
    for (const row of scopes) {
      const entries = scopesByTrack.get(row.track_id) ?? []
      entries.push(row.scope)
      scopesByTrack.set(row.track_id, entries)
    }
    return this.db
      .getAllSync<{
        track_id: string
        status: DownloadStatus
        requested_at: number
        file_name: string | null
        provider_id: string | null
        duration_ms: number | null
        byte_size: number | null
        checksum: string | null
        recent_album_json: string | null
        error: string | null
      }>(`SELECT * FROM audio_downloads${where} ORDER BY requested_at, rowid`, ...args)
      .map((row) => ({
        trackId: row.track_id,
        status: row.status,
        requestedAt: row.requested_at,
        scopes: scopesByTrack.get(row.track_id) ?? [],
        fileName: row.file_name ?? undefined,
        providerId: row.provider_id ?? undefined,
        durationMs: row.duration_ms ?? undefined,
        byteSize: row.byte_size ?? undefined,
        checksum: row.checksum ?? undefined,
        recentAlbum: row.recent_album_json
          ? (JSON.parse(row.recent_album_json) as CatalogItem)
          : undefined,
        error: row.error ?? undefined,
      }))
  }

  readPendingLyrics(after: string, limit: number) {
    // Both tables have a track_id primary key. A replacement audio variant
    // invalidates only that download. Never transfer cached lyrics into JS.
    return this.db.getAllSync<{
      trackId: string
      providerId: string
      durationMs: number
    }>(
      `SELECT d.track_id AS trackId, d.provider_id AS providerId, d.duration_ms AS durationMs
       FROM audio_downloads d
       WHERE d.track_id > ? AND d.status = 'ready'
         AND NOT EXISTS (
           SELECT 1 FROM download_lyrics l
           WHERE l.track_id = d.track_id AND l.provider_id = d.provider_id
             AND CASE WHEN json_valid(l.lyrics_json) THEN
               json_type(l.lyrics_json, '$.source') = 'text' AND
               CASE json_extract(l.lyrics_json, '$.kind')
                 WHEN 'instrumental' THEN 1
                 WHEN 'plain' THEN json_type(l.lyrics_json, '$.text') = 'text'
                   AND length(json_extract(l.lyrics_json, '$.text')) > 0
                 WHEN 'synced' THEN json_array_length(l.lyrics_json, '$.lines') > 0
                 ELSE 0 END
             ELSE 0 END
         )
       ORDER BY d.track_id LIMIT ?`,
      after,
      limit,
    )
  }

  readDownloadLyrics(trackId: string, providerId: string): Lyrics | undefined {
    const row = this.db.getFirstSync<{
      lyrics_json: string
    }>(
      `SELECT lyrics_json FROM download_lyrics
       JOIN audio_downloads USING (track_id)
       WHERE track_id = ? AND download_lyrics.provider_id = ?
         AND audio_downloads.provider_id = download_lyrics.provider_id AND status = 'ready'`,
      trackId,
      providerId,
    )
    if (!row) return undefined
    try {
      return LyricsSchema.safeParse(JSON.parse(row.lyrics_json)).data
    } catch {
      return undefined
    }
  }

  writeDownloadLyrics(trackId: string, providerId: string, lyrics: Lyrics) {
    this.db.runSync(
      `INSERT INTO download_lyrics (track_id, provider_id, lyrics_json)
       SELECT track_id, provider_id, ? FROM audio_downloads
       WHERE track_id = ? AND provider_id = ? AND status = 'ready'
       ON CONFLICT(track_id) DO UPDATE SET
         provider_id = excluded.provider_id, lyrics_json = excluded.lyrics_json`,
      JSON.stringify(lyrics),
      trackId,
      providerId,
    )
  }

  private downloadBatchJSON(
    tracks: readonly {
      id: string
      catalogItem?: CatalogItem
    }[],
  ) {
    return JSON.stringify(
      tracks.map(({ id, catalogItem }) => ({
        id,
        catalogItem,
      })),
    )
  }

  stageDownloadBatch(
    tracks: readonly {
      id: string
      catalogItem?: CatalogItem
    }[],
    scope?: string,
  ) {
    return this.db.runSync(
      'INSERT INTO download_batches(scope,tracks_json) VALUES (?,?)',
      scope ?? null,
      this.downloadBatchJSON(tracks),
    ).lastInsertRowId
  }

  updateDownloadBatch(
    id: number,
    tracks: readonly {
      id: string
      catalogItem?: CatalogItem
    }[],
  ) {
    this.db.runSync(
      'UPDATE download_batches SET tracks_json=? WHERE id=?',
      this.downloadBatchJSON(tracks),
      id,
    )
  }

  pendingDownloadBatches() {
    return this.db.getAllSync<{
      id: number
      scope: string | null
      tracks_json: string
    }>('SELECT * FROM download_batches ORDER BY id')
  }

  cancelDownloadBatch(id: number) {
    this.db.runSync('DELETE FROM download_batches WHERE id=?', id)
  }

  rememberCatalogSongs(items: readonly CatalogItem[]) {
    const write = this.catalog.prepareSongs(items)
    if (!write) return
    let changed = false
    this.db.withTransactionSync(() => {
      changed = write()
    })
    if (changed) this.catalogChanged(items.map((item) => musicTrackId(item.id)))
  }

  requestDownloads(items: readonly CatalogItem[], scope?: string, preparedBatch?: number) {
    const songs = items.filter((item) => item.kind === 'song')
    if (!songs.length) return
    const write = preparedBatch === undefined ? this.catalog.prepareSongs(songs) : undefined
    let changed = false
    let committed = false
    const now = Date.now()
    this.db.withTransactionSync(() => {
      if (preparedBatch !== undefined) {
        const deleted = this.db.runSync('DELETE FROM download_batches WHERE id=?', preparedBatch)
        if (!deleted.changes) return
      } else if (write) changed = write()
      committed = true
      // SQLite's JSON table keeps the statement and bind count independent of
      // collection size. Both inserts and the durable job removal commit together.
      for (let i = 0; i < songs.length; i += 500) {
        const ids = JSON.stringify(songs.slice(i, i + 500).map((item) => musicTrackId(item.id)))
        this.db.runSync(
          `INSERT INTO audio_downloads(track_id,status,requested_at)
           SELECT value,'queued',? FROM json_each(?) WHERE true
           ON CONFLICT(track_id) DO UPDATE SET status='queued',error=NULL
           WHERE status IN ('failed','waiting')`,
          now,
          ids,
        )
        this.db.runSync(
          `INSERT OR IGNORE INTO download_requests(track_id,scope)
           SELECT value,COALESCE(?, 'track:' || substr(value,${MUSIC_TRACK_PREFIX.length + 1})) FROM json_each(?)`,
          scope ?? null,
          ids,
        )
      }
    })
    if (committed) this.downloadLog.append(songs.map((item) => musicTrackId(item.id)))
    if (changed) this.catalogChanged(songs.map((item) => musicTrackId(item.id)))
  }

  updateDownloadStatus(trackId: string, status: Exclude<DownloadStatus, 'ready'>, error?: string) {
    this.db.withTransactionSync(() => {
      const wasReady = this.db.getFirstSync(
        "SELECT 1 FROM audio_downloads WHERE track_id = ? AND status = 'ready'",
        trackId,
      )
      this.db.runSync(
        `UPDATE audio_downloads SET status = ?, error = ?, file_name = NULL, provider_id = NULL,
       duration_ms = NULL, byte_size = NULL, checksum = NULL, recent_album_json = NULL WHERE track_id = ?`,
        status,
        error ?? null,
        trackId,
      )
      if (wasReady)
        syncLibraryDates(
          this.db,
          [
            trackId,
          ],
          Date.now(),
        )
    })
    this.downloadLog.append([
      trackId,
    ])
  }

  completeDownload(trackId: string, asset: DownloadAsset) {
    let changed = false
    this.db.withTransactionSync(() => {
      if (asset.recentAlbum) {
        changed = this.catalog.put(asset.recentAlbum)
        const song = this.catalog.get('song', trackId.slice('youtube-music:'.length))
        if (song && !song.album)
          changed =
            this.catalog.put({
              ...song,
              album: {
                id: asset.recentAlbum.id,
                title: asset.recentAlbum.title,
              },
            }) || changed
      }
      this.db.runSync(
        `UPDATE audio_downloads SET status = 'ready', file_name = ?, provider_id = ?, duration_ms = ?,
         byte_size = ?, checksum = ?, recent_album_json = ?, error = NULL WHERE track_id = ?`,
        asset.fileName,
        asset.providerId,
        asset.durationMs,
        asset.byteSize,
        asset.checksum,
        asset.recentAlbum ? JSON.stringify(asset.recentAlbum) : null,
        trackId,
      )
      syncLibraryDates(
        this.db,
        [
          trackId,
        ],
        Date.now(),
      )
    })
    this.downloadLog.append([
      trackId,
    ])
    if (changed)
      this.catalogChanged(
        [
          trackId,
        ],
        asset.recentAlbum?.id,
      )
  }

  removeDownloads(scope?: string, trackId?: string, mode?: 'ready' | 'pending'): DownloadRecord[] {
    const removed: DownloadRecord[] = []
    const affected: string[] = []
    this.db.withTransactionSync(() => {
      if (!trackId && !scope) return
      const rows = this.db.getAllSync<{
        track_id: string
      }>(
        `DELETE FROM download_requests WHERE ${trackId ? 'track_id' : 'scope'} = ?
         ${mode ? `AND EXISTS (SELECT 1 FROM audio_downloads d WHERE d.track_id=download_requests.track_id AND d.status ${mode === 'ready' ? '=' : '<>'} 'ready')` : ''}
         RETURNING track_id`,
        trackId ?? scope ?? '',
      )
      for (const id of new Set(rows.map((row) => row.track_id))) affected.push(id)
      for (const record of this.readDownloads(affected)) {
        if (record.scopes.length) continue
        removed.push(record)
        this.db.runSync('DELETE FROM audio_downloads WHERE track_id = ?', record.trackId)
      }
      syncLibraryDates(
        this.db,
        removed.map((record) => record.trackId),
        Date.now(),
      )
    })
    if (affected.length) this.downloadLog.append(affected)
    return removed
  }

  readPlaylistImports() {
    return this.db
      .getAllSync<{
        id: string
        draft_json: string
        playlist_id: string | null
      }>('SELECT id, draft_json, playlist_id FROM playlist_imports ORDER BY updated_at DESC')
      .flatMap((row) => {
        const base = {
          id: row.id,
          playlistId: row.playlist_id ?? undefined,
        }
        let header: {
          revision?: number
          trackCount?: number
        }
        try {
          header = JSON.parse(row.draft_json)
        } catch {
          return []
        }
        if (!header?.revision || row.playlist_id)
          return [
            {
              ...base,
              draft: row.draft_json,
              revision: 0,
            },
          ]
        const rows = this.db.getAllSync<{
          position: number
          payload: string
        }>(
          'SELECT position,payload FROM playlist_import_rows WHERE import_id=? ORDER BY position',
          row.id,
        )
        if (rows.length !== header.trackCount || rows.some((r, i) => r.position !== i)) return []
        try {
          const draft = JSON.stringify({
            ...header,
            tracks: rows.map((r) => JSON.parse(r.payload)),
          })
          return [
            {
              ...base,
              revision: Number(header.revision),
              draft,
            },
          ]
        } catch {
          return []
        }
      })
  }

  checkpointPlaylistImport({
    id,
    revision,
    header,
    rows,
    count,
  }: ReturnType<typeof importCheckpoint>) {
    this.db.withTransactionSync(() => {
      const current = this.db.getFirstSync<{
        revision: number
        trackCount: number | null
        playlist_id: string | null
      }>(
        "SELECT COALESCE(json_extract(draft_json,'$.revision'),0) AS revision,json_extract(draft_json,'$.trackCount') AS trackCount,playlist_id FROM playlist_imports WHERE id=?",
        id,
      )
      if (current?.playlist_id || (current?.revision ?? 0) !== revision)
        throw new Error('Importación desactualizada')
      this.writePlaylistImport(id, header)
      if (rows !== '[]')
        this.db.runSync(
          `INSERT INTO playlist_import_rows(import_id,position,payload)
        SELECT ?,json_extract(value,'$[0]'),json_extract(value,'$[1]') FROM json_each(?) WHERE true
        ON CONFLICT(import_id,position) DO UPDATE SET payload=excluded.payload`,
          id,
          rows,
        )
      if ((current?.trackCount ?? 0) > count)
        this.db.runSync(
          'DELETE FROM playlist_import_rows WHERE import_id=? AND position>=?',
          id,
          count,
        )
    })
  }

  writePlaylistImport(id: string, draft: string) {
    this.db.runSync(
      `INSERT INTO playlist_imports (id, updated_at, draft_json) VALUES (?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET updated_at = excluded.updated_at, draft_json = excluded.draft_json
       WHERE playlist_id IS NULL`,
      id,
      Date.now(),
      draft,
    )
  }

  removePlaylistImport(id: string) {
    this.db.runSync('DELETE FROM playlist_imports WHERE id = ? AND playlist_id IS NULL', id)
  }

  finishPlaylistImport(
    id: string,
    details: {
      title: string
      artworkUri?: string
    },
    songs: CatalogItem[],
    revision?: number,
  ) {
    let playlistId = ''
    this.db.withTransactionSync(() => {
      const row = this.db.getFirstSync<{
        playlist_id: string | null
        revision: number
      }>(
        "SELECT playlist_id,COALESCE(json_extract(draft_json,'$.revision'),0) AS revision FROM playlist_imports WHERE id = ?",
        id,
      )
      if (!row) throw new Error('Importación no disponible')
      if (row.playlist_id) {
        playlistId = row.playlist_id
        return
      }
      if (revision !== undefined && row.revision !== revision)
        throw new Error('Importación desactualizada')
      this.catalog.prepareSongs(songs)?.()
      const ids = songs.map((song) => musicTrackId(song.id))
      const now = Date.now()
      playlistId = `local:playlist:import:${id}`
      this.db.runSync(
        `INSERT INTO playlists(id,title,artwork_uri,added_at,updated_at,last_played_at,position)
        SELECT ?,?,?,?,?,0,COALESCE(MAX(position)+1,0) FROM playlists`,
        playlistId,
        details.title,
        details.artworkUri ?? null,
        now,
        now,
      )
      this.db.runSync(
        `INSERT INTO playlist_entries(playlist_id,position,track_id)
        SELECT ?,key,value FROM json_each(?)`,
        playlistId,
        JSON.stringify(ids),
      )
      syncLibraryDates(this.db, ids, now)
      this.db.runSync(
        'UPDATE playlist_imports SET playlist_id = ?, updated_at = ? WHERE id = ?',
        playlistId,
        now,
        id,
      )
    })
    this.catalogChanged(songs.map((song) => musicTrackId(song.id)))
    return playlistId
  }

  readLibraryArtworkUris(): string[] {
    return this.db
      .getAllSync<{
        artwork_uri: string
      }>(libraryArtworkSql)
      .map((row) => row.artwork_uri)
  }

  // Keep one SQLite cursor for the UNION instead of rebuilding it per page.
  async *libraryArtworkPages() {
    const rows = this.db.getEachAsync
      ? this.db.getEachAsync<{
          artwork_uri: string
        }>(libraryArtworkSql)
      : this.db.getAllSync<{
          artwork_uri: string
        }>(libraryArtworkSql)
    let page: string[] = []
    for await (const row of rows) {
      page.push(row.artwork_uri)
      if (page.length === 64) {
        yield page
        page = []
      }
    }
    if (page.length) yield page
  }

  readAlbumLibrary(): AlbumLibraryData {
    const rows = this.readSaved('saved_albums')
    return {
      addedAtById: Object.fromEntries(
        rows.flatMap((row) =>
          row.value === null
            ? []
            : [
                [
                  row.id,
                  row.value,
                ],
              ],
        ),
      ),
      favoriteIds: favoriteIds(rows),
    }
  }

  writeAlbumLibrary(next: AlbumLibraryData) {
    this.db.withTransactionSync(() => {
      const changed = this.syncSaved('saved_albums', savedRows(next.addedAtById, next.favoriteIds))
      for (const id of changed)
        syncLibraryDates(this.db, this.albumTrackIds(id), next.addedAtById[id] ?? Date.now())
    })
  }

  readTrackLibrary(): TrackLibraryData {
    const rows = this.readSaved('saved_tracks')
    return {
      addedAtById: Object.fromEntries(
        this.db
          .getAllSync<{
            track_id: string
            added_at: number
          }>(
            'SELECT track_id, added_at FROM saved_tracks WHERE membership = 1 AND added_at IS NOT NULL',
          )
          .map((row) => [
            row.track_id,
            row.added_at,
          ]),
      ),
      membershipById: Object.fromEntries(
        rows.flatMap((row) =>
          row.value === null
            ? []
            : [
                [
                  row.id,
                  row.value === 1,
                ],
              ],
        ),
      ),
      favoriteIds: favoriteIds(rows),
    }
  }

  writeTrackLibrary(next: TrackLibraryData) {
    this.db.withTransactionSync(() => {
      const changed = this.syncSaved(
        'saved_tracks',
        savedRows(next.membershipById, next.favoriteIds),
      )
      const datedRows = this.db.getAllSync<{
        track_id: string
        added_at: number | null
      }>('SELECT track_id, added_at FROM saved_tracks')
      for (const row of datedRows) {
        const date =
          next.membershipById[row.track_id] === true
            ? (next.addedAtById[row.track_id] ?? null)
            : null
        if (date !== row.added_at)
          this.db.runSync(
            'UPDATE saved_tracks SET added_at = ? WHERE track_id = ?',
            date,
            row.track_id,
          )
      }
      const now = Date.now()
      const batches = new Map<number, string[]>()
      for (const id of changed) {
        const date = next.addedAtById[id] ?? now
        const ids = batches.get(date) ?? []
        ids.push(id)
        batches.set(date, ids)
      }
      for (const [date, ids] of batches) syncLibraryDates(this.db, ids, date)
    })
  }

  readArtistLibrary(): ArtistLibraryData {
    const rows = this.readSaved('saved_artists')
    return {
      addedAtById: Object.fromEntries(
        rows.flatMap((row) =>
          row.value === null
            ? []
            : [
                [
                  row.id,
                  row.value,
                ],
              ],
        ),
      ),
      favoriteIds: favoriteIds(rows),
    }
  }

  writeArtistLibrary(next: ArtistLibraryData) {
    this.db.withTransactionSync(() => {
      this.syncSaved('saved_artists', savedRows(next.addedAtById, next.favoriteIds))
    })
  }

  private readSaved(table: SavedTable) {
    const { id, value } = savedColumns[table]
    return this.db.getAllSync<SavedRow>(
      `SELECT ${id} AS id, ${value} AS value, favorite_position FROM ${table}`,
    )
  }

  private syncSaved(table: SavedTable, next: Map<string, SavedRow>) {
    const { id, value } = savedColumns[table]
    const changed: string[] = []
    const previous = new Map(
      this.readSaved(table).map((row) => [
        row.id,
        row,
      ]),
    )
    for (const key of previous.keys()) {
      if (!next.has(key)) {
        changed.push(key)
        this.db.runSync(`DELETE FROM ${table} WHERE ${id} = ?`, key)
      }
    }
    for (const row of next.values()) {
      const old = previous.get(row.id)
      if (old && old.value === row.value && old.favorite_position === row.favorite_position)
        continue
      changed.push(row.id)
      if (table === 'saved_albums') this.catalog.ensureAlbum(row.id)
      else if (table === 'saved_tracks') this.catalog.ensureTrack(row.id)
      else this.catalog.ensureArtist(row.id)
      this.db.runSync(
        `INSERT INTO ${table} (${id}, ${value}, favorite_position) VALUES (?, ?, ?)
         ON CONFLICT(${id}) DO UPDATE SET ${value} = excluded.${value}, favorite_position = excluded.favorite_position`,
        row.id,
        row.value,
        row.favorite_position,
      )
    }
    return changed
  }

  readPlaylists(): PlaylistData {
    const rows = this.db.getAllSync<PlaylistRow>('SELECT * FROM playlists ORDER BY position')
    const entries = this.db.getAllSync<EntryRow>(
      'SELECT playlist_id, track_id FROM playlist_entries ORDER BY playlist_id, position',
    )
    const entriesByPlaylist = new Map<string, string[]>()
    for (const entry of entries) {
      const list = entriesByPlaylist.get(entry.playlist_id) ?? []
      list.push(entry.track_id)
      entriesByPlaylist.set(entry.playlist_id, list)
    }
    return {
      playlists: rows.map((row) => ({
        id: row.id,
        title: row.title,
        artworkUri: row.artwork_uri ?? undefined,
        trackIds: entriesByPlaylist.get(row.id) ?? [],
        isFavorite: optionalBool(row.is_favorite),
        removedFromLibrary: optionalBool(row.removed_from_library),
        addedAt: row.added_at,
        updatedAt: row.updated_at,
        lastPlayedAt: row.last_played_at,
      })),
    }
  }

  writePlaylists(next: PlaylistData, previous: PlaylistData) {
    measureWork(
      'playlist_edit',
      (fields) => {
        fields.count = next.playlists.length
        this.db.withTransactionSync(() => this.syncPlaylists(next, previous, fields))
      },
      'edit',
    )
  }

  private syncPlaylists(
    next: PlaylistData,
    previous: PlaylistData = {
      playlists: [],
    },
    metrics?: Record<string, number | boolean | undefined>,
  ) {
    const old = new Map(
      previous.playlists.map((playlist, position) => [
        playlist.id,
        {
          playlist,
          position,
        },
      ]),
    )
    const removed = new Set<string>()
    const additions: {
      ids: string[]
      date: number
    }[] = []
    const currentIds = new Set(next.playlists.map((playlist) => playlist.id))
    for (const id of old.keys()) {
      if (currentIds.has(id)) continue
      for (const trackId of old.get(id)?.playlist.trackIds ?? []) removed.add(trackId)
      this.db.runSync('DELETE FROM playlists WHERE id = ?', id)
    }
    for (const [position, playlist] of next.playlists.entries()) {
      const last = old.get(playlist.id)
      if (last?.playlist === playlist && last.position === position) continue
      const catalogId = playlist.id.startsWith(PLAYLIST_PREFIX)
        ? playlist.id.slice(PLAYLIST_PREFIX.length)
        : null
      if (catalogId)
        this.db.runSync(
          'INSERT OR IGNORE INTO catalog_playlists (id, title) VALUES (?, ?)',
          catalogId,
          playlist.title,
        )
      this.db.runSync(
        `INSERT INTO playlists (
          id, title, artwork_uri, source_catalog_id, is_favorite, removed_from_library, added_at, updated_at, last_played_at,
          position
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET title = excluded.title, artwork_uri = excluded.artwork_uri, source_catalog_id = excluded.source_catalog_id,
          is_favorite = excluded.is_favorite, removed_from_library = excluded.removed_from_library,
          added_at = excluded.added_at, updated_at = excluded.updated_at, last_played_at = excluded.last_played_at,
          position = excluded.position`,
        playlist.id,
        playlist.title,
        playlist.artworkUri ?? null,
        catalogId,
        playlist.isFavorite === undefined ? null : Number(playlist.isFavorite),
        playlist.removedFromLibrary === undefined ? null : Number(playlist.removedFromLibrary),
        playlist.addedAt,
        playlist.updatedAt,
        playlist.lastPlayedAt,
        position,
      )
      const lastPlaylist = last?.playlist
      if (!lastPlaylist || lastPlaylist.trackIds !== playlist.trackIds)
        this.syncPlaylistEntries(playlist, metrics)
      if (
        lastPlaylist?.trackIds === playlist.trackIds &&
        lastPlaylist.removedFromLibrary === playlist.removedFromLibrary
      )
        continue
      const before = new Set(lastPlaylist?.removedFromLibrary ? [] : lastPlaylist?.trackIds)
      const after = new Set(playlist.removedFromLibrary ? [] : playlist.trackIds)
      for (const id of before) if (!after.has(id)) removed.add(id)
      additions.push({
        ids: [
          ...after,
        ].filter((id) => !before.has(id)),
        date:
          !lastPlaylist || lastPlaylist.removedFromLibrary ? playlist.addedAt : playlist.updatedAt,
      })
    }
    for (const { ids, date } of additions) syncLibraryDates(this.db, ids, date)
    if (removed.size)
      syncLibraryDates(
        this.db,
        [
          ...removed,
        ],
        Date.now(),
      )
  }

  private syncPlaylistEntries(
    playlist: MusicPlaylist,
    metrics?: Record<string, number | boolean | undefined>,
  ) {
    const ids = playlist.trackIds
    const old = this.readPlaylistEntries(playlist.id)
    const order = occurrenceOrder(ids, old.length)
    if (
      order &&
      (order.length !== ids.length || order.some((index, i) => old[index]?.trackId !== ids[i]))
    )
      throw new Error('La playlist ha cambiado')
    const same = (i: number) => old[i].trackId === ids[i] && (!order || order[i] === i)
    let prefix = 0
    while (prefix < Math.min(old.length, ids.length) && same(prefix)) prefix++
    let end = Math.max(old.length, ids.length)
    // An insertion or deletion shifts even the unchanged suffix.
    if (old.length === ids.length) while (end > prefix && same(end - 1)) end--
    if (prefix === end) return
    if (metrics) {
      metrics.affected = Number(metrics.affected ?? 0) + end - prefix
      metrics.tracks = Number(metrics.tracks ?? 0) + ids.length
    }
    const offset = Math.max(old.length, ids.length) + 1
    const remaining = new Map<string, PlaylistEntry[]>()
    if (prefix < old.length) {
      this.db.runSync(
        'UPDATE playlist_entries SET position = position + ? WHERE playlist_id = ? AND position >= ? AND position < ?',
        offset,
        playlist.id,
        prefix,
        end,
      )
      if (!order)
        for (let i = Math.min(end, old.length) - 1; i >= prefix; i--) {
          const entry = old[i]
          const group = remaining.get(entry.trackId) ?? []
          group.push(entry)
          remaining.set(entry.trackId, group)
        }
    }
    for (let i = prefix; i < Math.min(end, ids.length); i++) {
      const existing = order ? old[order[i]] : remaining.get(ids[i])?.pop()
      if (existing) {
        this.db.runSync('UPDATE playlist_entries SET position = ? WHERE id = ?', i, existing.id)
      } else {
        this.catalog.ensureTrack(ids[i])
        this.db.runSync(
          'INSERT INTO playlist_entries (playlist_id, position, track_id) VALUES (?, ?, ?)',
          playlist.id,
          i,
          ids[i],
        )
      }
    }
    if (prefix < old.length)
      this.db.runSync(
        'DELETE FROM playlist_entries WHERE playlist_id = ? AND position >= ?',
        playlist.id,
        offset,
      )
  }

  readSearchHistory(): SearchHistoryData {
    const rows = this.db.getAllSync<{
      kind: CatalogKind
      item_id: string
    }>('SELECT kind, item_id FROM search_history ORDER BY position')
    return {
      catalogRecent: rows.flatMap((row) => {
        const item = this.catalog.get(row.kind, row.item_id)
        return item
          ? [
              item,
            ]
          : []
      }),
    }
  }

  writeSearchHistory(next: SearchHistoryData) {
    this.db.withTransactionSync(() => this.replaceSearch(next))
  }

  private replaceSearch(next: SearchHistoryData) {
    this.db.execSync('DELETE FROM search_history')
    next.catalogRecent.forEach((item, position) => {
      this.catalog.put(item)
      this.db.runSync(
        'INSERT INTO search_history (position, kind, item_id) VALUES (?, ?, ?)',
        position,
        item.kind,
        item.id,
      )
    })
  }
}
