import { Ionicons } from '@expo/vector-icons'
import {
  BottomSheetBackdrop,
  type BottomSheetBackdropProps,
  BottomSheetModal,
  BottomSheetView,
  TouchableOpacity,
  useBottomSheetGestureHandlers,
} from '@gorhom/bottom-sheet'
import { router } from 'expo-router'
import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import { BackHandler, Platform, StyleSheet, Text, useWindowDimensions, View } from 'react-native'
import { Gesture, GestureDetector } from 'react-native-gesture-handler'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import type { PlayerTrack } from '@/assets/mock/playerTracks'
import { Colors } from '@/components/colors'
import { Artwork } from '@/components/Elements/Artwork/Artwork'
import type { Collection } from '@/components/Elements/CollectionTransition/CollectionTransition'
import { OptionsMenu } from '@/components/Elements/OptionsMenu/OptionsMenu'
import { TrackOptionsMenu } from '@/components/Elements/OptionsMenu/TrackOptionsMenu'
import { GlossyStyles } from '@/components/glossyStyles'
import { usePlayerStore } from '@/store/player'
import { useTrackLibrary } from '@/store/trackLibrary'
import { PlayerProgress } from './PlayerProgress'
import { PlayerQueue } from './PlayerQueue'

const PlayerSheetContext = createContext<(() => void) | null>(null)
const secondaryControlColor = '#929aa8'
const HANDLE_HEIGHT = 56
const snapPoints = [
  '100%',
]

function PlayerBackdrop(props: BottomSheetBackdropProps) {
  return (
    <BottomSheetBackdrop
      {...props}
      appearsOnIndex={0}
      disappearsOnIndex={-1}
      opacity={0.42}
      pressBehavior='close'
      enableTouchThrough={false}
      accessibilityRole='button'
      accessibilityLabel='Cerrar reproductor'
    />
  )
}

export function PlayerSheetProvider({ children }: { children: ReactNode }) {
  const sheet = useRef<BottomSheetModal>(null)
  const presented = useRef(false)
  const pendingCollection = useRef<Collection | null>(null)
  const [isOpen, setIsOpen] = useState(false)
  const [queueVisible, setQueueVisible] = useState(false)
  const insets = useSafeAreaInsets()

  const open = useCallback(() => {
    if (presented.current || !sheet.current) return
    presented.current = true
    setQueueVisible(false)
    setIsOpen(true)
    sheet.current.present()
  }, [])

  const handleDismiss = useCallback(() => {
    presented.current = false
    setIsOpen(false)
    setQueueVisible(false)
    const collection = pendingCollection.current
    pendingCollection.current = null
    if (collection)
      router.push({
        pathname: '/collection',
        params: collection,
      })
  }, [])

  const navigateToCollection = useCallback((collection: Collection) => {
    pendingCollection.current = collection
    sheet.current?.dismiss()
  }, [])

  useEffect(() => {
    if (!isOpen || Platform.OS !== 'android') return
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      if (queueVisible) setQueueVisible(false)
      else sheet.current?.dismiss()
      return true
    })
    return () => subscription.remove()
  }, [
    isOpen,
    queueVisible,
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
        topInset={insets.top + 8}
        enableDynamicSizing={false}
        enableContentPanningGesture={!queueVisible}
        activeOffsetY={[
          -8,
          8,
        ]}
        failOffsetX={[
          -15,
          15,
        ]}
        enablePanDownToClose
        enableDismissOnClose
        backdropComponent={PlayerBackdrop}
        backgroundStyle={styles.background}
        handleStyle={styles.handle}
        handleIndicatorStyle={styles.handleIndicator}
        onDismiss={handleDismiss}
      >
        <PlayerSheetContent
          queueVisible={queueVisible}
          onToggleQueue={() => setQueueVisible((visible) => !visible)}
          onNavigate={navigateToCollection}
        />
      </BottomSheetModal>
    </PlayerSheetContext.Provider>
  )
}

export function usePlayerSheet() {
  const open = useContext(PlayerSheetContext)
  if (!open) throw new Error('Player sheet requires its provider')
  return open
}

