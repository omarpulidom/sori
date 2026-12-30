import { useEffect } from 'react'
import { StyleSheet, View } from 'react-native'
import Animated, {
  cancelAnimation,
  Easing,
  type SharedValue,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withRepeat,
  withTiming,
} from 'react-native-reanimated'
import { useAppAccent } from '@/components/glossyStyles'

const barHeights = [
  7,
  15,
  22,
  11,
  18,
  8,
]
const dotHeight = 2

export type PlaybackIndicatorState = 'playing' | 'loading' | 'paused'

export function playbackIndicatorState(
  isPlaying: boolean,
  playRequested: boolean,
): PlaybackIndicatorState {
  return isPlaying ? 'playing' : playRequested ? 'loading' : 'paused'
}

export function playbackIndicatorLabel(state: PlaybackIndicatorState) {
  if (state === 'playing') return 'Sonando ahora'
  if (state === 'loading') return 'Cargando audio'
  return 'Reproducción en pausa'
}

function AnimatedBar({
  color,
  height,
  index,
  phase,
}: {
  color: string
  height: number
  index: number
  phase: SharedValue<number>
}) {
  const motion = useAnimatedStyle(() => {
    const pulse = (1 + Math.sin(phase.value * Math.PI * 2 * (1 + (index % 2)) + index * 1.4)) / 2
    return {
      transform: [
        {
          scaleY: (dotHeight + (height - dotHeight) * pulse) / height,
        },
      ],
    }
  })
  return (
    <Animated.View
      style={[
        styles.bar,
        {
          backgroundColor: color,
          height,
        },
        motion,
      ]}
    />
  )
}

export function PlaybackIndicator({
  state,
  contrast = false,
  size = 'regular',
  animate = true,
}: {
  state: PlaybackIndicatorState
  contrast?: boolean
  size?: 'regular' | 'compact' | 'thumbnail'
  animate?: boolean
}) {
  const accent = useAppAccent()
  const reducedMotion = useReducedMotion()
  const playing = state === 'playing'
  const barColor = contrast ? `rgba(255, 255, 255, ${playing ? 0.76 : 0.42})` : accent.color
  const moving = playing && animate && !reducedMotion
  const phase = useSharedValue(0)
  useEffect(() => {
    if (!moving) return
    phase.set(0)
    phase.set(
      withRepeat(
        withTiming(1, {
          duration: 1050,
          easing: Easing.linear,
        }),
        -1,
      ),
    )
    return () => cancelAnimation(phase)
  }, [
    moving,
    phase,
  ])

  return (
    <View
      pointerEvents='none'
      accessibilityElementsHidden
      importantForAccessibility='no-hide-descendants'
      style={[
        styles.waveform,
        size === 'compact' && styles.compact,
        size === 'thumbnail' && styles.thumbnail,
      ]}
    >
      {barHeights.map((height, index) =>
        moving ? (
          <AnimatedBar key={height} color={barColor} height={height} index={index} phase={phase} />
        ) : (
          <View
            key={height}
            style={[
              styles.bar,
              {
                backgroundColor: barColor,
                height: playing ? height : dotHeight,
              },
            ]}
          />
        ),
      )}
    </View>
  )
}

const styles = StyleSheet.create({
  waveform: {
    width: 30,
    height: 30,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 2.5,
  },
  compact: {
    transform: [
      {
        scale: 0.8,
      },
    ],
  },
  thumbnail: {
    transform: [
      {
        scale: 0.68,
      },
    ],
  },
  bar: {
    width: 1.8,
    borderRadius: 1,
  },
})
