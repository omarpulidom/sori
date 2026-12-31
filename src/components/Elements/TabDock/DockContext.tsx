import type { LegendListRef } from '@legendapp/list/react-native'
import { AnimatedLegendList, type AnimatedLegendListProps } from '@legendapp/list/reanimated'
import { useFocusEffect, useIsFocused, useNavigation } from 'expo-router'
import {
  createContext,
  type ReactNode,
  type Ref,
  useCallback,
  useContext,
  useMemo,
  useState,
} from 'react'
import { View } from 'react-native'
import {
  GestureDetector,
  type PanGesture,
  useNativeGesture,
  usePanGesture,
  useSimultaneousGestures,
} from 'react-native-gesture-handler'
import Animated, {
  type SharedValue,
  useAnimatedReaction,
  useAnimatedScrollHandler,
  useSharedValue,
} from 'react-native-reanimated'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { scheduleOnRN } from 'react-native-worklets'
import {
  LIST_EDGE_BACKDROP_HEIGHT,
  ScrollEdgeBackdrop,
} from '@/components/Elements/ScrollEdgeBackdrop'
import { ScrollEdgeMask } from '@/components/Elements/ScrollEdgeMask'

export const PLAYER_HEIGHT = 58
export const TAB_HEIGHT = 64
export const DOCK_GAP = 8
export const DOCK_BOTTOM = 8
export const DOCK_HEIGHT = PLAYER_HEIGHT + DOCK_GAP + TAB_HEIGHT

export function getDockBottomOffset(bottomInset: number) {
  return Math.max(bottomInset, 12) + DOCK_BOTTOM
}

type DockContextValue = {
  compact: SharedValue<number>
}

const DockContext = createContext<DockContextValue | null>(null)
export const DockProgressContext = createContext<SharedValue<number> | null>(null)

export function DockProvider({ children }: { children: ReactNode }) {
  const compact = useSharedValue(0)

  const context = useMemo(
    () => ({
      compact,
    }),
    [
      compact,
    ],
  )
  return <DockContext.Provider value={context}>{children}</DockContext.Provider>
}

export function useTabDock() {
  const dock = useContext(DockContext)
  if (!dock) throw new Error('Tab dock must be used within DockProvider')
  return dock
}

export function useDockProgress() {
  const progress = useContext(DockProgressContext)
  if (!progress) throw new Error('Dock progress must be used within FloatingDockHost')
  return progress
}

export function updateDockFromPan(
  compact: SharedValue<number>,
  panTravel: SharedValue<number>,
  delta: number,
) {
  'worklet'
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
}

type ScrollContext = {
  lastY: number
  travel: number
  lastActivityAt?: number
}

