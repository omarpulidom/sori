import { create } from 'zustand'
import { createJSONStorage, persist } from 'zustand/middleware'
import { zustandMMKVStorage } from '@/lib/mmkv'

type TrackLibrary = {
  membershipById: Partial<Record<string, boolean>>
  favoriteIds: string[]
  setMembership: (id: string, inLibrary: boolean) => void
  toggleFavorite: (id: string) => void
}

export const useTrackLibrary = create<TrackLibrary>()(
  persist(
    (set) => ({
      membershipById: {},
      favoriteIds: [],
      setMembership: (id, inLibrary) =>
        set((state) => ({
          membershipById: {
            ...state.membershipById,
            [id]: inLibrary,
          },
        })),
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
      name: 'sori-track-library',
      storage: createJSONStorage(() => zustandMMKVStorage),
      partialize: (state) => ({
        membershipById: state.membershipById,
        favoriteIds: state.favoriteIds,
      }),
    },
  ),
)
