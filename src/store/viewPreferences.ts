import { create } from 'zustand'
import { createJSONStorage, persist } from 'zustand/middleware'
import { type DockTab, defaultDockTabOrder, normalizeDockTabOrder } from '@/lib/dockTabs'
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
export type LanguagePreference = 'system' | 'es' | 'en'

type ViewPreferences = {
  homeSectionOrder: HomeSection[]
  dockTabOrder: DockTab[]
  playerLayout: PlayerLayout
  language: LanguagePreference
  setHomeSectionOrder: (order: HomeSection[]) => void
  setDockTabOrder: (order: DockTab[]) => void
  setPlayerLayout: (layout: PlayerLayout) => void
  setLanguage: (language: LanguagePreference) => void
  collectionLayout: CollectionLayout
  artistSongLayout: CollectionLayout
  librarySongLayout: CollectionLayout
  downloadLayout: CollectionLayout
  autoDownloadLibrary: boolean
  libraryLayouts: Record<LayoutSection, LibraryLayout>
  librarySorts: Record<SortSection, SortPreference>
  collectionSorts: Record<string, SortPreference>
  setLibrarySort: (section: SortSection, criterion: SortCriterion) => void
  setCollectionSort: (key: string, criterion: SortCriterion) => void
  clearCollectionSort: (key: string) => void
  setCollectionLayout: (layout: CollectionLayout) => void
  setArtistSongLayout: (layout: CollectionLayout) => void
  setLibrarySongLayout: (layout: CollectionLayout) => void
  setDownloadLayout: (layout: CollectionLayout) => void
  setAutoDownloadLibrary: (enabled: boolean) => void
  setLibraryLayout: (section: LayoutSection, layout: LibraryLayout) => void
}

export const useViewPreferences = create<ViewPreferences>()(
  persist(
    (set) => ({
      homeSectionOrder: defaultHomeSectionOrder,
      dockTabOrder: defaultDockTabOrder,
      playerLayout: 'current',
      language: 'system',
      setHomeSectionOrder: (order) =>
        set({
          homeSectionOrder: normalizeHomeSectionOrder(order),
        }),
      setDockTabOrder: (order) =>
        set({
          dockTabOrder: normalizeDockTabOrder(order),
        }),
      setPlayerLayout: (playerLayout) =>
        set({
          playerLayout,
        }),
      setLanguage: (language) =>
        set({
          language,
        }),
      collectionLayout: 'wheel',
      artistSongLayout: 'list',
      librarySongLayout: 'list',
      downloadLayout: 'list',
      autoDownloadLibrary: true,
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
      setDownloadLayout: (layout) =>
        set({
          downloadLayout: layout,
        }),
      setAutoDownloadLibrary: (autoDownloadLibrary) =>
        set({
          autoDownloadLibrary,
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
          dockTabOrder: normalizeDockTabOrder(saved?.dockTabOrder),
          autoDownloadLibrary:
            typeof saved?.autoDownloadLibrary === 'boolean'
              ? saved.autoDownloadLibrary
              : current.autoDownloadLibrary,
          playerLayout: saved?.playerLayout === 'focused-artwork' ? 'focused-artwork' : 'current',
          language:
            saved?.language === 'system' || saved?.language === 'en' || saved?.language === 'es'
              ? saved.language
              : saved
                ? 'es'
                : current.language,
          librarySorts: {
            ...current.librarySorts,
            ...saved?.librarySorts,
          },
        }
      },
      partialize: (state) => ({
        homeSectionOrder: state.homeSectionOrder,
        dockTabOrder: state.dockTabOrder,
        playerLayout: state.playerLayout,
        language: state.language,
        collectionLayout: state.collectionLayout,
        artistSongLayout: state.artistSongLayout,
        librarySongLayout: state.librarySongLayout,
        downloadLayout: state.downloadLayout,
        autoDownloadLibrary: state.autoDownloadLibrary,
        libraryLayouts: state.libraryLayouts,
        librarySorts: state.librarySorts,
        collectionSorts: state.collectionSorts,
      }),
    },
  ),
)
