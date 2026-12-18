import { useFocusEffect } from 'expo-router'
import { createContext, type ReactNode, useCallback, useContext } from 'react'
import { type FlatListProps, View } from 'react-native'
import {
  GestureDetector,
  useNativeGesture,
  usePanGesture,
  useSimultaneousGestures,
} from 'react-native-gesture-handler'
import Animated, {
  Easing,
  type SharedValue,
  useAnimatedScrollHandler,
  useAnimatedStyle,
  useDerivedValue,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { Colors } from '@/components/colors'

export const PLAYER_HEIGHT = 58
export const TAB_HEIGHT = 64
export const DOCK_GAP = 8
export const DOCK_BOTTOM = 8

type DockContextValue = {
  compact: SharedValue<number>
  progress: SharedValue<number>
}

const DockContext = createContext<DockContextValue | null>(null)

export function DockProvider({ children }: { children: ReactNode }) {
  const compact = useSharedValue(0)
  const progress = useDerivedValue(() =>
    withTiming(compact.value, {
      duration: 280,
      easing: Easing.out(Easing.cubic),
    }),
  )

  return (
    <DockContext.Provider
      value={{
        compact,
        progress,
      }}
    >
      {children}
    </DockContext.Provider>
  )
}

export function useTabDock() {
  const dock = useContext(DockContext)
  if (!dock) throw new Error('Tab dock must be used within DockProvider')
  return dock
}

type ScrollContext = {
  lastY: number
  travel: number
}

function useDockScrollBehavior() {
  const { compact } = useTabDock()
  const insets = useSafeAreaInsets()
  const panTracking = useSharedValue(false)
  const panLastY = useSharedValue(0)
  const panTravel = useSharedValue(0)
  const scrollOffset = useSharedValue(0)

  useFocusEffect(
    useCallback(() => {
      compact.value = 0
    }, [
      compact,
    ]),
  )

  const nativeScroll = useNativeGesture({})
  const verticalPan = usePanGesture({
    activeOffsetY: [
      -10,
      10,
    ],
    failOffsetX: [
      -16,
      16,
    ],
    maxPointers: 1,
    onBegin: () => {
      panLastY.value = 0
      panTravel.value = 0
    },
    onActivate: () => {
      panTracking.value = true
    },
    onUpdate: (event) => {
      const delta = panLastY.value - event.translationY
      panLastY.value = event.translationY
      if (Math.abs(delta) < 0.5) return

      const travel = panTravel.value
      panTravel.value = Math.sign(travel) === Math.sign(delta) ? travel + delta : delta

      if (panTravel.value >= 24) {
        compact.value = 1
        panTravel.value = 0
      } else if (panTravel.value <= -20) {
        compact.value = 0
        panTravel.value = 0
      }
    },
    onFinalize: () => {
      panTracking.value = false
    },
  })
  const scrollGestures = useSimultaneousGestures(nativeScroll, verticalPan)

  const scrollHandler = useAnimatedScrollHandler<ScrollContext>({
    onBeginDrag: (event, context) => {
      context.lastY = Math.max(0, event.contentOffset.y)
      context.travel = 0
    },
    onScroll: (event, context) => {
      const maximum = Math.max(0, event.contentSize.height - event.layoutMeasurement.height)
      const y = Math.max(0, Math.min(event.contentOffset.y, maximum))
      scrollOffset.value = y
      const delta = y - (context.lastY ?? y)
      context.lastY = y

      if (panTracking.value || maximum < 24) {
        context.travel = 0
        return
      }

      if (y < 8 && delta < 0) {
        compact.value = 0
        context.travel = 0
        return
      }

      if (Math.abs(delta) < 0.5) return

      const travel = context.travel ?? 0
      context.travel = Math.sign(travel) === Math.sign(delta) ? travel + delta : delta

      if (context.travel > 24 && y > 12) {
        compact.value = 1
        context.travel = 0
      } else if (context.travel < -20) {
        compact.value = 0
        context.travel = 0
      }
    },
  })

  const paddingBottom = insets.bottom + PLAYER_HEIGHT + TAB_HEIGHT + DOCK_GAP + DOCK_BOTTOM + 22
  return {
    scrollGestures,
    scrollHandler,
    scrollOffset,
    paddingBottom,
  }
}

function ScrollTopFade({
  children,
  scrollOffset,
}: {
  children: ReactNode
  scrollOffset: SharedValue<number>
}) {
  const fadeStyle = useAnimatedStyle(() => ({
    opacity: Math.min(1, scrollOffset.value / 8),
  }))

  return (
    <View className='flex-1'>
      {children}
      <Animated.View
        pointerEvents='none'
        className='absolute inset-x-0 top-0 z-20'
        style={[
          {
            height: 28,
            backgroundImage: `linear-gradient(to bottom, ${Colors.background} 0%, ${Colors.background}00 100%)`,
          },
          fadeStyle,
        ]}
      />
    </View>
  )
}

export function TabScrollView({
  children,
  contentContainerClassName,
  fadeTop = false,
}: {
  children: ReactNode
  contentContainerClassName?: string
  fadeTop?: boolean
}) {
  const { scrollGestures, scrollHandler, scrollOffset, paddingBottom } = useDockScrollBehavior()

  const content = (
    <GestureDetector gesture={scrollGestures}>
      <Animated.ScrollView
        style={{
          flex: 1,
        }}
        contentContainerStyle={{
          flexGrow: 1,
          paddingBottom,
        }}
        showsVerticalScrollIndicator={false}
        alwaysBounceVertical
        keyboardShouldPersistTaps='handled'
        onScroll={scrollHandler}
        scrollEventThrottle={16}
      >
        <View className={contentContainerClassName}>{children}</View>
      </Animated.ScrollView>
    </GestureDetector>
  )
  return fadeTop ? <ScrollTopFade scrollOffset={scrollOffset}>{content}</ScrollTopFade> : content
}

export function TabFlatList<Item>({
  contentContainerStyle,
  style,
  fadeTop = false,
  ...props
}: Pick<
  FlatListProps<Item>,
  | 'data'
  | 'renderItem'
  | 'keyExtractor'
  | 'contentContainerStyle'
  | 'style'
  | 'ListEmptyComponent'
  | 'ListFooterComponent'
> & {
  fadeTop?: boolean
}) {
  const { scrollGestures, scrollHandler, scrollOffset, paddingBottom } = useDockScrollBehavior()

  const content = (
    <GestureDetector gesture={scrollGestures}>
      <Animated.FlatList
        {...props}
        style={[
          {
            flex: 1,
          },
          style,
        ]}
        contentContainerStyle={[
          contentContainerStyle,
          {
            paddingBottom,
          },
        ]}
        showsVerticalScrollIndicator={false}
        alwaysBounceVertical
        keyboardShouldPersistTaps='handled'
        onScroll={scrollHandler}
        scrollEventThrottle={16}
      />
    </GestureDetector>
  )
  return fadeTop ? <ScrollTopFade scrollOffset={scrollOffset}>{content}</ScrollTopFade> : content
}
