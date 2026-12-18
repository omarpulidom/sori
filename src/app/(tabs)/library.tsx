import { Ionicons } from '@expo/vector-icons'
import { useState } from 'react'
import { Modal, Pressable, ScrollView, Text, useWindowDimensions, View } from 'react-native'
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context'
import { catalogAlbums, musicArtists } from '@/assets/mock/homeMusic'
import { catalogTracks, getPlaylistTracks } from '@/assets/mock/playerTracks'
import { Colors } from '@/components/colors'
import { AlbumRow, CollectionRow } from '@/components/Elements/TabDock/AlbumRow'
import { TabScrollView } from '@/components/Elements/TabDock/DockContext'
import { MusicList } from '@/components/Elements/TabDock/MusicList'
import { TabTrackWheel } from '@/components/Elements/TabDock/TabTrackWheel'
import { SongLayoutOptions } from '@/components/Elements/TrackWheel/SongLayoutOptions'
import { GlossyStyles } from '@/components/glossyStyles'
import { usePlaylistStore } from '@/store/playlists'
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
    setLayout(target, layout)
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
      {section === 'songs' ? (
        songLayout === 'wheel' ? (
          <TabTrackWheel tracks={catalogTracks} />
        ) : (
          <MusicList items={catalogTracks} />
        )
      ) : (
        <TabScrollView key={`${section}-${isGrid}`} fadeEdges contentContainerClassName='px-[22px]'>
          {section === 'playlists' && (
            <View className={isGrid ? 'flex-row flex-wrap gap-x-[12px] gap-y-[24px]' : undefined}>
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
            <View className={isGrid ? 'flex-row flex-wrap gap-x-[12px] gap-y-[24px]' : undefined}>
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
            {section === 'songs' ? (
              <SongLayoutOptions
                layout={songLayout}
                onSelect={(layout) => {
                  setSongLayout(layout)
                  setOptionsVisible(false)
                }}
              />
            ) : layoutSection ? (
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
