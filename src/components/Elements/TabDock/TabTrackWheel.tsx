import { useFocusEffect } from 'expo-router'
import { useCallback, useState } from 'react'
import { Text, View } from 'react-native'
import Animated, {
  useAnimatedReaction,
  useAnimatedStyle,
  useDerivedValue,
  useSharedValue,
} from 'react-native-reanimated'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { scheduleOnRN } from 'react-native-worklets'
import { openCatalogItem } from '@/components/Elements/Catalog/CatalogRow'
import {
  COLLECTION_ACTION_SIZE,
  SongActions,
} from '@/components/Elements/CollectionHero/CollectionActions'
import { TrackWheel } from '@/components/Elements/TrackWheel/TrackWheel'
import type { PlayerTrack } from '@/lib/musicData'
import { usePlayerStore } from '@/store/player'
import { DOCK_BOTTOM, DOCK_GAP, PLAYER_HEIGHT, TAB_HEIGHT, useTabDock } from './DockContext'

const ACTION_TOP = 19

export function TabTrackWheel({
  tracks,
  active,
  onDownload,
}: {
  tracks: PlayerTrack[]
  active: boolean
  onDownload: () => void
}) {
  const { compact } = useTabDock()
  const insets = useSafeAreaInsets()
  const queue = usePlayerStore((state) => state.queue)
  const trackIndex = usePlayerStore((state) => state.trackIndex)
  const isPlaying = usePlayerStore((state) => state.isPlaying)
  const shuffleOrder = usePlayerStore((state) => state.shuffleOrder)
  const togglePlaying = usePlayerStore((state) => state.togglePlaying)
  const playQueue = usePlayerStore((state) => state.playQueue)
  const playQueueTrack = usePlayerStore((state) => state.playQueueTrack)
  const currentTrack = queue[trackIndex]
  const initialIndex = Math.max(
    0,
    tracks.findIndex((track) => track.id === currentTrack?.id),
  )
  const sameQueue =
    tracks.length === queue.length && tracks.every((track, index) => track.id === queue[index].id)
  const shuffleActive = sameQueue && shuffleOrder !== null
  const position = useSharedValue(initialIndex)
  const leadingSpace = useSharedValue(-1)
  const [focusRequest, setFocusRequest] = useState<{
    index: number
  }>()
  const [actionsVisible, setActionsVisible] = useState(false)
  const actionsProgress = useDerivedValue(() =>
    leadingSpace.value >= ACTION_TOP + COLLECTION_ACTION_SIZE + 4
      ? 1 - Math.min(1, Math.max(0, position.value))
      : 0,
  )
  const actionsStyle = useAnimatedStyle(() => ({
    opacity: Math.max(0, (actionsProgress.value - 0.2) / 0.8),
  }))
  useAnimatedReaction(
    () => actionsProgress.value > 0.2,
    (visible, previous) => {
      if (visible !== previous) scheduleOnRN(setActionsVisible, visible)
    },
  )
  const dockHeight =
    Math.max(insets.bottom, 12) + DOCK_BOTTOM + PLAYER_HEIGHT + DOCK_GAP + TAB_HEIGHT

  useFocusEffect(
    useCallback(() => {
      if (active) compact.value = 0
    }, [
      active,
      compact,
    ]),
  )

  const playTrack = useCallback(
    (index: number) => {
      const track = tracks[index]
      if (!track) return
      if (track.catalogItem) openCatalogItem(track.catalogItem)
      else if (track.id === currentTrack?.id) togglePlaying()
      else if (sameQueue) playQueueTrack(index)
      else playQueue(tracks, index)
    },
    [
      tracks,
      currentTrack?.id,
      togglePlaying,
      sameQueue,
      playQueueTrack,
      playQueue,
    ],
  )

  function playAll() {
    playQueue(tracks)
    setFocusRequest({
      index: 0,
    })
  }

  function toggleShuffle() {
    const player = usePlayerStore.getState()
    if (shuffleActive) {
      player.clearShuffle()
      return
    }
    const index = player.playShuffled(tracks)
    if (index !== undefined)
      setFocusRequest({
        index,
      })
  }

  return (
    <View
      className='flex-1'
      style={{
        paddingBottom: dockHeight + 8,
      }}
    >
      {tracks.length > 0 ? (
        <TrackWheel
          tracks={tracks}
          active={active}
          initialIndex={initialIndex}
          scrollPosition={position}
          leadingSpace={leadingSpace}
          focusRequest={focusRequest}
          playingTrackId={isPlaying ? currentTrack?.id : undefined}
          onPlay={playTrack}
        />
      ) : (
        <View className='flex-1 items-center justify-center'>
          <Text className='font-inter-regular text-[15px] text-muted'>Sin canciones</Text>
        </View>
      )}
      {active && tracks.length > 0 && (
        <Animated.View
          className='absolute inset-x-[22px]'
          style={[
            {
              top: ACTION_TOP,
            },
            actionsStyle,
          ]}
          pointerEvents={actionsVisible ? 'box-none' : 'none'}
          accessibilityElementsHidden={!actionsVisible}
          importantForAccessibility={actionsVisible ? 'auto' : 'no-hide-descendants'}
        >
          <SongActions
            tracks={tracks}
            disabled={false}
            shuffleActive={shuffleActive}
            onShuffle={toggleShuffle}
            onDownload={onDownload}
            onPlay={playAll}
          />
        </Animated.View>
      )}
    </View>
  )
}
