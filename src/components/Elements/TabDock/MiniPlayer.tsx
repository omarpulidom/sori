import { Ionicons } from '@expo/vector-icons'
import { memo, useCallback, useEffect, useState } from 'react'
import { ActivityIndicator, StyleSheet, Text, View } from 'react-native'
import { GestureDetector, usePanGesture } from 'react-native-gesture-handler'
import Animated, {
  FadeIn,
  FadeOut,
  LayoutAnimationConfig,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
} from 'react-native-reanimated'
import { scheduleOnRN } from 'react-native-worklets'
import { Colors } from '@/components/colors'
import { Artwork, ArtworkBackdrop, useTrackArtwork } from '@/components/Elements/Artwork/Artwork'
import { usePlayerSheet } from '@/components/Elements/Player/PlayerSheet'
import { Pressable } from '@/components/Elements/Pressable'
import { usePlayerStore } from '@/store/player'
import { PLAYER_HEIGHT } from './DockContext'

type PlayerState = ReturnType<typeof usePlayerStore.getState>
const TRACK_SWIPE_MAX_DURATION = 280
const TRACK_SWIPE_MIN_DISTANCE = 36
const TRACK_SWIPE_MIN_SPEED = 650
const SCRUB_CONFIRM_MAX_SPEED = 500
const SCRUB_CONFIRM_MIN_DURATION = 24
const LOADING_DELAY_MS = 2000
const trackFadeIn = FadeIn.duration(150)
const trackFadeOut = FadeOut.duration(150)
const backdropTransition = {
  duration: 150,
  skipOnCacheHit: 'all',
} as const

function playbackFraction(state: PlayerState) {
  const durationMs = state.durationMs
  return durationMs > 0 ? Math.max(0, Math.min(1, state.positionMs / durationMs)) : 0
}

