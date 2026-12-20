import { create } from 'zustand'
import { createJSONStorage, persist } from 'zustand/middleware'
import type { CatalogItem } from '@/api/Catalog/Catalog.Schemas'
import { recentVinyls } from '@/assets/mock/recentVinyls'
import { zustandMMKVStorage } from '@/lib/mmkv'

type SearchEntry = {
  kind: 'album' | 'track'
  id: string
}

type SearchHistory = {
  recent: SearchEntry[]
  catalogRecent: CatalogItem[]
  remember: (entry: SearchEntry) => void
  rememberCatalog: (entry: CatalogItem) => void
  clear: () => void
}

export const useSearchHistory = create<SearchHistory>()(
  persist(
    (set) => ({
      recent: recentVinyls.map((album) => ({
        kind: 'album',
        id: album.id,
      })),
      catalogRecent: [],
      rememberCatalog: (entry) =>
        set((state) => ({
          catalogRecent: [
            entry,
            ...state.catalogRecent.filter(
              (item) => item.id !== entry.id || item.kind !== entry.kind,
            ),
          ].slice(0, 12),
        })),
      remember: (entry) =>
        set((state) => ({
          recent: [
            entry,
            ...state.recent.filter((item) => item.kind !== entry.kind || item.id !== entry.id),
          ].slice(0, 12),
        })),
      clear: () =>
        set({
          recent: [],
          catalogRecent: [],
        }),
    }),
    {
      name: 'sori-search-history',
      storage: createJSONStorage(() => zustandMMKVStorage),
      partialize: (state) => ({
        recent: state.recent,
        catalogRecent: state.catalogRecent,
      }),
    },
  ),
)
