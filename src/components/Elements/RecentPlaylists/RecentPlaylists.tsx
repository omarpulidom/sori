import { Ionicons } from '@expo/vector-icons'
import { router } from 'expo-router'
import { useRef, useState } from 'react'
import { Platform, Pressable, ScrollView, Text, useWindowDimensions, View } from 'react-native'
import { Colors } from '@/components/colors'
import { Artwork } from '@/components/Elements/Artwork/Artwork'
import { useCollectionArtwork } from '@/components/Elements/CollectionTransition/CollectionTransition'
import { HomeSectionEmptyState } from '@/components/Elements/HomeSectionEmptyState'
import { HomeSectionHeading } from '@/components/Elements/HomeSectionHeading'
import { AddToPlaylistOptions } from '@/components/Elements/OptionsMenu/CollectionMenuActions'
import { MenuAction, OptionsMenu } from '@/components/Elements/OptionsMenu/OptionsMenu'
import { PlaylistOptions } from '@/components/Elements/OptionsMenu/PlaylistOptions'
import { usePlaylistCreation } from '@/components/Elements/PlaylistCreation/PlaylistCreationSheet'
import { homeArtworkRailHeight } from '@/lib/homeSections'
import { useTranslation } from '@/lib/i18n'
import { getPlaylistTracks } from '@/lib/musicData'
import { sortSongs } from '@/lib/musicSorting'
import { playlistArtwork } from '@/lib/playlistArtwork'
import { usePlayerStore } from '@/store/player'
import { usePlaylistStore } from '@/store/playlists'
import { useViewPreferences } from '@/store/viewPreferences'
import { PlaylistCover, playlistCoverRadius } from './PlaylistCover'

const RECENT_PLAYLIST_LIMIT = 3

