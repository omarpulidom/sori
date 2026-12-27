import { Ionicons } from '@expo/vector-icons'
import type { LegendListRenderItemProps } from '@legendapp/list/react-native'
import { AnimatedLegendList } from '@legendapp/list/reanimated'
import {
  memo,
  type ReactNode,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import { Pressable, StyleSheet, Text, View } from 'react-native'
import { GestureDetector, usePanGesture } from 'react-native-gesture-handler'
import Animated, {
  type SharedValue,
  scrollTo,
  useAnimatedReaction,
  useAnimatedRef,
  useAnimatedStyle,
  useFrameCallback,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated'
import { scheduleOnRN } from 'react-native-worklets'
import { Colors } from '@/components/colors'
import {
  LIST_EDGE_BACKDROP_HEIGHT,
  ScrollEdgeBackdrop,
} from '@/components/Elements/ScrollEdgeBackdrop'
import { ScrollEdgeMask } from '@/components/Elements/ScrollEdgeMask'
import {
  QUEUE_ROW_HEIGHT,
  QUEUE_SECONDARY_COLOR,
  TRACK_ROW_CLASS,
  TRACK_ROW_HEIGHT,
  TRACK_ROW_INSET,
  TrackRowDetails,
} from '@/components/Elements/TrackRowDetails'
import { useTranslation } from '@/lib/i18n'
import type { PlayerTrack } from '@/lib/musicData'

const HANDLE_WIDTH = 36
const secondaryColor = QUEUE_SECONDARY_COLOR
const keyExtractor = (entry: ReorderableTrackEntry) => entry.key

export type ReorderableTrackEntry = {
  index: number
  key: string
  track?: PlayerTrack
}
type TrackRowProps = {
  entry: ReorderableTrackEntry
  position: number
  dark: boolean
  removalLabel: string
  onPlay?: (entry: ReorderableTrackEntry) => void
  onRemove?: (entry: ReorderableTrackEntry) => void
  onMove?: (from: number, to: number) => void
}

function TrackRowContent({
  entry,
  position,
  dark,
  removalLabel,
  onPlay,
  onRemove,
  onMove,
}: TrackRowProps) {
  const t = useTranslation()

  const { track } = entry
  const title = track?.title ?? t('Canción no disponible')
  const secondary = dark ? secondaryColor : Colors.muted
  return (
    <View
      className={dark ? 'flex-row items-center gap-[8px]' : TRACK_ROW_CLASS}
      style={{
        height: dark ? QUEUE_ROW_HEIGHT : TRACK_ROW_HEIGHT,
        marginHorizontal: dark ? 0 : TRACK_ROW_INSET,
        backgroundColor: dark ? undefined : Colors.background,
      }}
    >
      <Pressable
        className='flex-1 min-w-0 flex-row items-center gap-[10px]'
        accessibilityRole={onPlay ? 'button' : undefined}
        accessibilityLabel={
          onPlay
            ? t('Reproducir {title}', {
                title: title,
              })
            : undefined
        }
        disabled={!onPlay}
        accessible={onPlay !== undefined}
        onPress={() => onPlay?.(entry)}
      >
        <TrackRowDetails track={track} dark={dark} />
      </Pressable>
      <View
        className='flex-row items-center justify-end gap-[2px]'
        style={dark ? undefined : styles.lightActions}
      >
        <Pressable
          style={styles.removeButton}
          accessibilityRole='button'
          accessibilityLabel={t('Quitar {title} {subtitle}', {
            title: title,
            subtitle: removalLabel,
          })}
          onPress={() => onRemove?.(entry)}
        >
          <Ionicons name='close' size={23} color={secondary} />
        </Pressable>
        <View
          style={styles.handle}
          accessible={onMove !== undefined}
          accessibilityRole='adjustable'
          accessibilityLabel={t('Reordenar {title}', {
            title: title,
          })}
          accessibilityActions={[
            {
              name: 'increment',
              label: t('Mover hacia abajo'),
            },
            {
              name: 'decrement',
              label: t('Mover hacia arriba'),
            },
          ]}
          onAccessibilityAction={(event) =>
            onMove?.(position, position + (event.nativeEvent.actionName === 'increment' ? 1 : -1))
          }
        >
          <Ionicons name='reorder-three-outline' size={24} color={secondary} />
        </View>
      </View>
    </View>
  )
}

const TrackRow = memo(function TrackRow({
  dragFrom,
  dragTarget,
  position,
  ...props
}: TrackRowProps & {
  dragFrom: SharedValue<number>
  dragTarget: SharedValue<number>
}) {
  const rowHeight = props.dark ? QUEUE_ROW_HEIGHT : TRACK_ROW_HEIGHT
  const style = useAnimatedStyle(() => {
    const from = dragFrom.value
    const target = dragTarget.value
    const index = position
    const shift =
      from < 0
        ? 0
        : from < index && index <= target
          ? -rowHeight
          : target <= index && index < from
            ? rowHeight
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
      <TrackRowContent {...props} position={position} />
    </Animated.View>
  )
})

export function ReorderableTrackList({
  rows,
  onPlay,
  onRemove,
  onMove,
  isCurrent,
  dark = false,
  emptyMessage,
  header,
  footer,
  toolbar,
  collectionScrollOffset,
  bottomPadding = 0,
  bottomObstruction = 0,
}: {
  rows: ReorderableTrackEntry[]
  onPlay?: (entry: ReorderableTrackEntry) => void
  onRemove: (entry: ReorderableTrackEntry) => void
  onMove: (from: number, to: number) => void
  isCurrent: () => boolean
  dark?: boolean
  emptyMessage: string
  header?: ReactNode
  footer?: ReactNode
  toolbar?: (dragging: boolean) => ReactNode
  collectionScrollOffset?: SharedValue<number>
  bottomPadding?: number
  bottomObstruction?: number
}) {
  const t = useTranslation()
  const removalLabel = t(dark ? 'de la cola' : 'de la playlist')
  const rowCount = rows.length
  const rowHeight = dark ? QUEUE_ROW_HEIGHT : TRACK_ROW_HEIGHT
  const fixedItemSize = useCallback(
    () => rowHeight,
    [
      rowHeight,
    ],
  )

  const scrollRef = useAnimatedRef<Animated.ScrollView>()
  const scrollOffset = useSharedValue(0)
  const viewportHeight = useSharedValue(0)
  const headerHeight = useSharedValue(0)
  const footerHeight = useSharedValue(0)
  const dragFrom = useSharedValue(-1)
  const dragTarget = useSharedValue(-1)
  const touchIndex = useSharedValue(-1)
  const dragStartTop = useSharedValue(0)
  const dragTop = useSharedValue(0)
  const dragging = useSharedValue(false)
  const [dragEntry, setDragEntry] = useState<ReorderableTrackEntry | null>(null)
  const [coveredEdges, setCoveredEdges] = useState(0)
  useAnimatedReaction(
    () => {
      if (!dark || !rowCount || viewportHeight.value <= 0) return 0
      const contentHeight =
        headerHeight.value + rowCount * rowHeight + footerHeight.value + bottomPadding
      const top = scrollOffset.value > 1
      const bottom = contentHeight - scrollOffset.value - viewportHeight.value > 1
      return Number(top) + Number(bottom) * 2
    },
    (edges, previous) => {
      if (edges !== previous) scheduleOnRN(setCoveredEdges, edges)
    },
  )
  const dragSnapshot = useRef<{
    rows: ReorderableTrackEntry[]
    isCurrent: () => boolean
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
      if (!entry || !isCurrent()) {
        dragging.value = false
        dragFrom.value = -1
        dragTarget.value = -1
        return
      }
      dragSnapshot.current = {
        rows,
        isCurrent,
      }
      setDragEntry(entry)
    },
    [
      rows,
      isCurrent,
      dragging,
      dragFrom,
      dragTarget,
    ],
  )

  const finishDrag = useCallback(
    (from: number, to: number, canceled: boolean) => {
      const snapshot = dragSnapshot.current
      try {
        if (!canceled && snapshot?.isCurrent()) onMove(from, to)
      } finally {
        dragSnapshot.current = null
        setDragEntry(null)
        dragFrom.value = -1
        dragTarget.value = -1
      }
    },
    [
      dragFrom,
      dragTarget,
      onMove,
    ],
  )

  useLayoutEffect(() => {
    const snapshot = dragSnapshot.current
    if (snapshot && snapshot.rows !== rows) {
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
    rows,
  ])

  const updateTarget = useCallback(() => {
    'worklet'
    const top = Math.max(
      0,
      Math.min(Math.max(0, viewportHeight.value - bottomObstruction - rowHeight), dragTop.value),
    )
    dragTarget.value = Math.max(
      0,
      Math.min(
        rowCount - 1,
        Math.round((top + scrollOffset.value - headerHeight.value) / rowHeight),
      ),
    )
  }, [
    bottomObstruction,
    dragTarget,
    dragTop,
    headerHeight,
    rowCount,
    rowHeight,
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
      const railTop = Math.max(0, headerHeight.value - scrollOffset.value)
      touchIndex.value = Math.floor(
        (event.y + railTop + scrollOffset.value - headerHeight.value) / rowHeight,
      )
      dragStartTop.value = headerHeight.value + touchIndex.value * rowHeight - scrollOffset.value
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
    const bottom = viewportHeight.value - bottomObstruction - top - rowHeight
    const direction =
      top < threshold
        ? -Math.min(1, (threshold - top) / threshold)
        : bottom < threshold
          ? Math.min(1, (threshold - bottom) / threshold)
          : 0
    if (direction === 0) return
    const maxOffset = Math.max(
      0,
      headerHeight.value +
        rowCount * rowHeight +
        footerHeight.value +
        bottomPadding -
        viewportHeight.value,
    )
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
          Math.min(
            Math.max(0, viewportHeight.value - bottomObstruction - rowHeight),
            dragTop.value,
          ),
        ),
      },
    ],
  }))

  const railStyle = useAnimatedStyle(() => ({
    top: Math.min(viewportHeight.value, Math.max(0, headerHeight.value - scrollOffset.value)),
    bottom: Math.min(
      viewportHeight.value,
      Math.max(
        bottomObstruction,
        viewportHeight.value - (headerHeight.value + rowCount * rowHeight - scrollOffset.value),
      ),
    ),
    right: dark ? 0 : TRACK_ROW_INSET,
  }))
  useAnimatedReaction(
    () => scrollOffset.value,
    (offset) => {
      if (collectionScrollOffset) {
        collectionScrollOffset.value = Math.max(0, offset)
        if (offset < 0) scrollTo(scrollRef, 0, 0, false)
      }
    },
  )

  const renderItem = useCallback(
    ({ item, index }: LegendListRenderItemProps<ReorderableTrackEntry>) => (
      <TrackRow
        entry={item}
        position={index}
        dragFrom={dragFrom}
        dragTarget={dragTarget}
        dark={dark}
        removalLabel={removalLabel}
        onPlay={onPlay}
        onRemove={onRemove}
        onMove={onMove}
      />
    ),
    [
      dragFrom,
      dragTarget,
      dark,
      removalLabel,
      onPlay,
      onRemove,
      onMove,
    ],
  )

  const list = (
    <AnimatedLegendList
      data={rows}
      keyExtractor={keyExtractor}
      renderItem={renderItem}
      getFixedItemSize={fixedItemSize}
      estimatedItemSize={rowHeight}
      contentContainerStyle={{
        paddingBottom: bottomPadding,
      }}
      drawDistance={180}
      recycleItems
      maintainVisibleContentPosition={false}
      refScrollView={scrollRef}
      sharedValues={sharedValues}
      scrollEnabled={dragEntry === null}
      showsVerticalScrollIndicator={false}
      contentInsetAdjustmentBehavior={header ? 'never' : undefined}
      keyboardShouldPersistTaps='handled'
      automaticallyAdjustKeyboardInsets={!!header}
      ListHeaderComponent={
        header ? (
          <View
            onLayout={(event) => {
              headerHeight.value = event.nativeEvent.layout.height
            }}
          >
            {header}
          </View>
        ) : undefined
      }
      ListFooterComponent={
        footer ? (
          <View
            onLayout={(event) => {
              footerHeight.value = event.nativeEvent.layout.height
            }}
          >
            {footer}
          </View>
        ) : undefined
      }
      ListEmptyComponent={
        <Text
          className='font-inter-regular text-[13px] text-center py-[20px]'
          style={{
            color: dark ? secondaryColor : Colors.muted,
          }}
        >
          {emptyMessage}
        </Text>
      }
      style={{
        flex: 1,
      }}
    />
  )

  return (
    <View className='flex-1 min-h-0 self-stretch gap-[10px]' pointerEvents='box-none'>
      {toolbar?.(dragEntry !== null)}
      <View
        className='flex-1 min-h-0 relative overflow-hidden'
        onLayout={(event) => {
          viewportHeight.value = event.nativeEvent.layout.height
        }}
      >
        {dark ? (
          <ScrollEdgeMask
            fadeHeight={40}
            top={(coveredEdges & 1) !== 0}
            bottom={(coveredEdges & 2) !== 0}
          >
            {list}
          </ScrollEdgeMask>
        ) : (
          <>
            {list}
            {rowCount > 0 && (
              <ScrollEdgeBackdrop edge='bottom' height={LIST_EDGE_BACKDROP_HEIGHT} />
            )}
          </>
        )}
        {dragEntry && (
          <Animated.View
            pointerEvents='none'
            style={[
              styles.dragOverlay,
              {
                height: rowHeight,
              },
              overlayStyle,
            ]}
          >
            <TrackRowContent
              entry={dragEntry}
              position={0}
              dark={dark}
              removalLabel={removalLabel}
            />
          </Animated.View>
        )}
        {rows.length > 1 && (
          <GestureDetector gesture={dragGesture}>
            <Animated.View
              style={[
                styles.dragRail,
                railStyle,
              ]}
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
  lightActions: {
    width: HANDLE_WIDTH * 3 + 4,
  },
  handle: {
    width: HANDLE_WIDTH,
    alignItems: 'center',
    justifyContent: 'center',
    height: 44,
  },
  removeButton: {
    width: 36,
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
  dragOverlay: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    zIndex: 2,
  },
  dragRail: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    right: 0,
    width: HANDLE_WIDTH,
    zIndex: 3,
  },
})
