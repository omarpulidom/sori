import { create } from 'zustand'
import { createJSONStorage, persist } from 'zustand/middleware'
import { zustandMMKVStorage } from '@/lib/mmkv'

export type CollectionLayout = 'wheel' | 'list'
export type LayoutSection = 'playlists' | 'albums'
export type LibraryLayout = 'grid' | 'list'

type ViewPreferences = {
  collectionLayout: CollectionLayout
  artistSongLayout: CollectionLayout
  librarySongLayout: CollectionLayout
  libraryLayouts: Record<LayoutSection, LibraryLayout>
  setCollectionLayout: (layout: CollectionLayout) => void
  setArtistSongLayout: (layout: CollectionLayout) => void
  setLibrarySongLayout: (layout: CollectionLayout) => void
  setLibraryLayout: (section: LayoutSection, layout: LibraryLayout) => void
}

export const useViewPreferences = create<ViewPreferences>()(
  persist(
    (set) => ({
      collectionLayout: 'wheel',
      artistSongLayout: 'list',
      librarySongLayout: 'list',
      libraryLayouts: {
        playlists: 'list',
        albums: 'list',
      },
      setCollectionLayout: (layout) =>
        set({
          collectionLayout: layout,
        }),
      setArtistSongLayout: (layout) =>
        set({
          artistSongLayout: layout,
        }),
      setLibrarySongLayout: (layout) =>
        set({
          librarySongLayout: layout,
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
        artistSongLayout: state.artistSongLayout,
        librarySongLayout: state.librarySongLayout,
        libraryLayouts: state.libraryLayouts,
      }),
    },
  ),
)
