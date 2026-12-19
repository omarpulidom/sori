import { create } from 'zustand'
import { createJSONStorage, persist } from 'zustand/middleware'
import { zustandMMKVStorage } from '@/lib/mmkv'

type ArtistLibrary = {
  favoriteIds: string[]
  toggleFavorite: (id: string) => void
}

export const useArtistLibrary = create<ArtistLibrary>()(
  persist(
    (set) => ({
      favoriteIds: [],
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
      name: 'sori-artist-library',
      storage: createJSONStorage(() => zustandMMKVStorage),
      partialize: (state) => ({
        favoriteIds: state.favoriteIds,
      }),
    },
  ),
)
