import { Ionicons } from '@expo/vector-icons'
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router'
import { useCallback, useMemo, useState } from 'react'
import { Pressable, ScrollView, Text, useWindowDimensions, View } from 'react-native'
import Animated, {
  useAnimatedReaction,
  useAnimatedStyle,
  useDerivedValue,
  useSharedValue,
} from 'react-native-reanimated'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { scheduleOnRN } from 'react-native-worklets'
import { catalogAlbums, musicArtists } from '@/assets/mock/homeMusic'
import { getAlbumTracks, getPlaylistTracks } from '@/assets/mock/playerTracks'
import { Colors } from '@/components/colors'
import { ArtistReleases } from '@/components/Elements/ArtistReleases/ArtistReleases'
import {
  COLLECTION_ACTION_SIZE,
  CollectionActions,
  SongActions,
  SongListActions,
} from '@/components/Elements/CollectionHero/CollectionActions'
import {
  CollectionHero,
  CollectionHeroTitle,
  CollectionHeroToolbar,
  useCollectionHeroMotion,
} from '@/components/Elements/CollectionHero/CollectionHero'
import { CollectionCover } from '@/components/Elements/CollectionTransition/CollectionCover'
import { AlbumOptions } from '@/components/Elements/OptionsMenu/AlbumOptions'
import {
  AddToPlaylistOptions,
  DownloadUnavailable,
} from '@/components/Elements/OptionsMenu/CollectionMenuActions'
import { MenuDivider, OptionsMenu } from '@/components/Elements/OptionsMenu/OptionsMenu'
import {
  EditPlaylistOptions,
  PlaylistOptions,
} from '@/components/Elements/OptionsMenu/PlaylistOptions'
import { SortOptions } from '@/components/Elements/OptionsMenu/SortOptions'
import type { TrackMenuSource } from '@/components/Elements/OptionsMenu/TrackOptionsMenu'
import { PLAYER_HEIGHT } from '@/components/Elements/TabDock/DockContext'
import { MiniPlayer } from '@/components/Elements/TabDock/MiniPlayer'
import { MusicList } from '@/components/Elements/TabDock/MusicList'
import { CollectionSummary } from '@/components/Elements/TrackWheel/CollectionSummary'
import { CurveArtworkBackdrop } from '@/components/Elements/TrackWheel/CurveArtworkBackdrop'
import { SongLayoutOptions } from '@/components/Elements/TrackWheel/SongLayoutOptions'
import { TrackWheel } from '@/components/Elements/TrackWheel/TrackWheel'
import { GlossyStyles } from '@/components/glossyStyles'
import { sortSongs } from '@/lib/musicSorting'
import { useAlbumLibrary } from '@/store/albumLibrary'
import { useArtistLibrary } from '@/store/artistLibrary'
import { usePlayerStore } from '@/store/player'
import { usePlaylistStore } from '@/store/playlists'
import { type CollectionLayout, useViewPreferences } from '@/store/viewPreferences'

const ACTION_GAP = 12
const CURVE_HEADER_TITLE_INSET = 64
const CURVE_HEADER_TRAILING_INSET = 24
const CURVE_HEADER_TITLE_TOP = 12
const CURVE_HEADER_TEXT_SLOT_HEIGHT = 56
const CURVE_METADATA_GAP = 5

type CollectionParams = {
  kind: string
  id: string
  view?: string
}

export default function CollectionScreen() {
  const params = useLocalSearchParams<CollectionParams>()
  return <CollectionContent key={`${params.kind}:${params.id}:${params.view ?? ''}`} {...params} />
}

