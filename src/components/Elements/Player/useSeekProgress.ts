import { useCallback, useEffect } from 'react'
import { useDerivedValue, useSharedValue } from 'react-native-reanimated'
import { scheduleOnRN, scheduleOnUI } from 'react-native-worklets'
import { usePlayerStore } from '@/store/player'

function playbackFraction({ positionMs, durationMs }: ReturnType<typeof usePlayerStore.getState>) {
  return durationMs > 0 ? Math.max(0, Math.min(1, positionMs / durationMs)) : 0
}

export function useSeekProgress(trackId: string | undefined, playbackId: number) {
  const progress = useSharedValue(playbackFraction(usePlayerStore.getState()))
  const dragging = useSharedValue(false)
  const request = useSharedValue(0)
  const pending = useSharedValue<{
    request: number
    fraction: number
  } | null>(null)
  const displayedProgress = useDerivedValue(() => pending.value?.fraction ?? progress.value)

  useEffect(() => {
    progress.value = playbackFraction(usePlayerStore.getState())
    return usePlayerStore.subscribe((state, previous) => {
      const trackChanged = state.playbackId !== previous.playbackId
      if (trackChanged) {
        dragging.value = false
        pending.value = null
      }
      const fraction = playbackFraction(state)
      if (trackChanged || fraction !== playbackFraction(previous)) progress.value = fraction
    })
  }, [
    dragging,
    pending,
    progress,
  ])

  const finishSeek = useCallback(
    (id: number) => {
      'worklet'
      if (pending.value?.request === id) pending.value = null
    },
    [
      pending,
    ],
  )

  const seek = useCallback(
    async (milliseconds: number, id?: number) => {
      try {
        if (trackId !== undefined) {
          await usePlayerStore.getState().seek(trackId, milliseconds, playbackId)
        }
      } finally {
        if (id !== undefined) scheduleOnUI(finishSeek, id)
      }
    },
    [
      finishSeek,
      playbackId,
      trackId,
    ],
  )

  const commitSeek = useCallback(
    (fraction: number, durationMs: number) => {
      'worklet'
      const id = ++request.value
      // Keep the release position visible until the coordinator projects its response.
      pending.value = {
        request: id,
        fraction,
      }
      scheduleOnRN(seek, fraction * durationMs, id)
    },
    [
      pending,
      request,
      seek,
    ],
  )

  return {
    commitSeek,
    displayedProgress,
    dragging,
    pending,
    seek,
  }
}
