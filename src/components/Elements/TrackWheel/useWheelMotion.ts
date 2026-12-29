import { useCallback, useEffect, useLayoutEffect, useRef } from 'react'
import { useExclusiveGestures, usePanGesture, useTapGesture } from 'react-native-gesture-handler'
import {
  cancelAnimation,
  Easing,
  type SharedValue,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated'
import { scheduleOnRN, scheduleOnUI } from 'react-native-worklets'
import { updateDockFromPan, useTabDock } from '@/components/Elements/TabDock/DockContext'
import {
  clampWheelPosition,
  WHEEL_WINDOW_RADIUS,
  type WheelMetrics,
  wheelIndex,
  wheelOptionsHit,
  wheelTrackHit,
} from './wheelGeometry'

type WheelMotionOptions = {
  position: SharedValue<number>
  keys: readonly string[]
  metrics: WheelMetrics
  enabled: boolean
  reducedMotion: boolean
  onSettled: (index: number, key: string) => void
  onPlay: (index: number, key: string) => void
  onOptions: (index: number, key: string) => void
}

export function useWheelMotion({
  position,
  keys,
  metrics,
  enabled,
  reducedMotion,
  onSettled,
  onPlay,
  onOptions,
}: WheelMotionOptions) {
  const { compact } = useTabDock()
  const count = keys.length
  const interactive = useSharedValue(enabled)
  useLayoutEffect(() => {
    interactive.value = enabled
    return () => {
      interactive.value = false
    }
  }, [
    enabled,
    interactive,
  ])
  const generation = useSharedValue(0)
  const animating = useSharedValue(false)
  const interruptedAtTouch = useSharedValue(false)
  const previousMetrics = useRef(metrics)
  const startPosition = useSharedValue(0)
  const dragGeneration = useSharedValue(-1)
  const lastMovementAt = useSharedValue(0)
  const panLastY = useSharedValue(0)
  const panTravel = useSharedValue(0)

  const stop = useCallback(() => {
    'worklet'
    generation.value += 1
    animating.value = false
    cancelAnimation(position)
    return generation.value
  }, [
    generation,
    animating,
    position,
  ])

  const moveTo = useCallback(
    (index: number, animated: boolean, coastDuration?: number) => {
      'worklet'
      const token = stop()
      const target = wheelIndex(index, count)
      const key = keys[target]
      if (key === undefined) {
        position.value = 0
        return
      }
      const distance = Math.abs(target - position.value)
      // Jump directly on distant programmatic selections (shuffle, play all).
      // Gesture-driven coasting always keeps its original deceleration.
      if (
        !animated ||
        reducedMotion ||
        distance < 0.001 ||
        (coastDuration === undefined && distance > WHEEL_WINDOW_RADIUS)
      ) {
        position.value = target
        scheduleOnRN(onSettled, target, key)
        return
      }
      animating.value = true
      position.value = withTiming(
        target,
        {
          duration: coastDuration ?? Math.min(340, 120 + distance * 32),
          easing: coastDuration === undefined ? Easing.inOut(Easing.quad) : Easing.out(Easing.quad),
        },
        (finished) => {
          if (finished && generation.value === token) {
            animating.value = false
            scheduleOnRN(onSettled, target, key)
          }
        },
      )
    },
    [
      count,
      keys,
      generation,
      animating,
      onSettled,
      position,
      reducedMotion,
      stop,
    ],
  )

  const pan = usePanGesture({
    enabled,
    activeOffsetY: [
      -8,
      8,
    ],
    failOffsetX: [
      -20,
      20,
    ],
    maxPointers: 1,
    onBegin: () => {
      if (!interactive.value) return
      interruptedAtTouch.value = animating.value
      dragGeneration.value = stop()
      startPosition.value = position.value
      lastMovementAt.value = performance.now()
      panLastY.value = 0
      panTravel.value = 0
    },
    onUpdate: (event) => {
      if (
        !interactive.value ||
        dragGeneration.value !== generation.value ||
        !Number.isFinite(event.translationY)
      )
        return
      const nextPosition = clampWheelPosition(
        startPosition.value - event.translationY / metrics.rowHeight,
        count,
      )
      if (Math.abs(nextPosition - position.value) > 0.005) lastMovementAt.value = performance.now()
      position.value = nextPosition
      if (count > 1) {
        const delta = panLastY.value - event.translationY
        panLastY.value = event.translationY
        updateDockFromPan(compact, panTravel, delta)
      }
    },
    onDeactivate: (event) => {
      if (!interactive.value || dragGeneration.value !== generation.value) return
      dragGeneration.value = -1
      const velocity = -event.velocityY / metrics.rowHeight
      const speed = Math.abs(velocity)
      const movingAtRelease = performance.now() - lastMovementAt.value <= 100
      if (
        event.canceled ||
        reducedMotion ||
        count <= 1 ||
        !Number.isFinite(speed) ||
        speed < 2 ||
        !movingAtRelease
      ) {
        moveTo(position.value, !reducedMotion, 100)
        return
      }

      // A single finite deceleration finishes at the snapped index. Integrating
      // linear deceleration gives distance = initial velocity * duration / 2.
      const duration = Math.min(440, 180 + speed * 6)
      const target = wheelIndex(position.value + (velocity * duration) / 2000, count)
      const distance = target - position.value
      if (Math.sign(distance) !== Math.sign(velocity)) {
        moveTo(position.value, true, 100)
        return
      }

      const coastDuration = Math.max(100, Math.min(duration, (Math.abs(distance) * 2000) / speed))
      moveTo(target, true, coastDuration)
    },
    onFinalize: () => {
      if (!interactive.value || dragGeneration.value !== generation.value) return
      dragGeneration.value = -1
      moveTo(position.value, !reducedMotion, 100)
    },
  })

  const tap = useTapGesture({
    enabled,
    maxDistance: 8,
    onDeactivate: (event) => {
      if (!interactive.value || event.canceled || count === 0) return
      const active = wheelIndex(position.value, count)
      if (wheelOptionsHit(event.x, event.y, metrics)) {
        moveTo(active, !reducedMotion)
        scheduleOnRN(onOptions, active, keys[active])
        return
      }
      if (interruptedAtTouch.value) {
        moveTo(active, !reducedMotion, 100)
        return
      }
      const index = wheelTrackHit(event.x, event.y, position.value, count, metrics)
      if (index < 0) {
        moveTo(active, !reducedMotion)
      } else if (index === active) {
        moveTo(active, !reducedMotion)
        scheduleOnRN(onPlay, active, keys[active])
      } else {
        moveTo(index, !reducedMotion)
      }
    },
  })

  const gesture = useExclusiveGestures(pan, tap)

  useEffect(
    () => () => {
      scheduleOnUI(() => {
        'worklet'
        stop()
      })
    },
    [
      stop,
    ],
  )

  useEffect(() => {
    if (!enabled)
      scheduleOnUI(() => {
        'worklet'
        interruptedAtTouch.value = false
        moveTo(position.value, false)
      })
  }, [
    enabled,
    interruptedAtTouch,
    moveTo,
    position,
  ])

  useEffect(() => {
    const previous = previousMetrics.current
    previousMetrics.current = metrics
    if (
      enabled &&
      (previous.width !== metrics.width ||
        previous.height !== metrics.height ||
        previous.centerY !== metrics.centerY ||
        previous.rowHeight !== metrics.rowHeight)
    ) {
      scheduleOnUI(() => {
        'worklet'
        moveTo(position.value, false)
      })
    }
  }, [
    enabled,
    metrics,
    moveTo,
    position,
  ])

  const focus = useCallback(
    (index: number, animated = true) => {
      scheduleOnUI(moveTo, index, animated)
    },
    [
      moveTo,
    ],
  )

  return {
    gesture,
    focus,
  }
}
