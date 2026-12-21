import { useCallback, useEffect, useState } from 'react'
import { type AccessibilityValue, StyleSheet, Text, View } from 'react-native'
import { GestureDetector, usePanGesture } from 'react-native-gesture-handler'
import Animated, { useAnimatedStyle, useSharedValue } from 'react-native-reanimated'
import { scheduleOnRN } from 'react-native-worklets'
import { Colors } from '@/components/colors'
import type { PlayerTrack } from '@/lib/musicData'
import { usePlayerStore } from '@/store/player'

function formatTime(milliseconds: number) {
  const seconds = Math.floor(Math.max(0, milliseconds) / 1000)
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`
}

function PlayerSlider({
  value,
  maximum,
  accessibilityLabel,
  accessibilityValue,
  accessibilityStep,
  onChange,
  onPreview,
  previewStep = 1,
  onArtwork,
}: {
  value: number
  maximum: number
  accessibilityLabel: string
  accessibilityValue: AccessibilityValue
  accessibilityStep: number
  onChange: (value: number) => void
  onPreview?: (value: number | null) => void
  previewStep?: number
  onArtwork: boolean
}) {
  const fraction = maximum > 0 ? Math.max(0, Math.min(1, value / maximum)) : 0
  const progress = useSharedValue(fraction)
  const scrubStart = useSharedValue(fraction)
  const preview = useSharedValue(fraction)
  const width = useSharedValue(0)
  const dragging = useSharedValue(false)
  const displayedStep = useSharedValue(Math.floor(value / previewStep))

  useEffect(() => {
    progress.value = fraction
    if (dragging.value) return
    displayedStep.value = Math.floor(value / previewStep)
  }, [
    dragging,
    displayedStep,
    fraction,
    value,
    previewStep,
    progress,
  ])

  const commit = useCallback(
    (nextValue: number) => {
      onChange(Math.max(0, Math.min(maximum, nextValue)))
      onPreview?.(null)
    },
    [
      maximum,
      onChange,
      onPreview,
    ],
  )

  const update = useCallback(
    (translationX: number) => {
      'worklet'
      if (width.value <= 0) return
      preview.value = Math.max(0, Math.min(1, scrubStart.value + translationX / width.value))
      const nextValue = preview.value * maximum
      const step = Math.floor(nextValue / previewStep)
      if (onPreview && step !== displayedStep.value) {
        displayedStep.value = step
        scheduleOnRN(onPreview, nextValue)
      }
    },
    [
      displayedStep,
      maximum,
      onPreview,
      previewStep,
      preview,
      scrubStart,
      width,
    ],
  )

  const pan = usePanGesture({
    enabled: maximum > 0,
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
      scrubStart.value = progress.value
      dragging.value = true
      displayedStep.value = -1
      update(event.translationX)
    },
    onUpdate: (event) => {
      if (dragging.value) update(event.translationX)
    },
    onDeactivate: (event) => {
      if (!dragging.value) return
      dragging.value = false
      if (event.canceled || width.value <= 0) {
        if (onPreview) scheduleOnRN(onPreview, null)
        return
      }
      const nextProgress = Math.max(
        0,
        Math.min(1, scrubStart.value + event.translationX / width.value),
      )
      progress.value = nextProgress
      scheduleOnRN(commit, nextProgress * maximum)
    },
  })

  const fillStyle = useAnimatedStyle(() => ({
    width: width.value * (dragging.value ? preview.value : progress.value),
  }))
  return (
    <GestureDetector gesture={pan}>
      <View
        style={styles.touchArea}
        onLayout={(event) => {
          width.value = event.nativeEvent.layout.width
        }}
        accessible
        accessibilityRole='adjustable'
        accessibilityLabel={accessibilityLabel}
        accessibilityValue={accessibilityValue}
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
          commit(value + direction * accessibilityStep)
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
  )
}

export function PlayerProgress({ track, onArtwork }: { track: PlayerTrack; onArtwork: boolean }) {
  const positionMs = usePlayerStore((state) => state.positionMs)
  const seek = usePlayerStore((state) => state.seek)
  const playbackId = usePlayerStore((state) => state.playbackId)
  const durationMs = usePlayerStore((state) => state.durationMs)
  const [previewMs, setPreviewMs] = useState<number | null>(null)
  const seekTrack = useCallback(
    (milliseconds: number) => seek(track.id, milliseconds, playbackId),
    [
      seek,
      track.id,
      playbackId,
    ],
  )

  return (
    <View className='self-stretch'>
      <PlayerSlider
        value={positionMs}
        maximum={durationMs}
        accessibilityLabel='Posición de reproducción'
        accessibilityValue={{
          min: 0,
          max: Math.floor(durationMs / 1000),
          now: Math.floor(positionMs / 1000),
          text: `${formatTime(positionMs)} de ${formatTime(durationMs)}`,
        }}
        accessibilityStep={10000}
        onChange={seekTrack}
        onPreview={setPreviewMs}
        previewStep={1000}
        onArtwork={onArtwork}
      />
      <View className='flex-row justify-between'>
        <Text
          className='font-inter-regular text-[12px] text-muted'
          style={onArtwork && styles.artworkTime}
        >
          {formatTime(previewMs ?? positionMs)}
        </Text>
        <Text
          className='font-inter-regular text-[12px] text-muted'
          style={onArtwork && styles.artworkTime}
        >
          {formatTime(durationMs)}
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
