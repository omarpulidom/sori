import { Ionicons } from '@expo/vector-icons'
import {
  BottomSheetBackdrop,
  type BottomSheetBackdropProps,
  type BottomSheetBackgroundProps,
  BottomSheetModal,
  BottomSheetView,
  TouchableOpacity,
  useBottomSheetGestureHandlers,
} from '@gorhom/bottom-sheet'
import MaskedView from '@react-native-masked-view/masked-view'
import { useNavigationContainerRef } from 'expo-router'
import {
  type ComponentType,
  createContext,
  type ReactElement,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import {
  BackHandler,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
  type ViewProps,
} from 'react-native'
import { Gesture, GestureDetector } from 'react-native-gesture-handler'
import { useMMKVNumber } from 'react-native-mmkv'
import Animated, {
  Easing,
  Extrapolation,
  FadeIn,
  interpolate,
  ReduceMotion,
  useAnimatedStyle,
  useDerivedValue,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { LyricsHooks } from '@/api/Lyrics/Lyrics.Hooks'
import { Colors } from '@/components/colors'
import { ArtistCredit } from '@/components/Elements/ArtistCredit'
import {
  Artwork,
  ArtworkBackdrop,
  FocusedCover,
  focusedCoverSize,
  useTrackArtwork,
} from '@/components/Elements/Artwork/Artwork'
import { MenuAction } from '@/components/Elements/OptionsMenu/OptionsMenu'
import {
  type TrackDestination,
  TrackOptionsMenu,
} from '@/components/Elements/OptionsMenu/TrackOptionsMenu'
import { useMenuTiming } from '@/components/Elements/OptionsMenu/useMenuTiming'
import {
  PlaybackIndicator,
  playbackIndicatorLabel,
  playbackIndicatorState,
} from '@/components/Elements/PlaybackIndicator'
import { GlossyStyles } from '@/components/glossyStyles'
import { openPlayerCollection } from '@/lib/collectionNavigation'
import { catalogCredit, useTranslation } from '@/lib/i18n'
import { storageMMKV } from '@/lib/mmkv/stores'
import type { PlayerTrack } from '@/lib/musicData'
import { usePlayerStore } from '@/store/player'
import { useTrackLibrary, useTrackLibraryStatus } from '@/store/trackLibrary'
import { useViewPreferences } from '@/store/viewPreferences'
import { LyricsSyncPanel } from './LyricsSyncPanel'
import { PlayerLyrics } from './PlayerLyrics'
import { PlayerProgress } from './PlayerProgress'
import { PlayerQueue } from './PlayerQueue'

const PlayerSheetContext = createContext<(() => void) | null>(null)
const HANDLE_HEIGHT = 32
const SHEET_CORNER_RADIUS = 28
const LYRICS_HEADER_FADE_MS = 140
const lyricsSyncFadeIn = FadeIn.duration(LYRICS_HEADER_FADE_MS)
  .easing(Easing.out(Easing.quad))
  .reduceMotion(ReduceMotion.System)
// The two existing buttons each occupy 47 points inside the capsule's padding and border.
const GROUP_BUTTON_WIDTH = 47
const playerForeground = '#ffffff'
// MaskedView's declarations reference the removed React Native NativeMethods type.
const ArtworkMask = MaskedView as unknown as ComponentType<
  ViewProps & {
    maskElement: ReactElement
  }
>
const snapPoints = [
  '100%',
]

function PlayerBackdrop(props: BottomSheetBackdropProps) {
  const t = useTranslation()

  return (
    <BottomSheetBackdrop
      {...props}
      appearsOnIndex={0}
      disappearsOnIndex={-1}
      opacity={0.42}
      pressBehavior='close'
      enableTouchThrough={false}
      accessibilityRole='button'
      accessibilityLabel={t('Cerrar reproductor')}
    />
  )
}

function PlayerBackground({
  style,
  panelVisible = false,
}: BottomSheetBackgroundProps & {
  panelVisible?: boolean
}) {
  const track = usePlayerStore((state) => state.queue[state.trackIndex])
  const trackArtwork = useTrackArtwork(track)
  const { height } = useWindowDimensions()
  const focusedArtwork = useViewPreferences((state) => state.playerLayout === 'focused-artwork')

  return (
    <View
      pointerEvents='none'
      style={[
        style,
        styles.artworkBackground,
      ]}
    >
      {track && (
        <>
          <ArtworkBackdrop source={trackArtwork} blurRadius={panelVisible ? 100 : 65} />
          {!panelVisible && !focusedArtwork && (
            <ArtworkMask
              style={{
                height: height * 0.71,
              }}
              maskElement={<View style={styles.artworkMask} />}
            >
              <Artwork source={trackArtwork} style={StyleSheet.absoluteFill} />
            </ArtworkMask>
          )}
          <View style={styles.topShade} />
        </>
      )}
    </View>
  )
}

function PanelBackground(props: BottomSheetBackgroundProps) {
  return <PlayerBackground {...props} panelVisible />
}

export function PlayerSheetProvider({ children }: { children: ReactNode }) {
  const t = useTranslation()
  const sheet = useRef<BottomSheetModal>(null)
  const navigation = useNavigationContainerRef()
  const presented = useRef(false)
  const openingArtist = useRef(false)
  const pendingCollection = useRef<TrackDestination | null>(null)
  const [isOpen, setIsOpen] = useState(false)
  const [panel, setPanel] = useState<'queue' | 'lyrics' | null>(null)
  const [menuTrack, setMenuTrack] = useState<PlayerTrack>()
  const [lyricsSync, setLyricsSync] = useState<{
    trackId: string
    playbackId: number
  }>()
  const activeLyricsSync = useRef<typeof lyricsSync>(undefined)
  const [lyricsOffsetPreview, setLyricsOffsetPreview] = useState<number>()
  const lyricsVisible = isOpen && panel === 'lyrics'
  const lyricsTrack = usePlayerStore((state) =>
    lyricsVisible ? state.queue[state.trackIndex] : undefined,
  )
  const lyricsPlaybackId = usePlayerStore((state) => (lyricsVisible ? state.playbackId : undefined))
  const lyricsQuery = LyricsHooks.useLyrics(lyricsTrack)
  const syncedTrackId = lyricsQuery.data?.kind === 'synced' ? lyricsTrack?.id : undefined
  const [savedLyricsOffset, setSavedLyricsOffset] = useMMKVNumber(
    `sori-lyrics-offset:${syncedTrackId ?? ''}`,
    storageMMKV,
  )
  const lyricsSyncIsCurrent =
    lyricsSync !== undefined &&
    lyricsSync.playbackId === lyricsPlaybackId &&
    lyricsSync.trackId === syncedTrackId
  const lyricsOffset =
    (lyricsSyncIsCurrent ? lyricsOffsetPreview : undefined) ?? savedLyricsOffset ?? 0
  const closeLyricsSync = useCallback(() => {
    activeLyricsSync.current = undefined
    setLyricsSync(undefined)
    setLyricsOffsetPreview(undefined)
  }, [])
  useEffect(() => {
    if (lyricsSync && !lyricsSyncIsCurrent) closeLyricsSync()
  }, [
    lyricsSync,
    lyricsSyncIsCurrent,
    closeLyricsSync,
  ])

  function canAdjustLyrics() {
    if (!lyricsSyncIsCurrent || activeLyricsSync.current !== lyricsSync) return false
    const state = usePlayerStore.getState()
    return (
      state.playbackId === lyricsPlaybackId && state.queue[state.trackIndex]?.id === syncedTrackId
    )
  }

  function openLyricsSync() {
    if (!syncedTrackId || lyricsPlaybackId === undefined) return
    const state = usePlayerStore.getState()
    if (
      state.playbackId !== lyricsPlaybackId ||
      state.queue[state.trackIndex]?.id !== syncedTrackId
    )
      return
    const session = {
      trackId: syncedTrackId,
      playbackId: lyricsPlaybackId,
    }
    activeLyricsSync.current = session
    setLyricsOffsetPreview(undefined)
    setLyricsSync(session)
    setMenuTrack(undefined)
  }

  const menuTiming = useMenuTiming(!!menuTrack)
  const insets = useSafeAreaInsets()
  const animatedPosition = useSharedValue(0)
  const sheetCorners = useAnimatedStyle(() => {
    const radius = interpolate(
      animatedPosition.value,
      [
        0,
        SHEET_CORNER_RADIUS * 2,
      ],
      [
        0,
        SHEET_CORNER_RADIUS,
      ],
      Extrapolation.CLAMP,
    )
    return {
      borderTopLeftRadius: radius,
      borderTopRightRadius: radius,
    }
  })

  const open = useCallback(() => {
    if (presented.current || !sheet.current) return
    presented.current = true
    setPanel(null)
    setIsOpen(true)
    sheet.current.present()
  }, [])

  const handleDismiss = useCallback(() => {
    presented.current = false
    openingArtist.current = false
    setIsOpen(false)
    setPanel(null)
    setMenuTrack(undefined)
    closeLyricsSync()
    const collection = pendingCollection.current
    pendingCollection.current = null
    if (collection) openPlayerCollection(navigation.getRootState(), collection)
  }, [
    navigation,
    closeLyricsSync,
  ])

  const navigateToArtist = useCallback(
    (artist: TrackDestination) => {
      if (openingArtist.current || pendingCollection.current) return
      openingArtist.current = true
      sheet.current?.dismiss()
      openPlayerCollection(navigation.getRootState(), artist)
    },
    [
      navigation,
    ],
  )

  const navigateToCollection = useCallback(
    (collection: TrackDestination) => {
      if (collection.kind === 'artist') {
        navigateToArtist(collection)
        return
      }
      if (openingArtist.current) return
      pendingCollection.current = collection
      sheet.current?.dismiss()
    },
    [
      navigateToArtist,
    ],
  )

  useEffect(() => {
    if (!isOpen || menuTrack || Platform.OS !== 'android') return
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      if (lyricsSyncIsCurrent) closeLyricsSync()
      else if (panel) setPanel(null)
      else sheet.current?.dismiss()
      return true
    })
    return () => subscription.remove()
  }, [
    isOpen,
    menuTrack,
    panel,
    lyricsSyncIsCurrent,
    closeLyricsSync,
  ])

  return (
    <PlayerSheetContext.Provider value={open}>
      <View
        style={styles.root}
        pointerEvents={isOpen ? 'none' : 'auto'}
        accessibilityElementsHidden={isOpen}
        importantForAccessibility={isOpen ? 'no-hide-descendants' : 'auto'}
      >
        {children}
      </View>
      <BottomSheetModal
        ref={sheet}
        name='player'
        index={0}
        snapPoints={snapPoints}
        enableDynamicSizing={false}
        enableOverDrag={false}
        enableContentPanningGesture={panel === null && !menuTrack}
        enableHandlePanningGesture={!menuTrack}
        activeOffsetY={8}
        failOffsetX={[
          -15,
          15,
        ]}
        enablePanDownToClose={!menuTrack}
        enableDismissOnClose
        animatedPosition={animatedPosition}
        style={[
          styles.sheet,
          sheetCorners,
        ]}
        backdropComponent={PlayerBackdrop}
        backgroundComponent={panel ? PanelBackground : PlayerBackground}
        backgroundStyle={styles.background}
        handleStyle={{
          paddingTop: insets.top + 10,
          paddingBottom: HANDLE_HEIGHT - 14,
        }}
        handleIndicatorStyle={styles.handleIndicator}
        onDismiss={handleDismiss}
      >
        <PlayerSheetContent
          onNavigate={navigateToArtist}
          panel={panel}
          lyricsQuery={lyricsQuery}
          lyricsOffset={lyricsOffset}
          lyricsSyncControl={
            lyricsSyncIsCurrent ? (
              <LyricsSyncPanel
                offsetMs={lyricsOffset}
                onPreview={(value) => {
                  if (canAdjustLyrics()) setLyricsOffsetPreview(value)
                }}
                onCommit={(value) => {
                  if (!canAdjustLyrics()) return
                  setSavedLyricsOffset(value || undefined)
                  setLyricsOffsetPreview(undefined)
                }}
                onDone={closeLyricsSync}
              />
            ) : undefined
          }
          onToggleQueue={() => {
            closeLyricsSync()
            setPanel((current) => (current === 'queue' ? null : 'queue'))
          }}
          onToggleLyrics={() => {
            closeLyricsSync()
            setPanel((current) => (current === 'lyrics' ? null : 'lyrics'))
          }}
          onOpenMenu={(track) => {
            menuTiming.start()
            setMenuTrack(track)
          }}
        />
      </BottomSheetModal>
      <TrackOptionsMenu
        onShow={menuTiming.shown}
        track={menuTrack}
        showFavorite={false}
        onClose={() => setMenuTrack(undefined)}
        onNavigate={navigateToCollection}
        additionalActions={
          syncedTrackId && syncedTrackId === menuTrack?.id ? (
            <MenuAction
              icon='options-outline'
              label={t('Sincronizar letra')}
              onPress={openLyricsSync}
            />
          ) : undefined
        }
      />
    </PlayerSheetContext.Provider>
  )
}

