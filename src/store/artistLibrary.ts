import { create } from 'zustand'
import type { CatalogItem } from '@/api/Catalog/Catalog.Schemas'
import { getMusicRepository } from '@/lib/musicDb/database'
import type { ArtistLibraryData } from '@/lib/musicDb/models'
import { withMusicPersistence } from '@/lib/musicDb/persistence'

type ArtistLibrary = ArtistLibraryData & {
  addArtist: (id: string, item?: CatalogItem) => void
  removeArtist: (id: string) => void
  toggleFavorite: (id: string, item?: CatalogItem) => void
}

export const useArtistLibrary = create<ArtistLibrary>()(
  withMusicPersistence<ArtistLibrary, ArtistLibraryData>(
    (set) => ({
      addedAtById: {},
      favoriteIds: [],
      addArtist: (id, item) => {
        if (item) getMusicRepository().rememberCatalogItem(item)
        set((state) =>
          state.addedAtById[id] !== undefined
            ? state
            : {
                addedAtById: {
                  ...state.addedAtById,
                  [id]: Date.now(),
                },
              },
        )
      },
      removeArtist: (id) =>
        set((state) => {
          const addedAtById = {
            ...state.addedAtById,
          }
          delete addedAtById[id]
          return {
            addedAtById,
          }
        }),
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
      read: () => getMusicRepository().readArtistLibrary(),
      select: ({ addedAtById, favoriteIds }) => ({
        addedAtById,
        favoriteIds,
      }),
      write: (next) => getMusicRepository().writeArtistLibrary(next),
    },
  ),
)
