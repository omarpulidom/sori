import { useState } from 'react'
import { StyleSheet, Text, View } from 'react-native'
import { GestureDetector, usePanGesture } from 'react-native-gesture-handler'
import Animated, {
  useAnimatedReaction,
  useAnimatedStyle,
  useSharedValue,
} from 'react-native-reanimated'
import { scheduleOnRN } from 'react-native-worklets'
import { Colors } from '@/components/colors'
import { useTranslation } from '@/lib/i18n'
import type { PlayerTrack } from '@/lib/musicData'
import { usePlayerStore } from '@/store/player'
import { useSeekProgress } from './useSeekProgress'

function formatTime(seconds: number) {
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`
}

export function PlayerProgress({ track, onArtwork }: { track: PlayerTrack; onArtwork: boolean }) {
  const t = useTranslation()

  const positionMs = usePlayerStore((state) => state.positionMs)
  const playbackId = usePlayerStore((state) => state.playbackId)
  const durationMs = usePlayerStore((state) => state.durationMs)
  const { commitSeek, displayedProgress, dragging, pending, seek } = useSeekProgress(
    track.id,
    playbackId,
  )
  const scrubStart = useSharedValue(0)
  const preview = useSharedValue(0)
  const width = useSharedValue(0)
  const [previewSeconds, setPreviewSeconds] = useState<number | null>(null)

  useAnimatedReaction(
    () => {
      const fraction = dragging.value ? preview.value : pending.value?.fraction
      return fraction === undefined ? null : Math.floor((fraction * durationMs) / 1000)
    },
    (seconds, previous) => {
      if (seconds !== previous) scheduleOnRN(setPreviewSeconds, seconds)
    },
  )

  const pan = usePanGesture({
    enabled: durationMs > 0,
    activeOffsetX: [
      -5,
      5,
    ],
    failOffsetY: [
      -12,
      12,
    ],
    maxPointers: 1,
    shouldCancelWhenOutside: false,
    onActivate: (event) => {
      if (width.value <= 0) return
      scrubStart.value = displayedProgress.value
      preview.value = Math.max(0, Math.min(1, scrubStart.value + event.translationX / width.value))
      dragging.value = true
    },
    onUpdate: (event) => {
      if (!dragging.value || width.value <= 0) return
      preview.value = Math.max(0, Math.min(1, scrubStart.value + event.translationX / width.value))
    },
    onDeactivate: (event) => {
      if (!dragging.value) return
      if (!event.canceled && width.value > 0) {
        const fraction = Math.max(
          0,
          Math.min(1, scrubStart.value + event.translationX / width.value),
        )
        commitSeek(fraction, durationMs)
      }
      dragging.value = false
    },
  })

  const fillStyle = useAnimatedStyle(() => ({
    width: width.value * (dragging.value ? preview.value : displayedProgress.value),
  }))
  const positionSeconds = Math.floor(positionMs / 1000)
  const durationSeconds = Math.floor(durationMs / 1000)

  return (
    <View className='self-stretch'>
      <GestureDetector gesture={pan}>
        <View
          style={styles.touchArea}
          onLayout={(event) => {
            width.value = event.nativeEvent.layout.width
          }}
          accessible
          accessibilityRole='adjustable'
          accessibilityLabel={t('Posición de reproducción')}
          accessibilityValue={{
            min: 0,
            max: durationSeconds,
            now: positionSeconds,
            text: t('{position} de {duration}', {
              position: formatTime(positionSeconds),
              duration: formatTime(durationSeconds),
            }),
          }}
          accessibilityActions={[
            {
              name: 'increment',
            },
            {
              name: 'decrement',
            },
          ]}
          onAccessibilityAction={(event) => {
            const direction = event.nativeEvent.actionName === 'increment' ? 1 : -1
            void seek(Math.max(0, Math.min(durationMs, positionMs + direction * 10000)))
          }}
        >
          <View
            style={[
              styles.track,
              onArtwork && styles.artworkTrack,
            ]}
          >
            <Animated.View
              style={[
                styles.fill,
                onArtwork && styles.artworkFill,
                fillStyle,
              ]}
            />
          </View>
        </View>
      </GestureDetector>
      <View className='flex-row justify-between'>
        <Text
          className='font-inter-regular text-[12px] text-muted'
          style={onArtwork && styles.artworkTime}
        >
          {formatTime(previewSeconds ?? positionSeconds)}
        </Text>
        <Text
          className='font-inter-regular text-[12px] text-muted'
          style={onArtwork && styles.artworkTime}
        >
          {formatTime(durationSeconds)}
        </Text>
      </View>
    </View>
  )
}

const styles = StyleSheet.create({
  touchArea: {
    height: 28,
    justifyContent: 'center',
  },
  track: {
    height: 4,
    borderRadius: 2,
    overflow: 'hidden',
    backgroundColor: Colors.border,
  },
  fill: {
    height: '100%',
    borderRadius: 2,
    backgroundColor: Colors.primary,
  },
  artworkTrack: {
    backgroundColor: 'rgba(255, 255, 255, 0.24)',
  },
  artworkFill: {
    backgroundColor: '#ffffff',
  },
  artworkTime: {
    color: 'rgba(255, 255, 255, 0.76)',
  },
})
