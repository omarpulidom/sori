import { Ionicons } from '@expo/vector-icons'
import type { LegendListRef } from '@legendapp/list/react-native'
import {
  type ComponentRef,
  type ReactNode,
  useCallback,
  useLayoutEffect,
  useRef,
  useState,
} from 'react'
import { StyleSheet, Text, View } from 'react-native'
import { usePanGesture } from 'react-native-gesture-handler'
import Animated, {
  Easing,
  type SharedValue,
  useAnimatedReaction,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated'
import { scheduleOnRN } from 'react-native-worklets'
import { Colors } from '@/components/colors'
import { Pressable } from '@/components/Elements/Pressable'
import { useAppAccent } from '@/components/glossyStyles'
import { useTranslation } from '@/lib/i18n'
import type { PlayerTrack } from '@/lib/musicData'
import { usePlayerStore } from '@/store/player'

const actionWidth = 92

type QueueAction = 'addToQueue' | 'playNext'

function firstQueueAction(hasQueue: boolean): QueueAction {
  return hasQueue ? 'addToQueue' : 'playNext'
}

function QueueSwipeAction({
  action,
  primary,
  onPress,
}: {
  action: QueueAction
  primary?: boolean
  onPress: () => void
}) {
  const t = useTranslation()
  const accent = useAppAccent()
  const append = action === 'addToQueue'
  const label = append ? t('Agregar a la fila') : t('Poner a continuación')
  const color = append ? Colors.onPrimary : Colors.primary
  return (
    <Pressable
      accessibilityRole='button'
      accessibilityLabel={label}
      onPress={onPress}
      className='min-h-[44px] items-center justify-center px-[5px]'
      style={[
        {
          backgroundColor: append ? accent.color : Colors.surface,
        },
        primary
          ? {
              flex: 1,
            }
          : {
              width: actionWidth,
            },
      ]}
    >
      <Ionicons name={append ? 'add-outline' : 'play-forward-outline'} size={18} color={color} />
      <Text
        className='text-center font-inter-semibold text-[11px]'
        style={{
          color,
        }}
      >
        {label}
      </Text>
    </Pressable>
  )
}

function QueueSwipeActions({
  track,
  hasQueue,
  open,
  width,
  translation,
  close,
}: {
  track: PlayerTrack
  hasQueue: boolean
  open: boolean
  width: number
  translation: SharedValue<number>
  close: () => void
}) {
  const primary = firstQueueAction(hasQueue)
  const slide = useAnimatedStyle(() => ({
    width: Math.max(width, translation.value),
    transform: [
      {
        translateX: Math.min(0, translation.value - width),
      },
    ],
  }))

  function run(action: QueueAction) {
    close()
    usePlayerStore.getState()[action]([
      track,
    ])
  }

  return (
    <Animated.View
      className='absolute left-0 top-0 bottom-0 flex-row'
      style={slide}
      pointerEvents={open ? 'auto' : 'none'}
      accessibilityElementsHidden={!open}
      importantForAccessibility={open ? 'auto' : 'no-hide-descendants'}
    >
      <QueueSwipeAction action={primary} primary onPress={() => run(primary)} />
      {hasQueue && <QueueSwipeAction action='playNext' onPress={() => run('playNext')} />}
    </Animated.View>
  )
}

type SwipeRow = {
  index: number
  track: PlayerTrack
  width: number
  top: number
  bottom: number
}

type SwipeSelection = SwipeRow & {
  open: boolean
}

type SwipeRelease = {
  distance: number
  velocity: number
}

export function useTrackQueueSwipe(
  list: React.RefObject<LegendListRef | null>,
  trackAt: (index: number) => PlayerTrack | undefined,
  enabled: boolean,
  scrollOffset: SharedValue<number>,
) {
  const hasQueue = usePlayerStore((state) => state.queue.length > 0)
  const width = actionWidth * (hasQueue ? 2 : 1)
  const translation = useSharedValue(0)
  const dragging = useSharedValue(false)
  const dragStart = useSharedValue(0)
  const menuOpen = useSharedValue(false)
  const openRowBounds = useSharedValue<{
    top: number
    bottom: number
  } | null>(null)
  const touchOrigin = useSharedValue({
    x: 0,
    y: 0,
  })
  const swipeScrollOffset = useSharedValue<number | null>(null)
  const [selection, setSelection] = useState<SwipeSelection>()
  const pending = useRef<{
    row?: SwipeRow
    release?: SwipeRelease
  } | null>(null)
  const config = useRef<{
    trackAt: typeof trackAt
    width: number
  } | null>(null)
  const closeRevision = useRef(0)

  const finishClose = useCallback((revision: number) => {
    if (revision === closeRevision.current) setSelection(undefined)
  }, [])

  const close = useCallback(() => {
    if (!pending.current) return
    pending.current = null
    dragging.value = false
    menuOpen.value = true
    openRowBounds.value = null
    swipeScrollOffset.value = null
    setSelection((row) =>
      row?.open
        ? {
            ...row,
            open: false,
          }
        : row,
    )
    const revision = ++closeRevision.current
    translation.value = withTiming(
      0,
      {
        duration: 230,
        easing: Easing.out(Easing.cubic),
      },
      (done) => {
        if (!done) return
        menuOpen.value = false
        scheduleOnRN(finishClose, revision)
      },
    )
  }, [
    dragging,
    finishClose,
    menuOpen,
    openRowBounds,
    swipeScrollOffset,
    translation,
  ])

  useAnimatedReaction(
    () =>
      swipeScrollOffset.value !== null &&
      Math.abs(scrollOffset.value - swipeScrollOffset.value) >= 8,
    (scrolled) => {
      if (!scrolled) return
      dragging.value = false
      swipeScrollOffset.value = null
      scheduleOnRN(close)
    },
  )

  useLayoutEffect(() => {
    closeRevision.current++
    dragging.value = false
    menuOpen.value = false
    openRowBounds.value = null
    swipeScrollOffset.value = null
    translation.value = 0
    setSelection(undefined)
    config.current = enabled
      ? {
          trackAt,
          width,
        }
      : null
    return () => {
      closeRevision.current++
      pending.current = null
      config.current = null
    }
  }, [
    dragging,
    enabled,
    menuOpen,
    openRowBounds,
    swipeScrollOffset,
    trackAt,
    translation,
    width,
  ])

  const finish = (row: SwipeRow, release: SwipeRelease) => {
    const swipeConfig = config.current
    if (!swipeConfig || swipeConfig.trackAt(row.index) !== row.track) {
      close()
      return
    }
    const fullDistance = Math.max(
      row.width * 0.75,
      Math.min(row.width * 0.9, swipeConfig.width + 24),
    )
    if (release.distance >= fullDistance) {
      close()
      const player = usePlayerStore.getState()
      player[firstQueueAction(player.queue.length > 0)]([
        row.track,
      ])
      return
    }
    if (release.distance + release.velocity * 0.05 < 40) {
      close()
      return
    }
    menuOpen.value = true
    openRowBounds.value = {
      top: row.top,
      bottom: row.bottom,
    }
    translation.value = withTiming(swipeConfig.width, {
      duration: 180,
    })
    setSelection({
      ...row,
      open: true,
    })
  }

  const begin = (x: number, y: number) => {
    const state = list.current?.getState()
    const swipeConfig = config.current
    if (!state || state.start < 0 || !swipeConfig) return
    closeRevision.current++
    const request: NonNullable<typeof pending.current> = {}
    pending.current = request
    setSelection(undefined)

    // Resolve the touched row only on a horizontal gesture. Normal scrolling
    // uses the same recycled rows and native view tree as a plain Legend List.
    for (let index = state.start; index <= state.end; index++) {
      const track = swipeConfig.trackAt(index)
      const row: ComponentRef<typeof View> | null | undefined = state.elementAtIndex(index)
      if (!track || !row) continue
      row.measureInWindow((left, top, rowWidth, rowHeight) => {
        if (
          pending.current !== request ||
          config.current !== swipeConfig ||
          request.row ||
          !rowWidth ||
          !rowHeight ||
          x < left ||
          x >= left + rowWidth ||
          y < top ||
          y >= top + rowHeight
        )
          return
        const current = list.current?.getState()
        if (current?.data !== state.data || current?.elementAtIndex(index) !== row) return
        request.row = {
          index,
          track,
          width: rowWidth,
          top,
          bottom: top + rowHeight,
        }
        if (request.release) finish(request.row, request.release)
        else
          setSelection({
            ...request.row,
            open: false,
          })
      })
    }
  }

  const settle = (distance: number, velocity: number, canceled: boolean, continuing: boolean) => {
    if (canceled) {
      if (continuing && pending.current?.row)
        translation.value = withTiming(width, {
          duration: 180,
        })
      else close()
      return
    }
    const request = pending.current
    if (!request) return
    request.release = {
      distance,
      velocity,
    }
    if (request.row) finish(request.row, request.release)
  }

  const gesture = usePanGesture({
    enabled,
    activeOffsetX: [
      -16,
      16,
    ],
    failOffsetY: [
      -10,
      10,
    ],
    maxPointers: 1,
    shouldCancelWhenOutside: false,
    onBegin: (event) => {
      touchOrigin.value = {
        x: event.absoluteX,
        y: event.absoluteY,
      }
    },
    onActivate: (event) => {
      const { x, y } = touchOrigin.value
      // iOS resets the pan translation when it crosses the activation threshold.
      const distance = event.absoluteX - x
      if (distance < 0) {
        scheduleOnRN(close)
        return
      }
      const continuing = menuOpen.value
      const bounds = openRowBounds.value
      if (continuing && (!bounds || y < bounds.top || y >= bounds.bottom)) return
      dragStart.value = continuing ? translation.value : 0
      dragging.value = true
      swipeScrollOffset.value = scrollOffset.value
      translation.value = dragStart.value + Math.max(0, distance)
      if (!continuing) scheduleOnRN(begin, x, y)
    },
    onUpdate: (event) => {
      if (dragging.value)
        translation.value = Math.max(0, dragStart.value + event.absoluteX - touchOrigin.value.x)
    },
    onDeactivate: (event) => {
      if (!dragging.value) return
      dragging.value = false
      scheduleOnRN(settle, translation.value, event.velocityX, event.canceled, dragStart.value > 0)
    },
  })

  return {
    gesture,
    selection,
    translation,
    width,
    hasQueue,
    close,
  }
}

export function TrackQueueSwipe({
  selection,
  horizontalInset,
  hasQueue,
  width,
  translation,
  close,
  children,
}: {
  selection: SwipeSelection
  horizontalInset: number
  hasQueue: boolean
  width: number
  translation: SharedValue<number>
  close: () => void
  children: ReactNode
}) {
  const rowSlide = useAnimatedStyle(() => ({
    transform: [
      {
        translateX: translation.value,
      },
    ],
  }))

  return (
    <View
      style={[
        styles.container,
        {
          marginHorizontal: -horizontalInset,
        },
      ]}
    >
      <QueueSwipeActions
        track={selection.track}
        hasQueue={hasQueue}
        width={width}
        open={selection.open}
        translation={translation}
        close={close}
      />
      <Animated.View
        style={[
          rowSlide,
          {
            paddingHorizontal: horizontalInset,
          },
        ]}
      >
        {children}
        {selection.open && (
          <Pressable
            accessible={false}
            importantForAccessibility='no'
            style={StyleSheet.absoluteFill}
            onPress={close}
          />
        )}
      </Animated.View>
    </View>
  )
}

const styles = StyleSheet.create({
  container: {
    overflow: 'hidden',
  },
})
