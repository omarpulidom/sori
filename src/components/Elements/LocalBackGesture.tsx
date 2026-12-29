import { Stack, useIsFocused } from 'expo-router'
import { type ReactElement, useCallback, useEffect, useLayoutEffect, useRef } from 'react'
import { BackHandler, Platform } from 'react-native'
import { GestureDetector, usePanGesture } from 'react-native-gesture-handler'
import { scheduleOnRN } from 'react-native-worklets'

const nativeBack = {
  gestureEnabled: true,
}
const localBack = {
  gestureEnabled: false,
}

// An internal step consumes Back without removing the screen that owns it.
export function LocalBackGesture({
  children,
  onBack,
  stackScreen = false,
}: {
  children: ReactElement
  onBack?: () => void
  stackScreen?: boolean
}) {
  const focused = useIsFocused()
  const active = focused && !!onBack
  const action = useRef<(() => void) | undefined>(undefined)
  useLayoutEffect(() => {
    action.current = focused ? onBack : undefined
    return () => {
      action.current = undefined
    }
  }, [
    focused,
    onBack,
  ])

  const back = useCallback(() => {
    const run = action.current
    if (!run) return false
    run()
    return true
  }, [])

  useEffect(() => {
    if (!active || Platform.OS !== 'android') return
    const subscription = BackHandler.addEventListener('hardwareBackPress', back)
    return () => subscription.remove()
  }, [
    active,
    back,
  ])

  const gesture = usePanGesture({
    enabled: active,
    hitSlop: {
      left: 0,
      width: 24,
    },
    activeOffsetX: 12,
    failOffsetX: -8,
    failOffsetY: [
      -14,
      14,
    ],
    maxPointers: 1,
    shouldCancelWhenOutside: false,
    onDeactivate: ({ canceled, translationX, translationY, velocityX }) => {
      if (canceled || translationX <= Math.abs(translationY) || velocityX < -150) return
      if (translationX >= 72 || (translationX >= 32 && velocityX >= 550)) scheduleOnRN(back)
    },
  })
  return (
    <>
      {stackScreen && <Stack.Screen options={onBack ? localBack : nativeBack} />}
      <GestureDetector gesture={gesture}>{children}</GestureDetector>
    </>
  )
}
