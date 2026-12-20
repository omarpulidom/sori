import { Ionicons } from '@expo/vector-icons'
import { router } from 'expo-router'
import { useEffect, useMemo, useState } from 'react'
import {
  Keyboard,
  Pressable,
  ScrollView,
  Text,
  TextInput,
  useWindowDimensions,
  View,
} from 'react-native'
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context'
import { Colors } from '@/components/colors'
import { CatalogStatus } from '@/components/Elements/Catalog/CatalogStatus'
import { SongListActions } from '@/components/Elements/CollectionHero/CollectionActions'
import { DownloadUnavailable } from '@/components/Elements/OptionsMenu/CollectionMenuActions'
import { MenuAction, MenuDivider, OptionsMenu } from '@/components/Elements/OptionsMenu/OptionsMenu'
import { PlaylistEditor } from '@/components/Elements/OptionsMenu/PlaylistEditor'
import { SortOptions } from '@/components/Elements/OptionsMenu/SortOptions'
import { AlbumRow, CollectionRow } from '@/components/Elements/TabDock/AlbumRow'
import { TabScrollView } from '@/components/Elements/TabDock/DockContext'
import { type MusicItem, MusicList } from '@/components/Elements/TabDock/MusicList'
import { TabTrackWheel } from '@/components/Elements/TabDock/TabTrackWheel'
import { SongLayoutOptions } from '@/components/Elements/TrackWheel/SongLayoutOptions'
import { GlossyStyles } from '@/components/glossyStyles'
import {
  catalogAlbum,
  catalogTrack,
  getAlbumTracks,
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
import { useTrackLibrary } from '@/store/trackLibrary'
import { type LayoutSection, type LibraryLayout, useViewPreferences } from '@/store/viewPreferences'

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
    options: true,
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
  const [section, setSection] = useState<Section>('playlists')
  const [searching, setSearching] = useState(false)
  const [query, setQuery] = useState('')
  const [favoriteOnly, setFavoriteOnly] = useState(false)
  const showAll = searching || favoriteOnly
  const layouts = useViewPreferences((state) => state.libraryLayouts)
  const setLayout = useViewPreferences((state) => state.setLibraryLayout)
  const songLayout = useViewPreferences((state) => state.librarySongLayout)
  const setSongLayout = useViewPreferences((state) => state.setLibrarySongLayout)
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
  const [menu, setMenu] = useState<'options' | 'download' | 'createPlaylist' | null>(null)
  const librarySorts = useViewPreferences((state) => state.librarySorts)
  const setLibrarySort = useViewPreferences((state) => state.setLibrarySort)
  const controls = SECTION_CONTROLS[section]
  const sortSection = controls.sort
  const hasOptions = !!(controls.options || controls.layout || sortSection)
  function closeOptions() {
    setMenu(null)
  }
  const playlists = usePlaylistStore((state) => state.playlists)
  const createPlaylist = usePlaylistStore((state) => state.createPlaylist)
  const addedAtById = useAlbumLibrary((state) => state.addedAtById)
  const favoriteAlbums = useAlbumLibrary((state) => state.favoriteIds)
  const artistMembership = useArtistLibrary((state) => state.addedAtById)
  const artistFavorites = useArtistLibrary((state) => state.favoriteIds)
  const trackMembership = useTrackLibrary((state) => state.membershipById)
  const trackFavorites = useTrackLibrary((state) => state.favoriteIds)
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
  const allAlbums = useMemo(
    () =>
      sortMusic(
        (favoriteOnly ? favoriteAlbums : Object.keys(addedAtById)).flatMap((id) => {
          const item = readAlbumItem(id)
          return item
            ? [
                catalogAlbum(item),
              ]
            : []
        }),
        librarySorts.albums,
        (album, _, criterion) => {
          switch (criterion) {
            case 'title':
              return album.title
            case 'artist':
              return album.artist
            case 'year':
              return album.year
            case 'addedAt':
              return addedAtById[album.id]
            default:
              return undefined
          }
        },
      ),
    [
      librarySorts.albums,
      addedAtById,
      favoriteAlbums,
      favoriteOnly,
    ],
  )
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
  const allSongs = useMemo(() => {
    const tracks = new Map<string, ReturnType<typeof catalogTrack>>()
    if (!favoriteOnly) {
      for (const id of Object.keys(addedAtById)) {
        for (const track of getAlbumTracks(id)) {
          if (trackMembership[track.id] !== false) tracks.set(track.id, track)
        }
      }
    }
    const ids = favoriteOnly
      ? trackFavorites
      : Object.keys(trackMembership).filter((id) => trackMembership[id])
    for (const id of ids) {
      if (tracks.has(id)) continue
      const item = readTrackItem(id)
      if (item) tracks.set(id, catalogTrack(item))
    }
    return sortSongs(
      [
        ...tracks.values(),
      ],
      librarySorts.songs,
    )
  }, [
    librarySorts.songs,
    addedAtById,
    trackMembership,
    trackFavorites,
    favoriteOnly,
  ])
  const sortedPlaylists = useMemo(
    () =>
      allPlaylists.filter((playlist) =>
        matchesLibrarySearch(query, playlist.title, playlist.description),
      ),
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
                artist: `${tracks.length} ${tracks.length === 1 ? 'canción' : 'canciones'}`,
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
    ],
  )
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
  const { width } = useWindowDimensions()
  const insets = useSafeAreaInsets()
  const layoutSection = controls.layout === 'songs' ? undefined : controls.layout
  const isGrid = layoutSection !== undefined && layouts[layoutSection] === 'grid'
  const availableWidth = width - insets.left - insets.right - 44
  const columns = Math.max(2, Math.floor((availableWidth + 12) / 170))
  const gridSize = isGrid ? Math.floor((availableWidth - (columns - 1) * 12) / columns) : undefined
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

  return (
    <SafeAreaView
      edges={[
        'top',
        'left',
        'right',
      ]}
      className='flex-1 bg-background'
    >
      <View className='flex-row items-center gap-[12px] px-[22px] pt-[16px] pb-[14px]'>
        <Text
          className='font-inter-extrabold text-3xl tracking-[-0.8px] text-primary flex-1'
          accessibilityRole='header'
        >
          biblioteca
        </Text>
        {controls.action === 'search' && (
          <Pressable
            accessibilityRole='button'
            accessibilityLabel={
              searching ? 'Cerrar búsqueda en biblioteca' : 'Buscar en biblioteca'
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
            accessibilityLabel='Nueva playlist'
            className='w-[40px] h-[40px] rounded-full items-center justify-center'
            style={GlossyStyles.translucentButton}
            onPress={() => setMenu('createPlaylist')}
          >
            <Ionicons name='add' size={26} color={Colors.primary} />
          </Pressable>
        )}
        {hasOptions && (
          <Pressable
            accessibilityRole='button'
            accessibilityLabel='Opciones de biblioteca'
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
            accessibilityLabel='Buscar en biblioteca'
            placeholder='Buscar en biblioteca'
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
          accessibilityLabel='Filtrar favoritos'
          accessibilityState={{
            selected: favoriteOnly,
          }}
          className='rounded-full px-[14px] py-[9px] flex-row items-center gap-[6px]'
          style={favoriteOnly ? GlossyStyles.darkButton : GlossyStyles.button}
          onPress={toggleFavorites}
        >
          <Ionicons
            name={favoriteOnly ? 'heart' : 'heart-outline'}
            size={17}
            color={favoriteOnly ? Colors.onPrimary : Colors.primary}
          />
          <Text
            className={
              favoriteOnly
                ? 'font-inter-semibold text-[14px] text-onPrimary'
                : 'font-inter-medium text-[14px] text-primary'
            }
          >
            Favoritos
          </Text>
        </Pressable>
        {(showAll
          ? [
              {
                key: 'all' as const,
                title: 'Todo',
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
              style={selected ? GlossyStyles.darkButton : GlossyStyles.button}
              accessibilityRole='button'
              accessibilityState={{
                selected,
              }}
              onPress={() => selectSection(item.key)}
            >
              <Text
                className={
                  selected
                    ? 'font-inter-semibold text-[14px] text-onPrimary'
                    : 'font-inter-medium text-[14px] text-primary'
                }
              >
                {item.title}
              </Text>
            </Pressable>
          )
        })}
      </ScrollView>
      <View className='flex-1 relative'>
        {section === 'songs' ? (
          showSongList && (
            <MusicList
              items={sortedSongs}
              emptyMessage={
                query.trim()
                  ? 'Sin resultados'
                  : favoriteOnly
                    ? 'Sin canciones favoritas'
                    : 'Sin canciones'
              }
              header={
                <SongListActions
                  disabled={!sortedSongs.some((track) => !track.catalogItem)}
                  shuffleActive={shuffleActive}
                  onShuffle={toggleSongShuffle}
                  onDownload={() => setMenu('download')}
                  onPlay={() => usePlayerStore.getState().playQueue(sortedSongs)}
                />
              }
            />
          )
        ) : section === 'all' ? (
          <MusicList
            key='all'
            items={allItems}
            emptyMessage={
              query.trim()
                ? 'Sin resultados'
                : favoriteOnly
                  ? 'Sin favoritos'
                  : 'Sin elementos guardados'
            }
          />
        ) : section === 'artists' ? (
          <MusicList
            key='artists'
            items={sortedArtists}
            emptyMessage={
              query.trim()
                ? 'Sin resultados'
                : favoriteOnly
                  ? 'Sin artistas favoritos'
                  : 'Sin artistas'
            }
          />
        ) : (
          <TabScrollView
            key={`${section}-${isGrid}`}
            fadeEdges
            contentContainerClassName='px-[22px]'
          >
            {section === 'playlists' && (
              <>
                <View
                  className={isGrid ? 'flex-row flex-wrap gap-x-[12px] gap-y-[24px]' : undefined}
                >
                  {sortedPlaylists.map((playlist) => {
                    const tracks = getPlaylistTracks(playlist)
                    const artwork = playlistArtwork(playlist.artworkUri)
                    return (
                      <CollectionRow
                        key={playlist.id}
                        collection={{
                          kind: 'playlist',
                          id: playlist.id,
                        }}
                        title={playlist.title}
                        subtitle={`${tracks.length} ${tracks.length === 1 ? 'canción' : 'canciones'}`}
                        artwork={artwork}
                        playlistArtworks={
                          artwork ? undefined : tracks.slice(0, 3).map((track) => track.artwork)
                        }
                        gridSize={gridSize}
                      />
                    )
                  })}
                </View>
                {!sortedPlaylists.length && (
                  <CatalogStatus
                    message={
                      query.trim()
                        ? 'Sin resultados'
                        : favoriteOnly
                          ? 'Sin playlists favoritas'
                          : 'Sin playlists'
                    }
                  />
                )}
              </>
            )}
            {section === 'albums' &&
              (sortedAlbums.length ? (
                <View
                  className={isGrid ? 'flex-row flex-wrap gap-x-[12px] gap-y-[24px]' : undefined}
                >
                  {sortedAlbums.map((album) => (
                    <AlbumRow key={album.id} album={album} gridSize={gridSize} />
                  ))}
                </View>
              ) : (
                <CatalogStatus
                  message={
                    query.trim()
                      ? 'Sin resultados'
                      : favoriteOnly
                        ? 'Sin álbumes favoritos'
                        : 'Sin álbumes'
                  }
                />
              ))}
            {section === 'downloads' && (
              <View className='items-center gap-[12px] pt-[60px] px-[20px]'>
                <View
                  className='w-[70px] h-[70px] rounded-full items-center justify-center'
                  style={GlossyStyles.surface}
                >
                  <Ionicons name='arrow-down' size={34} color={Colors.muted} />
                </View>
                <Text className='font-inter-semibold text-[18px] text-primary'>Sin descargas</Text>
                <Text className='font-inter-regular text-[13px] text-muted text-center'>
                  Las canciones descargadas aparecerán aquí.
                </Text>
              </View>
            )}
          </TabScrollView>
        )}
        {songLayout === 'wheel' && (wheelRequested || wheelVisible) && (
          <View
            className='absolute inset-0'
            style={{
              opacity: wheelVisible ? 1 : 0,
            }}
            pointerEvents={wheelVisible ? 'auto' : 'none'}
            accessibilityElementsHidden={!wheelVisible}
            importantForAccessibility={wheelVisible ? 'auto' : 'no-hide-descendants'}
          >
            <TabTrackWheel
              tracks={sortedSongs}
              active={wheelVisible}
              onDownload={() => setMenu('download')}
            />
          </View>
        )}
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
            layout={songLayout}
            onSelect={(layout) => {
              setSongLayout(layout)
              closeOptions()
            }}
          />
        ) : layoutSection ? (
          LAYOUTS.map((layout) => (
            <MenuAction
              key={layout.key}
              icon={layout.icon}
              label={layout.title}
              selected={layouts[layoutSection] === layout.key}
              onPress={() => selectLayout(layoutSection, layout.key)}
            />
          ))
        ) : controls.options && !sortSection ? (
          <Text className='font-inter-medium text-[13px] text-muted px-[12px] py-[12px]'>
            Sin opciones disponibles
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
      <OptionsMenu visible={menu === 'download'} onClose={closeOptions}>
        <DownloadUnavailable onClose={closeOptions} />
      </OptionsMenu>
      <OptionsMenu visible={menu === 'createPlaylist'} onClose={closeOptions}>
        {menu === 'createPlaylist' && (
          <PlaylistEditor
            onSave={(details) => {
              const id = createPlaylist(details)
              closeOptions()
              router.push({
                pathname: '/collection',
                params: {
                  kind: 'playlist',
                  id,
                },
              })
            }}
          />
        )}
      </OptionsMenu>
    </SafeAreaView>
  )
}
