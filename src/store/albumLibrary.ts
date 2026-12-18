import { create } from 'zustand'
import { createJSONStorage, persist } from 'zustand/middleware'
import { catalogAlbums } from '@/assets/mock/homeMusic'
import { zustandMMKVStorage } from '@/lib/mmkv'

type AlbumLibrary = {
  addedAtById: Record<string, number>
  favoriteIds: string[]
  addAlbum: (id: string) => void
  removeAlbum: (id: string) => void
  toggleFavorite: (id: string) => void
}

export const useAlbumLibrary = create<AlbumLibrary>()(
  persist(
    (set) => ({
      addedAtById: Object.fromEntries(
        catalogAlbums.map((album, index) => [
          album.id,
          -index,
        ]),
      ),
      favoriteIds: [],
      addAlbum: (id) =>
        set((state) =>
          state.addedAtById[id] !== undefined
            ? state
            : {
                addedAtById: {
                  ...state.addedAtById,
                  [id]: Date.now(),
                },
              },
        ),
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
      toggleFavorite: (id) =>
        set((state) => ({
          favoriteIds: state.favoriteIds.includes(id)
            ? state.favoriteIds.filter((favoriteId) => favoriteId !== id)
            : [
                ...state.favoriteIds,
                id,
              ],
        })),
    }),
    {
      name: 'sori-album-library',
      storage: createJSONStorage(() => zustandMMKVStorage),
      partialize: (state) => ({
        addedAtById: state.addedAtById,
        favoriteIds: state.favoriteIds,
      }),
    },
  ),
)
