import { Ionicons } from '@expo/vector-icons'
import type { LegendListRenderItemProps } from '@legendapp/list/react-native'
import { AnimatedLegendList } from '@legendapp/list/reanimated'
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Pressable, StyleSheet, Text, View } from 'react-native'
import { GestureDetector, usePanGesture } from 'react-native-gesture-handler'
import Animated, {
  type SharedValue,
  scrollTo,
  useAnimatedRef,
  useAnimatedStyle,
  useFrameCallback,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated'
import { scheduleOnRN } from 'react-native-worklets'
import type { PlayerTrack } from '@/assets/mock/playerTracks'
import { Colors } from '@/components/colors'
import { Artwork } from '@/components/Elements/Artwork/Artwork'
import { GlossyStyles } from '@/components/glossyStyles'
import { getUpcomingQueueIndices, usePlayerStore } from '@/store/player'

const ROW_HEIGHT = 64
const HANDLE_WIDTH = 32
const foregroundColor = '#ffffff'
const secondaryColor = 'rgba(255, 255, 255, 0.76)'
const keyExtractor = (entry: QueueEntry) => entry.key
const fixedItemSize = () => ROW_HEIGHT

type QueueEntry = {
  index: number
  key: string
  track: PlayerTrack
}
type QueueRowProps = {
  entry: QueueEntry
  position: number
  onPlay?: (entry: QueueEntry) => void
  onRemove?: (entry: QueueEntry) => void
  onMove?: (from: number, to: number) => void
}

function QueueRowContent({ entry, position, onPlay, onRemove, onMove }: QueueRowProps) {
  const { track } = entry
  return (
    <View className='flex-row items-center gap-[8px]' style={styles.row}>
      <View
        style={styles.handle}
        accessible={onMove !== undefined}
        accessibilityRole='adjustable'
        accessibilityLabel={`Reordenar ${track.title}`}
        accessibilityActions={[
          {
            name: 'increment',
            label: 'Mover hacia abajo',
          },
          {
            name: 'decrement',
            label: 'Mover hacia arriba',
          },
        ]}
        onAccessibilityAction={(event) =>
          onMove?.(position, position + (event.nativeEvent.actionName === 'increment' ? 1 : -1))
        }
      >
        <Ionicons name='reorder-three-outline' size={24} color={secondaryColor} />
      </View>
      <Pressable
        className='flex-1 min-w-0 flex-row items-center gap-[10px]'
        accessibilityRole='button'
        accessibilityLabel={`Reproducir ${track.title}`}
        onPress={() => onPlay?.(entry)}
      >
        <Artwork source={track.artwork} size={44} className='w-[44px] h-[44px] rounded-[6px]' />
        <View className='flex-1 min-w-0 gap-[3px]'>
          <Text
            className='font-inter-semibold text-[14px]'
            style={styles.foregroundText}
            numberOfLines={1}
          >
            {track.title}
          </Text>
          <Text
            className='font-inter-regular text-[12px]'
            style={styles.secondaryText}
            numberOfLines={1}
          >
            {track.artist} · {track.albumTitle}
          </Text>
        </View>
      </Pressable>
      <Pressable
        style={styles.removeButton}
        accessibilityRole='button'
        accessibilityLabel={`Quitar ${track.title} de la cola`}
        onPress={() => onRemove?.(entry)}
      >
        <Ionicons name='close' size={19} color={secondaryColor} />
      </Pressable>
    </View>
  )
}

const QueueRow = memo(function QueueRow({
  dragFrom,
  dragTarget,
  position,
  ...props
}: QueueRowProps & {
  dragFrom: SharedValue<number>
  dragTarget: SharedValue<number>
}) {
  const style = useAnimatedStyle(() => {
    const from = dragFrom.value
    const target = dragTarget.value
    const index = position
    const shift =
      from < 0
        ? 0
        : from < index && index <= target
          ? -ROW_HEIGHT
          : target <= index && index < from
            ? ROW_HEIGHT
            : 0
    return {
      opacity: from === index ? 0 : 1,
      transform: [
        {
          translateY:
            from < 0
              ? 0
              : withTiming(shift, {
                  duration: 100,
                }),
        },
      ],
    }
  })
  return (
    <Animated.View style={style}>
      <QueueRowContent {...props} position={position} />
    </Animated.View>
  )
})

export function PlayerQueue() {
  const queue = usePlayerStore((state) => state.queue)
  const trackIndex = usePlayerStore((state) => state.trackIndex)
  const shuffleOrder = usePlayerStore((state) => state.shuffleOrder)
  const repeatMode = usePlayerStore((state) => state.repeatMode)
  const clearUpcomingQueue = usePlayerStore((state) => state.clearUpcomingQueue)
  const moveUpcomingTrack = usePlayerStore((state) => state.moveUpcomingTrack)
  const toggleShuffle = usePlayerStore((state) => state.toggleShuffle)
  const cycleRepeat = usePlayerStore((state) => state.cycleRepeat)
  const rows = useMemo(() => {
    const occurrences = new Map<string, number>()
    const keys = queue.map((track) => {
      const occurrence = occurrences.get(track.id) ?? 0
      occurrences.set(track.id, occurrence + 1)
      return `${track.id}:${occurrence}`
    })
    return getUpcomingQueueIndices({
      queue,
      trackIndex,
      shuffleOrder,
    }).map((index) => ({
      index,
      key: keys[index],
      track: queue[index],
    }))
  }, [
    queue,
    shuffleOrder,
    trackIndex,
  ])
  const rowCount = rows.length

  const scrollRef = useAnimatedRef<Animated.ScrollView>()
  const scrollOffset = useSharedValue(0)
  const viewportHeight = useSharedValue(0)
  const dragFrom = useSharedValue(-1)
  const dragTarget = useSharedValue(-1)
  const touchIndex = useSharedValue(-1)
  const dragStartTop = useSharedValue(0)
  const dragTop = useSharedValue(0)
  const dragging = useSharedValue(false)
  const [dragEntry, setDragEntry] = useState<QueueEntry | null>(null)
  const dragSnapshot = useRef<{
    queue: PlayerTrack[]
    trackIndex: number
    shuffleOrder: number[] | null
  } | null>(null)
  const sharedValues = useMemo(
    () => ({
      scrollOffset,
    }),
    [
      scrollOffset,
    ],
  )

  const beginDrag = useCallback(
    (position: number) => {
      const entry = rows[position]
      const state = usePlayerStore.getState()
      if (
        !entry ||
        state.queue !== queue ||
        state.trackIndex !== trackIndex ||
        state.shuffleOrder !== shuffleOrder
      ) {
        dragging.value = false
        dragFrom.value = -1
        dragTarget.value = -1
        return
      }
      dragSnapshot.current = {
        queue,
        trackIndex,
        shuffleOrder,
      }
      setDragEntry(entry)
    },
    [
      rows,
      queue,
      trackIndex,
      shuffleOrder,
      dragging,
      dragFrom,
      dragTarget,
    ],
  )

  const finishDrag = useCallback(
    (from: number, to: number, canceled: boolean) => {
      const snapshot = dragSnapshot.current
      const state = usePlayerStore.getState()
      if (
        !canceled &&
        snapshot &&
        snapshot.queue === state.queue &&
        snapshot.trackIndex === state.trackIndex &&
        snapshot.shuffleOrder === state.shuffleOrder
      ) {
        state.moveUpcomingTrack(from, to)
      }
      dragSnapshot.current = null
      setDragEntry(null)
      dragFrom.value = -1
      dragTarget.value = -1
    },
    [
      dragFrom,
      dragTarget,
    ],
  )

  useLayoutEffect(() => {
    const snapshot = dragSnapshot.current
    if (
      snapshot &&
      (snapshot.queue !== queue ||
        snapshot.trackIndex !== trackIndex ||
        snapshot.shuffleOrder !== shuffleOrder)
    ) {
      dragSnapshot.current = null
      setDragEntry(null)
      dragging.value = false
      dragFrom.value = -1
      dragTarget.value = -1
    } else if (!dragEntry) {
      dragging.value = false
      dragFrom.value = -1
      dragTarget.value = -1
    }
  }, [
    dragEntry,
    dragging,
    dragFrom,
    dragTarget,
    queue,
    trackIndex,
    shuffleOrder,
  ])

  const updateTarget = useCallback(() => {
    'worklet'
    const top = Math.max(0, Math.min(Math.max(0, viewportHeight.value - ROW_HEIGHT), dragTop.value))
    dragTarget.value = Math.max(
      0,
      Math.min(rowCount - 1, Math.round((top + scrollOffset.value) / ROW_HEIGHT)),
    )
  }, [
    dragTarget,
    dragTop,
    rowCount,
    scrollOffset,
    viewportHeight,
  ])

  // The handle rail owns the drag gesture while the virtualized list keeps scrolling beneath it.
  const dragGesture = usePanGesture({
    enabled: rowCount > 1,
    activeOffsetY: [
      -4,
      4,
    ],
    maxPointers: 1,
    shouldCancelWhenOutside: false,
    onBegin: (event) => {
      touchIndex.value = Math.floor((event.y + scrollOffset.value) / ROW_HEIGHT)
      dragStartTop.value = touchIndex.value * ROW_HEIGHT - scrollOffset.value
    },
    onActivate: (event) => {
      const from = touchIndex.value
      if (from < 0 || from >= rowCount || dragFrom.value >= 0) return
      dragFrom.value = from
      dragTarget.value = from
      dragTop.value = dragStartTop.value + event.translationY
      dragging.value = true
      scheduleOnRN(beginDrag, from)
    },
    onUpdate: (event) => {
      if (!dragging.value) return
      dragTop.value = dragStartTop.value + event.translationY
      updateTarget()
    },
    onDeactivate: (event) => {
      if (!dragging.value) return
      dragging.value = false
      scheduleOnRN(finishDrag, dragFrom.value, dragTarget.value, event.canceled)
    },
  })

  const autoScroll = useFrameCallback((frame) => {
    'worklet'
    if (!dragging.value || viewportHeight.value <= 0) return
    const threshold = 40
    const top = dragTop.value
    const bottom = viewportHeight.value - top - ROW_HEIGHT
    const direction =
      top < threshold
        ? -Math.min(1, (threshold - top) / threshold)
        : bottom < threshold
          ? Math.min(1, (threshold - bottom) / threshold)
          : 0
    if (direction === 0) return
    const maxOffset = Math.max(0, rowCount * ROW_HEIGHT - viewportHeight.value)
    const nextOffset = Math.max(
      0,
      Math.min(
        maxOffset,
        scrollOffset.value +
          (direction * 480 * Math.min(32, frame.timeSincePreviousFrame ?? 16)) / 1000,
      ),
    )
    if (nextOffset === scrollOffset.value) return
    scrollTo(scrollRef, 0, nextOffset, false)
    scrollOffset.value = nextOffset
    updateTarget()
  }, false)

  useEffect(() => {
    autoScroll.setActive(dragEntry !== null)
    return () => autoScroll.setActive(false)
  }, [
    autoScroll,
    dragEntry,
  ])

  const overlayStyle = useAnimatedStyle(() => ({
    transform: [
      {
        translateY: Math.max(
          0,
          Math.min(Math.max(0, viewportHeight.value - ROW_HEIGHT), dragTop.value),
        ),
      },
    ],
  }))

  const playEntry = useCallback((entry: QueueEntry) => {
    const state = usePlayerStore.getState()
    if (
      state.queue[entry.index] === entry.track &&
      getUpcomingQueueIndices(state).includes(entry.index)
    )
      state.playQueueTrack(entry.index)
  }, [])
  const removeEntry = useCallback((entry: QueueEntry) => {
    const state = usePlayerStore.getState()
    if (state.queue[entry.index] === entry.track) state.removeFromQueue(entry.index)
  }, [])

  const renderItem = useCallback(
    ({ item, index }: LegendListRenderItemProps<QueueEntry>) => (
      <QueueRow
        entry={item}
        position={index}
        dragFrom={dragFrom}
        dragTarget={dragTarget}
        onPlay={playEntry}
        onRemove={removeEntry}
        onMove={moveUpcomingTrack}
      />
    ),
    [
      dragFrom,
      dragTarget,
      playEntry,
      removeEntry,
      moveUpcomingTrack,
    ],
  )

  return (
    <View className='flex-1 min-h-0 self-stretch gap-[10px]' pointerEvents='box-none'>
      <View className='flex-row items-center gap-[10px] mb-[12px]' pointerEvents='box-none'>
        <Pressable
          className='flex-1 h-[36px] rounded-full items-center justify-center'
          style={
            shuffleOrder ? GlossyStyles.translucentSelectedButton : GlossyStyles.translucentButton
          }
          accessibilityRole='button'
          accessibilityLabel='Reproducción aleatoria'
          accessibilityState={{
            selected: shuffleOrder !== null,
          }}
          onPress={toggleShuffle}
        >
          <Ionicons
            name='shuffle'
            size={22}
            color={shuffleOrder ? Colors.primary : foregroundColor}
          />
        </Pressable>
        <Pressable
          className='flex-1 h-[36px] rounded-full flex-row items-center justify-center gap-[4px]'
          style={
            repeatMode !== 'off'
              ? GlossyStyles.translucentSelectedButton
              : GlossyStyles.translucentButton
          }
          accessibilityRole='button'
          accessibilityLabel={
            repeatMode === 'one'
              ? 'Repetir canción'
              : repeatMode === 'all'
                ? 'Repetir cola'
                : 'Repetición desactivada'
          }
          accessibilityState={{
            selected: repeatMode !== 'off',
          }}
          onPress={cycleRepeat}
        >
          <Ionicons
            name='repeat'
            size={22}
            color={repeatMode !== 'off' ? Colors.primary : foregroundColor}
          />
          {repeatMode === 'one' && (
            <Text className='font-inter-semibold text-[12px] text-primary'>1</Text>
          )}
        </Pressable>
      </View>
      <View className='flex-row items-center justify-between' pointerEvents='box-none'>
        <Text
          className='font-inter-semibold text-[16px]'
          style={styles.secondaryText}
          accessibilityRole='header'
        >
          Playing Next
        </Text>
        <Pressable
          disabled={!rows.length || dragEntry !== null}
          className='rounded-full px-[12px] py-[6px] disabled:opacity-40'
          accessibilityRole='button'
          accessibilityLabel='Borrar próximas canciones'
          onPress={clearUpcomingQueue}
        >
          <Text className='font-inter-medium text-[13px]' style={styles.secondaryText}>
            Clear
          </Text>
        </Pressable>
      </View>
      <View
        className='flex-1 min-h-0 relative overflow-hidden'
        onLayout={(event) => {
          viewportHeight.value = event.nativeEvent.layout.height
        }}
      >
        <AnimatedLegendList
          data={rows}
          keyExtractor={keyExtractor}
          renderItem={renderItem}
          getFixedItemSize={fixedItemSize}
          estimatedItemSize={ROW_HEIGHT}
          drawDistance={180}
          recycleItems
          maintainVisibleContentPosition={false}
          refScrollView={scrollRef}
          sharedValues={sharedValues}
          scrollEnabled={dragEntry === null}
          showsVerticalScrollIndicator={false}
          ListEmptyComponent={
            <Text
              className='font-inter-regular text-[13px] text-center py-[20px]'
              style={styles.secondaryText}
            >
              No hay canciones en cola
            </Text>
          }
          style={{
            flex: 1,
          }}
        />
        {dragEntry && (
          <Animated.View
            pointerEvents='none'
            style={[
              styles.dragOverlay,
              GlossyStyles.darkSurface,
              overlayStyle,
            ]}
          >
            <QueueRowContent entry={dragEntry} position={0} />
          </Animated.View>
        )}
        {rows.length > 1 && (
          <GestureDetector gesture={dragGesture}>
            <View
              style={styles.dragRail}
              collapsable={false}
              accessibilityElementsHidden
              importantForAccessibility='no-hide-descendants'
            />
          </GestureDetector>
        )}
      </View>
    </View>
  )
}

const styles = StyleSheet.create({
  foregroundText: {
    color: foregroundColor,
  },
  secondaryText: {
    color: secondaryColor,
  },
  row: {
    height: ROW_HEIGHT,
  },
  handle: {
    width: HANDLE_WIDTH,
    alignItems: 'center',
    justifyContent: 'center',
    height: ROW_HEIGHT,
  },
  removeButton: {
    width: 30,
    height: 34,
    alignItems: 'center',
    justifyContent: 'center',
  },
  dragOverlay: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    height: ROW_HEIGHT,
    borderRadius: 12,
    zIndex: 2,
  },
  dragRail: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    left: 0,
    width: HANDLE_WIDTH,
    zIndex: 3,
  },
})
