import type { SQLiteDatabase } from 'expo-sqlite'
import { backfillLibraryDates, libraryDateSchema } from './libraryDates'

export type MusicDatabase = Pick<
  SQLiteDatabase,
  'execSync' | 'runSync' | 'getAllSync' | 'getFirstSync' | 'withTransactionSync'
> &
  Partial<Pick<SQLiteDatabase, 'getEachAsync'>>

export const MUSIC_DATABASE_VERSION = 12

const schema = `
  CREATE TABLE IF NOT EXISTS artists (
    id TEXT PRIMARY KEY NOT NULL,
    provider TEXT NOT NULL CHECK (provider = 'youtube-music'),
    provider_id TEXT NOT NULL,
    name TEXT,
    artwork_uri TEXT,
    catalog_json TEXT,
    UNIQUE (provider, provider_id)
  );
  CREATE TABLE IF NOT EXISTS albums (
    id TEXT PRIMARY KEY NOT NULL,
    provider TEXT NOT NULL CHECK (provider = 'youtube-music'),
    provider_id TEXT NOT NULL,
    title TEXT,
    artist TEXT,
    year INTEGER,
    release_type TEXT CHECK (release_type IN ('single', 'ep')),
    artwork_uri TEXT,
    catalog_json TEXT,
    UNIQUE (provider, provider_id)
  );
  CREATE TABLE IF NOT EXISTS tracks (
    id TEXT PRIMARY KEY NOT NULL,
    title TEXT,
    artist TEXT,
    album_id TEXT REFERENCES albums(id),
    duration_ms INTEGER CHECK (duration_ms >= 0),
    artwork_uri TEXT,
    catalog_json TEXT
  );
  CREATE TABLE IF NOT EXISTS track_sources (
    track_id TEXT NOT NULL REFERENCES tracks(id) ON DELETE CASCADE,
    provider TEXT NOT NULL CHECK (provider = 'youtube-music'),
    provider_id TEXT NOT NULL,
    PRIMARY KEY (track_id, provider, provider_id),
    UNIQUE (provider, provider_id)
  );
  CREATE TABLE IF NOT EXISTS track_artists (
    track_id TEXT NOT NULL REFERENCES tracks(id) ON DELETE CASCADE,
    artist_id TEXT NOT NULL REFERENCES artists(id),
    position INTEGER NOT NULL CHECK (position >= 0),
    PRIMARY KEY (track_id, position)
  );
  CREATE TABLE IF NOT EXISTS album_artists (
    album_id TEXT NOT NULL REFERENCES albums(id) ON DELETE CASCADE,
    artist_id TEXT NOT NULL REFERENCES artists(id),
    position INTEGER NOT NULL CHECK (position >= 0),
    PRIMARY KEY (album_id, position)
  );
  CREATE TABLE IF NOT EXISTS catalog_playlists (
    id TEXT PRIMARY KEY NOT NULL,
    title TEXT,
    artwork_uri TEXT,
    catalog_json TEXT
  );
  CREATE TABLE IF NOT EXISTS playlists (
    id TEXT PRIMARY KEY NOT NULL,
    title TEXT NOT NULL,
    artwork_uri TEXT,
    source_catalog_id TEXT REFERENCES catalog_playlists(id),
    is_favorite INTEGER CHECK (is_favorite IN (0, 1)),
    removed_from_library INTEGER CHECK (removed_from_library IN (0, 1)),
    added_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    last_played_at INTEGER NOT NULL,
    position INTEGER NOT NULL CHECK (position >= 0)
  );
  CREATE TABLE IF NOT EXISTS playlist_entries (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    playlist_id TEXT NOT NULL REFERENCES playlists(id) ON DELETE CASCADE,
    position INTEGER NOT NULL CHECK (position >= 0),
    track_id TEXT NOT NULL REFERENCES tracks(id),
    UNIQUE (playlist_id, position)
  );
  CREATE TABLE IF NOT EXISTS album_tracks (
    album_id TEXT NOT NULL REFERENCES albums(id) ON DELETE CASCADE,
    position INTEGER NOT NULL CHECK (position >= 0),
    track_id TEXT NOT NULL REFERENCES tracks(id),
    PRIMARY KEY (album_id, position)
  );
  CREATE INDEX IF NOT EXISTS album_tracks_track ON album_tracks(track_id);
  CREATE TABLE IF NOT EXISTS saved_tracks (
    track_id TEXT PRIMARY KEY NOT NULL REFERENCES tracks(id),
    membership INTEGER CHECK (membership IN (0, 1)),
    added_at INTEGER,
    favorite_position INTEGER CHECK (favorite_position >= 0),
    CHECK (membership IS NOT NULL OR favorite_position IS NOT NULL)
  );
  CREATE TABLE IF NOT EXISTS saved_albums (
    album_id TEXT PRIMARY KEY NOT NULL REFERENCES albums(id),
    added_at INTEGER,
    favorite_position INTEGER CHECK (favorite_position >= 0),
    CHECK (added_at IS NOT NULL OR favorite_position IS NOT NULL)
  );
  CREATE TABLE IF NOT EXISTS saved_artists (
    artist_id TEXT PRIMARY KEY NOT NULL REFERENCES artists(id),
    added_at INTEGER,
    favorite_position INTEGER CHECK (favorite_position >= 0),
    CHECK (added_at IS NOT NULL OR favorite_position IS NOT NULL)
  );
  CREATE TABLE IF NOT EXISTS search_history (
    position INTEGER PRIMARY KEY NOT NULL CHECK (position >= 0),
    kind TEXT NOT NULL CHECK (kind IN ('song', 'album', 'artist', 'playlist')),
    item_id TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS tracks_album ON tracks(album_id);
  CREATE INDEX IF NOT EXISTS tracks_title ON tracks(title COLLATE NOCASE);
  CREATE INDEX IF NOT EXISTS albums_title ON albums(title COLLATE NOCASE);
  CREATE INDEX IF NOT EXISTS artists_name ON artists(name COLLATE NOCASE);
  CREATE INDEX IF NOT EXISTS playlist_entries_track ON playlist_entries(track_id);
  CREATE INDEX IF NOT EXISTS track_artists_artist ON track_artists(artist_id);
  CREATE INDEX IF NOT EXISTS album_artists_artist ON album_artists(artist_id);
`

