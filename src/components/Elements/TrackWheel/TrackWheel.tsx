import { Ionicons } from '@expo/vector-icons'
import { useIsFocused } from 'expo-router'
import {
  type ComponentRef,
  type RefObject,
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import { type AccessibilityActionEvent, Text, View } from 'react-native'
import { GestureDetector } from 'react-native-gesture-handler'
import Animated, {
  Extrapolation,
  interpolate,
  type SharedValue,
  useAnimatedStyle,
  useDerivedValue,
  useReducedMotion,
  useSharedValue,
} from 'react-native-reanimated'
import type { PlayerTrack } from '@/assets/mock/playerTracks'
import { Colors } from '@/components/colors'
import { Artwork, preloadArtwork } from '@/components/Elements/Artwork/Artwork'
import { useCollectionTransition } from '@/components/Elements/CollectionTransition/CollectionTransition'
import { MusicItemMenu } from '@/components/Elements/TabDock/MusicItemMenu'
import { GlossyStyles } from '@/components/glossyStyles'
import { CollectionSummary } from './CollectionSummary'
import { useWheelMotion } from './useWheelMotion'
import {
  TRACK_ACTION_HEIGHT,
  TRACK_ACTION_WIDTH,
  WHEEL_MARGIN,
  WHEEL_OPTIONS_WIDTH,
  wheelArtworkSize,
  wheelDistance,
  wheelGeometry,
  wheelIndex,
  type WheelMetrics,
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
]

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
}