export const MiniPlayer = memo(function MiniPlayer({
  nextHidden = false,
}: {
  nextHidden?: boolean
}) {
  const track = usePlayerStore((state) => state.queue[state.trackIndex])
  const trackArtwork = useTrackArtwork(track)
  const playbackId = usePlayerStore((state) => state.playbackId)
  const playRequested = usePlayerStore((state) => state.playRequested ?? state.isPlaying)
  const isLoading = usePlayerStore((state) => state.playRequested === true && !state.isPlaying)
  const [loadingPlaybackId, setLoadingPlaybackId] = useState<number | null>(null)
  const showLoading = isLoading && loadingPlaybackId === playbackId
  const togglePlaying = usePlayerStore((state) => state.togglePlaying)
  const next = usePlayerStore((state) => state.next)
  const openPlayer = usePlayerSheet()
  const reduceMotion = useReducedMotion()
  const width = useSharedValue(0)
  const progress = useSharedValue(playbackFraction(usePlayerStore.getState()))
  const preview = useSharedValue(0)
  const scrubStart = useSharedValue(0)
  const swipeStartedAt = useSharedValue(0)
  const scrubbing = useSharedValue(false)
  const scrubConfirmed = useSharedValue(false)
  const trackId = track?.id
  const durationMs = usePlayerStore((state) => state.durationMs)

  useEffect(() => {
    setLoadingPlaybackId(null)
    if (!isLoading) return

    const timer = setTimeout(() => {
      const state = usePlayerStore.getState()
      if (state.playbackId === playbackId && state.playRequested && !state.isPlaying) {
        setLoadingPlaybackId(playbackId)
      }
    }, LOADING_DELAY_MS)
    return () => clearTimeout(timer)
  }, [
    isLoading,
    playbackId,
  ])

  useEffect(() => {
    progress.value = playbackFraction(usePlayerStore.getState())
    return usePlayerStore.subscribe((state, previous) => {
      const trackChanged = state.playbackId !== previous.playbackId
      if (trackChanged) {
        scrubbing.value = false
      }
      const fraction = playbackFraction(state)
      if (trackChanged || fraction !== playbackFraction(previous)) progress.value = fraction
    })
  }, [
    progress,
    scrubbing,
  ])

  const commitSeek = useCallback(
    (id: string, generation: number, milliseconds: number) => {
      const state = usePlayerStore.getState()
      if (state.playbackId === generation) {
        state.seek(id, milliseconds, generation)
      }
      progress.value = playbackFraction(usePlayerStore.getState())
    },
    [
      progress,
    ],
  )

  const commitTrackSwipe = useCallback((id: string, generation: number, direction: number) => {
    const state = usePlayerStore.getState()
    if (state.playbackId !== generation || state.queue[state.trackIndex]?.id !== id) return
    if (direction < 0) state.next('mini_player_gesture')
    else state.previous('mini_player_gesture')
  }, [])

  const scrubGesture = usePanGesture({
    enabled: trackId !== undefined && durationMs > 0,
    activeOffsetX: [
      -6,
      6,
    ],
    failOffsetY: [
      -12,
      12,
    ],
    maxPointers: 1,
    shouldCancelWhenOutside: false,
    onBegin: () => {
      swipeStartedAt.value = Date.now()
    },
    onActivate: () => {
      if (width.value <= 0) return
      scrubStart.value = progress.value
      preview.value = progress.value
      scrubConfirmed.value = false
      scrubbing.value = true
    },
    onUpdate: (event) => {
      if (!scrubbing.value || width.value <= 0) return
      if (!scrubConfirmed.value) {
        const elapsed = Math.max(1, Date.now() - swipeStartedAt.value)
        const distance = Math.abs(event.translationX)
        const speed = Math.max(Math.abs(event.velocityX), (distance / elapsed) * 1000)
        if (
          elapsed <= TRACK_SWIPE_MAX_DURATION &&
          (elapsed < SCRUB_CONFIRM_MIN_DURATION || distance < 3 || speed >= SCRUB_CONFIRM_MAX_SPEED)
        )
          return
        scrubConfirmed.value = true
      }
      preview.value = Math.max(0, Math.min(1, scrubStart.value + event.translationX / width.value))
    },
    onDeactivate: (event) => {
      if (!scrubbing.value) return
      scrubbing.value = false
      if (event.canceled || trackId === undefined) return

      const elapsed = Math.max(1, Date.now() - swipeStartedAt.value)
      const distance = Math.abs(event.translationX)
      const releaseSpeed = event.velocityX * Math.sign(event.translationX)
      const averageSpeed = (distance / elapsed) * 1000
      const trackSwipe =
        !scrubConfirmed.value &&
        elapsed <= TRACK_SWIPE_MAX_DURATION &&
        distance >= TRACK_SWIPE_MIN_DISTANCE &&
        releaseSpeed >= 0 &&
        Math.max(releaseSpeed, averageSpeed) >= TRACK_SWIPE_MIN_SPEED

      if (trackSwipe) {
        scheduleOnRN(commitTrackSwipe, trackId, playbackId, Math.sign(event.translationX))
        return
      }

      if (width.value <= 0) return
      const nextProgress = Math.max(
        0,
        Math.min(1, scrubStart.value + event.translationX / width.value),
      )
      progress.value = nextProgress
      scheduleOnRN(commitSeek, trackId, playbackId, nextProgress * durationMs)
    },
  })

  const fillStyle = useAnimatedStyle(() => ({
    width: width.value * (scrubbing.value ? preview.value : progress.value),
  }))

  if (!track) return null

  return (
    <View style={styles.shell}>
      <GestureDetector gesture={scrubGesture}>
        <View
          style={styles.surface}
          onLayout={(event) => {
            width.value = event.nativeEvent.layout.width
          }}
        >
          <ArtworkBackdrop
            source={trackArtwork}
            transition={reduceMotion ? 0 : backdropTransition}
          />
          <Animated.View
            pointerEvents='none'
            style={[
              styles.progressFill,
              fillStyle,
            ]}
          />

          <Pressable
            className='flex-1 min-w-0 self-stretch'
            accessibilityRole='button'
            accessibilityLabel={`Abrir reproductor, ${track.title}, ${track.artist}`}
            accessibilityActions={[
              {
                name: 'increment',
                label: 'Adelantar 10 segundos',
              },
              {
                name: 'decrement',
                label: 'Retroceder 10 segundos',
              },
            ]}
            onAccessibilityAction={(event) => {
              const action = event.nativeEvent.actionName
              if (action !== 'increment' && action !== 'decrement') return
              const direction = action === 'increment' ? 1 : -1
              commitSeek(
                track.id,
                playbackId,
                usePlayerStore.getState().positionMs + direction * 10000,
              )
            }}
            requireToFail={scrubGesture}
            onPress={openPlayer}
          >
            <View style={styles.metadataViewport} collapsable={false} pointerEvents='none'>
              <LayoutAnimationConfig skipEntering>
                <Animated.View
                  key={`${track.id}:${playbackId}`}
                  entering={trackFadeIn}
                  exiting={trackFadeOut}
                  style={styles.metadata}
                >
                  <View style={styles.artworkSlot}>
                    <Artwork
                      source={trackArtwork}
                      size={38}
                      className='w-[38px] h-[38px] rounded-[8px] bg-darkBorder'
                    />
                  </View>
                  <View className='flex-1 min-w-0 gap-[2px]'>
                    <Text
                      numberOfLines={1}
                      className='font-inter-medium text-[14px] text-onPrimary'
                    >
                      {track.title}
                    </Text>
                    <Text
                      numberOfLines={1}
                      className='font-inter-regular text-[12px]'
                      style={styles.artist}
                    >
                      {track.artist}
                    </Text>
                  </View>
                </Animated.View>
              </LayoutAnimationConfig>
            </View>
          </Pressable>
          <Pressable
            accessibilityRole='button'
            accessibilityLabel={
              showLoading ? 'Cargando audio, pausar' : playRequested ? 'Pausar' : 'Reproducir'
            }
            accessibilityState={{
              busy: showLoading,
            }}
            requireToFail={scrubGesture}
            onPress={togglePlaying}
            style={styles.control}
          >
            {showLoading ? (
              <ActivityIndicator size='small' color={Colors.onPrimary} />
            ) : (
              <Ionicons
                name={playRequested ? 'pause' : 'play'}
                color={Colors.onPrimary}
                size={25}
              />
            )}
          </Pressable>
          {!nextHidden && (
            <Pressable
              accessibilityRole='button'
              accessibilityLabel='Siguiente'
              requireToFail={scrubGesture}
              onPress={() => next('mini_player')}
              style={styles.control}
            >
              <Ionicons name='play-skip-forward' color={Colors.onPrimary} size={23} />
            </Pressable>
          )}
          <View pointerEvents='none' style={styles.rim} />
        </View>
      </GestureDetector>
    </View>
  )
})

