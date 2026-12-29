import type { MusicDatabase } from './schema'

// Membership can outlive its original source. Keep one row for the whole
// uninterrupted stay in Library, independent of saved_tracks.membership.
export const libraryDateSchema = `
  CREATE TABLE IF NOT EXISTS library_track_dates (
    track_id TEXT PRIMARY KEY NOT NULL REFERENCES tracks(id) ON DELETE CASCADE,
    added_at INTEGER,
    batch_position INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS album_tracks_track ON album_tracks(track_id);
`

// For existing libraries we only have the playlist's save date and the
// download request time. Never use the migration time for undated favorites.
export function backfillLibraryDates(db: MusicDatabase) {
  db.execSync(`
    WITH sources(track_id, added_at, position) AS (
      SELECT track_id, added_at, 0 FROM saved_tracks
        WHERE membership = 1 OR favorite_position IS NOT NULL
      UNION ALL
      SELECT a.track_id, s.added_at, a.position FROM album_tracks a
        JOIN saved_albums s ON s.album_id = a.album_id
        LEFT JOIN saved_tracks t ON t.track_id = a.track_id
        WHERE s.added_at IS NOT NULL AND COALESCE(t.membership, 1) = 1
      UNION ALL
      SELECT e.track_id, p.added_at, e.position FROM playlist_entries e
        JOIN playlists p ON p.id = e.playlist_id WHERE COALESCE(p.removed_from_library, 0) = 0
      UNION ALL
      SELECT track_id, requested_at, 0 FROM audio_downloads WHERE status = 'ready'
    )
    INSERT OR IGNORE INTO library_track_dates(track_id, added_at, batch_position)
      SELECT track_id, added_at, position FROM sources
      ORDER BY added_at IS NULL, added_at, position;
  `)
}

// Reconcile only affected IDs after a write, within the same transaction.
// A JSON array keeps large imports under SQLite's parameter limit.
export function syncLibraryDates(db: MusicDatabase, ids: readonly string[], addedAt: number) {
  if (!ids.length) return
  const batch = JSON.stringify(ids)
  const membership = `
    EXISTS (SELECT 1 FROM saved_tracks t WHERE t.track_id = candidate.value
      AND (t.membership = 1 OR t.favorite_position IS NOT NULL))
    OR EXISTS (SELECT 1 FROM playlist_entries e JOIN playlists p ON p.id = e.playlist_id
      WHERE e.track_id = candidate.value AND COALESCE(p.removed_from_library, 0) = 0)
    OR EXISTS (SELECT 1 FROM audio_downloads d WHERE d.track_id = candidate.value AND d.status = 'ready')
    OR EXISTS (SELECT 1 FROM album_tracks a JOIN saved_albums s ON s.album_id = a.album_id
      LEFT JOIN saved_tracks t ON t.track_id = a.track_id
      WHERE a.track_id = candidate.value AND s.added_at IS NOT NULL AND COALESCE(t.membership, 1) = 1)
  `
  db.runSync(
    `INSERT OR IGNORE INTO library_track_dates(track_id, added_at, batch_position)
     SELECT candidate.value, ?, candidate.key FROM json_each(?) candidate WHERE ${membership}`,
    addedAt,
    batch,
  )
  db.runSync(
    `DELETE FROM library_track_dates WHERE track_id IN (
      SELECT candidate.value FROM json_each(?) candidate WHERE NOT (${membership})
    )`,
    batch,
  )
}
