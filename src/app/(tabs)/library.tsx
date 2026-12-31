import { Ionicons } from '@expo/vector-icons'
import type { LegendListRef } from '@legendapp/list/react-native'
import { router, useFocusEffect, useIsFocused, useLocalSearchParams } from 'expo-router'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  Keyboard,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  useWindowDimensions,
  View,
} from 'react-native'
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context'
import { Colors } from '@/components/colors'
import {
  COLLECTION_ACTION_SIZE,
  SONG_LIST_ACTION_BOTTOM_PADDING,
  SongListActions,
} from '@/components/Elements/CollectionHero/CollectionActions'
import {
  DownloadList,
  PendingDownloadList,
  PreparingDownloads,
} from '@/components/Elements/Downloads/DownloadControls'
import { LocalBackGesture } from '@/components/Elements/LocalBackGesture'
import { MenuAction, MenuDivider, OptionsMenu } from '@/components/Elements/OptionsMenu/OptionsMenu'
import { SortOptions } from '@/components/Elements/OptionsMenu/SortOptions'
import { usePlaylistCreation } from '@/components/Elements/PlaylistCreation/PlaylistCreationSheet'
import {
  MUSIC_LIST_HEADER_CONTENT_HEIGHT,
  ScrollEdgeBackdrop,
} from '@/components/Elements/ScrollEdgeBackdrop'
import { AlbumRow, CollectionRow } from '@/components/Elements/TabDock/AlbumRow'
import { TabLegendList } from '@/components/Elements/TabDock/DockContext'
import { LibraryEmptyState } from '@/components/Elements/TabDock/LibraryEmptyState'
import { type MusicItem, MusicList } from '@/components/Elements/TabDock/MusicList'
import { TabTrackWheel } from '@/components/Elements/TabDock/TabTrackWheel'
import { CollectionSummary } from '@/components/Elements/TrackWheel/CollectionSummary'
import { SongLayoutOptions } from '@/components/Elements/TrackWheel/SongLayoutOptions'
import { FilterStyles, GlossyStyles, useAppAccent } from '@/components/glossyStyles'
import { useTranslation } from '@/lib/i18n'
import { catalogAlbum, libraryTracksFromIndex, playlistSummary } from '@/lib/musicData'
import { getMusicRepository } from '@/lib/musicDb/database'
import { type SortSection, sortMusic, sortSongs } from '@/lib/musicSorting'
import { playlistArtwork } from '@/lib/playlistArtwork'
import { pendingTransferRows } from '@/lib/transferRows'
import { useVisibleStore } from '@/lib/useVisibleStore'
import { useAlbumLibrary } from '@/store/albumLibrary'
import { useArtistLibrary } from '@/store/artistLibrary'
import { usePlayerStore } from '@/store/player'
import { usePlaylistStore } from '@/store/playlists'
import { useTrackDownloads } from '@/store/trackDownloads'
import { useLibraryAlbums } from '@/store/trackLibrary'
import { type LayoutSection, type LibraryLayout, useViewPreferences } from '@/store/viewPreferences'

const LIBRARY_LIST_TOP_SPACING = 10
const LIBRARY_SONG_ACTION_HEIGHT =
  LIBRARY_LIST_TOP_SPACING + COLLECTION_ACTION_SIZE + SONG_LIST_ACTION_BOTTOM_PADDING

const SECTIONS = [
  {
    key: 'playlists',
    title: 'Playlists',
  },
  {
    key: 'artists',
    title: 'Artistas',
  },
  {
    key: 'albums',
    title: 'Álbumes',
  },
  {
    key: 'songs',
    title: 'Canciones',
  },
  {
    key: 'downloads',
    title: 'Descargas',
  },
] as const

type Section = (typeof SECTIONS)[number]['key'] | 'all'

type SectionControls = {
  action?: 'search' | 'createPlaylist'
  layout?: LayoutSection | 'songs'
  sort?: SortSection
  options?: boolean
}

