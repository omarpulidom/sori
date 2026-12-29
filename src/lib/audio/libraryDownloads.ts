import { diagnosticFailure } from '@/lib/diagnostics'
import {
  getAlbumTracks,
  getLibraryRecordingIndex,
  getPlaylistTracks,
  type PlayerTrack,
  recordingStatus,
} from '@/lib/musicData'
import { useAlbumLibrary } from '@/store/albumLibrary'
import { usePlaylistStore } from '@/store/playlists'
import { useTrackLibrary } from '@/store/trackLibrary'

// Listen only to committed library edits. Restoring SQLite, enabling the
// preference and completing a download must never enqueue the existing library.
export function startLibraryDownloads(
  enabled: () => boolean,
  request: (tracks: readonly PlayerTrack[], scope?: string) => void,
) {
  function onEdit(run: () => void) {
    if (!enabled()) return
    try {
      run()
    } catch (error) {
      diagnosticFailure('downloads', 'library_request_failed', error, {}, 'warn')
    }
  }

  function enqueue(
    tracks: PlayerTrack[],
    before: ReturnType<typeof getLibraryRecordingIndex>,
    scope?: string,
  ) {
    const additions = tracks.filter((track) => {
      const group = before.find(track.id, track.catalogItem) ?? []
      const status = recordingStatus(group)
      return !status.inLibrary && !(scope?.startsWith('album:') && status.excluded)
    })
    if (additions.length) request(additions, scope)
  }

  const tracks = useTrackLibrary.subscribe((state, previous) =>
    onEdit(() => {
      const ids = new Set<string>()
      if (state.membershipById !== previous.membershipById) {
        for (const id of Object.keys(state.addedAtById)) {
          if (state.membershipById[id] && !previous.membershipById[id]) ids.add(id)
        }
      }
      if (state.favoriteIds.length > previous.favoriteIds.length) {
        const old = new Set(previous.favoriteIds)
        for (const id of state.favoriteIds) if (!old.has(id)) ids.add(id)
      }
      if (!ids.size) return
      enqueue(
        getPlaylistTracks({
          trackIds: Array.from(ids),
        }),
        getLibraryRecordingIndex(
          useAlbumLibrary.getState().addedAtById,
          previous,
          usePlaylistStore.getState().playlists,
        ),
      )
    }),
  )

  const albums = useAlbumLibrary.subscribe((state, previous) =>
    onEdit(() => {
      if (state.addedAtById === previous.addedAtById) return
      for (const id of Object.keys(state.addedAtById)) {
        if (previous.addedAtById[id] !== undefined) continue
        enqueue(
          getAlbumTracks(id),
          getLibraryRecordingIndex(
            previous.addedAtById,
            useTrackLibrary.getState(),
            usePlaylistStore.getState().playlists,
          ),
          `album:${id}`,
        )
      }
    }),
  )

  const playlists = usePlaylistStore.subscribe((state, previous) =>
    onEdit(() => {
      const old = new Map(
        previous.playlists.map((list) => [
          list.id,
          list,
        ]),
      )
      for (const list of state.playlists) {
        if (list.removedFromLibrary || !list.trackIds.length) continue
        const existing = old.get(list.id)
        const prior = existing?.removedFromLibrary ? undefined : existing?.trackIds
        if (prior === list.trackIds) continue
        const known = new Set(prior)
        const trackIds = [
          ...new Set(list.trackIds),
        ].filter((id) => !known.has(id))
        if (!trackIds.length) continue
        enqueue(
          getPlaylistTracks({
            trackIds,
          }),
          getLibraryRecordingIndex(
            useAlbumLibrary.getState().addedAtById,
            useTrackLibrary.getState(),
            previous.playlists,
          ),
          `playlist:${list.id}`,
        )
      }
    }),
  )

  return () => {
    tracks()
    albums()
    playlists()
  }
}
