import { Ionicons } from '@expo/vector-icons'
import { type ComponentRef, type RefObject, useEffect, useRef, useState } from 'react'
import {
  Image,
  Pressable,
  type ScrollViewInstance,
  Text,
  useWindowDimensions,
  View,
} from 'react-native'
import Animated, {
  Extrapolation,
  interpolate,
  type SharedValue,
  useAnimatedReaction,
  useAnimatedScrollHandler,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
} from 'react-native-reanimated'
import { scheduleOnRN } from 'react-native-worklets'
import type { PlayerTrack } from '@/assets/mock/playerTracks'
import { Colors } from '@/components/colors'
import { useCollectionTransition } from '@/components/Elements/CollectionTransition/CollectionTransition'
import { MusicItemMenu } from '@/components/Elements/TabDock/MusicItemMenu'
import { GlossyStyles } from '@/components/glossyStyles'
import { CollectionSummary } from './CollectionSummary'

export const TRACK_ACTION_WIDTH = 50
export const TRACK_ACTION_HEIGHT = 40

type TrackRowProps = {
  track: PlayerTrack
  index: number
  rowHeight: number
  wheelWidth: number
  scrollPosition: SharedValue<number>
  selected: boolean
  artworkRef?: RefObject<ComponentRef<typeof View> | null>
  hideArtwork: boolean
  onPress: () => void
  onOptions: () => void
}

