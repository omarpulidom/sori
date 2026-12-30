import { Ionicons } from '@expo/vector-icons'
import { useIsFocused } from 'expo-router'
import {
  type ComponentRef,
  memo,
  type RefObject,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import { type AccessibilityActionEvent, Text, useWindowDimensions, View } from 'react-native'
import { GestureDetector } from 'react-native-gesture-handler'
import Animated, {
  Extrapolation,
  interpolate,
  type SharedValue,
  useAnimatedReaction,
  useAnimatedStyle,
  useDerivedValue,
  useReducedMotion,
  useSharedValue,
} from 'react-native-reanimated'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { scheduleOnRN } from 'react-native-worklets'
import { useReleasePrefetch } from '@/api/Catalog/Catalog.ReleasePrefetch'
import { Colors } from '@/components/colors'
import { Artwork, useTrackArtwork } from '@/components/Elements/Artwork/Artwork'
import { useCollectionTransition } from '@/components/Elements/CollectionTransition/CollectionTransition'
import {
  type TrackMenuSource,
  TrackOptionsMenu,
} from '@/components/Elements/OptionsMenu/TrackOptionsMenu'
import { useMenuTiming } from '@/components/Elements/OptionsMenu/useMenuTiming'
import {
  PlaybackIndicator,
  type PlaybackIndicatorState,
  playbackIndicatorLabel,
  playbackIndicatorState,
} from '@/components/Elements/PlaybackIndicator'
import { ScrollEdgeMask } from '@/components/Elements/ScrollEdgeMask'
import { GlossyStyles } from '@/components/glossyStyles'
import { catalogCredit, useTranslation } from '@/lib/i18n'
import type { PlayerTrack } from '@/lib/musicData'
import { usePlayerStore } from '@/store/player'
import { CollectionSummary, type SummaryStatus } from './CollectionSummary'
import { useWheelMotion } from './useWheelMotion'
import {
  TRACK_ACTION_HEIGHT,
  TRACK_ACTION_WIDTH,
  WHEEL_MARGIN,
  WHEEL_OPTIONS_WIDTH,
  type WheelMetrics,
  wheelArtworkSize,
  wheelDistance,
  wheelGeometry,
  wheelIndex,
  wheelWindowCenter,
  wheelWindowIndices,
} from './wheelGeometry'

export { TRACK_ACTION_HEIGHT, TRACK_ACTION_WIDTH } from './wheelGeometry'

const trackActions = [
  {
    name: 'increment',
    label: 'Siguiente canción',
  },
  {
    name: 'decrement',
    label: 'Canción anterior',
  },
  {
    name: 'activate',
    label: 'Reproducir o pausar',
  },
  {
    name: 'options',
    label: 'Opciones de la canción',
  },
] as const

function trackKeys(tracks: PlayerTrack[]) {
  const occurrences = new Map<string, number>()
  return tracks.map((track) => {
    const occurrence = occurrences.get(track.id) ?? 0
    occurrences.set(track.id, occurrence + 1)
    return `${track.id}:${occurrence}`
  })
}

type WheelRowProps = {
  track: PlayerTrack
  index: number
  metrics: WheelMetrics
  position: SharedValue<number>
  artworkRef?: RefObject<ComponentRef<typeof View> | null>
  hideArtwork: boolean
  playback?: PlaybackIndicatorState
  animatePlayback: boolean
  onLayout?: () => void
}

const WheelRow = memo(function WheelRow({
  track,
  index,
  metrics,
  position,
  artworkRef,
  hideArtwork,
  playback,
  animatePlayback,
  onLayout,
}: WheelRowProps) {
  const t = useTranslation()
  const artworkSize = wheelArtworkSize(metrics.rowHeight)
  const artwork = useTrackArtwork(track)
  // Rows outside the curve publish a constant distance. Their animated style
  // stays unchanged until they get close to the viewport again.
  const distance = useDerivedValue(() => wheelDistance(index, position.value))
  const rowStyle = useAnimatedStyle(() => {
    const geometry = wheelGeometry(distance.value, metrics)
    return {
      opacity: geometry.opacity,
      transform: [
        {
          translateX: geometry.x,
        },
        {
          translateY: geometry.y,
        },
        {
          rotate: `${geometry.angle}deg`,
        },
      ],
    }
  })

  return (
    <Animated.View
      pointerEvents='none'
      accessibilityElementsHidden
      importantForAccessibility='no-hide-descendants'
      className='absolute flex-row items-center gap-[14px]'
      onLayout={onLayout}
      style={[
        {
          top: metrics.centerY,
          marginTop: -metrics.rowHeight / 2,
          left: WHEEL_MARGIN,
          right: WHEEL_MARGIN + WHEEL_OPTIONS_WIDTH,
          height: metrics.rowHeight,
          transformOrigin: 'left center',
        },
        rowStyle,
      ]}
    >
      <View
        ref={artworkRef}
        collapsable={false}
        className='rounded-full bg-elevated border-2 border-white'
        style={{
          width: artworkSize,
          height: artworkSize,
          opacity: hideArtwork ? 0 : 1,
          boxShadow: '0px 4px 11px rgba(41, 55, 81, 0.18), 0px -2px 8px rgba(255, 255, 255, 0.95)',
        }}
      >
        <Artwork
          source={artwork}
          size={artworkSize}
          resizeMode='cover'
          className='w-full h-full rounded-full'
        />
        {playback && (
          <View
            pointerEvents='none'
            className='absolute inset-0 rounded-full items-center justify-center'
            style={{
              backgroundImage:
                'linear-gradient(160deg, rgba(24, 28, 39, 0.36) 0%, rgba(24, 28, 39, 0.78) 55%, rgba(24, 28, 39, 0.62) 100%)',
            }}
          >
            <PlaybackIndicator state={playback} contrast animate={animatePlayback} />
          </View>
        )}
        <View
          pointerEvents='none'
          className='absolute inset-0 rounded-full'
          style={{
            borderWidth: 1,
            borderColor: 'rgba(255, 255, 255, 0.42)',
            backgroundImage:
              'linear-gradient(145deg, rgba(255, 255, 255, 0.40) 0%, rgba(255, 255, 255, 0.10) 26%, rgba(255, 255, 255, 0) 49%)',
          }}
        />
      </View>
      <View className='flex-1 min-w-0 gap-[4px]'>
        <Text
          className='font-inter-bold text-[18px] tracking-[-0.5px] text-primary'
          numberOfLines={2}
        >
          {track.title}
        </Text>
        <Text className='font-inter-light text-[13px] text-muted' numberOfLines={1}>
          {catalogCredit(t, track)}
        </Text>
      </View>
    </Animated.View>
  )
})

const WheelRows = memo(function WheelRows({
  tracks,
  keys,
  metrics,
  position,
  transitionIndex,
  preparationIndex,
  targetArtwork,
  transitioning,
  onInitialReady,
  prepared,
  focused,
  currentTrackIndex,
  playback,
}: {
  tracks: PlayerTrack[]
  keys: string[]
  metrics: WheelMetrics
  position: SharedValue<number>
  transitionIndex: number
  preparationIndex: number
  targetArtwork: RefObject<ComponentRef<typeof View> | null>
  transitioning: boolean
  onInitialReady: () => void
  prepared: boolean
  focused: boolean
  currentTrackIndex: number
  playback: PlaybackIndicatorState
}) {
  const count = tracks.length
  const [center, setCenter] = useState(preparationIndex)
  useAnimatedReaction(
    () => (focused ? wheelWindowCenter(position.value, count) : null),
    (next, previous) => {
      if (next !== null && next !== previous) scheduleOnRN(setCenter, next)
    },
  )
  const indices = wheelWindowIndices(prepared ? center : preparationIndex, count, prepared)

  return indices.map((index) => (
    <WheelRow
      key={keys[index]}
      track={tracks[index]}
      index={index}
      metrics={metrics}
      position={position}
      artworkRef={index === transitionIndex ? targetArtwork : undefined}
      hideArtwork={transitioning && index === transitionIndex}
      playback={!transitioning && index === currentTrackIndex ? playback : undefined}
      animatePlayback={focused && index === currentTrackIndex}
      onLayout={!prepared && index === preparationIndex ? onInitialReady : undefined}
    />
  ))
})

export function TrackWheel({
  tracks,
  active = true,
  collectionKey,
  initialIndex = 0,
  scrollPosition: externalScrollPosition,
  leadingSpace,
  topOverlap = 0,
  focusRequest,
  currentTrackIndex = -1,
  trackMenuSource,
  summaryStatus,
  onPlay,
}: {
  tracks: PlayerTrack[]
  active?: boolean
  collectionKey?: string
  initialIndex?: number
  scrollPosition?: SharedValue<number>
  leadingSpace?: SharedValue<number>
  topOverlap?: number
  focusRequest?: {
    index: number
  }
  currentTrackIndex?: number
  trackMenuSource?: TrackMenuSource
  summaryStatus?: SummaryStatus
  onPlay: (index: number) => void
}) {
  const t = useTranslation()

  const isScreenFocused = useIsFocused()
  const isFocused = active && isScreenFocused
  const playback = usePlayerStore((state) =>
    playbackIndicatorState(state.isPlaying, state.playRequested),
  )
  const hasBeenFocused = useRef(isFocused)
  const { width: windowWidth, height: windowHeight } = useWindowDimensions()
  const insets = useSafeAreaInsets()
  const [startIndex, setStartIndex] = useState(() => wheelIndex(initialIndex, tracks.length))
  const internalPosition = useSharedValue(startIndex)
  const position = externalScrollPosition ?? internalPosition
  const [viewport, setViewport] = useState({
    width: 0,
    height: 0,
  })
  const [firstBatchKey, setFirstBatchKey] = useState<string | null>(null)
  const keys = useMemo(
    () =>
      trackMenuSource?.kind === 'album' && tracks.every((t) => t.albumRowKey)
        ? tracks.map((t) => t.albumRowKey ?? t.id)
        : trackKeys(tracks),
    [
      tracks,
      trackMenuSource?.kind,
    ],
  )
  const [selection, setSelection] = useState(() => ({
    index: startIndex,
    key: keys[startIndex],
  }))
  const [menuKey, setMenuKey] = useState<string | null>(null)
  const sequenceKey = useMemo(
    () => JSON.stringify(keys),
    [
      keys,
    ],
  )
  const initialReady = firstBatchKey === sequenceKey
  const visibleRowsReady = initialReady && viewport.width > 0 && viewport.height > 0
  const onInitialReady = useCallback(
    () => setFirstBatchKey(sequenceKey),
    [
      sequenceKey,
    ],
  )
  // A rapid change back to a previously prepared order must still wait
  // for the new mounted row batch, rather than trusting the old ready key.
  // biome-ignore lint/correctness/useExhaustiveDependencies: Reset readiness when the mounted track order changes.
  useLayoutEffect(() => {
    setFirstBatchKey(null)
  }, [
    sequenceKey,
  ])
  const previousKeys = useRef(keys)
  const handledFocus = useRef<typeof focusRequest>(undefined)
  const { activeKey, arrive, cancel } = useCollectionTransition()
  const transitioning = isFocused && collectionKey !== undefined && activeKey === collectionKey
  const targetArtwork = useRef<ComponentRef<typeof View>>(null)
  const reducedMotion = useReducedMotion()

  const metrics = useMemo<WheelMetrics>(
    () => ({
      width: viewport.width || Math.min(540, windowWidth - insets.left - insets.right),
      height: viewport.height || windowHeight,
      // Keep the selection stationary while rows extend behind the header.
      centerY: ((viewport.height || windowHeight) + topOverlap) / 2,
      rowHeight: Math.round(
        Math.min(
          156,
          Math.max(
            128,
            (viewport.width || Math.min(540, windowWidth - insets.left - insets.right)) * 0.36,
          ),
        ),
      ),
    }),
    [
      viewport,
      topOverlap,
      windowWidth,
      windowHeight,
      insets.left,
      insets.right,
    ],
  )
  const measured = viewport.width > 0 && viewport.height > 0
  const artworkSize = wheelArtworkSize(metrics.rowHeight)
  const verticalPadding = Math.max(0, metrics.centerY - topOverlap - metrics.rowHeight / 2)
  const selectedIndex = selection.key === undefined ? -1 : keys.indexOf(selection.key)
  const focalIndex = selectedIndex >= 0 ? selectedIndex : wheelIndex(selection.index, tracks.length)
  const selectedTrack = tracks[focalIndex]
  useReleasePrefetch(isFocused ? selectedTrack : undefined)
  const menuIndex = menuKey === null ? -1 : keys.indexOf(menuKey)
  const menuTrack = tracks[menuIndex]
  const menuTiming = useMenuTiming(!!menuTrack)

  // Events cross from the UI runtime to JS. Validate their identity against
  // the committed collection before invoking a playback or menu action.
  const mountedCollection = useRef<{
    keys: string[]
    focused: boolean
    onPlay: (index: number) => void
  } | null>(null)
  useLayoutEffect(() => {
    mountedCollection.current = {
      keys,
      focused: isFocused && !transitioning,
      onPlay,
    }
    return () => {
      mountedCollection.current = null
    }
  }, [
    keys,
    isFocused,
    transitioning,
    onPlay,
  ])

  const play = useCallback((index: number, key?: string) => {
    const current = mountedCollection.current
    if (
      current?.focused &&
      current.keys[index] !== undefined &&
      (key === undefined || current.keys[index] === key)
    )
      current.onPlay(index)
  }, [])

  const openOptions = useCallback(
    (index: number, key?: string) => {
      const current = mountedCollection.current
      if (!current?.focused) return
      const currentKey = current.keys[index]
      if (currentKey !== undefined && (key === undefined || key === currentKey)) {
        menuTiming.start()
        setMenuKey(currentKey)
      }
    },
    [
      menuTiming,
    ],
  )

  const settleSelection = useCallback(
    (index: number, key: string) => {
      const current = mountedCollection.current
      if (current?.keys[index] === key && wheelIndex(position.get(), current.keys.length) === index)
        setSelection({
          index,
          key,
        })
    },
    [
      position,
    ],
  )

  const { gesture, focus } = useWheelMotion({
    position,
    keys,
    metrics,
    enabled: isFocused && visibleRowsReady && !transitioning && tracks.length > 0,
    reducedMotion,
    onSettled: settleSelection,
    onPlay: play,
    onOptions: openOptions,
  })

  // Expo Router may prepare this screen while the current track is still
  // changing. Adopt the current initial index until its first actual focus.
  useLayoutEffect(() => {
    if (hasBeenFocused.current) return
    const nextIndex = wheelIndex(initialIndex, tracks.length)
    if (nextIndex !== startIndex) {
      setStartIndex(nextIndex)
      focus(nextIndex, false)
    }
    if (isFocused) hasBeenFocused.current = true
  }, [
    initialIndex,
    tracks.length,
    startIndex,
    isFocused,
    focus,
  ])

  const summaryStyle = useAnimatedStyle(() => ({
    opacity: interpolate(
      position.value,
      [
        tracks.length - 1.6,
        tracks.length - 1,
      ],
      [
        0,
        1,
      ],
      Extrapolation.CLAMP,
    ),
  }))

  useEffect(() => {
    if (!isFocused) setMenuKey(null)
  }, [
    isFocused,
  ])

  useEffect(() => {
    if (leadingSpace && measured) leadingSpace.value = verticalPadding
  }, [
    leadingSpace,
    measured,
    verticalPadding,
  ])

  useLayoutEffect(() => {
    const previous = previousKeys.current
    previousKeys.current = keys
    if (previous.length === keys.length && previous.every((key, index) => key === keys[index]))
      return
    const previousIndex = wheelIndex(position.get(), previous.length)
    const currentIndex = keys.indexOf(previous[previousIndex])
    focus(currentIndex === -1 ? wheelIndex(previousIndex, keys.length) : currentIndex, false)
    setMenuKey(null)
  }, [
    keys,
    position,
    focus,
  ])

  useEffect(() => {
    if (!focusRequest) {
      handledFocus.current = undefined
      return
    }
    if (!isFocused || transitioning || !visibleRowsReady || handledFocus.current === focusRequest)
      return
    handledFocus.current = focusRequest
    focus(focusRequest.index)
  }, [
    focusRequest,
    isFocused,
    transitioning,
    visibleRowsReady,
    focus,
  ])

  useEffect(() => {
    if (!transitioning || !initialReady || !measured || !collectionKey || !tracks[startIndex])
      return
    let secondFrame = 0
    const firstFrame = requestAnimationFrame(() => {
      secondFrame = requestAnimationFrame(() => {
        if (targetArtwork.current)
          arrive(collectionKey, tracks[startIndex].artwork, targetArtwork.current)
      })
    })
    return () => {
      cancelAnimationFrame(firstFrame)
      cancelAnimationFrame(secondFrame)
    }
  }, [
    transitioning,
    initialReady,
    measured,
    collectionKey,
    tracks,
    startIndex,
    arrive,
  ])

  useEffect(() => {
    if (!transitioning || !collectionKey) return
    return () => cancel(collectionKey)
  }, [
    transitioning,
    collectionKey,
    cancel,
  ])

  function onAccessibilityAction(event: AccessibilityActionEvent) {
    const index = wheelIndex(position.get(), tracks.length)
    switch (event.nativeEvent.actionName) {
      case 'increment':
        focus(index + 1)
        break
      case 'decrement':
        focus(index - 1)
        break
      case 'activate':
        focus(index)
        play(index)
        break
      case 'options':
        focus(index)
        openOptions(index)
        break
    }
  }

  return (
    <View
      className='flex-1 self-center w-full max-w-[540px] overflow-hidden'
      style={{
        marginTop: -topOverlap,
      }}
      onLayout={(event) => {
        const { width, height } = event.nativeEvent.layout
        setViewport((previous) =>
          previous.width === width && previous.height === height
            ? previous
            : {
                width,
                height,
              },
        )
      }}
    >
      <GestureDetector gesture={gesture}>
        <View className='flex-1' collapsable={false}>
          {tracks.length > 0 && (
            <View className='absolute inset-0' pointerEvents='none'>
              <View
                className='absolute rounded-full bg-elevated'
                style={[
                  GlossyStyles.surface,
                  {
                    left: WHEEL_MARGIN + artworkSize / 2,
                    right: WHEEL_MARGIN,
                    top: metrics.centerY,
                    marginTop: -(artworkSize * 0.8) / 2,
                    height: artworkSize * 0.8,
                  },
                ]}
              />
              <ScrollEdgeMask fadeHeight={28} bottom={false}>
                <WheelRows
                  key={sequenceKey}
                  tracks={tracks}
                  keys={keys}
                  metrics={metrics}
                  position={position}
                  transitionIndex={startIndex}
                  preparationIndex={transitioning ? startIndex : focalIndex}
                  targetArtwork={targetArtwork}
                  transitioning={transitioning}
                  onInitialReady={onInitialReady}
                  prepared={initialReady}
                  focused={isFocused}
                  currentTrackIndex={currentTrackIndex}
                  playback={playback}
                />
              </ScrollEdgeMask>
              <View
                className='absolute rounded-full bg-surface items-center justify-center'
                style={[
                  GlossyStyles.button,
                  {
                    right: WHEEL_MARGIN + (WHEEL_OPTIONS_WIDTH - TRACK_ACTION_WIDTH) / 2,
                    top: metrics.centerY,
                    marginTop: -TRACK_ACTION_HEIGHT / 2,
                    width: TRACK_ACTION_WIDTH,
                    height: TRACK_ACTION_HEIGHT,
                  },
                ]}
              >
                <Ionicons name='ellipsis-horizontal' size={21} color={Colors.primary} />
              </View>
              <Animated.View
                className='absolute inset-x-[24px]'
                style={[
                  {
                    top: metrics.centerY,
                    marginTop: metrics.rowHeight / 2 + (summaryStatus === 'loading' ? 18 : 8),
                  },
                  summaryStyle,
                ]}
              >
                <CollectionSummary tracks={tracks} status={summaryStatus} />
              </Animated.View>
            </View>
          )}
          {selectedTrack && isFocused && visibleRowsReady && !transitioning && (
            <View
              accessible
              accessibilityRole='adjustable'
              accessibilityLabel={`${selectedTrack.title}, ${catalogCredit(t, selectedTrack)}${focalIndex === currentTrackIndex ? `, ${t(playbackIndicatorLabel(playback))}` : ''}`}
              accessibilityValue={{
                min: 1,
                max: tracks.length,
                now: focalIndex + 1,
              }}
              accessibilityActions={trackActions.map(({ name, label }) => ({
                name,
                label: t(label),
              }))}
              onAccessibilityAction={onAccessibilityAction}
              onAccessibilityTap={() => {
                const index = wheelIndex(position.get(), tracks.length)
                focus(index)
                play(index)
              }}
              pointerEvents='box-none'
              style={{
                position: 'absolute',
                top: metrics.centerY,
                marginTop: -metrics.rowHeight / 2,
                left: WHEEL_MARGIN,
                right: WHEEL_MARGIN + WHEEL_OPTIONS_WIDTH,
                height: metrics.rowHeight,
              }}
            />
          )}
          {selectedTrack && isFocused && visibleRowsReady && !transitioning && (
            <View
              accessible
              accessibilityRole='button'
              accessibilityLabel={t('Opciones de {title}', {
                title: selectedTrack.title,
              })}
              accessibilityActions={[
                {
                  name: 'activate',
                },
              ]}
              onAccessibilityAction={() => {
                const index = wheelIndex(position.get(), tracks.length)
                focus(index)
                openOptions(index)
              }}
              onAccessibilityTap={() => {
                const index = wheelIndex(position.get(), tracks.length)
                focus(index)
                openOptions(index)
              }}
              pointerEvents='box-none'
              style={{
                position: 'absolute',
                right: WHEEL_MARGIN + (WHEEL_OPTIONS_WIDTH - TRACK_ACTION_WIDTH) / 2,
                top: metrics.centerY,
                marginTop: -TRACK_ACTION_HEIGHT / 2,
                width: TRACK_ACTION_WIDTH,
                height: TRACK_ACTION_HEIGHT,
              }}
            />
          )}
        </View>
      </GestureDetector>
      <TrackOptionsMenu
        onShow={menuTiming.shown}
        track={menuTrack}
        source={trackMenuSource}
        onClose={() => setMenuKey(null)}
      />
    </View>
  )
}