function PlayerSheetContent({
  queueVisible,
  onToggleQueue,
  onNavigate,
}: {
  queueVisible: boolean
  onToggleQueue: () => void
  onNavigate: (collection: Collection) => void
}) {
  const insets = useSafeAreaInsets()
  const { width, height, fontScale } = useWindowDimensions()
  const contentHeight = Math.max(0, height - insets.top - 8 - HANDLE_HEIGHT)
  const artworkGap = queueVisible ? 12 : 24
  const controlGap = 16
  const controlsHeight = 210 + Math.max(0, fontScale - 1) * 90
  const coverSize = Math.max(
    0,
    Math.min(
      280,
      width - insets.left - insets.right - 48,
      contentHeight - insets.bottom - 32 - artworkGap - controlGap * 3 - controlsHeight,
    ),
  )
  const track = usePlayerStore((state) => state.queue[state.trackIndex])
  const isPlaying = usePlayerStore((state) => state.isPlaying)
  const togglePlaying = usePlayerStore((state) => state.togglePlaying)
  const previous = usePlayerStore((state) => state.previous)
  const next = usePlayerStore((state) => state.next)
  const favorite = useTrackLibrary(
    (state) => track !== undefined && state.favoriteIds.includes(track.id),
  )
  const toggleFavorite = useTrackLibrary((state) => state.toggleFavorite)
  const [menuTrack, setMenuTrack] = useState<PlayerTrack>()
  const [lyricsVisible, setLyricsVisible] = useState(false)
  const { handlePanGestureHandler } = useBottomSheetGestureHandlers()
  const backgroundDismissGesture = useMemo(
    () =>
      Gesture.Pan()
        .enabled(queueVisible)
        .activeOffsetY([
          -8,
          8,
        ])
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
      queueVisible,
    ],
  )

  if (!track) return null

  const trackMetadata = (
    <View className='self-stretch flex-row items-center gap-[8px]' pointerEvents='box-none'>
      {queueVisible && (
        <View pointerEvents='none'>
          <Artwork source={track.artwork} size={56} className='w-[56px] h-[56px] rounded-[7px]' />
        </View>
      )}
      <View className='flex-1 min-w-0 gap-[4px]' pointerEvents='none'>
        <Text
          className={
            queueVisible
              ? 'font-inter-semibold text-[17px] text-primary'
              : 'font-inter-semibold text-[21px] text-primary'
          }
          numberOfLines={2}
        >
          {track.title}
        </Text>
        <Text className='font-inter-regular text-[13px] text-muted' numberOfLines={1}>
          {track.artist}
        </Text>
      </View>
      <TouchableOpacity
        style={[
          styles.metadataButton,
          GlossyStyles.button,
        ]}
        accessibilityRole='button'
        accessibilityLabel={favorite ? 'Quitar de favoritos' : 'Agregar a favoritos'}
        accessibilityState={{
          selected: favorite,
        }}
        onPress={() => toggleFavorite(track.id)}
      >
        <Ionicons name={favorite ? 'heart' : 'heart-outline'} size={22} color={Colors.primary} />
      </TouchableOpacity>
      <TouchableOpacity
        style={[
          styles.metadataButton,
          GlossyStyles.button,
        ]}
        accessibilityRole='button'
        accessibilityLabel='Opciones de la canción'
        onPress={() => setMenuTrack(track)}
      >
        <Ionicons name='ellipsis-horizontal' size={23} color={Colors.primary} />
      </TouchableOpacity>
    </View>
  )

  return (
    <>
      <BottomSheetView
        style={{
          height: contentHeight,
          gap: artworkGap,
          paddingLeft: insets.left + 24,
          paddingRight: insets.right + 24,
          paddingTop: 12,
          paddingBottom: insets.bottom + 20,
        }}
      >
        {queueVisible && (
          <GestureDetector gesture={backgroundDismissGesture}>
            <View style={StyleSheet.absoluteFill} collapsable={false} />
          </GestureDetector>
        )}
        {queueVisible ? (
          <View className='flex-1 min-h-0 self-stretch gap-[24px]' pointerEvents='box-none'>
            {trackMetadata}
            <PlayerQueue />
          </View>
        ) : (
          <View className='flex-1 min-h-0 items-center justify-center'>
            <View
              style={{
                width: coverSize,
                height: coverSize,
                borderRadius: 7,
                boxShadow:
                  '0px 14px 34px rgba(24, 28, 39, 0.35), 0px 5px 12px rgba(24, 28, 39, 0.18)',
              }}
            >
              <Artwork
                source={track.artwork}
                size={coverSize}
                style={{
                  width: coverSize,
                  height: coverSize,
                  borderRadius: 7,
                }}
              />
            </View>
          </View>
        )}
        <View
          className='self-stretch items-center'
          pointerEvents='box-none'
          style={{
            gap: controlGap,
            flexShrink: 0,
          }}
        >
          {!queueVisible && trackMetadata}
          <PlayerProgress key={track.id} track={track} />
          <View className='flex-row items-center gap-[27px]' pointerEvents='box-none'>
            <TouchableOpacity
              style={[
                styles.transportButton,
                GlossyStyles.button,
              ]}
              accessibilityRole='button'
              accessibilityLabel='Anterior'
              onPress={previous}
            >
              <Ionicons name='play-skip-back' size={28} color={Colors.primary} />
            </TouchableOpacity>
            <TouchableOpacity
              style={[
                styles.playButton,
                GlossyStyles.button,
              ]}
              accessibilityRole='button'
              accessibilityLabel={isPlaying ? 'Pausar' : 'Reproducir'}
              onPress={togglePlaying}
            >
              <Ionicons name={isPlaying ? 'pause' : 'play'} size={29} color={Colors.primary} />
            </TouchableOpacity>
            <TouchableOpacity
              style={[
                styles.transportButton,
                GlossyStyles.button,
              ]}
              accessibilityRole='button'
              accessibilityLabel='Siguiente'
              onPress={next}
            >
              <Ionicons name='play-skip-forward' size={28} color={Colors.primary} />
            </TouchableOpacity>
          </View>
          <View className='flex-row items-center gap-[12px]' pointerEvents='box-none'>
            <TouchableOpacity
              style={styles.secondaryButton}
              accessibilityRole='button'
              accessibilityLabel='Letras'
              onPress={() => setLyricsVisible(true)}
            >
              <Ionicons
                name='chatbox-ellipses-outline'
                size={19}
                color={secondaryControlColor}
                style={styles.secondaryIcon}
              />
            </TouchableOpacity>
            <TouchableOpacity
              style={[
                styles.secondaryButton,
                queueVisible && GlossyStyles.selected,
              ]}
              accessibilityRole='button'
              accessibilityLabel={
                queueVisible ? 'Cerrar cola de reproducción' : 'Cola de reproducción'
              }
              accessibilityState={{
                selected: queueVisible,
              }}
              onPress={onToggleQueue}
            >
              <Ionicons
                name='list-outline'
                size={20}
                color={queueVisible ? Colors.primary : secondaryControlColor}
                style={styles.secondaryIcon}
              />
            </TouchableOpacity>
          </View>
        </View>
      </BottomSheetView>
      <TrackOptionsMenu
        track={menuTrack}
        onClose={() => setMenuTrack(undefined)}
        onNavigate={onNavigate}
      />
      <OptionsMenu visible={lyricsVisible} onClose={() => setLyricsVisible(false)}>
        <View className='gap-[8px] p-[12px]'>
          <Text className='font-inter-semibold text-[16px] text-primary'>Letras</Text>
          <Text className='font-inter-regular text-[13px] text-muted'>Letras no disponibles.</Text>
        </View>
      </OptionsMenu>
    </>
  )
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
  },
  background: {
    backgroundColor: Colors.background,
    borderTopLeftRadius: 28,
    borderTopRightRadius: 28,
    borderBottomLeftRadius: 0,
    borderBottomRightRadius: 0,
  },
  handleIndicator: {
    width: 36,
    height: 4,
    backgroundColor: Colors.muted,
    borderRadius: 2,
  },
  handle: {
    paddingTop: 14,
    paddingBottom: HANDLE_HEIGHT - 4 - 14,
  },
  transportButton: {
    width: 48,
    height: 48,
    borderRadius: 24,
    alignItems: 'center',
    justifyContent: 'center',
  },
  metadataButton: {
    width: 40,
    height: 40,
    borderRadius: 20,
    alignItems: 'center',
    justifyContent: 'center',
  },
  secondaryButton: {
    minWidth: 48,
    height: 34,
    paddingHorizontal: 14,
    borderWidth: 1.5,
    borderColor: Colors.border,
    backgroundColor: Colors.surface,
    borderRadius: 17,
    alignItems: 'center',
    justifyContent: 'center',
  },
  secondaryIcon: {
    textShadowColor: secondaryControlColor,
    textShadowOffset: {
      width: 0,
      height: 0,
    },
    textShadowRadius: 0.7,
  },
  playButton: {
    width: 58,
    height: 58,
    borderRadius: 29,
    alignItems: 'center',
    justifyContent: 'center',
  },
})
