import { useEffect, useState } from 'react'
import { usePlayerStore } from '@/store/player'

const LOADING_DELAY_MS = 2000
export function useAudioLoading(playbackId: number) {
  const isLoading = usePlayerStore((state) => state.playRequested === true && !state.isPlaying)
  const [loadingPlaybackId, setLoadingPlaybackId] = useState<number | null>(null)
  const showLoading = isLoading && loadingPlaybackId === playbackId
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

  return {
    isLoading,
    showLoading,
  }
}