export function usePlayerSheet() {
  const open = useContext(PlayerSheetContext)
  if (!open) throw new Error('Player sheet requires its provider')
  return open
}

function PlayerSheetContent({
  onNavigate,
  panel,
  lyricsQuery,
  lyricsOffset,
  lyricsSyncControl,
  onToggleQueue,
  onToggleLyrics,
  onOpenMenu,
}: {
  onNavigate: (collection: TrackDestination) => void
  panel: 'queue' | 'lyrics' | null
  lyricsQuery: ReturnType<typeof LyricsHooks.useLyrics>
  lyricsOffset: number
  lyricsSyncControl?: ReactElement
  onToggleQueue: () => void
  onToggleLyrics: () => void
  onOpenMenu: (track: PlayerTrack) => void
}) {
  const t = useTranslation()

  const insets = useSafeAreaInsets()
  const { width, height } = useWindowDimensions()
  const focusedArtwork = useViewPreferences((state) => state.playerLayout === 'focused-artwork')
  const focusedLayout = focusedArtwork && panel === null
  const contentHeight = Math.max(0, height - insets.top - HANDLE_HEIGHT)
  const transportWidth = {
    width: Math.min(480, Math.max(0, width - insets.left - insets.right - 56)) / 5,
  }
  const [focusedArtworkSize, setFocusedArtworkSize] = useState(0)
  const compact = height < 740
  const controlColor = playerForeground
  const track = usePlayerStore((state) => state.queue[state.trackIndex])
  const trackArtwork = useTrackArtwork(track)
  const isPlaying = usePlayerStore((state) => state.isPlaying)
  const playRequested = usePlayerStore((state) => state.playRequested)
  const playback = playbackIndicatorState(isPlaying, playRequested)
  const playbackId = usePlayerStore((state) => state.playbackId)
  const isLoading = playRequested === true && !isPlaying
  const togglePlaying = usePlayerStore((state) => state.togglePlaying)
  const previous = usePlayerStore((state) => state.previousOrRestart)
  const next = usePlayerStore((state) => state.next)
  const shuffleEnabled = usePlayerStore((state) => state.shuffleOrder !== null)
  const repeatMode = usePlayerStore((state) => state.repeatMode)
  const toggleShuffle = usePlayerStore((state) => state.toggleShuffle)
  const cycleRepeat = usePlayerStore((state) => state.cycleRepeat)
  const { favorite } = useTrackLibraryStatus(track)
  const toggleFavorite = useTrackLibrary((state) => state.toggleFavorite)
  const queueVisible = panel === 'queue'
  const lyricsVisible = panel === 'lyrics'
  const panelVisible = panel !== null
  const editingLyricsSync = lyricsSyncControl !== undefined
  const lyricsSyncInactiveStyle = useAnimatedStyle(() => ({
    opacity: editingLyricsSync
      ? 0
      : lyricsVisible
        ? withTiming(1, {
            duration: LYRICS_HEADER_FADE_MS,
            easing: Easing.out(Easing.quad),
            reduceMotion: ReduceMotion.System,
          })
        : 1,
  }))
  const syncedLyricsVisible = lyricsVisible && lyricsQuery.data?.kind === 'synced'
  const followWidth = useDerivedValue(() =>
    withTiming(syncedLyricsVisible ? GROUP_BUTTON_WIDTH : 0, {
      duration: 200,
      easing: Easing.out(Easing.cubic),
    }),
  )
  const followButtonStyle = useAnimatedStyle(() => ({
    width: followWidth.value,
    opacity: followWidth.value / GROUP_BUTTON_WIDTH,
  }))
  const [unfollowedPlaybackId, setUnfollowedPlaybackId] = useState<number | null>(null)
  const followingLyrics = unfollowedPlaybackId !== playbackId
  const setFollowingLyrics = useCallback(
    (following: boolean) => setUnfollowedPlaybackId(following ? null : playbackId),
    [
      playbackId,
    ],
  )
  useEffect(() => {
    if (!lyricsVisible) setUnfollowedPlaybackId(null)
  }, [
    lyricsVisible,
  ])
  const { handlePanGestureHandler } = useBottomSheetGestureHandlers()
  const backgroundDismissGesture = useMemo(
    () =>
      Gesture.Pan()
        .enabled(panelVisible)
        .activeOffsetY(8)
        .failOffsetX([
          -15,
          15,
        ])
        .maxPointers(1)
        .shouldCancelWhenOutside(false)
        .runOnJS(false)
        .onStart(handlePanGestureHandler.handleOnStart)
        .onChange(handlePanGestureHandler.handleOnChange)
        .onEnd(handlePanGestureHandler.handleOnEnd)
        .onFinalize(handlePanGestureHandler.handleOnFinalize),
    [
      handlePanGestureHandler,
      panelVisible,
    ],
  )

  if (!track) return null

  const trackMetadata = (
    <View
      style={panelVisible ? styles.queueMetadata : styles.trackMetadata}
      pointerEvents='box-none'
    >
      {panelVisible && (
        <Artwork source={trackArtwork} size={56} className='w-[56px] h-[56px] rounded-[7px]' />
      )}
      <View style={panelVisible ? styles.queueText : styles.trackText} pointerEvents='box-none'>
        <Text
          pointerEvents='none'
          className='font-inter-semibold'
          style={[
            styles.trackTitle,
            panelVisible && styles.queueTitle,
          ]}
          numberOfLines={2}
        >
          {track.title}
        </Text>
        <ArtistCredit
          credit={catalogCredit(t, track)}
          artists={track.catalogItem?.artists}
          className='font-inter-regular'
          style={panelVisible ? styles.queueArtist : styles.trackArtist}
          pressedColor={playerForeground}
          singleHitSlop={10}
          onNavigate={onNavigate}
        />
      </View>
      {panelVisible && (
        <View
          accessible
          accessibilityRole='image'
          accessibilityLabel={t(playbackIndicatorLabel(playback))}
        >
          <PlaybackIndicator state={playback} contrast animate={!lyricsSyncControl} />
        </View>
      )}
    </View>
  )

  const lyricsAction = (
    <Pressable
      style={[
        styles.actionButton,
        lyricsVisible ? GlossyStyles.translucentSelectedButton : GlossyStyles.translucentButton,
      ]}
      accessibilityRole='button'
      accessibilityLabel={lyricsVisible ? t('Cerrar letras') : t('Letras')}
      accessibilityState={{
        selected: lyricsVisible,
      }}
      onPress={onToggleLyrics}
    >
      <Ionicons
        name='chatbox-ellipses-outline'
        size={23}
        color={lyricsVisible ? Colors.primary : controlColor}
      />
    </Pressable>
  )
  const favoriteActions = (
    <View
      style={[
        styles.actionGroup,
        GlossyStyles.translucentButton,
      ]}
      pointerEvents='box-none'
    >
      <Animated.View
        style={[
          styles.actionGroupControls,
          lyricsSyncInactiveStyle,
        ]}
        pointerEvents={editingLyricsSync ? 'none' : 'box-none'}
        accessibilityElementsHidden={editingLyricsSync}
        importantForAccessibility={editingLyricsSync ? 'no-hide-descendants' : 'auto'}
      >
        <Animated.View
          style={[
            styles.followButtonSlot,
            followButtonStyle,
          ]}
          pointerEvents={syncedLyricsVisible ? 'auto' : 'none'}
          accessibilityElementsHidden={!syncedLyricsVisible}
          importantForAccessibility={syncedLyricsVisible ? 'auto' : 'no-hide-descendants'}
        >
          <Pressable
            style={styles.groupButton}
            disabled={!syncedLyricsVisible}
            accessibilityRole='switch'
            accessibilityLabel={t('Seguir la letra automáticamente')}
            accessibilityState={{
              checked: followingLyrics,
            }}
            onPress={() => setFollowingLyrics(!followingLyrics)}
          >
            <Ionicons
              name={followingLyrics ? 'locate' : 'locate-outline'}
              size={22}
              color={controlColor}
            />
          </Pressable>
        </Animated.View>
        <Pressable
          style={styles.groupButton}
          accessibilityRole='button'
          accessibilityLabel={favorite ? t('Quitar de favoritos') : t('Agregar a favoritos')}
          accessibilityState={{
            selected: favorite,
          }}
          onPress={() => toggleFavorite(track.id, track.catalogItem)}
        >
          <Ionicons name={favorite ? 'heart' : 'heart-outline'} size={25} color={controlColor} />
        </Pressable>
        <Pressable
          style={styles.groupButton}
          accessibilityRole='button'
          accessibilityLabel={t('Opciones de la canción')}
          onPress={() => onOpenMenu(track)}
        >
          <Ionicons name='ellipsis-horizontal' size={25} color={controlColor} />
        </Pressable>
      </Animated.View>
      {editingLyricsSync && (
        <Animated.View
          entering={lyricsSyncFadeIn}
          className='absolute inset-0 items-center justify-center px-[8px]'
          pointerEvents='none'
        >
          <Text
            className='text-center font-inter-regular text-[16px] text-onPrimary'
            numberOfLines={1}
          >
            {t('Desfase')}
          </Text>
        </Animated.View>
      )}
    </View>
  )
  const queueAction = (
    <Pressable
      style={[
        styles.actionButton,
        queueVisible ? GlossyStyles.translucentSelectedButton : GlossyStyles.translucentButton,
      ]}
      accessibilityRole='button'
      accessibilityLabel={
        queueVisible ? t('Cerrar cola de reproducción') : t('Cola de reproducción')
      }
      accessibilityState={{
        selected: queueVisible,
      }}
      onPress={onToggleQueue}
    >
      <Ionicons name='list' size={25} color={queueVisible ? Colors.primary : controlColor} />
    </Pressable>
  )
  const transport = (
    <View style={styles.transportRow} pointerEvents='box-none'>
      <TouchableOpacity
        style={[
          styles.modeButton,
          transportWidth,
        ]}
        accessibilityRole='button'
        accessibilityLabel={t('Reproducción aleatoria')}
        accessibilityState={{
          selected: shuffleEnabled,
        }}
        onPress={toggleShuffle}
      >
        <Ionicons
          name='shuffle'
          size={24}
          color={shuffleEnabled ? controlColor : 'rgba(255, 255, 255, 0.58)'}
        />
      </TouchableOpacity>
      <TouchableOpacity
        style={[
          styles.transportButton,
          transportWidth,
        ]}
        accessibilityRole='button'
        accessibilityLabel={t('Anterior')}
        onPress={() => previous('player_sheet')}
      >
        <Ionicons name='play-back' size={36} color={controlColor} />
      </TouchableOpacity>
      <TouchableOpacity
        style={[
          styles.playButton,
          transportWidth,
        ]}
        accessibilityRole='button'
        accessibilityState={{
          busy: isLoading,
        }}
        accessibilityLabel={
          isLoading ? t('Cargando audio, pausar') : playRequested ? t('Pausar') : t('Reproducir')
        }
        onPress={togglePlaying}
      >
        <Ionicons name={playRequested ? 'pause' : 'play'} size={46} color={controlColor} />
      </TouchableOpacity>
      <TouchableOpacity
        style={[
          styles.transportButton,
          transportWidth,
        ]}
        accessibilityRole='button'
        accessibilityLabel={t('Siguiente')}
        onPress={() => next('player_sheet')}
      >
        <Ionicons name='play-forward' size={36} color={controlColor} />
      </TouchableOpacity>
      <TouchableOpacity
        style={[
          styles.modeButton,
          transportWidth,
        ]}
        accessibilityRole='button'
        accessibilityLabel={
          repeatMode === 'one'
            ? t('Repetir canción')
            : repeatMode === 'all'
              ? t('Repetir cola')
              : t('Repetición desactivada')
        }
        accessibilityState={{
          selected: repeatMode !== 'off',
        }}
        onPress={cycleRepeat}
      >
        <Ionicons
          name='repeat'
          size={24}
          color={repeatMode !== 'off' ? controlColor : 'rgba(255, 255, 255, 0.58)'}
        />
        {repeatMode === 'one' && (
          <Text style={styles.repeatCount} className='font-inter-semibold'>
            1
          </Text>
        )}
      </TouchableOpacity>
    </View>
  )

  return (
    <BottomSheetView
      style={{
        height: contentHeight,
        gap: compact || panelVisible ? 12 : 20,
        paddingLeft: insets.left + 28,
        paddingRight: insets.right + 28,
        paddingTop: 8,
        paddingBottom: insets.bottom + (compact ? 8 : 18),
      }}
    >
      {panelVisible && (
        <GestureDetector gesture={backgroundDismissGesture}>
          <View style={StyleSheet.absoluteFill} collapsable={false} />
        </GestureDetector>
      )}
      {panelVisible ? (
        <View className='flex-1 min-h-0 self-stretch gap-[16px]' pointerEvents='box-none'>
          <View pointerEvents='box-none'>
            <Animated.View
              pointerEvents={editingLyricsSync ? 'none' : 'box-none'}
              accessibilityElementsHidden={editingLyricsSync}
              importantForAccessibility={editingLyricsSync ? 'no-hide-descendants' : 'auto'}
              style={lyricsSyncInactiveStyle}
            >
              {trackMetadata}
            </Animated.View>
            {lyricsSyncControl && (
              <Animated.View
                entering={lyricsSyncFadeIn}
                pointerEvents='box-none'
                style={StyleSheet.absoluteFill}
              >
                {lyricsSyncControl}
              </Animated.View>
            )}
          </View>
          {queueVisible ? (
            <PlayerQueue />
          ) : (
            <PlayerLyrics
              key={playbackId}
              track={track}
              query={lyricsQuery}
              offsetMs={lyricsOffset}
              following={followingLyrics}
              onFollowingChange={setFollowingLyrics}
            />
          )}
        </View>
      ) : (
        <View
          style={[
            styles.artworkSpace,
            focusedLayout && styles.focusedArtworkSpace,
          ]}
          pointerEvents='none'
          onLayout={({ nativeEvent: { layout } }) =>
            setFocusedArtworkSize(focusedCoverSize(layout.width, layout.height))
          }
        >
          {focusedLayout && focusedArtworkSize > 0 && (
            <FocusedCover source={trackArtwork} size={focusedArtworkSize} />
          )}
        </View>
      )}

      <View
        style={[
          styles.controls,
          {
            gap: compact ? 12 : 24,
          },
        ]}
        pointerEvents='box-none'
      >
        {!panelVisible && trackMetadata}
        <View style={styles.actionRow} pointerEvents='box-none'>
          {lyricsAction}
          {favoriteActions}
          {queueAction}
        </View>

        <PlayerProgress key={playbackId} track={track} onArtwork />
        {transport}
      </View>
    </BottomSheetView>
  )
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
  },
  sheet: {
    overflow: 'hidden',
    borderCurve: 'continuous',
  },
  background: {
    backgroundColor: Colors.background,
  },
  artworkBackground: {
    backgroundColor: '#202633',
    overflow: 'hidden',
  },
  artworkMask: {
    flex: 1,
    backgroundImage: 'linear-gradient(to bottom, #000000 0%, #000000 70%, rgba(0, 0, 0, 0) 100%)',
  },
  topShade: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    height: 120,
    backgroundImage: 'linear-gradient(to bottom, rgba(0, 0, 0, 0.35), rgba(0, 0, 0, 0))',
  },
  handleIndicator: {
    width: 36,
    height: 4,
    borderRadius: 2,
    backgroundColor: 'rgba(255, 255, 255, 0.7)',
  },
  artworkSpace: {
    flex: 1,
    minHeight: 0,
  },
  focusedArtworkSpace: {
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  controls: {
    alignSelf: 'center',
    width: '100%',
    maxWidth: 480,
    flexShrink: 0,
  },
  trackMetadata: {
    alignItems: 'center',
    paddingHorizontal: 8,
  },
  trackText: {
    width: '100%',
    gap: 5,
    alignItems: 'center',
  },
  trackTitle: {
    fontSize: 22,
    color: playerForeground,
    textAlign: 'center',
  },
  trackArtist: {
    fontSize: 17,
    color: 'rgba(255, 255, 255, 0.86)',
    textAlign: 'center',
  },
  queueMetadata: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  queueText: {
    flex: 1,
    minWidth: 0,
    gap: 4,
  },
  queueTitle: {
    fontSize: 17,
    textAlign: 'left',
  },
  queueArtist: {
    fontSize: 13,
    color: 'rgba(255, 255, 255, 0.76)',
  },
  actionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  actionButton: {
    width: 48,
    height: 48,
    borderRadius: 24,
    alignItems: 'center',
    justifyContent: 'center',
  },
  actionGroup: {
    height: 48,
    borderRadius: 24,
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 6,
    flexShrink: 1,
  },
  actionGroupControls: {
    flexDirection: 'row',
    alignItems: 'center',
    flexShrink: 1,
  },
  followButtonSlot: {
    height: 46,
    overflow: 'hidden',
    flexShrink: 1,
  },
  groupButton: {
    width: GROUP_BUTTON_WIDTH,
    flexShrink: 1,
    height: 46,
    justifyContent: 'center',
    alignItems: 'center',
  },
  transportRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  modeButton: {
    height: 48,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 2,
  },
  repeatCount: {
    color: playerForeground,
    fontSize: 10,
  },
  transportButton: {
    height: 62,
    alignItems: 'center',
    justifyContent: 'center',
  },
  playButton: {
    height: 68,
    alignItems: 'center',
    justifyContent: 'center',
  },
})