function useDockScrollBehavior(
  fadeEdges: boolean,
  onScrollActivity?: () => void,
  horizontalPan?: PanGesture,
) {
  const { compact } = useTabDock()
  const insets = useSafeAreaInsets()
  const navigation = useNavigation()
  const visible = useIsFocused()
  const notifyScroll = useCallback(() => {
    if (navigation.isFocused()) onScrollActivity?.()
  }, [
    navigation,
    onScrollActivity,
  ])
  const focused = useSharedValue(false)
  const panTracking = useSharedValue(false)
  const panLastY = useSharedValue(0)
  const panTravel = useSharedValue(0)
  const scrollOffset = useSharedValue(0)

  useFocusEffect(
    useCallback(() => {
      focused.value = true
      compact.value = 0
      panTracking.value = false
      panTravel.value = 0
      return () => {
        focused.value = false
        panTracking.value = false
        panTravel.value = 0
      }
    }, [
      compact,
      focused,
      panTracking,
      panTravel,
    ]),
  )

  const nativeScroll = useNativeGesture({})
  const verticalPan = usePanGesture({
    enabled: visible,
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
      if (!focused.value) return
      const delta = panLastY.value - event.translationY
      panLastY.value = event.translationY
      updateDockFromPan(compact, panTravel, delta)
    },
    onFinalize: () => {
      panTracking.value = false
    },
  })
  const scrollGestures = useSimultaneousGestures(
    nativeScroll,
    verticalPan,
    ...(horizontalPan
      ? [
          horizontalPan,
        ]
      : []),
  )

  const scrollHandler = useAnimatedScrollHandler<ScrollContext>({
    onBeginDrag: (event, context) => {
      context.lastY = Math.max(0, event.contentOffset.y)
      context.travel = 0
    },
    onScroll: (event, context) => {
      if (onScrollActivity && focused.value) {
        const now = performance.now()
        if (now - (context.lastActivityAt ?? -Infinity) >= 64) {
          context.lastActivityAt = now
          scheduleOnRN(notifyScroll)
        }
      }
      const maximum = Math.max(0, event.contentSize.height - event.layoutMeasurement.height)
      const y = Math.max(0, Math.min(event.contentOffset.y, maximum))
      scrollOffset.value = y
      const delta = y - (context.lastY ?? y)
      context.lastY = y

      if (!focused.value || panTracking.value || maximum < 24) {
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

  const bottomInset = fadeEdges ? Math.max(insets.bottom, 12) : insets.bottom
  const bottomSpacing = 22
  const paddingBottom = bottomInset + DOCK_HEIGHT + DOCK_BOTTOM + bottomSpacing
  return {
    compact,
    focused,
    scrollGestures,
    scrollHandler,
    scrollOffset,
    paddingBottom,
  }
}

function DockScrollBackdrop({
  children,
  topFadeHeight = LIST_EDGE_BACKDROP_HEIGHT,
}: {
  children: ReactNode
  topFadeHeight?: number
}) {
  return (
    <View className='flex-1'>
      {children}
      <ScrollEdgeBackdrop edge='top' height={topFadeHeight} />
    </View>
  )
}

function DockListEdgeMask({
  children,
  offset,
  contentHeight,
  viewportHeight,
}: {
  children: ReactNode
  offset: SharedValue<number>
  contentHeight: SharedValue<number>
  viewportHeight: SharedValue<number>
}) {
  const [fadeVisible, setFadeVisible] = useState(false)
  useAnimatedReaction(
    () =>
      viewportHeight.value > 0 &&
      contentHeight.value - viewportHeight.value > 1 &&
      offset.value > 1,
    (visible, previous) => {
      if (visible !== previous) scheduleOnRN(setFadeVisible, visible)
    },
  )
  return (
    <ScrollEdgeMask fadeHeight={32} top={fadeVisible} bottom={false}>
      {children}
    </ScrollEdgeMask>
  )
}

export function TabScrollView({
  children,
  contentContainerClassName,
  fadeEdges = false,
  topFadeHeight = LIST_EDGE_BACKDROP_HEIGHT,
  topInset = 0,
  onScrollActivity,
}: {
  children: ReactNode
  contentContainerClassName?: string
  fadeEdges?: boolean | 'backdrop'
  topFadeHeight?: number
  topInset?: number
  onScrollActivity?: () => void
}) {
  const { scrollGestures, scrollHandler, scrollOffset, paddingBottom } = useDockScrollBehavior(
    Boolean(fadeEdges),
    onScrollActivity,
  )
  const contentHeight = useSharedValue(0)
  const viewportHeight = useSharedValue(0)

  const content = (
    <GestureDetector gesture={scrollGestures}>
      <Animated.ScrollView
        style={{
          flex: 1,
        }}
        contentContainerStyle={{
          flexGrow: 1,
          paddingTop: topInset || (fadeEdges ? topFadeHeight : 0),
          paddingBottom,
        }}
        showsVerticalScrollIndicator={false}
        alwaysBounceVertical
        keyboardShouldPersistTaps='handled'
        onScroll={scrollHandler}
        onLayout={(event) => {
          viewportHeight.value = event.nativeEvent.layout.height
        }}
        onContentSizeChange={(_, height) => {
          contentHeight.value = height
        }}
        scrollEventThrottle={16}
      >
        <View className={contentContainerClassName}>{children}</View>
      </Animated.ScrollView>
    </GestureDetector>
  )
  if (fadeEdges === 'backdrop') {
    return <DockScrollBackdrop topFadeHeight={topFadeHeight}>{content}</DockScrollBackdrop>
  }
  return fadeEdges && topInset === 0 ? (
    <DockListEdgeMask
      offset={scrollOffset}
      contentHeight={contentHeight}
      viewportHeight={viewportHeight}
    >
      {content}
    </DockListEdgeMask>
  ) : (
    content
  )
}

export function TabLegendList<Item>({
  contentContainerStyle,
  style,
  fadeEdges = false,
  ListHeaderComponent,
  topFadeHeight = LIST_EDGE_BACKDROP_HEIGHT,
  topInset = 0,
  scrollOffset,
  horizontalPan,
  ...props
}: Pick<
  AnimatedLegendListProps<Item>,
  | 'initialScrollOffset'
  | 'keyExtractor'
  | 'contentContainerStyle'
  | 'style'
  | 'ListEmptyComponent'
  | 'ListHeaderComponent'
  | 'ListHeaderComponentStyle'
  | 'ListFooterComponent'
  | 'contentInsetAdjustmentBehavior'
  | 'refScrollView'
  | 'extraData'
  | 'estimatedItemSize'
  | 'getFixedItemSize'
  | 'getItemType'
  | 'experimental_hideItemsUntilMeasured'
  | 'drawDistance'
  | 'recycleItems'
  | 'maintainVisibleContentPosition'
  | 'onEndReached'
  | 'keyboardShouldPersistTaps'
  | 'keyboardDismissMode'
> & {
  fadeEdges?: boolean
  topFadeHeight?: number
  topInset?: number
  scrollOffset?: SharedValue<number>
  horizontalPan?: PanGesture
  ref?: Ref<LegendListRef>
  data: readonly Item[]
  renderItem: NonNullable<AnimatedLegendListProps<Item>['renderItem']>
}) {
  const { compact, focused, scrollGestures, paddingBottom } = useDockScrollBehavior(
    fadeEdges,
    undefined,
    horizontalPan,
  )
  const internalOffset = useSharedValue(0)
  const offset = scrollOffset ?? internalOffset
  const sharedValues = useMemo(
    () => ({
      scrollOffset: offset,
    }),
    [
      offset,
    ],
  )
  const contentHeight = useSharedValue(0)
  const viewportHeight = useSharedValue(0)
  const travel = useSharedValue(0)

  // Legend List attaches this shared value to its native scroll view. It also
  // works when the recycled list does not forward an animated onScroll event.
  useAnimatedReaction(
    () => {
      if (!focused.value) return null
      const maximum =
        contentHeight.value > 0 && viewportHeight.value > 0
          ? Math.max(0, contentHeight.value - viewportHeight.value)
          : Infinity
      return {
        y: Math.max(0, Math.min(offset.value, maximum)),
        maximum,
      }
    },
    (current, previous) => {
      if (!current || !previous || current.maximum < 24 || current.maximum !== previous.maximum) {
        travel.value = 0
        return
      }
      const delta = current.y - previous.y
      if (current.y < 8 && delta < 0) {
        compact.value = 0
        travel.value = 0
        return
      }
      if (Math.abs(delta) < 0.5) return
      travel.value = Math.sign(travel.value) === Math.sign(delta) ? travel.value + delta : delta
      if (travel.value > 24 && current.y > 12) {
        compact.value = 1
        travel.value = 0
      } else if (travel.value < -20) {
        compact.value = 0
        travel.value = 0
      }
    },
  )

  const content = (
    <GestureDetector gesture={scrollGestures} touchAction={horizontalPan ? 'pan-y' : undefined}>
      <AnimatedLegendList
        {...props}
        ListHeaderComponent={ListHeaderComponent}
        style={[
          {
            flex: 1,
          },
          style,
        ]}
        contentContainerStyle={[
          {
            paddingTop: topInset || (fadeEdges && !ListHeaderComponent ? topFadeHeight : 0),
            paddingBottom,
          },
          contentContainerStyle,
        ]}
        showsVerticalScrollIndicator={false}
        alwaysBounceVertical
        keyboardShouldPersistTaps='handled'
        sharedValues={sharedValues}
        onLayout={(event) => {
          viewportHeight.value = event.nativeEvent.layout.height
        }}
        onContentSizeChange={(_, height) => {
          contentHeight.value = height
        }}
        scrollEventThrottle={16}
      />
    </GestureDetector>
  )
  return fadeEdges && topInset === 0 ? (
    <DockListEdgeMask offset={offset} contentHeight={contentHeight} viewportHeight={viewportHeight}>
      {content}
    </DockListEdgeMask>
  ) : (
    content
  )
}
