import { Ionicons } from '@expo/vector-icons'
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router'
import { useCallback, useEffect, useMemo, useState } from 'react'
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
import { DownloadList, PendingDownloadList } from '@/components/Elements/Downloads/DownloadControls'
import { MenuAction, MenuDivider, OptionsMenu } from '@/components/Elements/OptionsMenu/OptionsMenu'
import { SortOptions } from '@/components/Elements/OptionsMenu/SortOptions'
import { usePlaylistCreation } from '@/components/Elements/PlaylistCreation/PlaylistCreationSheet'
import {
  MUSIC_LIST_HEADER_CONTENT_HEIGHT,
  MUSIC_LIST_HEADER_FADE_HEIGHT,
  ScrollEdgeBackdrop,
} from '@/components/Elements/ScrollEdgeBackdrop'
import { AlbumRow, CollectionRow } from '@/components/Elements/TabDock/AlbumRow'
import { TabLegendList } from '@/components/Elements/TabDock/DockContext'
import { LibraryEmptyState } from '@/components/Elements/TabDock/LibraryEmptyState'
import { type MusicItem, MusicList } from '@/components/Elements/TabDock/MusicList'
import { TabTrackWheel } from '@/components/Elements/TabDock/TabTrackWheel'
import { SongLayoutOptions } from '@/components/Elements/TrackWheel/SongLayoutOptions'
import { FilterStyles, GlossyStyles, useAppAccent } from '@/components/glossyStyles'
import { useTranslation } from '@/lib/i18n'
import {
  catalogAlbum,
  getLibraryTracks,
  getPlaylistTracks,
  readAlbumItem,
  readArtistItem,
  readTrackItem,
} from '@/lib/musicData'
import { type SortSection, sortMusic, sortSongs } from '@/lib/musicSorting'
import { playlistArtwork } from '@/lib/playlistArtwork'
import { useAlbumLibrary } from '@/store/albumLibrary'
import { useArtistLibrary } from '@/store/artistLibrary'
import { usePlayerStore } from '@/store/player'
import { usePlaylistStore } from '@/store/playlists'
import { useTrackDownloads } from '@/store/trackDownloads'
import { useCatalogVersion, useLibraryAlbums, useTrackLibrary } from '@/store/trackLibrary'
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
  const t = useTranslation()
  const accent = useAppAccent()

  const [headerContentHeight, setHeaderContentHeight] = useState(MUSIC_LIST_HEADER_CONTENT_HEIGHT)
  const { section: requestedSection } = useLocalSearchParams<{
    section?: string
  }>()
  const [section, setSection] = useState<Section>('playlists')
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
      setSection(requestedSection)
      router.setParams({
        section: '',
      })
    }, [
      requestedSection,
    ]),
  )
  const showAll = searching || favoriteOnly
  const layouts = useViewPreferences((state) => state.libraryLayouts)
  const setLayout = useViewPreferences((state) => state.setLibraryLayout)
  const songLayout = useViewPreferences((state) => state.librarySongLayout)
  const setSongLayout = useViewPreferences((state) => state.setLibrarySongLayout)
  const downloadLayout = useViewPreferences((state) => state.downloadLayout)
  const setDownloadLayout = useViewPreferences((state) => state.setDownloadLayout)
  const [wheelRequested, setWheelRequested] = useState(false)
  const showSongList = songLayout === 'list' || searching
  const wheelVisible = section === 'songs' && !showSongList
  // Prepare the wheel during idle time even when another library section is open.
  useEffect(() => {
    if (songLayout !== 'wheel' || wheelRequested) return
    if (wheelVisible) {
      setWheelRequested(true)
      return
    }
    const idle = requestIdleCallback(() => setWheelRequested(true), {
      timeout: 250,
    })
    return () => cancelIdleCallback(idle)
  }, [
    songLayout,
    wheelRequested,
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
  const playlists = usePlaylistStore((state) => state.playlists)
  const openPlaylistCreation = usePlaylistCreation()
  const addedAtById = useAlbumLibrary((state) => state.addedAtById)
  const favoriteAlbums = useAlbumLibrary((state) => state.favoriteIds)
  const artistMembership = useArtistLibrary((state) => state.addedAtById)
  const artistFavorites = useArtistLibrary((state) => state.favoriteIds)
  const trackMembership = useTrackLibrary((state) => state.membershipById)
  const trackAddedAt = useTrackLibrary((state) => state.addedAtById)
  const trackFavorites = useTrackLibrary((state) => state.favoriteIds)
  const downloadedTrackIds = useTrackDownloads((state) => state.trackIds)
  const downloadRecords = useTrackDownloads((state) => state.records)
  const requestDownloads = useTrackDownloads((state) => state.request)
  const pendingDownloads = useMemo(
    () =>
      downloadRecords.filter((record) => {
        const item = readTrackItem(record.trackId)
        return record.status !== 'ready' && matchesLibrarySearch(query, item?.title, item?.subtitle)
      }),
    [
      downloadRecords,
      query,
    ],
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
  const libraryAlbums = useLibraryAlbums(downloadedTrackIds)
  const allAlbums = useMemo(() => {
    const dates = new Map(
      libraryAlbums.map((album) => [
        album.id,
        album.addedAt,
      ]),
    )
    const albums = favoriteOnly
      ? favoriteAlbums.flatMap((id) => {
          const saved = libraryAlbums.find((album) => album.equivalentAlbumIds.includes(id))
          if (saved)
            return [
              saved,
            ]
          const item = readAlbumItem(id)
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
  const allArtists = useMemo(
    () =>
      sortMusic(
        (favoriteOnly
          ? artistFavorites
          : [
              ...new Set([
                ...Object.keys(artistMembership),
                ...artistFavorites,
              ]),
            ]
        ).flatMap((id) => {
          const item = readArtistItem(id)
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
      ),
    [
      librarySorts.artists,
      artistMembership,
      artistFavorites,
      favoriteOnly,
    ],
  )
  const catalogVersion = useCatalogVersion()
  // biome-ignore lint/correctness/useExhaustiveDependencies: Catalog updates can change recording equivalence without changing saved IDs.
  const allSongs = useMemo(
    () =>
      sortSongs(
        getLibraryTracks(
          addedAtById,
          {
            membershipById: trackMembership,
            addedAtById: trackAddedAt,
            favoriteIds: trackFavorites,
          },
          favoriteOnly,
          playlists,
          downloadedTrackIds,
        ),
        librarySorts.songs,
        false,
      ),
    [
      librarySorts.songs,
      catalogVersion,
      addedAtById,
      trackMembership,
      trackAddedAt,
      trackFavorites,
      favoriteOnly,
      playlists,
      downloadedTrackIds,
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
              const tracks = getPlaylistTracks(playlist)
              return {
                id: playlist.id,
                title: playlist.title,
                artist: `${tracks.length} ${tracks.length === 1 ? t('canción') : t('canciones')}`,
                artwork:
                  playlistArtwork(playlist.artworkUri) ??
                  tracks[0]?.artwork ??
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
  const downloadShuffleActive = usePlayerStore(
    (state) =>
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

    const tracks = getPlaylistTracks(item)
    const artwork = playlistArtwork(item.artworkUri)
    return (
      <CollectionRow
        key={item.id}
        collection={{
          kind: 'playlist',
          id: item.id,
        }}
        title={item.title}
        subtitle={`${tracks.length} ${tracks.length === 1 ? t('canción') : t('canciones')}`}
        artwork={artwork}
        playlistArtworks={artwork ? undefined : tracks.slice(0, 3).map((track) => track.artwork)}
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
    setSection(nextSection)
  }

  function toggleSearch() {
    if (searching) {
      Keyboard.dismiss()
      setQuery('')
      setSearching(false)
      if (section === 'all' && !favoriteOnly) setSection('playlists')
    } else {
      setSearching(true)
      setSection('all')
    }
  }

  function toggleFavorites() {
    if (favoriteOnly) {
      setFavoriteOnly(false)
      if (section === 'all' && !searching) setSection('playlists')
    } else {
      setFavoriteOnly(true)
      setSection('all')
    }
  }

  const songEmptyMessage = query.trim()
    ? t('Sin resultados')
    : favoriteOnly
      ? t('Sin canciones favoritas')
      : t('Sin canciones')

  return (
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
                  onDownload={() => requestDownloads(sortedSongs, 'songs:library')}
                  onPlay={() => usePlayerStore.getState().playQueue(sortedSongs)}
                />
              }
            />
          )
        ) : section === 'downloads' && downloadLayout === 'wheel' && readyDownloads.length ? (
          <View
            className='flex-1'
            style={{
              paddingTop: headerHeight,
            }}
          >
            <PendingDownloadList records={pendingDownloads} />
            <TabTrackWheel tracks={readyDownloads} active topOverlap={headerHeight} />
          </View>
        ) : section === 'downloads' ? (
          <DownloadList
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
            topInset={headerHeight}
            key='all'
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
            topInset={headerHeight}
            key='artists'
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
            key={`${section}-${collectionColumns}-${gridSize ?? 'list'}`}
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
              onDownload={() => requestDownloads(sortedSongs, 'songs:library')}
            />
          </View>
        )}
        <ScrollEdgeBackdrop edge='top' height={headerHeight + MUSIC_LIST_HEADER_FADE_HEIGHT} />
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
          label={t('Importar desde Spotify')}
          onPress={() => {
            closeOptions()
            router.push({
              pathname: '/playlist-import',
              params: {
                source: 'spotify',
              },
            })
          }}
        />
        <MenuAction
          icon='logo-youtube'
          label={t('Importar desde YouTube Music')}
          onPress={() => {
            closeOptions()
            router.push({
              pathname: '/playlist-import',
              params: {
                source: 'youtube',
              },
            })
          }}
        />
        <MenuAction
          icon='document-outline'
          label={t('Importar archivo')}
          onPress={() => {
            closeOptions()
            router.push({
              pathname: '/playlist-import',
              params: {
                source: 'file',
              },
            })
          }}
        />
        <MenuAction
          icon='time-outline'
          label={t('Importaciones pendientes')}
          onPress={() => {
            closeOptions()
            router.push('/playlist-import')
          }}
        />
      </OptionsMenu>
    </SafeAreaView>
  )
}
