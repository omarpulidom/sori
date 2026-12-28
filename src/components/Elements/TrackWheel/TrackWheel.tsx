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
  useAnimatedStyle,
  useDerivedValue,
  useReducedMotion,
  useSharedValue,
} from 'react-native-reanimated'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { Colors } from '@/components/colors'
import { Artwork, preloadArtwork, useTrackArtwork } from '@/components/Elements/Artwork/Artwork'
import { useCollectionTransition } from '@/components/Elements/CollectionTransition/CollectionTransition'
import {
  type TrackMenuSource,
  TrackOptionsMenu,
} from '@/components/Elements/OptionsMenu/TrackOptionsMenu'
import { ScrollEdgeMask } from '@/components/Elements/ScrollEdgeMask'
import { GlossyStyles } from '@/components/glossyStyles'
import { catalogCredit, useTranslation } from '@/lib/i18n'
import type { PlayerTrack } from '@/lib/musicData'
import { CollectionSummary } from './CollectionSummary'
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
  onLayout?: () => void
}

const WheelRow = memo(function WheelRow({
  track,
  index,
  metrics,
  position,
  artworkRef,
  hideArtwork,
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

const INITIAL_ROWS = 9
const ROW_BATCH_SIZE = 16

function prioritizedRows(count: number, center: number) {
  return Array.from(
    {
      length: count,
    },
    (_, index) => index,
  ).sort((a, b) => Math.abs(a - center) - Math.abs(b - center))
}

type RowBatch = {
  indices: number[]
  marker: number
  revision: number
}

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
  onPrepared,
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
  onPrepared: () => void
}) {
  const order = useMemo(
    () => prioritizedRows(tracks.length, preparationIndex),
    [
      tracks.length,
      preparationIndex,
    ],
  )
  const [batch, setBatch] = useState<RowBatch>(() => {
    const indices = order.slice(0, INITIAL_ROWS)
    return {
      indices,
      marker: indices.at(-1) ?? -1,
      revision: 0,
    }
  })
  const [confirmedRevision, setConfirmedRevision] = useState(-1)

  // A prefetched screen may receive a new initial song before it is opened.
  // Keep its prepared rows and add the new focal neighborhood immediately.
  useLayoutEffect(() => {
    setBatch((previous) => {
      const initial = order
        .slice(0, INITIAL_ROWS)
        .filter((index) => !previous.indices.includes(index))
      if (!initial.length) return previous
      return {
        indices: [
          ...previous.indices,
          ...initial,
        ],
        marker: initial[initial.length - 1],
        revision: previous.revision + 1,
      }
    })
  }, [
    order,
  ])

  const confirmBatch = useCallback(() => {
    setConfirmedRevision((previous) => Math.max(previous, batch.revision))
  }, [
    batch.revision,
  ])

  useEffect(() => {
    if (confirmedRevision !== batch.revision) return
    onInitialReady()
    if (batch.indices.length >= tracks.length) {
      onPrepared()
      return
    }
    // Prepare the remaining rows during idle time, including during entry.
    // Use smaller batches while the artwork transition is running.
    const idle = requestIdleCallback(
      () => {
        setBatch((previous) => {
          if (previous.revision !== batch.revision) return previous
          const existing = new Set(previous.indices)
          const additions = order
            .filter((index) => !existing.has(index))
            .slice(0, transitioning ? ROW_BATCH_SIZE / 2 : ROW_BATCH_SIZE)
          if (!additions.length) return previous
          return {
            indices: [
              ...previous.indices,
              ...additions,
            ],
            marker: additions[additions.length - 1],
            revision: previous.revision + 1,
          }
        })
      },
      {
        timeout: transitioning ? 250 : 120,
      },
    )
    return () => cancelIdleCallback(idle)
  }, [
    batch,
    confirmedRevision,
    order,
    tracks.length,
    transitioning,
    onInitialReady,
    onPrepared,
  ])

  const indices = useMemo(
    () =>
      [
        ...batch.indices,
      ].sort((a, b) => a - b),
    [
      batch.indices,
    ],
  )

  return indices.map((index) => (
    <WheelRow
      key={keys[index]}
      track={tracks[index]}
      index={index}
      metrics={metrics}
      position={position}
      artworkRef={index === transitionIndex ? targetArtwork : undefined}
      hideArtwork={transitioning && index === transitionIndex}
      onLayout={index === batch.marker ? confirmBatch : undefined}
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
  trackMenuSource,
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
  playingTrackId?: string
  trackMenuSource?: TrackMenuSource
  onPlay: (index: number) => void
}) {
  const t = useTranslation()

  const isScreenFocused = useIsFocused()
  const isFocused = active && isScreenFocused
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
  const [preparedKey, setPreparedKey] = useState<string | null>(null)
  const [selection, setSelection] = useState(() => ({
    index: startIndex,
    key: trackKeys(tracks)[startIndex],
  }))
  const [menuKey, setMenuKey] = useState<string | null>(null)
  const keys = useMemo(
    () => trackKeys(tracks),
    [
      tracks,
    ],
  )
  const sequenceKey = useMemo(
    () => JSON.stringify(keys),
    [
      keys,
    ],
  )
  const initialReady = firstBatchKey === sequenceKey
  const ready = preparedKey === sequenceKey && viewport.width > 0 && viewport.height > 0
  const visibleRowsReady = initialReady && viewport.width > 0 && viewport.height > 0
  const onInitialReady = useCallback(
    () => setFirstBatchKey(sequenceKey),
    [
      sequenceKey,
    ],
  )
  const onPrepared = useCallback(
    () => setPreparedKey(sequenceKey),
    [
      sequenceKey,
    ],
  )
  // A rapid change back to a previously prepared order must still wait
  // for the new mounted row batch, rather than trusting the old ready key.
  // biome-ignore lint/correctness/useExhaustiveDependencies: Reset readiness when the mounted track order changes.
  useLayoutEffect(() => {
    setFirstBatchKey(null)
    setPreparedKey(null)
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
  const menuIndex = menuKey === null ? -1 : keys.indexOf(menuKey)
  const menuTrack = tracks[menuIndex]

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
    panEnabled: ready,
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
                  preparationIndex={transitioning || ready ? startIndex : focalIndex}
                  targetArtwork={targetArtwork}
                  transitioning={transitioning}
                  onInitialReady={onInitialReady}
                  onPrepared={onPrepared}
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
                    marginTop: metrics.rowHeight / 2 + 8,
                  },
                  summaryStyle,
                ]}
              >
                <CollectionSummary tracks={tracks} />
              </Animated.View>
            </View>
          )}
          {selectedTrack && isFocused && visibleRowsReady && !transitioning && (
            <View
              accessible
              accessibilityRole='adjustable'
              accessibilityLabel={`${selectedTrack.title}, ${catalogCredit(t, selectedTrack)}`}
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
        track={menuTrack}
        source={trackMenuSource}
        onClose={() => setMenuKey(null)}
      />
    </View>
  )
}