const WheelRow = memo(function WheelRow({
  track,
  index,
  metrics,
  position,
  artworkRef,
  hideArtwork,
}: WheelRowProps) {
  const artworkSize = wheelArtworkSize(metrics.rowHeight)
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
      style={[
        {
          top: (metrics.height - metrics.rowHeight) / 2,
          left: WHEEL_MARGIN,
          height: metrics.rowHeight,
          width: metrics.width - WHEEL_MARGIN * 2 - WHEEL_OPTIONS_WIDTH,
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
          source={track.artwork}
          size={artworkSize}
          resizeMode='cover'
          className='w-full h-full rounded-full'
        />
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
          {track.artist}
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
  targetArtwork,
  transitioning,
}: {
  tracks: PlayerTrack[]
  keys: string[]
  metrics: WheelMetrics
  position: SharedValue<number>
  transitionIndex: number
  targetArtwork: RefObject<ComponentRef<typeof View> | null>
  transitioning: boolean
}) {
  return tracks.map((track, index) => (
    <WheelRow
      key={keys[index]}
      track={track}
      index={index}
      metrics={metrics}
      position={position}
      artworkRef={index === transitionIndex ? targetArtwork : undefined}
      hideArtwork={transitioning && index === transitionIndex}
    />
  ))
})

export function TrackWheel({
  tracks,
  collectionKey,
  initialIndex = 0,
  scrollPosition: externalScrollPosition,
  leadingSpace,
  focusRequest,
  playingTrackId,
  onPlay,
}: {
  tracks: PlayerTrack[]
  collectionKey?: string
  initialIndex?: number
  scrollPosition?: SharedValue<number>
  leadingSpace?: SharedValue<number>
  focusRequest?: {
    index: number
  }
  playingTrackId?: string
  onPlay: (index: number) => void
}) {
  const [startIndex] = useState(() => wheelIndex(initialIndex, tracks.length))
  const internalPosition = useSharedValue(startIndex)
  const position = externalScrollPosition ?? internalPosition
  const [viewport, setViewport] = useState({
    width: 0,
    height: 0,
  })
  const [ready, setReady] = useState(false)
  const [selectedIndex, setSelectedIndex] = useState(startIndex)
  const [menuKey, setMenuKey] = useState<string | null>(null)
  const isFocused = useIsFocused()
  const keys = useMemo(
    () => trackKeys(tracks),
    [
      tracks,
    ],
  )
  const previousKeys = useRef(keys)
  const handledFocus = useRef<typeof focusRequest>(undefined)
  const { activeKey, arrive, cancel } = useCollectionTransition()
  const transitioning = isFocused && collectionKey !== undefined && activeKey === collectionKey
  const targetArtwork = useRef<ComponentRef<typeof View>>(null)
  const reducedMotion = useReducedMotion()

  const metrics = useMemo<WheelMetrics>(
    () => ({
      ...viewport,
      rowHeight: Math.round(Math.min(156, Math.max(128, viewport.width * 0.36))),
    }),
    [
      viewport,
    ],
  )
  const measured = metrics.width > 0 && metrics.height > 0
  const artworkSize = wheelArtworkSize(metrics.rowHeight)
  const fadeHeight = Math.min(metrics.rowHeight * 0.42, metrics.height * 0.12)
  const verticalPadding = Math.max(0, (metrics.height - metrics.rowHeight) / 2)
  const selectedTrack = tracks[selectedIndex]
  const menuIndex = menuKey === null ? -1 : keys.indexOf(menuKey)
  const menuTrack = tracks[menuIndex]
  const menuTrackPlaying = menuTrack !== undefined && menuTrack.id === playingTrackId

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

  const openOptions = useCallback((index: number, key?: string) => {
    const current = mountedCollection.current
    if (!current?.focused) return
    const currentKey = current.keys[index]
    if (currentKey !== undefined && (key === undefined || key === currentKey))
      setMenuKey(currentKey)
  }, [])

  const settleSelection = useCallback(
    (index: number, key: string) => {
      const current = mountedCollection.current
      if (current?.keys[index] === key && wheelIndex(position.get(), current.keys.length) === index)
        setSelectedIndex(index)
    },
    [
      position,
    ],
  )

  const { gesture, focus } = useWheelMotion({
    position,
    keys,
    metrics,
    enabled: isFocused && ready && !transitioning && tracks.length > 0,
    reducedMotion,
    onSettled: settleSelection,
    onPlay: play,
    onOptions: openOptions,
  })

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

  useEffect(() => {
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
    if (!isFocused || transitioning || !ready || handledFocus.current === focusRequest) return
    handledFocus.current = focusRequest
    focus(focusRequest.index)
  }, [
    focusRequest,
    isFocused,
    transitioning,
    ready,
    focus,
  ])

  useEffect(() => {
    if (!transitioning || !ready || !collectionKey || !tracks[startIndex]) return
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
    ready,
    collectionKey,
    tracks,
    startIndex,
    arrive,
  ])

  useEffect(
    () => () => {
      if (collectionKey) cancel(collectionKey)
    },
    [
      collectionKey,
      cancel,
    ],
  )

  useEffect(() => {
    const sources = new Map<PlayerTrack['artwork'], number>()
    tracks.forEach((track, index) => {
      const distance = Math.abs(index - startIndex)
      const previous = sources.get(track.artwork)
      if (previous === undefined || distance < previous) sources.set(track.artwork, distance)
    })
    const ordered = [
      ...sources.entries(),
    ]
      .sort((a, b) => a[1] - b[1])
      .map(([source]) => source)
    let canceled = false
    async function prewarm() {
      for (let i = 0; i < ordered.length && !canceled; i += 3) {
        await Promise.all(ordered.slice(i, i + 3).map(preloadArtwork))
      }
    }
    void prewarm()
    return () => {
      canceled = true
    }
  }, [
    tracks,
    startIndex,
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
          {measured && tracks.length > 0 && (
            <View className='absolute inset-0' pointerEvents='none' onLayout={() => setReady(true)}>
              <View
                className='absolute rounded-full bg-elevated'
                style={[
                  GlossyStyles.surface,
                  {
                    left: WHEEL_MARGIN + artworkSize / 2,
                    right: WHEEL_MARGIN,
                    top: (metrics.height - artworkSize * 0.8) / 2,
                    height: artworkSize * 0.8,
                  },
                ]}
              />
              <WheelRows
                tracks={tracks}
                keys={keys}
                metrics={metrics}
                position={position}
                transitionIndex={startIndex}
                targetArtwork={targetArtwork}
                transitioning={transitioning}
              />
              <View
                className='absolute rounded-full bg-surface items-center justify-center'
                style={[
                  GlossyStyles.button,
                  {
                    right: WHEEL_MARGIN + (WHEEL_OPTIONS_WIDTH - TRACK_ACTION_WIDTH) / 2,
                    top: (metrics.height - TRACK_ACTION_HEIGHT) / 2,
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
                    top: metrics.height / 2 + metrics.rowHeight / 2 + 8,
                  },
                  summaryStyle,
                ]}
              >
                <CollectionSummary tracks={tracks} />
              </Animated.View>
            </View>
          )}
          {selectedTrack && isFocused && ready && !transitioning && (
            <View
              accessible
              accessibilityRole='adjustable'
              accessibilityLabel={`${selectedTrack.title}, ${selectedTrack.artist}`}
              accessibilityValue={{
                min: 1,
                max: tracks.length,
                now: selectedIndex + 1,
              }}
              accessibilityActions={trackActions}
              onAccessibilityAction={onAccessibilityAction}
              onAccessibilityTap={() => {
                const index = wheelIndex(position.get(), tracks.length)
                focus(index)
                play(index)
              }}
              pointerEvents='box-none'
              style={{
                position: 'absolute',
                top: (metrics.height - metrics.rowHeight) / 2,
                left: WHEEL_MARGIN,
                right: WHEEL_MARGIN + WHEEL_OPTIONS_WIDTH,
                height: metrics.rowHeight,
              }}
            />
          )}
          {selectedTrack && isFocused && ready && !transitioning && (
            <View
              accessible
              accessibilityRole='button'
              accessibilityLabel={`Opciones de ${selectedTrack.title}`}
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
                top: (metrics.height - TRACK_ACTION_HEIGHT) / 2,
                width: TRACK_ACTION_WIDTH,
                height: TRACK_ACTION_HEIGHT,
              }}
            />
          )}
        </View>
      </GestureDetector>
      <View
        pointerEvents='none'
        className='absolute inset-x-0 top-0 z-20'
        style={{
          height: fadeHeight,
          backgroundImage: `linear-gradient(to bottom, ${Colors.background} 0%, ${Colors.background}e6 18%, ${Colors.background}00 100%)`,
        }}
      />
      <View
        pointerEvents='none'
        className='absolute inset-x-0 bottom-0 z-20'
        style={{
          height: fadeHeight,
          backgroundImage: `linear-gradient(to top, ${Colors.background} 0%, ${Colors.background}e6 18%, ${Colors.background}00 100%)`,
        }}
      />
      <MusicItemMenu
        item={menuTrack}
        actionLabel={menuTrackPlaying ? 'Pausar' : 'Reproducir'}
        icon={menuTrackPlaying ? 'pause-outline' : 'play-outline'}
        onClose={() => setMenuKey(null)}
        onSelect={() => {
          setMenuKey(null)
          if (menuKey !== null && menuIndex >= 0) play(menuIndex, menuKey)
        }}
      />
    </View>
  )
}
