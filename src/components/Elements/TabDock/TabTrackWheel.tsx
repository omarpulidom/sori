import { useFocusEffect } from 'expo-router'
import { useCallback } from 'react'
import { Text, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import type { PlayerTrack } from '@/assets/mock/playerTracks'
import { TrackWheel } from '@/components/Elements/TrackWheel/TrackWheel'
import { usePlayerStore } from '@/store/player'
import { DOCK_BOTTOM, DOCK_GAP, PLAYER_HEIGHT, TAB_HEIGHT, useTabDock } from './DockContext'

export function TabTrackWheel({ tracks, active }: { tracks: PlayerTrack[]; active: boolean }) {
  const { compact } = useTabDock()
  const insets = useSafeAreaInsets()
  const queue = usePlayerStore((state) => state.queue)
  const trackIndex = usePlayerStore((state) => state.trackIndex)
  const isPlaying = usePlayerStore((state) => state.isPlaying)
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
      if (tracks[index].id === currentTrack?.id) togglePlaying()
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
          playingTrackId={isPlaying ? currentTrack?.id : undefined}
          onPlay={playTrack}
        />
      ) : (
        <View className='flex-1 items-center justify-center'>
          <Text className='font-inter-regular text-[15px] text-muted'>Sin canciones</Text>
        </View>
      )}
    </View>
  )
}
