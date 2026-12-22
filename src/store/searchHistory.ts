import { create } from 'zustand'
import type { CatalogItem } from '@/api/Catalog/Catalog.Schemas'
import { getMusicRepository } from '@/lib/musicDb/database'
import type { SearchHistoryData } from '@/lib/musicDb/models'
import { withMusicPersistence } from '@/lib/musicDb/persistence'

type SearchHistory = SearchHistoryData & {
  rememberCatalog: (entry: CatalogItem) => void
  removeCatalog: (entry: Pick<CatalogItem, 'id' | 'kind'>) => void
  clear: () => void
}

export const useSearchHistory = create<SearchHistory>()(
  withMusicPersistence<SearchHistory, SearchHistoryData>(
    (set) => ({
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
      removeCatalog: (entry) =>
        set((state) => ({
          catalogRecent: state.catalogRecent.filter(
            (item) => item.id !== entry.id || item.kind !== entry.kind,
          ),
        })),
      clear: () =>
        set({
          catalogRecent: [],
        }),
    }),
    {
      read: () => getMusicRepository().readSearchHistory(),
      select: ({ catalogRecent }) => ({
        catalogRecent,
      }),
      write: (next) => getMusicRepository().writeSearchHistory(next),
    },
  ),
)