const downloadSchema = `
  CREATE TABLE IF NOT EXISTS audio_downloads (
    track_id TEXT PRIMARY KEY NOT NULL REFERENCES tracks(id),
    status TEXT NOT NULL CHECK (status IN ('queued', 'downloading', 'waiting', 'failed', 'ready')),
    requested_at INTEGER NOT NULL,
    file_name TEXT UNIQUE,
    provider_id TEXT,
    duration_ms INTEGER,
    byte_size INTEGER,
    checksum TEXT,
    recent_album_json TEXT,
    error TEXT,
    CHECK (status != 'ready' OR (file_name IS NOT NULL AND provider_id IS NOT NULL AND duration_ms IS NOT NULL AND duration_ms > 0 AND byte_size IS NOT NULL AND byte_size > 0 AND checksum IS NOT NULL))
  );
  CREATE TABLE IF NOT EXISTS download_requests (
    track_id TEXT NOT NULL REFERENCES audio_downloads(track_id) ON DELETE CASCADE,
    scope TEXT NOT NULL,
    PRIMARY KEY (track_id, scope)
  );
`

const importSchema = `
  CREATE TABLE IF NOT EXISTS playlist_imports (
    id TEXT PRIMARY KEY NOT NULL,
    updated_at INTEGER NOT NULL,
    draft_json TEXT NOT NULL,
    playlist_id TEXT REFERENCES playlists(id) ON DELETE SET NULL
  );
`

const downloadLyricsSchema = `
  CREATE TABLE IF NOT EXISTS download_lyrics (
    track_id TEXT PRIMARY KEY NOT NULL REFERENCES audio_downloads(track_id) ON DELETE CASCADE,
    provider_id TEXT NOT NULL,
    lyrics_json TEXT NOT NULL
  );
`

const collectionCacheSchema = `
  CREATE TABLE IF NOT EXISTS catalog_collection_cache (
    cache_key TEXT PRIMARY KEY NOT NULL,
    updated_at INTEGER NOT NULL,
    payload TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS catalog_collection_cache_updated
    ON catalog_collection_cache(updated_at DESC);
`

export function initializeMusicSchema(db: MusicDatabase) {
  db.execSync('PRAGMA foreign_keys = ON; PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 5000;')
  const version =
    db.getFirstSync<{
      user_version: number
    }>('PRAGMA user_version')?.user_version ?? 0
  if (version === MUSIC_DATABASE_VERSION) return
  if (version !== 0 && (version < 5 || version > MUSIC_DATABASE_VERSION))
    throw new Error('Versión de la base musical incompatible')
  db.withTransactionSync(() => {
    if (version === 0) db.execSync(schema)
    if (version < 6) db.execSync(downloadSchema)
    if (version < 7) db.execSync(importSchema)
    if (version < 8) db.execSync(downloadLyricsSchema)
    if (version < 9) db.execSync(collectionCacheSchema)
    if (version < 10) {
      db.execSync(libraryDateSchema)
      if (version !== 0) backfillLibraryDates(db)
    }
    if (version < 11)
      db.execSync(`CREATE TABLE IF NOT EXISTS download_batches(
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      scope TEXT,
      tracks_json TEXT NOT NULL
    )`)
    if (version < 12)
      db.execSync(`CREATE TABLE IF NOT EXISTS playlist_import_rows(
      import_id TEXT NOT NULL REFERENCES playlist_imports(id) ON DELETE CASCADE,
      position INTEGER NOT NULL CHECK(position>=0),
      payload TEXT NOT NULL,
      PRIMARY KEY(import_id,position)
    ) WITHOUT ROWID`)
    db.execSync(`PRAGMA user_version = ${MUSIC_DATABASE_VERSION}`)
  })
}
