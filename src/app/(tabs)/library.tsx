import { Ionicons } from '@expo/vector-icons'
import { useEffect, useMemo, useState } from 'react'
import { Pressable, ScrollView, Text, useWindowDimensions, View } from 'react-native'
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context'
import { Colors } from '@/components/colors'
import { SongListActions } from '@/components/Elements/CollectionHero/CollectionActions'
import { DownloadUnavailable } from '@/components/Elements/OptionsMenu/CollectionMenuActions'
import { MenuAction, MenuDivider, OptionsMenu } from '@/components/Elements/OptionsMenu/OptionsMenu'
import { SortOptions } from '@/components/Elements/OptionsMenu/SortOptions'
import { AlbumRow, CollectionRow } from '@/components/Elements/TabDock/AlbumRow'
import { TabScrollView } from '@/components/Elements/TabDock/DockContext'
import { MusicList } from '@/components/Elements/TabDock/MusicList'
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
} from '@/lib/musicData'
import { getMusicRepository } from '@/lib/musicDb/database'
import { sortMusic, sortSongs } from '@/lib/musicSorting'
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

type Section = (typeof SECTIONS)[number]['key']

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
  const layouts = useViewPreferences((state) => state.libraryLayouts)
  const setLayout = useViewPreferences((state) => state.setLibraryLayout)
  const songLayout = useViewPreferences((state) => state.librarySongLayout)
  const setSongLayout = useViewPreferences((state) => state.setLibrarySongLayout)
  const [wheelRequested, setWheelRequested] = useState(false)
  const wheelVisible = section === 'songs' && songLayout === 'wheel'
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
  const [menu, setMenu] = useState<'options' | 'download' | null>(null)
  const librarySorts = useViewPreferences((state) => state.librarySorts)
  const setLibrarySort = useViewPreferences((state) => state.setLibrarySort)
  const sortSection = section === 'downloads' ? null : section
  function closeOptions() {
    setMenu(null)
  }
  const playlists = usePlaylistStore((state) => state.playlists)
  const addedAtById = useAlbumLibrary((state) => state.addedAtById)
  const artistMembership = useArtistLibrary((state) => state.addedAtById)
  const artistFavorites = useArtistLibrary((state) => state.favoriteIds)
  const trackMembership = useTrackLibrary((state) => state.membershipById)
  const sortedPlaylists = useMemo(
    () =>
      sortMusic(
        playlists.filter((playlist) => !playlist.removedFromLibrary),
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
    ],
  )
  const sortedAlbums = useMemo(
    () =>
      sortMusic(
        Object.keys(addedAtById).flatMap((id) => {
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
    ],
  )
  const sortedArtists = useMemo(
    () =>
      sortMusic(
        [
          ...new Set([
            ...Object.keys(artistMembership),
            ...artistFavorites,
          ]),
        ].flatMap((id) => {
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
    ],
  )
  const sortedSongs = useMemo(() => {
    const albumTracks = Object.keys(addedAtById).flatMap(getAlbumTracks)
    const savedAlbumTracks = new Set(albumTracks.map((track) => track.id))
    const tracks = getMusicRepository().readCatalogItems('song').map(catalogTrack)
    return sortSongs(
      tracks.filter((track) => trackMembership[track.id] ?? savedAlbumTracks.has(track.id)),
      librarySorts.songs,
    )
  }, [
    librarySorts.songs,
    addedAtById,
    trackMembership,
  ])
  const shuffleActive = usePlayerStore(
    (state) =>
      section === 'songs' &&
      songLayout === 'list' &&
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
  const layoutSection = section === 'playlists' || section === 'albums' ? section : null
  const isGrid = layoutSection !== null && layouts[layoutSection] === 'grid'
  const availableWidth = width - insets.left - insets.right - 44
  const columns = Math.max(2, Math.floor((availableWidth + 12) / 170))
  const gridSize = isGrid ? Math.floor((availableWidth - (columns - 1) * 12) / columns) : undefined
  function selectLayout(target: LayoutSection, layout: LibraryLayout) {
    setLayout(target, layout)
    closeOptions()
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
        <Pressable
          accessibilityRole='button'
          accessibilityLabel='Opciones de biblioteca'
          className='w-[40px] h-[40px] rounded-full items-center justify-center'
          style={GlossyStyles.translucentButton}
          onPress={() => setMenu('options')}
        >
          <Ionicons name='ellipsis-horizontal' size={23} color={Colors.primary} />
        </Pressable>
      </View>
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        className='grow-0'
        contentContainerClassName='px-[22px] gap-[8px] pt-[2px] pb-[10px]'
      >
        {SECTIONS.map((item) => {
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
              onPress={() => setSection(item.key)}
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
          songLayout === 'list' && (
            <MusicList
              items={sortedSongs}
              header={
                <SongListActions
                  disabled={sortedSongs.length === 0}
                  shuffleActive={shuffleActive}
                  onShuffle={toggleSongShuffle}
                  onDownload={() => setMenu('download')}
                  onPlay={() => usePlayerStore.getState().playQueue(sortedSongs)}
                />
              }
            />
          )
        ) : section === 'artists' ? (
          <MusicList key='artists' items={sortedArtists} emptyMessage='Sin artistas' />
        ) : (
          <TabScrollView
            key={`${section}-${isGrid}`}
            fadeEdges
            contentContainerClassName='px-[22px]'
          >
            {section === 'playlists' && (
              <View className={isGrid ? 'flex-row flex-wrap gap-x-[12px] gap-y-[24px]' : undefined}>
                {sortedPlaylists.map((playlist) => {
                  const tracks = getPlaylistTracks(playlist)
                  return (
                    <CollectionRow
                      key={playlist.id}
                      collection={{
                        kind: 'playlist',
                        id: playlist.id,
                      }}
                      title={playlist.title}
                      subtitle={`${tracks.length} ${tracks.length === 1 ? 'canción' : 'canciones'}`}
                      playlistArtworks={tracks.slice(0, 3).map((track) => track.artwork)}
                      gridSize={gridSize}
                    />
                  )
                })}
              </View>
            )}
            {section === 'albums' && (
              <View className={isGrid ? 'flex-row flex-wrap gap-x-[12px] gap-y-[24px]' : undefined}>
                {sortedAlbums.map((album) => (
                  <AlbumRow key={album.id} album={album} gridSize={gridSize} />
                ))}
              </View>
            )}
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
        {section === 'songs' ? (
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
        ) : !sortSection ? (
          <Text className='font-inter-medium text-[13px] text-muted px-[12px] py-[12px]'>
            Sin opciones disponibles
          </Text>
        ) : null}
        {sortSection && (
          <>
            {(layoutSection || section === 'songs') && <MenuDivider />}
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
    </SafeAreaView>
  )
}