export function RecentPlaylists() {
  const t = useTranslation()

  const { artworkRef, openCollection, isArtworkHidden } = useCollectionArtwork()
  const { width, height, fontScale } = useWindowDimensions()
  const cardWidth = Math.round(Math.min(Math.max(width * 0.36, 140), 166))
  const railHeight = homeArtworkRailHeight(cardWidth, fontScale)
  const playlists = usePlaylistStore((state) => state.playlists)
  const markPlayed = usePlaylistStore((state) => state.markPlayed)
  const playQueue = usePlayerStore((state) => state.playQueue)
  const openPlaylistCreation = usePlaylistCreation()
  const [menu, setMenu] = useState<{
    id: string
    panel: 'options' | 'destination'
  }>()
  const afterDismiss = useRef<(() => void) | undefined>(undefined)
  const menuPlaylist = playlists.find(
    (playlist) => playlist.id === menu?.id && !playlist.removedFromLibrary,
  )
  const sortKey = menuPlaylist ? `playlist:${menuPlaylist.id}` : ''
  const sortPreference = useViewPreferences((state) => state.collectionSorts[sortKey])
  const setCollectionSort = useViewPreferences((state) => state.setCollectionSort)
  const menuTracks = menuPlaylist ? sortSongs(getPlaylistTracks(menuPlaylist), sortPreference) : []
  const recent = [
    ...playlists,
  ]
    .filter((playlist) => !playlist.removedFromLibrary)
    .sort((a, b) => b.lastPlayedAt - a.lastPlayedAt)
    .slice(0, RECENT_PLAYLIST_LIMIT)

  function closeMenu() {
    setMenu(undefined)
  }

  function closeThen(action: () => void) {
    closeMenu()
    if (Platform.OS === 'ios') afterDismiss.current = action
    else action()
  }

  function openPlaylistView(id: string, view: 'add' | 'edit') {
    closeThen(() =>
      router.push({
        pathname: '/collection',
        params: {
          kind: 'playlist',
          id,
          view,
        },
      }),
    )
  }

  const rail = (
    <View className='gap-[12px]'>
      <HomeSectionHeading
        title={t('Playlists')}
        onPress={() =>
          router.navigate({
            pathname: '/(tabs)/library',
            params: {
              section: 'playlists',
            },
          })
        }
      />
      <ScrollView
        horizontal
        nestedScrollEnabled
        showsHorizontalScrollIndicator={false}
        className='grow-0'
        contentContainerClassName='px-[16px] gap-[10px] pb-[4px]'
        contentContainerStyle={{
          minHeight: railHeight,
        }}
      >
        {recent.map((playlist) => {
          const tracks = getPlaylistTracks(playlist)
          const artworks = tracks.slice(0, 3).map((track) => track.artwork)
          const customArtwork = playlistArtwork(playlist.artworkUri)
          const source = customArtwork ?? artworks[0]
          const radius = customArtwork ? 14 : playlistCoverRadius(cardWidth)
          const collection = {
            kind: 'playlist' as const,
            id: playlist.id,
          }

          return (
            <View
              key={playlist.id}
              className='gap-[4px]'
              style={{
                width: cardWidth,
                flexShrink: 0,
              }}
            >
              <Pressable
                accessibilityRole='button'
                accessibilityLabel={t('Abrir playlist {title}', {
                  title: playlist.title,
                })}
                onPress={() => openCollection(collection, source, radius)}
              >
                {customArtwork ? (
                  <Artwork
                    source={customArtwork}
                    size={cardWidth}
                    ref={artworkRef(collection)}
                    style={{
                      width: cardWidth,
                      height: cardWidth,
                      borderRadius: radius,
                      opacity: isArtworkHidden(collection) ? 0 : 1,
                    }}
                  />
                ) : (
                  <PlaylistCover
                    artworks={artworks}
                    size={cardWidth}
                    frontRef={artworkRef(collection)}
                    hideFront={isArtworkHidden(collection)}
                  />
                )}
              </Pressable>
              <View className='flex-row items-center gap-[8px]'>
                <View className='flex-1 min-w-0 gap-[2px]'>
                  <Pressable
                    onPress={() => openCollection(collection, source, radius)}
                    accessibilityRole='button'
                  >
                    <Text
                      className='font-inter-bold text-[13px] tracking-[-0.3px] text-primary'
                      numberOfLines={1}
                    >
                      {playlist.title}
                    </Text>
                  </Pressable>
                  <Text className='font-inter-regular text-[11px] text-muted' numberOfLines={1}>
                    {tracks.length} {tracks.length === 1 ? t('canción') : t('canciones')}
                  </Text>
                </View>
                <Pressable
                  accessibilityRole='button'
                  accessibilityLabel={t('Opciones de {title}', {
                    title: playlist.title,
                  })}
                  hitSlop={10}
                  className='w-[24px] h-[24px] items-center justify-center rounded-full'
                  onPress={() =>
                    setMenu({
                      id: playlist.id,
                      panel: 'options',
                    })
                  }
                >
                  <Ionicons name='ellipsis-horizontal' size={20} color={Colors.trackAction} />
                </Pressable>
              </View>
            </View>
          )
        })}
      </ScrollView>
    </View>
  )

  return (
    <>
      {recent.length > 0 ? (
        rail
      ) : (
        <HomeSectionEmptyState
          title={t('Playlists')}
          icon='list-outline'
          message={t('Sin playlists')}
          railHeight={railHeight}
        />
      )}
      <OptionsMenu
        visible={!!menuPlaylist}
        onClose={closeMenu}
        onDismiss={() => {
          const action = afterDismiss.current
          afterDismiss.current = undefined
          action?.()
        }}
      >
        {menuPlaylist && (
          <>
            <Text
              className='px-[12px] pt-[10px] pb-[8px] font-inter-semibold text-[15px] text-primary'
              accessibilityRole='header'
              numberOfLines={1}
            >
              {menuPlaylist.title}
            </Text>
            {menu?.panel === 'destination' ? (
              <AddToPlaylistOptions
                tracks={menuTracks}
                sourcePlaylistId={menuPlaylist.id}
                onBack={() =>
                  setMenu({
                    id: menuPlaylist.id,
                    panel: 'options',
                  })
                }
                onClose={closeMenu}
                onCreatePlaylist={(tracks) =>
                  closeThen(() =>
                    openPlaylistCreation({
                      tracks,
                    }),
                  )
                }
              />
            ) : (
              <ScrollView
                style={{
                  maxHeight: height * 0.65,
                }}
                contentContainerClassName='gap-[4px]'
              >
                <MenuAction
                  icon='play'
                  label={t('Reproducir playlist')}
                  disabled={!menuTracks.length}
                  onPress={() => {
                    playQueue(menuTracks)
                    markPlayed(menuPlaylist.id)
                    closeMenu()
                  }}
                />
                <PlaylistOptions
                  playlist={menuPlaylist}
                  tracks={menuTracks}
                  sortPreference={sortPreference}
                  onSelectSort={(criterion) => setCollectionSort(sortKey, criterion)}
                  onChoosePlaylist={() =>
                    setMenu({
                      id: menuPlaylist.id,
                      panel: 'destination',
                    })
                  }
                  onEdit={() => openPlaylistView(menuPlaylist.id, 'edit')}
                  onAddMusic={() => openPlaylistView(menuPlaylist.id, 'add')}
                  onClose={closeMenu}
                />
              </ScrollView>
            )}
          </>
        )}
      </OptionsMenu>
    </>
  )
}
