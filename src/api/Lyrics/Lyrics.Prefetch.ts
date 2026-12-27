import { AppState } from 'react-native'
import { queryClient } from '@/lib/qc'
import { usePlayerStore } from '@/store/player'
import {
  clearStaleResumeLyrics,
  currentLyricsInput,
  lyricsQuery,
  saveCurrentLyrics,
} from './Lyrics.Cache'

export function startLyricsPrefetch() {
  function prefetchCurrent() {
    const state = usePlayerStore.getState()
    const track = state.queue[state.trackIndex]
    clearStaleResumeLyrics(track?.id, state.playbackProviderId)
    if (!track) return
    const input = currentLyricsInput(track, state.playbackProviderId, state.durationMs)
    const query = lyricsQuery(input)
    const cached = queryClient.getQueryData(query.queryKey)
    if (cached) {
      saveCurrentLyrics(input, cached)
    } else if (state.isPlaying) {
      void queryClient.fetchQuery(query).then(
        (lyrics) => {
          if (lyrics) saveCurrentLyrics(input, lyrics)
        },
        () => undefined,
      )
    }
  }

  const playback = usePlayerStore.subscribe((state, previous) => {
    if (
      state.queue[state.trackIndex]?.id !== previous.queue[previous.trackIndex]?.id ||
      state.playbackId !== previous.playbackId ||
      state.playbackProviderId !== previous.playbackProviderId ||
      (state.isPlaying && !previous.isPlaying)
    )
      prefetchCurrent()
  })
  const appState = AppState.addEventListener('change', (state) => {
    if (state === 'active') prefetchCurrent()
  })
  prefetchCurrent()
  return () => {
    playback()
    appState.remove()
  }
}
