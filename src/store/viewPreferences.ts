import { create } from 'zustand'
import { createJSONStorage, persist } from 'zustand/middleware'
import { zustandMMKVStorage } from '@/lib/mmkv'

export type CollectionLayout = 'wheel' | 'list'
export type LayoutSection = 'playlists' | 'albums'
export type LibraryLayout = 'grid' | 'list'

type ViewPreferences = {
  collectionLayout: CollectionLayout
  libraryLayouts: Record<LayoutSection, LibraryLayout>
  setCollectionLayout: (layout: CollectionLayout) => void
  setLibraryLayout: (section: LayoutSection, layout: LibraryLayout) => void
}

export const useViewPreferences = create<ViewPreferences>()(
  persist(
    (set) => ({
      collectionLayout: 'wheel',
      libraryLayouts: {
        playlists: 'list',
        albums: 'list',
      },
      setCollectionLayout: (layout) =>
        set({
          collectionLayout: layout,
        }),
      setLibraryLayout: (section, layout) =>
        set((state) => ({
          libraryLayouts: {
            ...state.libraryLayouts,
            [section]: layout,
          },
        })),
    }),
    {
      name: 'sori-view-preferences',
      storage: createJSONStorage(() => zustandMMKVStorage),
      partialize: (state) => ({
        collectionLayout: state.collectionLayout,
        libraryLayouts: state.libraryLayouts,
      }),
    },
  ),
)