function TrackRow({
  track,
  index,
  rowHeight,
  wheelWidth,
  scrollPosition,
  selected,
  artworkRef,
  hideArtwork,
  onPress,
  onOptions,
}: TrackRowProps) {
  const artworkSize = Math.round(rowHeight * 0.79)
  const rowStyle = useAnimatedStyle(() => {
    const distance = index - scrollPosition.value
    const absolute = Math.abs(distance)
    return {
      opacity: interpolate(
        absolute,
        [
          0,
          1,
          2,
          3.2,
        ],
        [
          1,
          0.9,
          0.48,
          0.04,
        ],
        Extrapolation.CLAMP,
      ),
      zIndex: Math.round(Math.max(0, 10 - absolute * 2)),
      transform: [
        {
          translateX: Math.min(absolute * absolute * wheelWidth * 0.045, wheelWidth * 0.46),
        },
        {
          rotate: `${Math.max(-46, Math.min(46, -distance * 15))}deg`,
        },
      ],
    }
  })
  const highlightStyle = useAnimatedStyle(() => ({
    opacity: interpolate(
      Math.abs(index - scrollPosition.value),
      [
        0,
        0.25,
        0.7,
      ],
      [
        1,
        0.8,
        0,
      ],
      Extrapolation.CLAMP,
    ),
  }))

  return (
    <Animated.View
      className='flex-row items-center'
      style={[
        {
          height: rowHeight,
          width: wheelWidth - 48,
          marginLeft: 24,
          transformOrigin: 'left center',
        },
        rowStyle,
      ]}
    >
      <Animated.View
        pointerEvents='none'
        className='absolute rounded-full bg-elevated'
        style={[
          GlossyStyles.surface,
          {
            left: artworkSize / 2,
            right: 0,
            height: artworkSize * 0.8,
          },
          highlightStyle,
        ]}
      />
      <Pressable
        className='flex-1 flex-row items-center gap-[14px] min-w-0'
        accessibilityRole='button'
        accessibilityLabel={`${track.title}, ${track.artist}`}
        accessibilityState={{
          selected,
        }}
        onPress={onPress}
      >
        <View
          ref={artworkRef}
          collapsable={false}
          className='rounded-full bg-elevated border-2 border-white'
          style={{
            width: artworkSize,
            height: artworkSize,
            opacity: hideArtwork ? 0 : 1,
            boxShadow:
              '0px 4px 11px rgba(41, 55, 81, 0.18), 0px -2px 8px rgba(255, 255, 255, 0.95)',
          }}
        >
          <Image source={track.artwork} resizeMode='cover' className='w-full h-full rounded-full' />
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
      </Pressable>
      <View className='w-[78px] items-center'>
        {selected && (
          <Pressable
            className='rounded-full bg-surface items-center justify-center'
            hitSlop={4}
            style={[
              GlossyStyles.button,
              {
                width: TRACK_ACTION_WIDTH,
                height: TRACK_ACTION_HEIGHT,
              },
            ]}
            accessibilityRole='button'
            accessibilityLabel={`Opciones de ${track.title}`}
            onPress={onOptions}
          >
            <Ionicons name='ellipsis-horizontal' size={21} color={Colors.primary} />
          </Pressable>
        )}
      </View>
    </Animated.View>
  )
}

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
  const { width } = useWindowDimensions()
  const internalScrollPosition = useSharedValue(initialIndex)
  const scrollPosition = externalScrollPosition ?? internalScrollPosition
  const wheelWidth = Math.min(width, 540)
  const rowHeight = Math.round(Math.min(156, Math.max(128, wheelWidth * 0.36)))
  const [viewportHeight, setViewportHeight] = useState(0)
  const verticalPadding = Math.max(0, (viewportHeight - rowHeight) / 2)
  const fadeHeight = Math.min(rowHeight * 0.42, viewportHeight * 0.12)
  const [startIndex] = useState(initialIndex)
  const [selectedIndex, setSelectedIndex] = useState(startIndex)
  const [menuIndex, setMenuIndex] = useState<number | null>(null)
  const menuTrack = menuIndex !== null ? tracks[menuIndex] : undefined
  const menuTrackPlaying = menuTrack !== undefined && menuTrack.id === playingTrackId
  const { activeKey, arrive, cancel } = useCollectionTransition()
  const transitioning = collectionKey !== undefined && activeKey === collectionKey
  const targetArtwork = useRef<ComponentRef<typeof View>>(null)
  const scrollRef = useRef<ScrollViewInstance>(null)
  const initialized = useRef(false)
  const reducedMotion = useReducedMotion()
  const summaryStyle = useAnimatedStyle(() => ({
    opacity: interpolate(
      scrollPosition.value,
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
  const scrollHandler = useAnimatedScrollHandler({
    onScroll: (event) => {
      scrollPosition.value = event.contentOffset.y / rowHeight
    },
  })

  useAnimatedReaction(
    () => Math.max(0, Math.min(tracks.length - 1, Math.round(scrollPosition.value))),
    (index, previous) => {
      if (index !== previous) scheduleOnRN(setSelectedIndex, index)
    },
  )

  useEffect(
    () => () => {
      if (collectionKey) cancel(collectionKey)
    },
    [
      cancel,
      collectionKey,
    ],
  )

  useEffect(() => {
    if (!focusRequest || transitioning) return
    scrollRef.current?.scrollTo({
      y: focusRequest.index * rowHeight,
      animated: !reducedMotion,
    })
  }, [
    focusRequest,
    rowHeight,
    reducedMotion,
    transitioning,
  ])

  function selectTrack(index: number) {
    if (index === selectedIndex) {
      onPlay(index)
      return
    }
    scrollRef.current?.scrollTo({
      y: index * rowHeight,
      animated: !reducedMotion,
    })
  }

  function positionInitially() {
    if (initialized.current) return
    initialized.current = true
    scrollPosition.value = startIndex
    scrollRef.current?.scrollTo({
      y: startIndex * rowHeight,
      animated: false,
    })
    if (transitioning && collectionKey) {
      requestAnimationFrame(() =>
        requestAnimationFrame(() => {
          if (targetArtwork.current)
            arrive(collectionKey, tracks[startIndex].artwork, targetArtwork.current)
        }),
      )
    }
  }

  return (
    <View
      className='flex-1 self-center w-full max-w-[540px] overflow-hidden'
      onLayout={(event) => {
        const height = event.nativeEvent.layout.height
        setViewportHeight(height)
        if (leadingSpace) leadingSpace.value = Math.max(0, (height - rowHeight) / 2)
      }}
    >
      {viewportHeight > 0 && (
        <Animated.ScrollView
          ref={scrollRef}
          pointerEvents={transitioning ? 'none' : 'auto'}
          showsVerticalScrollIndicator={false}
          removeClippedSubviews={false}
          scrollEnabled={!transitioning}
          snapToInterval={rowHeight}
          decelerationRate='fast'
          bounces={false}
          overScrollMode='never'
          scrollEventThrottle={16}
          contentOffset={{
            x: 0,
            y: startIndex * rowHeight,
          }}
          contentContainerStyle={{
            paddingTop: verticalPadding,
          }}
          onContentSizeChange={positionInitially}
          onScroll={scrollHandler}
        >
          {tracks.map((track, index) => (
            <TrackRow
              key={`${track.id}-${index}`}
              track={track}
              index={index}
              rowHeight={rowHeight}
              wheelWidth={wheelWidth}
              scrollPosition={scrollPosition}
              selected={index === selectedIndex}
              artworkRef={index === startIndex ? targetArtwork : undefined}
              hideArtwork={transitioning && index === startIndex}
              onPress={() => selectTrack(index)}
              onOptions={() => setMenuIndex(index)}
            />
          ))}
          <Animated.View
            className='px-[24px] pt-[8px]'
            style={[
              {
                height: Math.max(verticalPadding, 44),
              },
              summaryStyle,
            ]}
          >
            <CollectionSummary tracks={tracks} />
          </Animated.View>
        </Animated.ScrollView>
      )}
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
        onClose={() => setMenuIndex(null)}
        onSelect={() => {
          setMenuIndex(null)
          if (menuIndex !== null) onPlay(menuIndex)
        }}
      />
    </View>
  )
}