const styles = StyleSheet.create({
  shell: {
    flex: 1,
    borderRadius: 18,
    borderCurve: 'continuous',
    backgroundColor: Colors.primary,
    boxShadow: '0px 4px 12px rgba(0, 0, 0, 0.26)',
  },
  surface: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    paddingRight: 4,
    borderRadius: 18,
    borderCurve: 'continuous',
    overflow: 'hidden',
  },
  progressFill: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    left: 0,
    backgroundColor: 'rgba(255, 255, 255, 0.16)',
  },
  metadataViewport: {
    flex: 1,
    overflow: 'hidden',
  },
  metadata: {
    ...StyleSheet.absoluteFill,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  artworkSlot: {
    width: PLAYER_HEIGHT,
    alignSelf: 'stretch',
    alignItems: 'center',
    justifyContent: 'center',
  },
  artist: {
    color: 'rgba(255, 255, 255, 0.68)',
  },
  control: {
    width: 44,
    height: 48,
    alignItems: 'center',
    justifyContent: 'center',
  },
  rim: {
    ...StyleSheet.absoluteFill,
    borderRadius: 18,
    borderCurve: 'continuous',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.24)',
    borderTopColor: 'rgba(255, 255, 255, 0.38)',
    boxShadow:
      'inset 0px 1px 4px rgba(255, 255, 255, 0.16), inset 0px -2px 5px rgba(255, 255, 255, 0.18)',
  },
})
