import { useMemo } from 'react'
import { create } from 'zustand'
import type { CatalogItem } from '@/api/Catalog/Catalog.Schemas'
import { getMusicRepository } from '@/lib/musicDb/database'
import type { TrackLibraryData } from '@/lib/musicDb/models'
import { withMusicPersistence } from '@/lib/musicDb/persistence'
import { useAlbumLibrary } from '@/store/albumLibrary'

type TrackLibrary = TrackLibraryData & {
  setMembership: (id: string, inLibrary: boolean, item?: CatalogItem) => void
  toggleFavorite: (id: string, item?: CatalogItem) => void
}

export const useTrackLibrary = create<TrackLibrary>()(
  withMusicPersistence<TrackLibrary, TrackLibraryData>(
    (set) => ({
      membershipById: {},
      addedAtById: {},
      favoriteIds: [],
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

export function useTrackInLibrary(trackId?: string, albumId?: string) {
  const membership = useTrackLibrary((state) =>
    trackId ? state.membershipById[trackId] : undefined,
  )
  const albums = useAlbumLibrary((state) => state.addedAtById)

  return useMemo(() => {
    if (!trackId) return false
    if (membership !== undefined) return membership
    if (albumId && albums[albumId] !== undefined) return true
    return Object.keys(albums).length > 0 && getMusicRepository().isTrackInSavedAlbum(trackId)
  }, [
    trackId,
    albumId,
    membership,
    albums,
  ])
}
