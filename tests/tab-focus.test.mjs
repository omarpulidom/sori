import { expect, mock, test } from 'bun:test'
import { createStore } from 'zustand/vanilla'

const compact = {
  value: 0,
}
let blur, layoutCleanup, reactToOffset, pan, unsubscribe
const notify = mock(() => {})
const identity = (value) => value
const React = await import('react')
mock.module('react', () => ({
  ...React.default,
  useState: identity,
  createContext: () => ({}),
  useContext: () => ({
    compact,
  }),
  useMemo: (fn) => fn(),
  useCallback: identity,
  useLayoutEffect: (fn) => {
    layoutCleanup = fn()
  },
  useEffect: () => {},
  useRef: (current) => ({
    current,
  }),
  useSyncExternalStore: (subscribe, get) => {
    unsubscribe?.()
    unsubscribe = subscribe(notify)
    return get()
  },
}))
mock.module('expo-router', () => ({
  useIsFocused: () => true,
  useFocusEffect: (fn) => {
    blur = fn()
  },
  useNavigation: () => ({
    isFocused: () => true,
  }),
}))
mock.module('react-native', () => ({
  View: 'View',
}))
mock.module('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({
    bottom: 0,
  }),
}))
mock.module('react-native-worklets', () => ({
  scheduleOnRN: identity,
  scheduleOnUI: (fn) => fn(),
}))
mock.module('react-native-gesture-handler', () => ({
  GestureDetector: 'GestureDetector',
  usePanGesture: (options) => {
    pan = options
    return options
  },
  useTapGesture: identity,
  useNativeGesture: identity,
  useSimultaneousGestures: identity,
  useExclusiveGestures: identity,
}))
mock.module('react-native-reanimated', () => ({
  default: {},
  Easing: {},
  withTiming: identity,
  useDerivedValue: identity,
  useSharedValue: (value) => ({
    value,
  }),
  cancelAnimation: () => {},
  useAnimatedScrollHandler: identity,
  useAnimatedReaction: (prepare, react) => {
    let previous = null
    reactToOffset = () => {
      const current = prepare()
      react(current, previous)
      previous = current
    }
  },
}))
mock.module('@legendapp/list/reanimated', () => ({
  AnimatedLegendList: 'List',
}))
mock.module('../src/components/Elements/ScrollEdgeBackdrop', () => ({
  ScrollEdgeBackdrop: 'Backdrop',
  LIST_EDGE_BACKDROP_HEIGHT: 20,
}))
mock.module('../src/components/Elements/ScrollEdgeMask', () => ({
  ScrollEdgeMask: 'Mask',
}))

test('ten tab switches ignore late native offsets and pan updates after blur', async () => {
  const { TabLegendList } = await import('../src/components/Elements/TabDock/DockContext')
  for (let i = 0; i < 10; i++) {
    const scrollOffset = {
      value: 0,
    }
    TabLegendList({
      scrollOffset,
      data: [],
      renderItem: () => null,
    })
    reactToOffset()
    scrollOffset.value = 80
    reactToOffset()
    expect(compact.value).toBe(1)
    blur()
    scrollOffset.value = 0
    reactToOffset()
    pan.onBegin()
    pan.onUpdate({
      translationY: 90,
    })
    expect(compact.value).toBe(1)
  }
})

test('a late wheel event cannot move the new tab dock or position', async () => {
  const { useWheelMotion } = await import('../src/components/Elements/TrackWheel/useWheelMotion')
  const position = {
    value: 0,
  }
  compact.value = 0
  useWheelMotion({
    position,
    keys: [
      'a',
      'b',
      'c',
    ],
    metrics: {
      rowHeight: 100,
    },
    enabled: true,
  })
  pan.onBegin()
  pan.onUpdate({
    translationY: -100,
  })
  expect(compact.value).toBe(1)
  expect(position.value).toBe(1)
  layoutCleanup()
  pan.onUpdate({
    translationY: 0,
  })
  expect(compact.value).toBe(1)
  expect(position.value).toBe(1)
})

test('hidden library unsubscribes, returns to the latest version without replay', async () => {
  const { useVisibleStore } = await import('../src/lib/useVisibleStore')
  const store = createStore(() => ({
    version: 0,
  }))
  const read = (visible) => useVisibleStore(visible, store, (state) => state.version)
  expect(read(true)).toBe(0)
  store.setState({
    version: 1,
  })
  expect(read(false)).toBe(1)
  for (let version = 2; version <= 1000; version++)
    store.setState({
      version,
    })
  expect(notify).toHaveBeenCalledTimes(1)
  expect(read(true)).toBe(1000)
  store.setState({
    version: 1001,
  })
  expect(notify).toHaveBeenCalledTimes(2)
  unsubscribe()
})