function CollectionContent({ kind, id, view }: CollectionParams) {
  const album = kind === 'album' ? catalogAlbums.find((item) => item.id === id) : undefined
  const artist = kind === 'artist' ? musicArtists.find((item) => item.id === id) : undefined
  const artistSongs = !!artist && view === 'songs'
  const artistDetail = !!artist && !artistSongs
  const playlist = usePlaylistStore((state) =>
    kind === 'playlist' ? state.playlists.find((item) => item.id === id) : undefined,
  )
  const trackMenuSource: TrackMenuSource | undefined = playlist
    ? {
        kind: 'playlist',
        id: playlist.id,
      }
    : album
      ? {
          kind: 'album',
          id: album.id,
        }
      : artistDetail && artist
        ? {
            kind: 'artist',
            id: artist.id,
          }
        : undefined
  const markPlayed = usePlaylistStore((state) => state.markPlayed)
  const queue = usePlayerStore((state) => state.queue)
  const trackIndex = usePlayerStore((state) => state.trackIndex)
  const isPlaying = usePlayerStore((state) => state.isPlaying)
  const togglePlaying = usePlayerStore((state) => state.togglePlaying)
  const playQueue = usePlayerStore((state) => state.playQueue)
  const playQueueTrack = usePlayerStore((state) => state.playQueueTrack)
  const playShuffled = usePlayerStore((state) => state.playShuffled)
  const clearShuffle = usePlayerStore((state) => state.clearShuffle)
  const shuffleOrder = usePlayerStore((state) => state.shuffleOrder)
  const insets = useSafeAreaInsets()
  const { width, height } = useWindowDimensions()
  const safeWidth = width - insets.left - insets.right
  const menuTop = insets.top + 58
  const [menu, setMenu] = useState<
    'options' | 'download' | 'addToPlaylist' | 'editPlaylist' | null
  >(null)
  const albumFavorite = useAlbumLibrary((state) => !!album && state.favoriteIds.includes(album.id))
  const toggleAlbumFavorite = useAlbumLibrary((state) => state.toggleFavorite)
  const artistFavorite = useArtistLibrary(
    (state) => !!artist && state.favoriteIds.includes(artist.id),
  )
  const toggleArtistFavorite = useArtistLibrary((state) => state.toggleFavorite)
  const albumArtist = album && musicArtists.find((item) => item.albumIds.includes(album.id))
  const preferredLayout = useViewPreferences((state) => state.collectionLayout)
  const artistSongLayout = useViewPreferences((state) => state.artistSongLayout)
  const layout = artistDetail ? 'list' : artistSongs ? artistSongLayout : preferredLayout
  const artistId = artist?.id

  useFocusEffect(
    useCallback(() => {
      if (!artistDetail || !artistId || artistSongLayout !== 'wheel') return
      // Prepare the likely next destination without blocking the profile's entry transition.
      let idle = 0
      const timer = setTimeout(() => {
        idle = requestIdleCallback(
          () => {
            router.prefetch({
              pathname: '/collection',
              params: {
                kind: 'artist',
                id: artistId,
                view: 'songs',
              },
            })
          },
          {
            timeout: 250,
          },
        )
      }, 160)
      return () => {
        clearTimeout(timer)
        if (idle) cancelIdleCallback(idle)
      }
    }, [
      artistDetail,
      artistId,
      artistSongLayout,
    ]),
  )
  const setLayout = useViewPreferences((state) => state.setCollectionLayout)
  const setArtistSongLayout = useViewPreferences((state) => state.setArtistSongLayout)
  const [focusRequest, setFocusRequest] = useState<{
    index: number
  }>()
  const [actionsVisible, setActionsVisible] = useState(false)
  const currentTrack = queue[trackIndex]
  const artistTracks = useMemo(
    () => artist?.albumIds.flatMap(getAlbumTracks) ?? [],
    [
      artist,
    ],
  )
  const topTracks = useMemo(
    () =>
      artist?.topTrackIds.flatMap((trackId) => {
        const track = artistTracks.find((item) => item.id === trackId)
        return track
          ? [
              track,
            ]
          : []
      }) ?? [],
    [
      artist,
      artistTracks,
    ],
  )
  const baseTracks = useMemo(
    () =>
      album
        ? getAlbumTracks(album.id)
        : artist
          ? artistSongs
            ? artistTracks
            : topTracks
          : getPlaylistTracks(playlist),
    [
      album,
      artist,
      artistSongs,
      artistTracks,
      topTracks,
      playlist,
    ],
  )
  const playlistArtworks = useMemo(
    () => (playlist ? baseTracks.slice(0, 3).map((track) => track.artwork) : undefined),
    [
      baseTracks,
      playlist,
    ],
  )
  const artwork = album?.artwork ?? artist?.artwork ?? playlistArtworks?.[0]
  const showListHero = layout === 'list' && !!(album || artistDetail || playlist)
  const heroMotion = useCollectionHeroMotion({
    active: showListHero,
    compactArtwork: !!playlist && !artwork,
    hasArtwork: !!artwork,
    width: safeWidth,
    height,
    topInset: insets.top,
  })
  const title = album?.title ?? artist?.name ?? playlist?.title ?? 'Colección'
  const sortKey = `${kind}:${id}${artistSongs ? ':songs' : ''}`
  const sortPreference = useViewPreferences((state) => state.collectionSorts[sortKey])
  const setCollectionSort = useViewPreferences((state) => state.setCollectionSort)
  const tracks = useMemo(
    () => (album || artistDetail ? baseTracks : sortSongs(baseTracks, sortPreference)),
    [
      album,
      artistDetail,
      baseTracks,
      sortPreference,
    ],
  )
  const sameQueue =
    tracks.length === queue.length && tracks.every((track, index) => track.id === queue[index].id)
  const shuffleActive = sameQueue && shuffleOrder !== null
  const recentEntry = useMemo(
    () =>
      artist
        ? {
            kind: 'artist' as const,
            id: artist.id,
          }
        : undefined,
    [
      artist,
    ],
  )
  const initialIndex = Math.max(
    0,
    tracks.findIndex((track) => track.id === currentTrack?.id),
  )
  const scrollPosition = useSharedValue(initialIndex)
  const leadingSpace = useSharedValue(-1)
  const headerHeight = useSharedValue(0)
  const titleLayout = useSharedValue({
    width: 0,
    height: 0,
  })
  const yearHeight = useSharedValue(0)
  const [yearVisible, setYearVisible] = useState(false)
  const hasTracks = tracks.length > 0
  const wheelArtwork = layout === 'wheel' && hasTracks ? artwork : undefined
  const useHeroMetadataInCurve = layout === 'wheel' && !!(album || playlist)
  const expandedLayout = useDerivedValue(() => {
    const { width, height } = titleLayout.value
    const ready =
      layout === 'wheel' &&
      width > 0 &&
      height > 0 &&
      headerHeight.value > 0 &&
      leadingSpace.value >= 0
    const expandedScale =
      !useHeroMetadataInCurve && width > 0 ? Math.min(1.2, (width + 80) / width) : 1
    const expandedHeight = height * expandedScale
    const blockHeight = expandedHeight + ACTION_GAP + COLLECTION_ACTION_SIZE
    const canExpand = ready && hasTracks && leadingSpace.value >= blockHeight + 16
    const atStart = 1 - Math.min(1, Math.max(0, scrollPosition.value))
    const expansion = canExpand ? atStart : 0
    const actionsExpansion =
      ready && hasTracks && leadingSpace.value >= COLLECTION_ACTION_SIZE + 8 ? atStart : 0
    const expandedTop = headerHeight.value + Math.max(0, (leadingSpace.value - blockHeight) / 2)
    const compactHeight = Math.max(1, height - yearHeight.value)
    const compactScale =
      useHeroMetadataInCurve && width > 0 && height > 0 && headerHeight.value > 0
        ? Math.min(
            1,
            (headerHeight.value - CURVE_HEADER_TITLE_TOP * 2) / compactHeight,
            (width - (CURVE_HEADER_TITLE_INSET - CURVE_HEADER_TRAILING_INSET)) / width,
          )
        : 1

    return {
      ready,
      expansion,
      canExpand,
      actionsExpansion,
      expandedTop,
      scale: compactScale + (expandedScale - compactScale) * expansion,
      height,
    }
  })

  const titleStyle = useAnimatedStyle(() => {
    const { ready, expansion, expandedTop, scale } = expandedLayout.value
    return {
      opacity: layout === 'wheel' && hasTracks && scrollPosition.value === 0 && !ready ? 0 : 1,
      transformOrigin: 'left top',
      transform: [
        {
          translateX: (CURVE_HEADER_TRAILING_INSET - CURVE_HEADER_TITLE_INSET) * expansion,
        },
        {
          translateY: (expandedTop - CURVE_HEADER_TITLE_TOP) * expansion,
        },
        {
          scale,
        },
      ],
    }
  })

  const yearStyle = useAnimatedStyle(() => ({
    opacity: expandedLayout.value.expansion,
  }))
  useAnimatedReaction(
    () => expandedLayout.value.expansion > 0,
    (visible, previous) => {
      if (visible !== previous) scheduleOnRN(setYearVisible, visible)
    },
  )

  const actionsStyle = useAnimatedStyle(() => {
    const { expansion, expandedTop, scale, height, canExpand, actionsExpansion } =
      expandedLayout.value
    const titleTop = CURVE_HEADER_TITLE_TOP + (expandedTop - CURVE_HEADER_TITLE_TOP) * expansion
    return {
      transform: [
        {
          translateY: canExpand ? titleTop + height * scale + ACTION_GAP : headerHeight.value + 8,
        },
      ],
      opacity: Math.max(0, (actionsExpansion - 0.2) / 0.8),
    }
  })

  useAnimatedReaction(
    () => expandedLayout.value.actionsExpansion > 0.2,
    (visible, previous) => {
      if (visible !== previous) scheduleOnRN(setActionsVisible, visible)
    },
  )

  const playTrack = useCallback(
    (index: number) => {
      if (sameQueue && trackIndex === index) {
        togglePlaying()
        if (playlist && !isPlaying) markPlayed(playlist.id)
        return
      }
      if (sameQueue) playQueueTrack(index, recentEntry)
      else playQueue(tracks, index, recentEntry)
      if (playlist) markPlayed(playlist.id)
    },
    [
      sameQueue,
      trackIndex,
      togglePlaying,
      playlist,
      isPlaying,
      markPlayed,
      playQueueTrack,
      recentEntry,
      playQueue,
      tracks,
    ],
  )

  function playAll() {
    if (!hasTracks) return
    playQueue(tracks, 0, recentEntry)
    setFocusRequest({
      index: 0,
    })
    if (playlist) markPlayed(playlist.id)
  }

  function toggleShuffle() {
    if (shuffleActive) {
      clearShuffle()
      return
    }
    const index = playShuffled(tracks, recentEntry)
    if (index === undefined) return
    setFocusRequest({
      index,
    })
    if (playlist) markPlayed(playlist.id)
  }

  function selectLayout(nextLayout: CollectionLayout) {
    if (layout !== nextLayout) {
      heroMotion.reset()
      scrollPosition.value = initialIndex
      leadingSpace.value = -1
      setFocusRequest(undefined)
      if (artistSongs) setArtistSongLayout(nextLayout)
      else setLayout(nextLayout)
    }
    setMenu(null)
  }

  function goBack() {
    if (router.canGoBack()) router.back()
    else router.replace('/')
  }

  const playingTrackId = isPlaying && sameQueue ? currentTrack?.id : undefined
  const metadata = (
    <>
      <Text
        accessibilityRole='header'
        className='font-inter-semibold text-[27px] tracking-[-1px] text-primary'
      >
        {title}
      </Text>
      <Text className='font-inter-regular text-[13px] text-muted'>
        {album?.artist ?? (artist ? 'Canciones' : playlist ? 'Playlist' : '')}
      </Text>
    </>
  )
  const collectionSubtitle = album ? (
    albumArtist ? (
      <Pressable
        accessibilityRole='link'
        accessibilityLabel={`Ir al artista ${album.artist}`}
        className='flex-row items-center gap-[4px]'
        onPress={() =>
          router.push({
            pathname: '/collection',
            params: {
              kind: 'artist',
              id: albumArtist.id,
            },
          })
        }
      >
        <Text className='font-inter-semibold text-[16px] text-muted' numberOfLines={1}>
          {album.artist}
        </Text>
        <Ionicons name='chevron-forward' size={16} color={Colors.muted} />
      </Pressable>
    ) : (
      <Text className='font-inter-semibold text-[16px] text-muted' numberOfLines={1}>
        {album.artist}
      </Text>
    )
  ) : playlist ? (
    <Text className='font-inter-regular text-[13px] text-muted'>Playlist</Text>
  ) : null
  const collectionYear = album && (
    <Text className='font-inter-regular text-[13px] text-muted'>{album.year}</Text>
  )
  const songActions = {
    disabled: !hasTracks,
    shuffleActive,
    onShuffle: toggleShuffle,
    onDownload: () => setMenu('download'),
    onPlay: playAll,
  }

  const collectionActions =
    album || playlist ? (
      <CollectionActions
        leading={[
          {
            icon: 'shuffle',
            label: 'Reproducción aleatoria',
            onPress: toggleShuffle,
            selected: shuffleActive,
            disabled: !hasTracks,
            translucent: true,
          },
        ]}
        center={[
          ...(album
            ? [
                {
                  icon: 'heart-outline' as const,
                  selectedIcon: 'heart' as const,
                  label: albumFavorite ? 'Quitar de favoritos' : 'Agregar a favoritos',
                  selected: albumFavorite,
                  onPress: () => toggleAlbumFavorite(album.id),
                },
              ]
            : []),
          {
            icon: 'arrow-down',
            label: album ? 'Descargar álbum' : 'Descargar playlist',
            disabled: !hasTracks,
            onPress: () => setMenu('download'),
          },
        ]}
        trailing={{
          icon: 'play',
          label: album ? 'Reproducir álbum' : 'Reproducir playlist',
          disabled: !hasTracks,
          onPress: playAll,
        }}
      />
    ) : (
      <SongActions {...songActions} />
    )

  const listHeader = showListHero ? (
    <CollectionHero
      title={title}
      artwork={artwork}
      motion={heroMotion}
      cover={
        playlistArtworks ? (
          <View
            className='flex-1 items-center justify-center'
            style={{
              paddingTop: insets.top + 38,
              paddingBottom: 18,
            }}
          >
            <CollectionCover
              collectionKey={`${kind}:${id}`}
              size={Math.min(208, safeWidth * 0.6, heroMotion.coverHeight - insets.top - 56)}
              playlistArtworks={playlistArtworks}
            />
          </View>
        ) : (
          <CollectionCover
            collectionKey={`${kind}:${id}`}
            size={heroMotion.width}
            bannerHeight={heroMotion.coverHeight}
            artwork={artwork}
          />
        )
      }
      sectionHeader={
        artistDetail && artist ? (
          <Pressable
            className='mx-[22px] flex-row justify-between items-center mt-[6px] mb-[8px]'
            accessibilityRole='button'
            accessibilityLabel={`Ver todas las canciones de ${artist.name}`}
            onPress={() =>
              router.push({
                pathname: '/collection',
                params: {
                  kind: 'artist',
                  id: artist.id,
                  view: 'songs',
                },
              })
            }
          >
            <Text className='font-inter-bold text-[20px] tracking-[-0.5px] text-primary'>
              Top canciones
            </Text>
            <Ionicons name='chevron-forward' size={23} color={Colors.primary} />
          </Pressable>
        ) : undefined
      }
    >
      {collectionSubtitle}
      {collectionYear}
      {artist ? (
        <CollectionActions
          className='mt-[7px]'
          center={[
            {
              icon: 'heart-outline',
              selectedIcon: 'heart',
              label: artistFavorite ? 'Quitar de favoritos' : 'Agregar a favoritos',
              selected: artistFavorite,
              onPress: () => toggleArtistFavorite(artist.id),
            },
            {
              icon: 'search-outline',
              label: `Buscar música de ${artist.name}`,
              onPress: () =>
                router.push({
                  pathname: '/(tabs)/search',
                  params: {
                    query: artist.name,
                  },
                }),
            },
          ]}
          trailing={{
            icon: 'play',
            label: 'Reproducir Top canciones',
            disabled: !hasTracks,
            onPress: playAll,
          }}
        />
      ) : (
        <View className='self-stretch mt-[7px]' pointerEvents='box-none'>
          {collectionActions}
        </View>
      )}
    </CollectionHero>
  ) : undefined

  return (
    <View
      className='flex-1 bg-background'
      style={{
        paddingTop: showListHero ? 0 : insets.top,
        paddingRight: insets.right,
        paddingBottom: insets.bottom,
        paddingLeft: insets.left,
      }}
    >
      <View className='flex-1 relative'>
        {wheelArtwork && (
          <CurveArtworkBackdrop artwork={wheelArtwork} width={safeWidth} topInset={insets.top} />
        )}
        {showListHero && (
          <CollectionHeroToolbar
            motion={heroMotion}
            onBack={goBack}
            options={
              artistDetail
                ? undefined
                : {
                    label: album ? 'Opciones del álbum' : 'Opciones de la colección',
                    onPress: () => setMenu('options'),
                  }
            }
          />
        )}
        {!showListHero && (
          <View
            className='flex-row items-center gap-[8px] px-[16px] pt-[12px] pb-[10px] z-30'
            pointerEvents='box-none'
            onLayout={(event) => {
              headerHeight.value = event.nativeEvent.layout.height
            }}
          >
            <Pressable
              className='w-[40px] h-[40px] rounded-full items-center justify-center'
              style={GlossyStyles.translucentButton}
              accessibilityRole='button'
              accessibilityLabel='Volver'
              onPress={goBack}
            >
              <Ionicons name='chevron-back' size={28} color={Colors.primary} />
            </Pressable>
            {useHeroMetadataInCurve && (
              <View
                className='flex-1'
                style={{
                  height: CURVE_HEADER_TEXT_SLOT_HEIGHT,
                }}
              />
            )}
            {layout === 'wheel' || artistSongs ? (
              <Animated.View
                className={
                  useHeroMetadataInCurve ? 'absolute items-start' : 'flex-1 gap-[5px] pt-[2px]'
                }
                pointerEvents={useHeroMetadataInCurve ? 'box-none' : 'none'}
                onLayout={(event) => {
                  const { width, height } = event.nativeEvent.layout
                  titleLayout.value = {
                    width,
                    height,
                  }
                }}
                style={[
                  useHeroMetadataInCurve && {
                    top: CURVE_HEADER_TITLE_TOP,
                    left: CURVE_HEADER_TITLE_INSET,
                    right: CURVE_HEADER_TRAILING_INSET,
                    gap: CURVE_METADATA_GAP,
                  },
                  titleStyle,
                ]}
              >
                {useHeroMetadataInCurve ? (
                  <>
                    <CollectionHeroTitle title={title} compact={heroMotion.compact} align='left' />
                    {collectionSubtitle}
                    {album && (
                      <Animated.View
                        onLayout={(event) => {
                          yearHeight.value = event.nativeEvent.layout.height + CURVE_METADATA_GAP
                        }}
                        style={yearStyle}
                        accessibilityElementsHidden={!yearVisible}
                        importantForAccessibility={yearVisible ? 'auto' : 'no-hide-descendants'}
                      >
                        {collectionYear}
                      </Animated.View>
                    )}
                  </>
                ) : (
                  metadata
                )}
              </Animated.View>
            ) : (
              <View className='flex-1' />
            )}
            {!artistDetail && (
              <Pressable
                className='w-[40px] h-[40px] rounded-full items-center justify-center'
                style={GlossyStyles.translucentButton}
                accessibilityRole='button'
                accessibilityLabel='Opciones de la colección'
                onPress={() => setMenu('options')}
              >
                <Ionicons name='ellipsis-horizontal' size={23} color={Colors.primary} />
              </Pressable>
            )}
          </View>
        )}
        {layout === 'list' ? (
          <View className='flex-1 relative'>
            <MusicList
              items={tracks}
              collection={{
                playingTrackId,
                trackMenuSource,
                onPlay: playTrack,
                fullWidthHeader: showListHero,
                clampScrollStart: showListHero,
                scrollOffset: showListHero ? heroMotion.scrollOffset : undefined,
                header:
                  listHeader ??
                  (artistSongs ? (
                    <SongListActions {...songActions} />
                  ) : (
                    <View className='items-start gap-[18px] pt-[12px] pb-[12px]'>
                      <View className='self-stretch gap-[5px]'>{metadata}</View>
                      {collectionActions}
                    </View>
                  )),
                footer:
                  artistDetail && artist ? (
                    <ArtistReleases artist={artist} />
                  ) : (
                    <View className='pt-[18px] pb-[8px]'>
                      <CollectionSummary tracks={tracks} />
                    </View>
                  ),
              }}
            />
            {!showListHero && (
              <View
                pointerEvents='none'
                className='absolute inset-x-0 top-0 h-[12px]'
                style={{
                  backgroundImage: `linear-gradient(to bottom, ${Colors.background}, ${Colors.background}00)`,
                }}
              />
            )}
            <View
              pointerEvents='none'
              className='absolute inset-x-0 bottom-0 h-[12px]'
              style={{
                backgroundImage: `linear-gradient(to top, ${Colors.background}, ${Colors.background}00)`,
              }}
            />
          </View>
        ) : hasTracks ? (
          <TrackWheel
            key={`${kind}-${id}`}
            collectionKey={`${kind}:${id}`}
            tracks={tracks}
            initialIndex={initialIndex}
            scrollPosition={scrollPosition}
            leadingSpace={leadingSpace}
            topEdgeFade={!wheelArtwork}
            focusRequest={focusRequest}
            playingTrackId={playingTrackId}
            trackMenuSource={trackMenuSource}
            onPlay={playTrack}
          />
        ) : (
          <View className='flex-1 items-center justify-center'>
            <Text className='font-inter-regular text-[15px] text-muted'>Sin canciones</Text>
          </View>
        )}
        {layout === 'wheel' && (
          <Animated.View
            className='absolute z-40'
            style={[
              {
                right: 24,
              },
              {
                top: 0,
                left: 24,
              },
              actionsStyle,
            ]}
            pointerEvents={actionsVisible ? 'box-none' : 'none'}
            accessibilityElementsHidden={!actionsVisible}
            importantForAccessibility={actionsVisible ? 'auto' : 'no-hide-descendants'}
          >
            {collectionActions}
          </Animated.View>
        )}
      </View>
      <View
        className='self-center w-full max-w-[558px] px-[14px] mt-[8px] mb-[8px]'
        style={{
          height: PLAYER_HEIGHT,
        }}
      >
        <MiniPlayer />
      </View>
      <OptionsMenu
        visible={menu !== null}
        onClose={() => setMenu(null)}
        anchor={{
          top: menuTop,
          right: 16,
          width: 246,
        }}
      >
        {menu === 'options' ? (
          <ScrollView
            style={{
              maxHeight: height - menuTop - insets.bottom - 16,
            }}
            contentContainerClassName='gap-[4px]'
          >
            <SongLayoutOptions layout={layout} onSelect={selectLayout} />
            {album ? (
              <AlbumOptions
                albumId={album.id}
                tracks={tracks}
                showFavorite={!showListHero && !actionsVisible}
                onChoosePlaylist={() => setMenu('addToPlaylist')}
                onClose={() => setMenu(null)}
              />
            ) : playlist ? (
              <PlaylistOptions
                playlist={playlist}
                tracks={tracks}
                sortPreference={sortPreference}
                onSelectSort={(criterion) => setCollectionSort(sortKey, criterion)}
                onChoosePlaylist={() => setMenu('addToPlaylist')}
                onEdit={() => setMenu('editPlaylist')}
                onClose={() => setMenu(null)}
              />
            ) : artistSongs ? null : (
              <>
                <MenuDivider />
                <SortOptions
                  section='songs'
                  preference={sortPreference}
                  onSelect={(criterion) => setCollectionSort(sortKey, criterion)}
                />
              </>
            )}
          </ScrollView>
        ) : menu === 'addToPlaylist' ? (
          <AddToPlaylistOptions
            tracks={tracks}
            sourcePlaylistId={playlist?.id}
            onBack={() => setMenu('options')}
            onClose={() => setMenu(null)}
          />
        ) : menu === 'editPlaylist' && playlist ? (
          <EditPlaylistOptions
            key={playlist.id}
            playlist={playlist}
            onBack={() => setMenu('options')}
            onClose={() => setMenu(null)}
          />
        ) : menu === 'download' ? (
          <DownloadUnavailable onClose={() => setMenu(null)} />
        ) : null}
      </OptionsMenu>
    </View>
  )
}
