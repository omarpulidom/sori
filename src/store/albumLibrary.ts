import { create } from 'zustand'
import type { CatalogItem } from '@/api/Catalog/Catalog.Schemas'
import { getMusicRepository } from '@/lib/musicDb/database'
import type { AlbumLibraryData } from '@/lib/musicDb/models'
import { withMusicPersistence } from '@/lib/musicDb/persistence'

type AlbumLibrary = AlbumLibraryData & {
  addAlbum: (id: string, item?: CatalogItem, tracks?: readonly CatalogItem[]) => void
  removeAlbum: (id: string) => void
  toggleFavorite: (id: string, item?: CatalogItem) => void
}

export const useAlbumLibrary = create<AlbumLibrary>()(
  withMusicPersistence<AlbumLibrary, AlbumLibraryData>(
    (set) => ({
      addedAtById: {},
      favoriteIds: [],
      addAlbum: (id, item, tracks) => {
        if (item && tracks?.length) getMusicRepository().rememberAlbum(item, tracks)
        else if (item) getMusicRepository().rememberCatalogItem(item)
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
      removeAlbum: (id) =>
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
      read: () => getMusicRepository().readAlbumLibrary(),
      select: ({ addedAtById, favoriteIds }) => ({
        addedAtById,
        favoriteIds,
      }),
      write: (next) => getMusicRepository().writeAlbumLibrary(next),
    },
  ),
)
