import { Ionicons } from '@expo/vector-icons'
import { useState } from 'react'
import { Image, Modal, Pressable, ScrollView, Text, useWindowDimensions, View } from 'react-native'
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context'
import { catalogAlbums, musicArtists } from '@/assets/mock/homeMusic'
import { getAlbumTracks, getPlaylistTracks } from '@/assets/mock/playerTracks'
import { Colors } from '@/components/colors'
import { AlbumRow, CollectionRow } from '@/components/Elements/TabDock/AlbumRow'
import { TabFlatList, TabScrollView } from '@/components/Elements/TabDock/DockContext'
import { GlossyStyles } from '@/components/glossyStyles'
import { usePlayerStore } from '@/store/player'
import { usePlaylistStore } from '@/store/playlists'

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
type LayoutSection = 'playlists' | 'albums'
type LibraryLayout = 'grid' | 'list'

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

const libraryTracks = catalogAlbums.flatMap((album) => getAlbumTracks(album.id))

function LibrarySongs() {
  const currentTrack = usePlayerStore((state) => state.queue[state.trackIndex])
  const isPlaying = usePlayerStore((state) => state.isPlaying)
  const togglePlaying = usePlayerStore((state) => state.togglePlaying)
  const playQueue = usePlayerStore((state) => state.playQueue)

  return (
    <TabFlatList
      fadeTop
      data={libraryTracks}
      keyExtractor={(track) => track.id}
      contentContainerStyle={{
        paddingHorizontal: 22,
      }}
      renderItem={({ item, index }) => {
        const playing = currentTrack.id === item.id && isPlaying
        return (
          <Pressable
            className='flex-row items-center gap-[12px] py-[10px] border-b-hairline border-border'
            accessibilityRole='button'
            accessibilityLabel={`${playing ? 'Pausar' : 'Reproducir'} ${item.title}, ${item.artist}`}
            onPress={() =>
              currentTrack.id === item.id ? togglePlaying() : playQueue(libraryTracks, index)
            }
          >
            <Image source={item.artwork} className='w-[52px] h-[52px] rounded-[5px]' />
            <View className='flex-1 min-w-0 gap-[4px]'>
              <Text className='font-inter-semibold text-[15px] text-primary' numberOfLines={1}>
                {item.title}
              </Text>
              <Text className='font-inter-regular text-[12px] text-muted' numberOfLines={1}>
                {item.artist}
              </Text>
            </View>
            <View
              className='w-[34px] h-[34px] rounded-full items-center justify-center'
              style={GlossyStyles.button}
            >
              <Ionicons name={playing ? 'pause' : 'play'} size={17} color={Colors.primary} />
            </View>
          </Pressable>
        )
      }}
    />
  )
}

export default function LibraryScreen() {
  const [section, setSection] = useState<Section>('playlists')
  const [layouts, setLayouts] = useState<Record<LayoutSection, LibraryLayout>>({
    playlists: 'list',
    albums: 'list',
  })
  const [optionsVisible, setOptionsVisible] = useState(false)
  const playlists = usePlaylistStore((state) => state.playlists)
  const { width } = useWindowDimensions()
  const insets = useSafeAreaInsets()
  const layoutSection = section === 'playlists' || section === 'albums' ? section : null
  const isGrid = layoutSection !== null && layouts[layoutSection] === 'grid'
  const availableWidth = width - insets.left - insets.right - 44
  const columns = Math.max(2, Math.floor((availableWidth + 12) / 170))
  const gridSize = isGrid ? Math.floor((availableWidth - (columns - 1) * 12) / columns) : undefined
  function selectLayout(target: LayoutSection, layout: LibraryLayout) {
    setLayouts((current) => ({
      ...current,
      [target]: layout,
    }))
    setOptionsVisible(false)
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
          style={GlossyStyles.button}
          onPress={() => setOptionsVisible(true)}
        >
          <Ionicons name='ellipsis-horizontal' size={23} color={Colors.primary} />
        </Pressable>
      </View>
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        className='grow-0'
        contentContainerClassName='px-[22px] gap-[8px] pt-[2px] pb-[14px]'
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
      {section === 'songs' ? (
        <LibrarySongs />
      ) : (
        <TabScrollView
          key={`${section}-${isGrid}`}
          fadeTop
          contentContainerClassName='px-[22px] pt-[4px]'
        >
          {section === 'playlists' && (
            <View className={isGrid ? 'flex-row flex-wrap gap-[12px]' : undefined}>
              {playlists.map((playlist) => {
                const tracks = getPlaylistTracks(playlist.trackAlbumIds)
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
          {section === 'artists' &&
            musicArtists.map((artist) => (
              <CollectionRow
                key={artist.id}
                collection={{
                  kind: 'artist',
                  id: artist.id,
                }}
                title={artist.name}
                subtitle={`${artist.albumIds.length} lanzamientos`}
                artwork={artist.artwork}
              />
            ))}
          {section === 'albums' && (
            <View className={isGrid ? 'flex-row flex-wrap gap-[12px]' : undefined}>
              {catalogAlbums.map((album) => (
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
      <Modal
        visible={optionsVisible}
        transparent
        animationType='fade'
        statusBarTranslucent
        onRequestClose={() => setOptionsVisible(false)}
      >
        <View className='flex-1'>
          <Pressable
            className='absolute inset-0 bg-primary/[0.08]'
            accessibilityRole='button'
            accessibilityLabel='Cerrar opciones'
            onPress={() => setOptionsVisible(false)}
          />
          <View
            className='absolute w-[220px] rounded-[18px] p-[6px] gap-[4px]'
            style={[
              GlossyStyles.surface,
              {
                top: insets.top + 64,
                right: 22,
              },
            ]}
            accessibilityViewIsModal
          >
            {layoutSection ? (
              LAYOUTS.map((layout) => (
                <Pressable
                  key={layout.key}
                  className='flex-row items-center gap-[10px] px-[12px] py-[12px] rounded-[12px]'
                  accessibilityRole='button'
                  accessibilityState={{
                    selected: layouts[layoutSection] === layout.key,
                  }}
                  onPress={() => selectLayout(layoutSection, layout.key)}
                >
                  <Ionicons name={layout.icon} size={21} color={Colors.primary} />
                  <Text className='flex-1 font-inter-medium text-[14px] text-primary'>
                    {layout.title}
                  </Text>
                  {layouts[layoutSection] === layout.key && (
                    <Ionicons name='checkmark' size={19} color={Colors.primary} />
                  )}
                </Pressable>
              ))
            ) : (
              <Text className='font-inter-medium text-[13px] text-muted px-[12px] py-[12px]'>
                Sin opciones disponibles
              </Text>
            )}
          </View>
        </View>
      </Modal>
    </SafeAreaView>
  )
}
