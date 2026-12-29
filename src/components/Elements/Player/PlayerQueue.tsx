import { useCallback, useEffect, useMemo } from 'react'
import { Alert, Pressable, Text, View } from 'react-native'
import {
  type ReorderableTrackEntry as QueueEntry,
  ReorderableTrackList,
} from '@/components/Elements/ReorderableTrackList'
import { describeQueue, setDisplayedQueue } from '@/lib/audio/queueDiagnostics'
import { diagnostic } from '@/lib/diagnostics'
import { useTranslation } from '@/lib/i18n'
import { getUpcomingQueueIndices, usePlayerStore } from '@/store/player'

const secondaryColor = 'rgba(255, 255, 255, 0.76)'

export function PlayerQueue() {
  const t = useTranslation()

  const queue = usePlayerStore((state) => state.queue)
  const trackIndex = usePlayerStore((state) => state.trackIndex)
  const shuffleOrder = usePlayerStore((state) => state.shuffleOrder)
  const clearUpcomingQueue = usePlayerStore((state) => state.clearUpcomingQueue)
  const moveUpcomingTrack = usePlayerStore((state) => state.moveUpcomingTrack)
  const rows = useMemo(() => {
    const occurrences = new Map<string, number>()
    const keys = queue.map((track) => {
      const occurrence = occurrences.get(track.id) ?? 0
      occurrences.set(track.id, occurrence + 1)
      return `${track.id}:${occurrence}`
    })
    return getUpcomingQueueIndices({
      queue,
      trackIndex,
      shuffleOrder,
    }).map((index) => ({
      index,
      key: keys[index],
      track: queue[index],
    }))
  }, [
    queue,
    shuffleOrder,
    trackIndex,
  ])
  useEffect(() => {
    const state = usePlayerStore.getState()
    if (
      state.queue !== queue ||
      state.trackIndex !== trackIndex ||
      state.shuffleOrder !== shuffleOrder
    )
      return
    const displayed = describeQueue(state)
    diagnostic('queue_ui', 'upcoming_rendered', displayed)
    return setDisplayedQueue(displayed)
  }, [
    queue,
    trackIndex,
    shuffleOrder,
  ])
  const playEntry = useCallback((entry: QueueEntry) => {
    const state = usePlayerStore.getState()
    if (
      state.queue[entry.index] === entry.track &&
      getUpcomingQueueIndices(state).includes(entry.index)
    )
      state.playQueueTrack(entry.index)
  }, [])
  const removeEntry = useCallback((entry: QueueEntry) => {
    const state = usePlayerStore.getState()
    if (state.queue[entry.index] === entry.track) state.removeFromQueue(entry.index)
  }, [])

  const isCurrent = useCallback(() => {
    const state = usePlayerStore.getState()
    return (
      state.queue === queue &&
      state.trackIndex === trackIndex &&
      state.shuffleOrder === shuffleOrder
    )
  }, [
    queue,
    trackIndex,
    shuffleOrder,
  ])

  return (
    <ReorderableTrackList
      rows={rows}
      onPlay={playEntry}
      onRemove={removeEntry}
      onMove={moveUpcomingTrack}
      isCurrent={isCurrent}
      dark
      emptyMessage={t('No hay canciones en cola')}
      toolbar={(dragging) => (
        <View className='flex-row items-center justify-between' pointerEvents='box-none'>
          <Text
            className='font-inter-semibold text-[16px]'
            style={{
              color: secondaryColor,
            }}
            accessibilityRole='header'
          >
            {t('A continuación')}
          </Text>
          <Pressable
            disabled={!rows.length || dragging}
            className='rounded-full px-[12px] py-[6px] disabled:opacity-40'
            accessibilityRole='button'
            accessibilityLabel={t('Borrar próximas canciones')}
            onPress={() =>
              Alert.alert(
                t('Borrar próximas canciones'),
                t('Se quitarán {count} canciones de la cola.', {
                  count: rows.length,
                }),
                [
                  {
                    text: t('Cancelar'),
                    style: 'cancel',
                  },
                  {
                    text: t('Borrar próximas canciones'),
                    style: 'destructive',
                    onPress: () => {
                      if (isCurrent()) clearUpcomingQueue()
                    },
                  },
                ],
              )
            }
          >
            <Text
              className='font-inter-medium text-[13px]'
              style={{
                color: secondaryColor,
              }}
            >
              {t('Borrar')}
            </Text>
          </Pressable>
        </View>
      )}
    />
  )
}
