import { Ionicons } from '@expo/vector-icons'
import MaskedView from '@react-native-masked-view/masked-view'
import { router, useFocusEffect, useIsFocused, useLocalSearchParams } from 'expo-router'
import { StatusBar } from 'expo-status-bar'
import { type ComponentType, type ReactElement, useCallback, useMemo, useState } from 'react'
import {
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
  type ViewProps,
} from 'react-native'
import Animated, {
  Extrapolation,
  interpolate,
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
import { Artwork } from '@/components/Elements/Artwork/Artwork'
import { ArtistReleases } from '@/components/Elements/ArtistReleases/ArtistReleases'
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
import { Pressable as GesturePressable } from '@/components/Elements/Pressable'
import { PLAYER_HEIGHT } from '@/components/Elements/TabDock/DockContext'
import { MiniPlayer } from '@/components/Elements/TabDock/MiniPlayer'
import { MusicList } from '@/components/Elements/TabDock/MusicList'
import { CollectionSummary } from '@/components/Elements/TrackWheel/CollectionSummary'
import { SongLayoutOptions } from '@/components/Elements/TrackWheel/SongLayoutOptions'
import {
  TRACK_ACTION_HEIGHT,
  TRACK_ACTION_WIDTH,
  TrackWheel,
} from '@/components/Elements/TrackWheel/TrackWheel'
import { GlossyStyles } from '@/components/glossyStyles'
import { sortSongs } from '@/lib/musicSorting'
import { useAlbumLibrary } from '@/store/albumLibrary'
import { usePlayerStore } from '@/store/player'
import { usePlaylistStore } from '@/store/playlists'
import { type CollectionLayout, useViewPreferences } from '@/store/viewPreferences'

const ACTION_HEIGHT = 40
const ACTION_GAP = 12
const ArtworkMask = MaskedView as unknown as ComponentType<
  ViewProps & {
    maskElement: ReactElement
  }
>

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
  const focused = useIsFocused()
  const safeWidth = width - insets.left - insets.right
  const coverSize = Math.min(230, width - insets.left - insets.right - 80)
  const menuTop = insets.top + 58
  const [menu, setMenu] = useState<
    'options' | 'download' | 'addToPlaylist' | 'editPlaylist' | null
  >(null)
  const [albumStatusBarOnCover, setAlbumStatusBarOnCover] = useState(true)
  const albumFavorite = useAlbumLibrary((state) => !!album && state.favoriteIds.includes(album.id))
  const toggleAlbumFavorite = useAlbumLibrary((state) => state.toggleFavorite)
  const albumArtist = album && musicArtists.find((item) => item.albumIds.includes(album.id))
  const preferredLayout = useViewPreferences((state) => state.collectionLayout)
  const artistSongLayout = useViewPreferences((state) => state.artistSongLayout)
  const layout = artistDetail ? 'list' : artistSongs ? artistSongLayout : preferredLayout
  const showAlbumListHeader = !!album && layout === 'list'
  const albumToolbarOnArtwork = albumStatusBarOnCover
  const albumToolbarIconColor = albumToolbarOnArtwork ? Colors.onPrimary : Colors.primary
  const compactAlbum = height < 620
  const albumCoverHeight =
    insets.top + Math.min(safeWidth, height * (height < 510 ? 0.23 : compactAlbum ? 0.28 : 0.43))
  const albumScrollOffset = useSharedValue(0)
  const albumToolbarShadeHeight = insets.top + 88
  const albumToolbarShadeProgress = useDerivedValue(() =>
    interpolate(
      albumCoverHeight - albumScrollOffset.value,
      [
        insets.top,
        albumToolbarShadeHeight + albumCoverHeight * 0.2,
      ],
      [
        0,
        1,
      ],
      Extrapolation.CLAMP,
    ),
  )
  const albumArtworkShadeOpacity = useAnimatedStyle(() => ({
    opacity: albumToolbarShadeProgress.value,
  }))
  const albumListShadeOpacity = useAnimatedStyle(() => ({
    opacity: 1 - albumToolbarShadeProgress.value,
  }))
  useAnimatedReaction(
    () => showAlbumListHeader && albumToolbarShadeProgress.value >= 0.5,
    (onArtwork, previous) => {
      if (showAlbumListHeader && onArtwork !== previous)
        scheduleOnRN(setAlbumStatusBarOnCover, onArtwork)
    },
  )
  const albumBlurProgress = useDerivedValue(() =>
    interpolate(
      albumScrollOffset.value,
      [
        albumCoverHeight * 0.15,
        albumCoverHeight * 0.68,
      ],
      [
        0,
        1,
      ],
      Extrapolation.CLAMP,
    ),
  )
  const albumSharpArtworkOpacity = useAnimatedStyle(() => ({
    opacity: interpolate(
      albumBlurProgress.value,
      [
        0,
        0.55,
      ],
      [
        1,
        0,
      ],
      Extrapolation.CLAMP,
    ),
  }))
  const albumSoftArtworkOpacity = useAnimatedStyle(() => ({
    opacity: interpolate(
      albumBlurProgress.value,
      [
        0,
        0.28,
        0.55,
        1,
      ],
      [
        0,
        1,
        1,
        0,
      ],
      Extrapolation.CLAMP,
    ),
  }))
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
  const hasTracks = tracks.length > 0
  const expandedLayout = useDerivedValue(() => {
    const { width, height } = titleLayout.value
    const ready =
      layout === 'wheel' &&
      width > 0 &&
      height > 0 &&
      headerHeight.value > 0 &&
      leadingSpace.value >= 0
    const expandedScale = width > 0 ? Math.min(1.2, (width + 80) / width) : 1
    const expandedHeight = height * expandedScale
    const blockHeight = expandedHeight + ACTION_GAP + ACTION_HEIGHT
    const canExpand = ready && hasTracks && leadingSpace.value >= blockHeight + 16
    const atStart = 1 - Math.min(1, Math.max(0, scrollPosition.value))
    const expansion = canExpand ? atStart : 0
    const actionsExpansion =
      ready && hasTracks && leadingSpace.value >= ACTION_HEIGHT + 8 ? atStart : 0
    const expandedTop = headerHeight.value + Math.max(0, (leadingSpace.value - blockHeight) / 2)

    return {
      ready,
      expansion,
      canExpand,
      actionsExpansion,
      expandedTop,
      expandedScale,
      height,
    }
  })

  const titleStyle = useAnimatedStyle(() => {
    const { ready, expansion, expandedTop, expandedScale } = expandedLayout.value
    return {
      opacity: layout === 'wheel' && hasTracks && scrollPosition.value === 0 && !ready ? 0 : 1,
      transformOrigin: 'left top',
      transform: [
        {
          translateX: -40 * expansion,
        },
        {
          translateY: (expandedTop - 12) * expansion,
        },
        {
          scale: 1 + (expandedScale - 1) * expansion,
        },
      ],
    }
  })

  const actionsStyle = useAnimatedStyle(() => {
    const { expansion, expandedTop, expandedScale, height, canExpand, actionsExpansion } =
      expandedLayout.value
    const scale = 1 + (expandedScale - 1) * expansion
    const titleTop = 12 + (expandedTop - 12) * expansion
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
      if (album) {
        albumScrollOffset.value = 0
        setAlbumStatusBarOnCover(true)
      }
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
  const artwork = album?.artwork ?? artist?.artwork
  const metadata = (
    <>
      <Text
        accessibilityRole='header'
        className='font-inter-semibold text-[27px] tracking-[-1px] text-primary'
      >
        {album?.title ?? artist?.name ?? playlist?.title ?? 'Colección'}
      </Text>
      <Text className='font-inter-regular text-[13px] text-muted'>
        {album?.artist ?? (artist ? 'Canciones' : playlist ? 'Playlist' : '')}
      </Text>
    </>
  )
  const actions = (
    <View
      pointerEvents='box-none'
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        alignSelf: 'stretch',
      }}
    >
      <View className='flex-row items-center gap-[10px]' pointerEvents='box-none'>
        <GesturePressable
          className='rounded-full items-center justify-center disabled:opacity-40'
          style={[
            shuffleActive ? GlossyStyles.translucentDarkButton : GlossyStyles.translucentButton,
            {
              width: ACTION_HEIGHT,
              height: ACTION_HEIGHT,
            },
          ]}
          disabled={!hasTracks}
          accessibilityRole='button'
          accessibilityLabel='Reproducción aleatoria'
          accessibilityState={{
            selected: shuffleActive,
          }}
          onPress={toggleShuffle}
        >
          <Ionicons
            name='shuffle'
            size={22}
            color={shuffleActive ? Colors.onPrimary : Colors.primary}
          />
        </GesturePressable>
        <GesturePressable
          className='rounded-full items-center justify-center disabled:opacity-40'
          style={[
            GlossyStyles.translucentButton,
            {
              width: ACTION_HEIGHT,
              height: ACTION_HEIGHT,
            },
          ]}
          disabled={!hasTracks}
          accessibilityRole='button'
          accessibilityLabel='Descargar colección'
          onPress={() => setMenu('download')}
        >
          <Ionicons name='arrow-down' size={21} color={Colors.primary} />
        </GesturePressable>
      </View>
      <GesturePressable
        className='rounded-full items-center justify-center disabled:opacity-40'
        style={[
          GlossyStyles.darkButton,
          {
            width: TRACK_ACTION_WIDTH,
            height: TRACK_ACTION_HEIGHT,
            flexShrink: 0,
          },
        ]}
        disabled={!hasTracks}
        accessibilityRole='button'
        accessibilityLabel='Reproducir colección'
        onPress={playAll}
      >
        <Ionicons name='play' size={24} color={Colors.onPrimary} />
      </GesturePressable>
    </View>
  )

  const albumHeader =
    showAlbumListHeader && album ? (
      <View className='bg-background'>
        <View
          className='overflow-hidden'
          style={{
            height: albumCoverHeight,
          }}
        >
          <View pointerEvents='none' style={StyleSheet.absoluteFill}>
            <Artwork
              source={album.artwork}
              size={safeWidth}
              blurRadius={48}
              style={StyleSheet.absoluteFill}
            />
          </View>
          <Animated.View
            pointerEvents='none'
            style={[
              StyleSheet.absoluteFill,
              albumSoftArtworkOpacity,
            ]}
          >
            <Artwork
              source={album.artwork}
              size={safeWidth}
              blurRadius={16}
              style={StyleSheet.absoluteFill}
            />
          </Animated.View>
          <Animated.View
            pointerEvents='none'
            style={[
              StyleSheet.absoluteFill,
              albumSharpArtworkOpacity,
            ]}
          >
            <ArtworkMask
              style={StyleSheet.absoluteFill}
              maskElement={<View style={styles.albumArtworkMask} />}
            >
              <CollectionCover
                collectionKey={`album:${album.id}`}
                size={safeWidth}
                bannerHeight={albumCoverHeight}
                artwork={album.artwork}
              />
            </ArtworkMask>
          </Animated.View>
          <View pointerEvents='none' style={styles.albumArtworkFade} />
        </View>
        <View
          className='self-center w-full max-w-[480px] items-center gap-[5px] px-[20px] pb-[14px]'
          style={{
            marginTop: compactAlbum ? -12 : -20,
          }}
        >
          <Text
            accessibilityRole='header'
            className='text-center font-inter-bold text-primary tracking-[-1px]'
            style={{
              fontSize: compactAlbum ? 26 : 34,
            }}
            numberOfLines={compactAlbum ? 1 : 2}
          >
            {album.title}
          </Text>
          {albumArtist ? (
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
          )}
          <Text className='font-inter-regular text-[13px] text-muted'>{album.year}</Text>
          <View className='self-stretch flex-row items-center justify-between gap-[8px] mt-[7px]'>
            <Pressable
              className='rounded-full disabled:opacity-40'
              style={[
                styles.albumIcon,
                shuffleActive ? GlossyStyles.translucentDarkButton : GlossyStyles.translucentButton,
              ]}
              accessibilityRole='button'
              accessibilityLabel='Reproducción aleatoria'
              accessibilityState={{
                selected: shuffleActive,
              }}
              disabled={!hasTracks}
              onPress={toggleShuffle}
            >
              <Ionicons
                name='shuffle'
                size={22}
                color={shuffleActive ? Colors.onPrimary : Colors.primary}
              />
            </Pressable>
            <View className='flex-row h-[44px] w-[116px] rounded-full' style={GlossyStyles.button}>
              <Pressable
                className='flex-1 items-center justify-center'
                accessibilityRole='button'
                accessibilityLabel={albumFavorite ? 'Quitar de favoritos' : 'Agregar a favoritos'}
                accessibilityState={{
                  selected: albumFavorite,
                }}
                onPress={() => toggleAlbumFavorite(album.id)}
              >
                <Ionicons
                  name={albumFavorite ? 'heart' : 'heart-outline'}
                  size={22}
                  color={Colors.primary}
                />
              </Pressable>
              <Pressable
                className='flex-1 items-center justify-center'
                accessibilityRole='button'
                accessibilityLabel='Descargar álbum'
                disabled={!hasTracks}
                onPress={() => setMenu('download')}
              >
                <Ionicons
                  name='arrow-down'
                  size={22}
                  color={hasTracks ? Colors.primary : Colors.muted}
                />
              </Pressable>
            </View>
            <Pressable
              className='rounded-full disabled:opacity-40'
              style={[
                styles.albumIcon,
                GlossyStyles.button,
              ]}
              accessibilityRole='button'
              accessibilityLabel='Reproducir álbum'
              disabled={!hasTracks}
              onPress={playAll}
            >
              <Ionicons name='play' size={23} color={Colors.primary} />
            </Pressable>
          </View>
        </View>
      </View>
    ) : undefined

  return (
    <View
      className='flex-1 bg-background'
      style={{
        paddingTop: showAlbumListHeader ? 0 : insets.top,
        paddingRight: insets.right,
        paddingBottom: insets.bottom,
        paddingLeft: insets.left,
      }}
    >
      {showAlbumListHeader && focused && (
        <StatusBar style={albumToolbarOnArtwork ? 'light' : 'dark'} />
      )}
      <View className='flex-1 relative'>
        {showAlbumListHeader && (
          <View
            pointerEvents='none'
            style={[
              styles.albumToolbarShade,
              {
                height: albumToolbarShadeHeight,
              },
            ]}
          >
            <Animated.View
              style={[
                StyleSheet.absoluteFill,
                styles.albumToolbarListShade,
                albumListShadeOpacity,
              ]}
            />
            <Animated.View
              style={[
                StyleSheet.absoluteFill,
                styles.albumToolbarArtworkShade,
                albumArtworkShadeOpacity,
              ]}
            />
          </View>
        )}
        {showAlbumListHeader && (
          <View
            className='flex-row items-center justify-between px-[16px] py-[8px]'
            style={[
              styles.albumToolbar,
              {
                top: insets.top,
              },
            ]}
            pointerEvents='box-none'
          >
            <Pressable
              className='rounded-full'
              style={[
                styles.albumIcon,
                GlossyStyles.translucentButton,
              ]}
              accessibilityRole='button'
              accessibilityLabel='Volver'
              onPress={goBack}
            >
              <Ionicons name='chevron-back' size={25} color={albumToolbarIconColor} />
            </Pressable>
            <Pressable
              className='rounded-full'
              style={[
                styles.albumIcon,
                GlossyStyles.translucentButton,
              ]}
              accessibilityRole='button'
              accessibilityLabel='Opciones del álbum'
              onPress={() => setMenu('options')}
            >
              <Ionicons name='ellipsis-horizontal' size={23} color={albumToolbarIconColor} />
            </Pressable>
          </View>
        )}
        {!showAlbumListHeader && (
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
            {layout === 'wheel' || artistSongs ? (
              <Animated.View
                className='flex-1 gap-[5px] pt-[2px]'
                pointerEvents='none'
                onLayout={(event) => {
                  const { width, height } = event.nativeEvent.layout
                  titleLayout.value = {
                    width,
                    height,
                  }
                }}
                style={titleStyle}
              >
                {metadata}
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
                fullWidthHeader: showAlbumListHeader,
                clampScrollStart: showAlbumListHeader,
                scrollOffset: showAlbumListHeader ? albumScrollOffset : undefined,
                header:
                  albumHeader ??
                  (artistDetail && artist ? (
                    <View className='items-start gap-[16px] pt-[12px] pb-[8px]'>
                      <CollectionCover
                        collectionKey={`${kind}:${id}`}
                        size={Math.min(190, coverSize)}
                        artwork={artist.artwork}
                        circular
                      />
                      <Text
                        accessibilityRole='header'
                        className='font-inter-extrabold text-[30px] tracking-[-0.8px] text-primary'
                      >
                        {artist.name}
                      </Text>
                      <Pressable
                        className='self-stretch flex-row justify-between items-center mt-[8px]'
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
                    </View>
                  ) : artistSongs ? (
                    <View className='pt-[12px] pb-[12px]'>{actions}</View>
                  ) : (
                    <View className='items-start gap-[18px] pt-[12px] pb-[12px]'>
                      <CollectionCover
                        collectionKey={`${kind}:${id}`}
                        size={coverSize}
                        artwork={artwork}
                        playlistArtworks={
                          playlist ? tracks.slice(0, 3).map((track) => track.artwork) : undefined
                        }
                        circular={!!artist}
                      />
                      <View className='self-stretch gap-[5px]'>{metadata}</View>
                      {actions}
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
            {!showAlbumListHeader && (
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
            {actions}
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
                showFavorite={!showAlbumListHeader}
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

const styles = StyleSheet.create({
  albumArtworkMask: {
    flex: 1,
    backgroundImage:
      'linear-gradient(to bottom, #000000 73%, #000000e8 79%, #000000a6 85%, #00000052 91%, #00000014 96%, #00000000 100%)',
  },
  albumArtworkFade: {
    ...StyleSheet.absoluteFill,
    backgroundImage: `linear-gradient(to bottom, ${Colors.background}00 68%, ${Colors.background}0f 74%, ${Colors.background}33 80%, ${Colors.background}6e 86%, ${Colors.background}b5 92%, ${Colors.background}e3 96%, ${Colors.background}fa 99%, ${Colors.background} 100%)`,
  },
  albumToolbarShade: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    zIndex: 29,
  },
  albumToolbarArtworkShade: {
    backgroundImage:
      'linear-gradient(to bottom, rgba(0, 0, 0, 0.52) 0%, rgba(0, 0, 0, 0.44) 58%, rgba(0, 0, 0, 0) 100%)',
  },
  albumToolbarListShade: {
    backgroundImage: `linear-gradient(to bottom, ${Colors.background} 0%, ${Colors.background}f2 58%, ${Colors.background}00 100%)`,
  },
  albumToolbar: {
    position: 'absolute',
    left: 0,
    right: 0,
    zIndex: 30,
  },
  albumIcon: {
    width: 44,
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
})
