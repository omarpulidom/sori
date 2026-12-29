import { expect, mock, test } from 'bun:test'

let focused = true
let hardwareBack
let pan
const react = await import('react')
mock.module('react', () => ({
  ...react,
  useCallback: (fn) => fn,
  useRef: (current) => ({
    current,
  }),
  useLayoutEffect: (fn) => fn(),
  useEffect: (fn) => fn(),
}))
mock.module('expo-router', () => ({
  Stack: {
    Screen: 'Screen',
  },
  useIsFocused: () => focused,
}))
mock.module('react-native', () => ({
  Platform: {
    OS: 'android',
  },
  BackHandler: {
    addEventListener: (_, callback) => {
      hardwareBack = callback
      return {
        remove: mock(),
      }
    },
  },
}))
mock.module('react-native-gesture-handler', () => ({
  GestureDetector: 'Detector',
  usePanGesture: (options) => {
    pan = options
    return options
  },
}))
mock.module('react-native-worklets', () => ({
  scheduleOnRN: (fn) => fn(),
}))
const { LocalBackGesture } = await import('../src/components/Elements/LocalBackGesture')

function render(onBack, active = true) {
  focused = active
  hardwareBack = undefined
  const view = LocalBackGesture({
    onBack,
    stackScreen: true,
    children: null,
  })
  return view.props.children[0].props.options.gestureEnabled
}

test('an internal step owns back only while focused and hands control back to the stack', () => {
  const action = mock()
  expect(render(action)).toBe(false)
  expect(pan.enabled).toBe(true)
  expect(hardwareBack()).toBe(true)
  expect(action).toHaveBeenCalledTimes(1)
  render(action, false)
  expect(pan.enabled).toBe(false)
  expect(hardwareBack).toBeUndefined()
  expect(render(undefined)).toBe(true)
  expect(pan.enabled).toBe(false)
  expect(hardwareBack).toBeUndefined()
})

test('only a deliberate rightward edge drag or flick goes back', () => {
  const action = mock()
  render(action)
  expect(pan.hitSlop).toEqual({
    left: 0,
    width: 24,
  })
  function end(translationX, translationY = 0, velocityX = 0, canceled = false) {
    pan.onDeactivate({
      translationX,
      translationY,
      velocityX,
      canceled,
    })
  }
  end(100, 0, 0, true)
  end(-100)
  end(20, 0, 1000)
  end(90, 120)
  end(100, 0, -500)
  expect(action).not.toHaveBeenCalled()
  end(88)
  end(42, 3, 650)
  expect(action).toHaveBeenCalledTimes(2)
})
