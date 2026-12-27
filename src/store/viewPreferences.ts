import { create } from 'zustand'
import { createJSONStorage, persist } from 'zustand/middleware'
import {
  defaultHomeSectionOrder,
  type HomeSection,
  normalizeHomeSectionOrder,
} from '@/lib/homeSections'
import { zustandMMKVStorage } from '@/lib/mmkv'
import {
  DEFAULT_SORT,
  nextSort,
  type SortCriterion,
  type SortPreference,
  type SortSection,
} from '@/lib/musicSorting'

export type CollectionLayout = 'wheel' | 'list'
export type LayoutSection = 'playlists' | 'albums'
export type LibraryLayout = 'grid' | 'list'

export type PlayerLayout = 'current' | 'focused-artwork'

type ViewPreferences = {
  homeSectionOrder: HomeSection[]
  playerLayout: PlayerLayout
  setHomeSectionOrder: (order: HomeSection[]) => void
  setPlayerLayout: (layout: PlayerLayout) => void
  collectionLayout: CollectionLayout
  artistSongLayout: CollectionLayout
  librarySongLayout: CollectionLayout
  libraryLayouts: Record<LayoutSection, LibraryLayout>
  librarySorts: Record<SortSection, SortPreference>
  collectionSorts: Record<string, SortPreference>
  setLibrarySort: (section: SortSection, criterion: SortCriterion) => void
  setCollectionSort: (key: string, criterion: SortCriterion) => void
  clearCollectionSort: (key: string) => void
  setCollectionLayout: (layout: CollectionLayout) => void
  setArtistSongLayout: (layout: CollectionLayout) => void
  setLibrarySongLayout: (layout: CollectionLayout) => void
  setLibraryLayout: (section: LayoutSection, layout: LibraryLayout) => void
}

export const useViewPreferences = create<ViewPreferences>()(
  persist(
    (set) => ({
      homeSectionOrder: defaultHomeSectionOrder,
      playerLayout: 'current',
      setHomeSectionOrder: (order) =>
        set({
          homeSectionOrder: normalizeHomeSectionOrder(order),
        }),
      setPlayerLayout: (playerLayout) =>
        set({
          playerLayout,
        }),
      collectionLayout: 'wheel',
      artistSongLayout: 'list',
      librarySongLayout: 'list',
      libraryLayouts: {
        playlists: 'list',
        albums: 'list',
      },
      librarySorts: {
        playlists: DEFAULT_SORT,
        artists: {
          criterion: 'name',
          direction: 'asc',
        },
        albums: DEFAULT_SORT,
        songs: DEFAULT_SORT,
      },
      collectionSorts: {},
      setLibrarySort: (section, criterion) =>
        set((state) => ({
          librarySorts: {
            ...state.librarySorts,
            [section]: nextSort(state.librarySorts[section], criterion),
          },
        })),
      setCollectionSort: (key, criterion) =>
        set((state) => ({
          collectionSorts: {
            ...state.collectionSorts,
            [key]: nextSort(state.collectionSorts[key], criterion),
          },
        })),
      clearCollectionSort: (key) =>
        set((state) => {
          const collectionSorts = {
            ...state.collectionSorts,
          }
          delete collectionSorts[key]
          return {
            collectionSorts,
          }
        }),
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
      merge: (persisted, current) => {
        const saved = persisted as Partial<ViewPreferences> | undefined
        return {
          ...current,
          ...saved,
          homeSectionOrder: normalizeHomeSectionOrder(saved?.homeSectionOrder),
          playerLayout: saved?.playerLayout === 'focused-artwork' ? 'focused-artwork' : 'current',
          librarySorts: {
            ...current.librarySorts,
            ...saved?.librarySorts,
          },
        }
      },
      partialize: (state) => ({
        homeSectionOrder: state.homeSectionOrder,
        playerLayout: state.playerLayout,
        collectionLayout: state.collectionLayout,
        artistSongLayout: state.artistSongLayout,
        librarySongLayout: state.librarySongLayout,
        libraryLayouts: state.libraryLayouts,
        librarySorts: state.librarySorts,
        collectionSorts: state.collectionSorts,
      }),
    },
  ),
)
