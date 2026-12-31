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
  type SharedValue,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated'
import { scheduleOnRN } from 'react-native-worklets'
import { Colors } from '@/components/colors'
import { Pressable } from '@/components/Elements/Pressable'
import { GlossyStyles } from '@/components/glossyStyles'
import { useTranslation } from '@/lib/i18n'
import type { PlayerTrack } from '@/lib/musicData'
import { usePlayerStore } from '@/store/player'

const actionWidth = 112
const actionGap = 6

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
  const t = useTranslation()
  const slide = useAnimatedStyle(() => ({
    transform: [
      {
        translateX: Math.max(0, width + translation.value),
      },
    ],
  }))

  return (
    <Animated.View
      className='absolute right-0 top-0 bottom-0 flex-row items-center'
      style={[
        {
          width,
          gap: actionGap,
          paddingLeft: actionGap,
        },
        slide,
      ]}
      pointerEvents={open ? 'auto' : 'none'}
      accessibilityElementsHidden={!open}
      importantForAccessibility={open ? 'auto' : 'no-hide-descendants'}
    >
      <Pressable
        accessibilityRole='button'
        accessibilityLabel={t('Poner a continuación')}
        onPress={() => {
          usePlayerStore.getState().playNext([
            track,
          ])
          close()
        }}
        className='min-h-[44px] items-center justify-center rounded-full px-[5px] py-[2px]'
        style={[
          GlossyStyles.selected,
          {
            width: actionWidth,
          },
        ]}
      >
        <Ionicons name='play-forward-outline' size={18} color={Colors.primary} />
        <Text className='text-center font-inter-semibold text-[11px] text-primary'>
          {t('Poner a continuación')}
        </Text>
      </Pressable>
      {hasQueue && (
        <Pressable
          accessibilityRole='button'
          accessibilityLabel={t('Agregar a la fila')}
          onPress={() => {
            usePlayerStore.getState().addToQueue([
              track,
            ])
            close()
          }}
          className='min-h-[44px] items-center justify-center rounded-full px-[5px] py-[2px]'
          style={[
            GlossyStyles.button,
            {
              width: actionWidth,
            },
          ]}
        >
          <Ionicons name='add-outline' size={18} color={Colors.primary} />
          <Text className='text-center font-inter-semibold text-[11px] text-primary'>
            {t('Agregar a la fila')}
          </Text>
        </Pressable>
      )}
    </Animated.View>
  )
}

type SwipeSelection = {
  index: number
  track: PlayerTrack
  open: boolean
}

export function useTrackQueueSwipe(
  list: React.RefObject<LegendListRef | null>,
  trackAt: (index: number) => PlayerTrack | undefined,
  enabled: boolean,
) {
  const hasQueue = usePlayerStore((state) => state.queue.length > 0)
  const width = (actionWidth + actionGap) * (hasQueue ? 2 : 1)
  const translation = useSharedValue(0)
  const dragging = useSharedValue(false)
  const [selection, setSelection] = useState<SwipeSelection>()
  const pending = useRef<{
    open?: boolean
    resolved: boolean
  } | null>(null)
  const config = useRef<{
    trackAt: typeof trackAt
    width: number
  } | null>(null)

  const close = useCallback(() => {
    pending.current = null
    dragging.value = false
    translation.value = 0
    setSelection(undefined)
  }, [
    dragging,
    translation,
  ])

  useLayoutEffect(() => {
    close()
    config.current = enabled
      ? {
          trackAt,
          width,
        }
      : null
    return () => {
      pending.current = null
      config.current = null
    }
  }, [
    close,
    enabled,
    trackAt,
    width,
  ])

  const begin = (x: number, y: number) => {
    const state = list.current?.getState()
    const swipeConfig = config.current
    if (!state || state.start < 0 || !swipeConfig) return
    const request: NonNullable<typeof pending.current> = {
      resolved: false,
    }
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
          request.resolved ||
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
        request.resolved = true
        setSelection({
          index,
          track,
          open: request.open === true,
        })
      })
    }
  }

  const settle = (open: boolean) => {
    if (!open) {
      close()
      return
    }
    if (!pending.current) return
    pending.current.open = true
    setSelection(
      (row) =>
        row && {
          ...row,
          open: true,
        },
    )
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
    onActivate: (event) => {
      if (event.translationX > 0) {
        scheduleOnRN(close)
        return
      }
      dragging.value = true
      translation.value = Math.max(-width, event.translationX)
      scheduleOnRN(
        begin,
        event.absoluteX - event.translationX,
        event.absoluteY - event.translationY,
      )
    },
    onUpdate: (event) => {
      if (dragging.value) translation.value = Math.max(-width, Math.min(0, event.translationX))
    },
    onDeactivate: (event) => {
      if (!dragging.value) return
      dragging.value = false
      const open = !event.canceled && translation.value + event.velocityX * 0.05 <= -40
      if (open)
        translation.value = withTiming(-width, {
          duration: 180,
        })
      scheduleOnRN(settle, open)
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
  hasQueue,
  width,
  translation,
  close,
  children,
}: {
  selection: SwipeSelection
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
    <View style={styles.container}>
      <QueueSwipeActions
        track={selection.track}
        hasQueue={hasQueue}
        width={width}
        open={selection.open}
        translation={translation}
        close={close}
      />
      <Animated.View style={rowSlide}>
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
