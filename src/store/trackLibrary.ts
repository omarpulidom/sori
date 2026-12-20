import { useMemo } from 'react'
import { create } from 'zustand'
import type { CatalogItem } from '@/api/Catalog/Catalog.Schemas'
import type { PlayerTrack } from '@/lib/musicData'
import { getMusicRepository } from '@/lib/musicDb/database'
import type { TrackLibraryData } from '@/lib/musicDb/models'
import { withMusicPersistence } from '@/lib/musicDb/persistence'
import { useAlbumLibrary } from '@/store/albumLibrary'
import { usePlaylistStore, useTrackInSavedPlaylist } from '@/store/playlists'

type TrackLibrary = TrackLibraryData & {
  setMembership: (id: string, inLibrary: boolean, item?: CatalogItem) => void
  saveTracks: (tracks: readonly PlayerTrack[]) => void
  toggleFavorite: (id: string, item?: CatalogItem) => void
}

export const useTrackLibrary = create<TrackLibrary>()(
  withMusicPersistence<TrackLibrary, TrackLibraryData>(
    (set) => ({
      membershipById: {},
      addedAtById: {},
      favoriteIds: [],
      saveTracks: (tracks) => {
        getMusicRepository().rememberCatalogItems(
          tracks.flatMap((track) =>
            track.catalogItem
              ? [
                  track.catalogItem,
                ]
              : [],
          ),
        )
        set((state) => {
          const membershipById = {
            ...state.membershipById,
          }
          const addedAtById = {
            ...state.addedAtById,
          }
          const now = Date.now()
          for (const track of tracks) {
            if (membershipById[track.id] === true) continue
            membershipById[track.id] = true
            addedAtById[track.id] = now
          }
          return {
            membershipById,
            addedAtById,
          }
        })
      },
      setMembership: (id, inLibrary, item) => {
        if (item) getMusicRepository().rememberCatalogItem(item)
        set((state) => {
          if (state.membershipById[id] === inLibrary) return state
          const addedAtById = {
            ...state.addedAtById,
          }
          if (inLibrary) addedAtById[id] = Date.now()
          else delete addedAtById[id]
          return {
            membershipById: {
              ...state.membershipById,
              [id]: inLibrary,
            },
            addedAtById,
          }
        })
      },
      toggleFavorite: (id, item) => {
        if (item) getMusicRepository().rememberCatalogItem(item)
        set((state) => ({
          favoriteIds: state.favoriteIds.includes(id)
            ? state.favoriteIds.filter((favoriteId) => favoriteId !== id)
            : [
                ...state.favoriteIds,
                id,
              ],
        }))
      },
    }),
    {
      read: () => getMusicRepository().readTrackLibrary(),
      select: ({ membershipById, addedAtById, favoriteIds }) => ({
        membershipById,
        addedAtById,
        favoriteIds,
      }),
      write: (next) => getMusicRepository().writeTrackLibrary(next),
    },
  ),
)

export function useTrackInLibrary(trackId?: string, albumId?: string, downloaded = false) {
  const membership = useTrackLibrary((state) =>
    trackId ? state.membershipById[trackId] : undefined,
  )
  const favorite = useTrackLibrary((state) => !!trackId && state.favoriteIds.includes(trackId))
  const inPlaylist = useTrackInSavedPlaylist(trackId)
  const albums = useAlbumLibrary((state) => state.addedAtById)

  return useMemo(() => {
    if (!trackId) return false
    return resolveTrackMembership(
      trackId,
      albumId,
      membership,
      albums,
      downloaded || inPlaylist || favorite,
    )
  }, [
    trackId,
    albumId,
    membership,
    albums,
    downloaded,
    inPlaylist,
    favorite,
  ])
}

function resolveTrackMembership(
  trackId: string,
  albumId: string | undefined,
  membership: boolean | undefined,
  albums: Record<string, number>,
  savedThroughOtherSource: boolean,
) {
  if (savedThroughOtherSource) return true
  if (membership !== undefined) return membership
  if (albumId && albums[albumId] !== undefined) return true
  return Object.keys(albums).length > 0 && getMusicRepository().isTrackInSavedAlbum(trackId)
}

export function useTracksOutsideLibrary(
  tracks: readonly PlayerTrack[],
  downloadedIds: ReadonlySet<string>,
) {
  const membership = useTrackLibrary((state) => state.membershipById)
  const favorites = useTrackLibrary((state) => state.favoriteIds)
  const albums = useAlbumLibrary((state) => state.addedAtById)
  const playlists = usePlaylistStore((state) => state.playlists)
  return useMemo(() => {
    const savedIds = new Set([
      ...favorites,
      ...playlists
        .filter((playlist) => !playlist.removedFromLibrary)
        .flatMap((playlist) => playlist.trackIds),
      ...downloadedIds,
    ])
    return tracks.filter(
      (track) =>
        !resolveTrackMembership(
          track.id,
          track.albumId,
          membership[track.id],
          albums,
          savedIds.has(track.id),
        ),
    )
  }, [
    tracks,
    downloadedIds,
    membership,
    favorites,
    albums,
    playlists,
  ])
}