const SECTION_CONTROLS: Record<Section, SectionControls> = {
  playlists: {
    action: 'createPlaylist',
    layout: 'playlists',
    sort: 'playlists',
  },
  artists: {
    sort: 'artists',
  },
  albums: {
    action: 'search',
    layout: 'albums',
    sort: 'albums',
  },
  songs: {
    action: 'search',
    layout: 'songs',
    sort: 'songs',
  },
  downloads: {
    action: 'search',
    layout: 'songs',
    sort: 'songs',
  },
  all: {
    action: 'search',
  },
}

function librarySearchKey(value: string) {
  return value.normalize('NFD').replace(/\p{M}/gu, '').toLocaleLowerCase('es')
}

function matchesLibrarySearch(query: string, ...values: (string | undefined)[]) {
  const text = librarySearchKey(values.filter(Boolean).join(' '))
  return librarySearchKey(query)
    .trim()
    .split(/\s+/)
    .every((word) => text.includes(word))
}

const LAYOUTS = [
  {
    key: 'grid',
    title: 'Cuadrícula',
    icon: 'grid-outline',
  },
  {
    key: 'list',
    title: 'Lista',
    icon: 'list-outline',
  },
] as const

export default function LibraryScreen() {
  const focused = useIsFocused()
  const t = useTranslation()
  const accent = useAppAccent()

  const [headerContentHeight, setHeaderContentHeight] = useState(MUSIC_LIST_HEADER_CONTENT_HEIGHT)
  const { section: requestedSection } = useLocalSearchParams<{
    section?: string
  }>()
  const [section, setSection] = useState<Section>('playlists')
  const listRef = useRef<LegendListRef>(null)
  const filterRail = useRef<React.ComponentRef<typeof ScrollView>>(null)
  const positions = useRef(new Map<Section, number>())
  const [previous, setPrevious] = useState<{
    section: Section
    offset: number
  }>()
  function rememberSection() {
    setPrevious({
      section,
      offset: listRef.current?.getState().scroll ?? 0,
    })
  }
  const [searching, setSearching] = useState(false)
  const [query, setQuery] = useState('')
  const [favoriteOnly, setFavoriteOnly] = useState(false)
  useFocusEffect(
    useCallback(() => {
      if (
        requestedSection !== 'downloads' &&
        requestedSection !== 'albums' &&
        requestedSection !== 'playlists'
      )
        return
      setSearching(false)
      setQuery('')
      setFavoriteOnly(false)
      setMenu(null)
      setPrevious(undefined)
      setSection(requestedSection)
      router.setParams({
        section: '',
      })
    }, [
      requestedSection,
    ]),
  )
  const showAll = searching || favoriteOnly
  const initialScrollOffset =
    !showAll && previous?.section === section ? previous.offset : undefined
  useEffect(() => {
    const x = positions.current.get(section)
    if (x !== undefined)
      filterRail.current?.scrollTo({
        x,
        animated: false,
      })
  }, [
    section,
  ])
  const layouts = useViewPreferences((state) => state.libraryLayouts)
  const setLayout = useViewPreferences((state) => state.setLibraryLayout)
  const songLayout = useViewPreferences((state) => state.librarySongLayout)
  const setSongLayout = useViewPreferences((state) => state.setLibrarySongLayout)
  const downloadLayout = useViewPreferences((state) => state.downloadLayout)
  const setDownloadLayout = useViewPreferences((state) => state.setDownloadLayout)
  const [wheelRequested, setWheelRequested] = useState(false)
  const showSongList = songLayout === 'list' || searching
  const wheelVisible = section === 'songs' && !showSongList
  // Keep the selected position after the first visit, without warming a hidden wheel.
  useEffect(() => {
    if (wheelVisible) setWheelRequested(true)
  }, [
    wheelVisible,
  ])
  const [menu, setMenu] = useState<'options' | 'create' | null>(null)
  const librarySorts = useViewPreferences((state) => state.librarySorts)
  const setLibrarySort = useViewPreferences((state) => state.setLibrarySort)
  const controls = SECTION_CONTROLS[section]
  const sortSection = controls.sort
  const hasOptions = !!(controls.options || controls.layout || sortSection)
  function closeOptions() {
    setMenu(null)
  }
  const playlists = useVisibleStore(focused, usePlaylistStore, (state) => state.playlists)
  const openPlaylistCreation = usePlaylistCreation()
  const favoriteAlbums = useVisibleStore(focused, useAlbumLibrary, (state) => state.favoriteIds)
  const artistMembership = useVisibleStore(focused, useArtistLibrary, (state) => state.addedAtById)
  const artistFavorites = useVisibleStore(focused, useArtistLibrary, (state) => state.favoriteIds)
  const downloadedTrackIds = useVisibleStore(focused, useTrackDownloads, (state) => state.trackIds)
  const downloadRecords = useVisibleStore(focused, useTrackDownloads, (state) =>
    section === 'downloads' ? state.records : undefined,
  )
  const allPlaylists = useMemo(
    () =>
      sortMusic(
        playlists.filter(
          (playlist) => !playlist.removedFromLibrary && (!favoriteOnly || playlist.isFavorite),
        ),
        librarySorts.playlists,
        (playlist, _, criterion) => {
          switch (criterion) {
            case 'title':
              return playlist.title
            case 'addedAt':
              return playlist.addedAt
            case 'lastPlayedAt':
              return playlist.lastPlayedAt
            case 'updatedAt':
              return playlist.updatedAt
            default:
              return undefined
          }
        },
      ),
    [
      playlists,
      librarySorts.playlists,
      favoriteOnly,
    ],
  )
  const { libraryAlbums, index: recordingIndex } = useLibraryAlbums(downloadedTrackIds, focused)
  const favoriteTransferIndex = favoriteOnly ? recordingIndex : undefined
  const transfers = useMemo(
    () =>
      downloadRecords
        ? pendingTransferRows(getMusicRepository(), downloadRecords, favoriteTransferIndex)
        : [],
    [
      downloadRecords,
      favoriteTransferIndex,
    ],
  )
  const pendingDownloads = useMemo(() => {
    if (!query) return transfers
    return transfers.filter(({ item }) => matchesLibrarySearch(query, item.title, item.subtitle))
  }, [
    transfers,
    query,
  ])
  const allAlbums = useMemo(() => {
    const dates = new Map(
      libraryAlbums.map((album) => [
        album.id,
        album.addedAt,
      ]),
    )
    const savedById = new Map(
      libraryAlbums.flatMap((album) =>
        album.equivalentAlbumIds.map(
          (id) =>
            [
              id,
              album,
            ] as const,
        ),
      ),
    )
    const missing = getMusicRepository().readCatalogByIds(
      'album',
      favoriteOnly ? favoriteAlbums.filter((id) => !savedById.has(id)) : [],
    )
    const albums = favoriteOnly
      ? favoriteAlbums.flatMap((id) => {
          const saved = savedById.get(id)
          if (saved)
            return [
              saved,
            ]
          const item = missing.get(id)
          return item
            ? [
                catalogAlbum(item),
              ]
            : []
        })
      : libraryAlbums
    const uniqueAlbums = [
      ...new Map(
        albums.map((album) => [
          album.id,
          album,
        ]),
      ).values(),
    ]
    return sortMusic(uniqueAlbums, librarySorts.albums, (album, _, criterion) => {
      switch (criterion) {
        case 'title':
          return album.title
        case 'artist':
          return album.artist
        case 'year':
          return album.year
        case 'addedAt':
          return dates.get(album.id)
        default:
          return undefined
      }
    })
  }, [
    libraryAlbums,
    librarySorts.albums,
    favoriteAlbums,
    favoriteOnly,
  ])
  const allArtists = useMemo(() => {
    const ids = favoriteOnly
      ? artistFavorites
      : Array.from(
          new Set([
            ...Object.keys(artistMembership),
            ...artistFavorites,
          ]),
        )
    const items = getMusicRepository().readCatalogByIds('artist', ids)
    return sortMusic(
      ids.flatMap((id) => {
        const item = items.get(id)
        return item
          ? [
              {
                ...catalogAlbum(item),
                collectionKind: 'artist' as const,
              },
            ]
          : []
      }),
      librarySorts.artists,
      (artist) => artist.title,
    )
  }, [
    librarySorts.artists,
    artistMembership,
    artistFavorites,
    favoriteOnly,
  ])
  const allSongs = useMemo(
    () =>
      sortSongs(libraryTracksFromIndex(recordingIndex, favoriteOnly), librarySorts.songs, false),
    [
      recordingIndex,
      favoriteOnly,
      librarySorts.songs,
    ],
  )
  const sortedPlaylists = useMemo(
    () => allPlaylists.filter((playlist) => matchesLibrarySearch(query, playlist.title)),
    [
      allPlaylists,
      query,
    ],
  )
  const sortedAlbums = useMemo(
    () => allAlbums.filter((album) => matchesLibrarySearch(query, album.title, album.artist)),
    [
      allAlbums,
      query,
    ],
  )
  const sortedArtists = useMemo(
    () => allArtists.filter((artist) => matchesLibrarySearch(query, artist.title)),
    [
      allArtists,
      query,
    ],
  )
  const sortedSongs = useMemo(
    () =>
      allSongs.filter((track) =>
        matchesLibrarySearch(query, track.title, track.artist, track.albumTitle),
      ),
    [
      allSongs,
      query,
    ],
  )
  const allItems = useMemo<MusicItem[]>(
    () =>
      section === 'all'
        ? [
            ...sortedArtists,
            ...sortedAlbums,
            ...sortedPlaylists.map((playlist) => {
              const { count, artworks } = playlistSummary(recordingIndex, playlist)
              return {
                id: playlist.id,
                title: playlist.title,
                artist: `${count} ${count === 1 ? t('canción') : t('canciones')}`,
                artwork:
                  playlistArtwork(playlist.artworkUri) ??
                  artworks[0] ??
                  require('../../assets/images/vinyl-record.png'),
                collectionKind: 'playlist' as const,
              }
            }),
            ...sortedSongs,
          ]
        : [],
    [
      section,
      sortedArtists,
      sortedAlbums,
      sortedPlaylists,
      recordingIndex,
      sortedSongs,
      t,
    ],
  )
  const readyDownloads = useMemo(
    () => sortedSongs.filter((track) => downloadedTrackIds.has(track.id)),
    [
      sortedSongs,
      downloadedTrackIds,
    ],
  )
  // Keep the pending list mounted for this visit when the first file becomes ready.
  const [keepTransferList, setKeepTransferList] = useState(false)
  const viewingTransfers =
    focused && section === 'downloads' && downloadLayout === 'wheel' && !searching
  useEffect(() => {
    if (!viewingTransfers) setKeepTransferList(false)
    else if (!readyDownloads.length && pendingDownloads.length) setKeepTransferList(true)
  }, [
    viewingTransfers,
    readyDownloads.length,
    pendingDownloads.length,
  ])
  const downloadShuffleActive = usePlayerStore(
    (state) =>
      focused &&
      section === 'downloads' &&
      state.shuffleOrder !== null &&
      state.queue.length === readyDownloads.length &&
      readyDownloads.every((track, index) => track.id === state.queue[index].id),
  )
  function toggleDownloadShuffle() {
    const player = usePlayerStore.getState()
    if (downloadShuffleActive) player.clearShuffle()
    else player.playShuffled(readyDownloads)
  }
  const shuffleActive = usePlayerStore(
    (state) =>
      focused &&
      section === 'songs' &&
      showSongList &&
      state.shuffleOrder !== null &&
      state.queue.length === sortedSongs.length &&
      sortedSongs.every((track, index) => track.id === state.queue[index].id),
  )
  function toggleSongShuffle() {
    const player = usePlayerStore.getState()
    if (shuffleActive) player.clearShuffle()
    else player.playShuffled(sortedSongs)
  }
  const { width, fontScale } = useWindowDimensions()
  const insets = useSafeAreaInsets()
  const headerHeight = insets.top + headerContentHeight
  const layoutSection = controls.layout === 'songs' ? undefined : controls.layout
  const isGrid = layoutSection !== undefined && layouts[layoutSection] === 'grid'
  const availableWidth = width - insets.left - insets.right - 44
  const columns = Math.max(2, Math.floor((availableWidth + 12) / 170))
  const gridSize = isGrid ? Math.floor((availableWidth - (columns - 1) * 12) / columns) : undefined
  const collectionColumns = isGrid ? columns : 1
  const collectionRowHeight = 82 + StyleSheet.hairlineWidth
  const collections = section === 'albums' ? sortedAlbums : sortedPlaylists
  const collectionRows = useMemo(
    () =>
      section === 'albums' || section === 'playlists'
        ? Array.from(
            {
              length: Math.ceil(collections.length / collectionColumns),
            },
            (_, index) => {
              const start = index * collectionColumns
              return collections.slice(start, start + collectionColumns)
            },
          )
        : [],
    [
      section,
      collections,
      collectionColumns,
    ],
  )
  function collectionRowSize(index: number) {
    // Grid labels use 18- and 15-point lines, with 6 points above and 2 between.
    return gridSize === undefined
      ? collectionRowHeight
      : gridSize + 41 + (index < collectionRows.length - 1 ? 24 : 0)
  }
  function renderCollection(item: (typeof collections)[number]) {
    if (!('trackIds' in item)) return <AlbumRow key={item.id} album={item} gridSize={gridSize} />

    const { count, artworks } = playlistSummary(recordingIndex, item)
    const artwork = playlistArtwork(item.artworkUri)
    return (
      <CollectionRow
        key={item.id}
        collection={{
          kind: 'playlist',
          id: item.id,
        }}
        title={item.title}
        subtitle={`${count} ${count === 1 ? t('canción') : t('canciones')}`}
        artwork={artwork}
        playlistArtworks={artwork ? undefined : artworks}
        gridSize={gridSize}
      />
    )
  }
  function selectLayout(target: LayoutSection, layout: LibraryLayout) {
    setLayout(target, layout)
    closeOptions()
  }
  function selectSection(nextSection: Section) {
    if (searching && SECTION_CONTROLS[nextSection].action !== 'search') {
      Keyboard.dismiss()
      setQuery('')
      setSearching(false)
    }
    closeOptions()
    if (!favoriteOnly) setPrevious(undefined)
    setSection(nextSection)
  }

  function toggleSearch() {
    if (searching) {
      Keyboard.dismiss()
      setQuery('')
      setSearching(false)
      if (!favoriteOnly) setSection(previous?.section ?? 'playlists')
    } else {
      if (!favoriteOnly) rememberSection()
      setSearching(true)
      setSection('all')
    }
  }

  function toggleFavorites() {
    if (favoriteOnly) {
      setFavoriteOnly(false)
      if (!searching) setSection(previous?.section ?? 'playlists')
    } else {
      if (!searching) rememberSection()
      setFavoriteOnly(true)
      setSection('all')
    }
  }

  const songEmptyMessage = query.trim()
    ? t('Sin resultados')
    : favoriteOnly
      ? t('Sin canciones favoritas')
      : t('Sin canciones')

  const content = (
    <SafeAreaView
      edges={[
        'left',
        'right',
      ]}
      className='flex-1 bg-background'
    >
      <View className='flex-1 relative'>
        {section === 'songs' ? (
          showSongList && (
            <MusicList
              listRef={listRef}
              initialScrollOffset={initialScrollOffset}
              key={section + showAll}
              topInset={headerHeight}
              items={sortedSongs}
              emptyContent={
                <LibraryEmptyState icon='musical-note-outline' message={songEmptyMessage} />
              }
              header={
                <SongListActions
                  topPadding={LIBRARY_LIST_TOP_SPACING}
                  tracks={sortedSongs}
                  disabled={!sortedSongs.length}
                  shuffleActive={shuffleActive}
                  onShuffle={toggleSongShuffle}
                  downloadId='library'
                  onPlay={() => usePlayerStore.getState().playQueue(sortedSongs)}
                />
              }
              footer={
                sortedSongs.length ? (
                  <View className='pt-[18px] pb-[8px]'>
                    <CollectionSummary tracks={sortedSongs} />
                  </View>
                ) : undefined
              }
            />
          )
        ) : section === 'downloads' &&
          downloadLayout === 'wheel' &&
          !keepTransferList &&
          !searching &&
          readyDownloads.length ? (
          <View
            className='flex-1'
            style={{
              paddingTop: headerHeight,
            }}
          >
            <PreparingDownloads />
            <PendingDownloadList records={pendingDownloads} />
            <TabTrackWheel tracks={readyDownloads} active topOverlap={headerHeight} />
          </View>
        ) : section === 'downloads' ? (
          <DownloadList
            listRef={listRef}
            initialScrollOffset={initialScrollOffset}
            key={section + showAll}
            filtered={!!query.trim() || favoriteOnly}
            topInset={headerHeight}
            pending={pendingDownloads}
            ready={readyDownloads}
            header={
              <SongListActions
                topPadding={LIBRARY_LIST_TOP_SPACING}
                tracks={readyDownloads}
                disabled={!readyDownloads.length}
                shuffleActive={downloadShuffleActive}
                onShuffle={toggleDownloadShuffle}
                onPlay={() => usePlayerStore.getState().playQueue(readyDownloads)}
              />
            }
          />
        ) : section === 'all' ? (
          <MusicList
            listRef={listRef}
            initialScrollOffset={initialScrollOffset}
            key={section + showAll}
            topInset={headerHeight}
            items={allItems}
            emptyContent={
              <LibraryEmptyState
                icon='folder-open-outline'
                topOffset={LIBRARY_SONG_ACTION_HEIGHT}
                message={
                  query.trim()
                    ? t('Sin resultados')
                    : favoriteOnly
                      ? t('Sin favoritos')
                      : t('Sin elementos guardados')
                }
              />
            }
          />
        ) : section === 'artists' ? (
          <MusicList
            listRef={listRef}
            initialScrollOffset={initialScrollOffset}
            key={section + showAll}
            topInset={headerHeight}
            items={sortedArtists}
            emptyContent={
              <LibraryEmptyState
                icon='person-outline'
                topOffset={LIBRARY_SONG_ACTION_HEIGHT}
                message={
                  query.trim()
                    ? t('Sin resultados')
                    : favoriteOnly
                      ? t('Sin artistas favoritos')
                      : t('Sin artistas')
                }
              />
            }
          />
        ) : (
          <TabLegendList
            ref={listRef}
            initialScrollOffset={initialScrollOffset}
            key={`${showAll}-${section}-${collectionColumns}-${gridSize ?? 'list'}`}
            topInset={
              headerHeight +
              (gridSize !== undefined && collectionRows.length > 0 ? LIBRARY_LIST_TOP_SPACING : 0)
            }
            fadeEdges
            contentContainerStyle={{
              paddingHorizontal: 22,
            }}
            data={collectionRows}
            keyExtractor={(row) => row[0].id}
            estimatedItemSize={collectionRowSize(0)}
            getFixedItemSize={fontScale <= 1 ? (_, index) => collectionRowSize(index) : undefined}
            experimental_hideItemsUntilMeasured={fontScale > 1}
            recycleItems={gridSize === undefined && fontScale <= 1}
            maintainVisibleContentPosition={false}
            ListEmptyComponent={
              <LibraryEmptyState
                icon={section === 'albums' ? 'albums-outline' : 'list-outline'}
                topOffset={LIBRARY_SONG_ACTION_HEIGHT}
                message={
                  query.trim()
                    ? t('Sin resultados')
                    : section === 'albums'
                      ? favoriteOnly
                        ? t('Sin álbumes favoritos')
                        : t('Sin álbumes')
                      : favoriteOnly
                        ? t('Sin playlists favoritas')
                        : t('Sin playlists')
                }
              />
            }
            renderItem={({ item: row, index }) => (
              <View
                className={gridSize === undefined ? undefined : 'flex-row gap-x-[12px]'}
                style={{
                  height: fontScale <= 1 ? collectionRowSize(index) : undefined,
                  paddingBottom:
                    gridSize !== undefined && index < collectionRows.length - 1 ? 24 : 0,
                }}
              >
                {row.map(renderCollection)}
              </View>
            )}
          />
        )}
        {songLayout === 'wheel' && (wheelRequested || wheelVisible) && (
          <View
            className='absolute inset-x-0 bottom-0'
            style={{
              top: headerHeight,
              opacity: wheelVisible ? 1 : 0,
            }}
            pointerEvents={wheelVisible ? 'auto' : 'none'}
            accessibilityElementsHidden={!wheelVisible}
            importantForAccessibility={wheelVisible ? 'auto' : 'no-hide-descendants'}
          >
            <TabTrackWheel
              tracks={sortedSongs}
              active={wheelVisible}
              topOverlap={headerHeight}
              emptyContent={
                <LibraryEmptyState
                  icon='musical-note-outline'
                  message={songEmptyMessage}
                  topOffset={LIBRARY_SONG_ACTION_HEIGHT}
                />
              }
              downloadId='library'
            />
          </View>
        )}
        <ScrollEdgeBackdrop edge='top' height={headerHeight} trackScroll={false} />
        <View
          className='absolute inset-x-0 z-30'
          pointerEvents='box-none'
          style={{
            top: insets.top,
          }}
          onLayout={(event) => setHeaderContentHeight(event.nativeEvent.layout.height)}
        >
          <View
            className='flex-row items-center gap-[12px] px-[22px] pt-[16px] pb-[14px]'
            pointerEvents='box-none'
          >
            <Text
              className='font-inter-extrabold text-3xl tracking-[-0.8px] text-primary flex-1'
              accessibilityRole='header'
              pointerEvents='none'
            >
              {t('biblioteca')}
            </Text>
            {controls.action === 'search' && (
              <Pressable
                accessibilityRole='button'
                accessibilityLabel={
                  searching ? t('Cerrar búsqueda en biblioteca') : t('Buscar en biblioteca')
                }
                className='w-[40px] h-[40px] rounded-full items-center justify-center'
                style={GlossyStyles.translucentButton}
                onPress={toggleSearch}
              >
                <Ionicons
                  name={searching ? 'close' : 'search-outline'}
                  size={22}
                  color={Colors.primary}
                />
              </Pressable>
            )}
            {controls.action === 'createPlaylist' && (
              <Pressable
                accessibilityRole='button'
                accessibilityLabel={t('Crear o importar playlist')}
                className='w-[40px] h-[40px] rounded-full items-center justify-center'
                style={GlossyStyles.translucentButton}
                onPress={() => setMenu('create')}
              >
                <Ionicons name='add' size={26} color={Colors.primary} />
              </Pressable>
            )}
            {hasOptions && (
              <Pressable
                accessibilityRole='button'
                accessibilityLabel={t('Opciones de biblioteca')}
                className='w-[40px] h-[40px] rounded-full items-center justify-center'
                style={GlossyStyles.translucentButton}
                onPress={() => setMenu('options')}
              >
                <Ionicons name='ellipsis-horizontal' size={23} color={Colors.primary} />
              </Pressable>
            )}
          </View>
          {searching && controls.action === 'search' && (
            <View
              className='mx-[22px] mb-[10px] flex-row items-center gap-[10px] rounded-full px-[14px] py-[8px]'
              style={GlossyStyles.button}
            >
              <Ionicons name='search-outline' size={22} color={Colors.muted} />
              <TextInput
                autoFocus
                autoCorrect={false}
                accessibilityLabel={t('Buscar en biblioteca')}
                placeholder={t('Buscar en biblioteca')}
                placeholderTextColor={Colors.muted}
                value={query}
                onChangeText={setQuery}
                onSubmitEditing={Keyboard.dismiss}
                returnKeyType='search'
                className='flex-1 min-h-[30px] font-inter-regular text-[15px] text-primary'
              />
            </View>
          )}
          <ScrollView
            ref={filterRail}
            horizontal
            showsHorizontalScrollIndicator={false}
            className='grow-0'
            contentContainerClassName='px-[22px] gap-[8px] pt-[2px] pb-[10px]'
          >
            <Pressable
              accessibilityRole='button'
              accessibilityLabel={t('Filtrar favoritos')}
              accessibilityState={{
                selected: favoriteOnly,
              }}
              className='rounded-full px-[14px] py-[9px] flex-row items-center gap-[6px]'
              style={favoriteOnly ? accent.styles.selectedFilter : FilterStyles.button}
              onPress={toggleFavorites}
            >
              <Ionicons
                name={favoriteOnly ? 'heart' : 'heart-outline'}
                size={17}
                color={favoriteOnly ? '#fff' : Colors.primary}
              />
              <Text
                className={
                  favoriteOnly
                    ? 'font-inter-semibold text-[14px] text-white'
                    : 'font-inter-medium text-[14px] text-primary'
                }
              >
                {t('Favoritos')}
              </Text>
            </Pressable>
            {(showAll
              ? [
                  {
                    key: 'all' as const,
                    title: 'Todo' as const,
                  },
                  ...SECTIONS,
                ]
              : SECTIONS
            ).map((item) => {
              const selected = section === item.key
              return (
                <Pressable
                  key={item.key}
                  onLayout={({ nativeEvent: { layout } }) => {
                    const x = Math.max(0, layout.x - 130)
                    positions.current.set(item.key, x)
                    if (selected)
                      filterRail.current?.scrollTo({
                        x,
                        animated: false,
                      })
                  }}
                  className='rounded-full px-[15px] py-[9px] items-center justify-center'
                  style={selected ? accent.styles.selectedFilter : FilterStyles.button}
                  accessibilityRole='button'
                  accessibilityState={{
                    selected,
                  }}
                  onPress={() => selectSection(item.key)}
                >
                  <Text
                    className={
                      selected
                        ? 'font-inter-semibold text-[14px] text-white'
                        : 'font-inter-medium text-[14px] text-primary'
                    }
                  >
                    {t(item.title)}
                  </Text>
                </Pressable>
              )
            })}
          </ScrollView>
        </View>
      </View>
      <OptionsMenu
        visible={menu === 'options'}
        onClose={closeOptions}
        anchor={{
          top: insets.top + 64,
          right: 22,
          width: 220,
        }}
      >
        {controls.layout === 'songs' ? (
          <SongLayoutOptions
            layout={section === 'downloads' ? downloadLayout : songLayout}
            onSelect={(layout) => {
              if (section === 'downloads') setDownloadLayout(layout)
              else setSongLayout(layout)
              closeOptions()
            }}
          />
        ) : layoutSection ? (
          LAYOUTS.map((layout) => (
            <MenuAction
              key={layout.key}
              icon={layout.icon}
              label={t(layout.title)}
              selected={layouts[layoutSection] === layout.key}
              onPress={() => selectLayout(layoutSection, layout.key)}
            />
          ))
        ) : controls.options && !sortSection ? (
          <Text className='font-inter-medium text-[13px] text-muted px-[12px] py-[12px]'>
            {t('Sin opciones disponibles')}
          </Text>
        ) : null}
        {sortSection && (
          <>
            {controls.layout && <MenuDivider />}
            <SortOptions
              section={sortSection}
              preference={librarySorts[sortSection]}
              onSelect={(criterion) => setLibrarySort(sortSection, criterion)}
            />
          </>
        )}
      </OptionsMenu>

      <OptionsMenu visible={menu === 'create'} onClose={closeOptions}>
        <MenuAction
          icon='add-circle-outline'
          label={t('Nueva playlist')}
          onPress={() => {
            closeOptions()
            openPlaylistCreation({
              onCreated: (id) =>
                router.push({
                  pathname: '/collection',
                  params: {
                    kind: 'playlist',
                    id,
                  },
                }),
            })
          }}
        />
        <MenuDivider />
        <MenuAction
          icon='link-outline'
          label={t('Importar desde servicios')}
          onPress={() => {
            closeOptions()
            router.push('/playlist-import')
          }}
        />
      </OptionsMenu>
    </SafeAreaView>
  )
  return (
    <LocalBackGesture
      onBack={
        menu ? undefined : searching ? toggleSearch : favoriteOnly ? toggleFavorites : undefined
      }
    >
      {content}
    </LocalBackGesture>
  )
}
