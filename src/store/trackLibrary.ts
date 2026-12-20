import { create } from 'zustand'
import type { CatalogItem } from '@/api/Catalog/Catalog.Schemas'
import { getMusicRepository } from '@/lib/musicDb/database'
import type { TrackLibraryData } from '@/lib/musicDb/models'
import { withMusicPersistence } from '@/lib/musicDb/persistence'

type TrackLibrary = TrackLibraryData & {
  setMembership: (id: string, inLibrary: boolean, item?: CatalogItem) => void
  toggleFavorite: (id: string, item?: CatalogItem) => void
}

export const useTrackLibrary = create<TrackLibrary>()(
  withMusicPersistence<TrackLibrary, TrackLibraryData>(
    (set) => ({
      membershipById: {},
      favoriteIds: [],
      setMembership: (id, inLibrary, item) => {
        if (item) getMusicRepository().rememberCatalogItem(item)
        set((state) => ({
          membershipById: {
            ...state.membershipById,
            [id]: inLibrary,
          },
        }))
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
      select: ({ membershipById, favoriteIds }) => ({
        membershipById,
        favoriteIds,
      }),
      write: (next) => getMusicRepository().writeTrackLibrary(next),
    },
  ),
)
