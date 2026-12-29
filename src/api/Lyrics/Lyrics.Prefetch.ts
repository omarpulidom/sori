import { AppState } from 'react-native'
import { beginWork } from '@/lib/diagnostics/performance'
import { catalogTrack, readTrackItem } from '@/lib/musicData'
import { getMusicRepository } from '@/lib/musicDb/database'
import { queryClient } from '@/lib/qc'
import { usePlayerStore } from '@/store/player'
import { useTrackDownloads } from '@/store/trackDownloads'
import {
  clearStaleResumeLyrics,
  currentLyricsInput,
  lyricsInput,
  lyricsQuery,
  saveCurrentLyrics,
} from './Lyrics.Cache'

export function startLyricsPrefetch() {
  const repository = getMusicRepository()
  const attemptedDownloads = new Set<string>()
  let working = false
  let stopped = false

  function prefetchCurrent() {
    const state = usePlayerStore.getState()
    const track = state.queue[state.trackIndex]
    clearStaleResumeLyrics(track?.id, state.playbackProviderId)
    if (!track) return
    const input = currentLyricsInput(
      track,
      state.playbackProviderId,
      state.durationMs,
      useTrackDownloads.getState().readyRecords,
    )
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

  async function prefetchDownloads() {
    if (working || stopped || AppState.currentState === 'background') return
    working = true
    const work = beginWork('lyrics_scan')
    const initial = attemptedDownloads.size
    let hits = 0,
      failures = 0
    let completed = false
    try {
      while (!stopped && AppState.currentState !== 'background') {
        const next = work.run(() => {
          while (true) {
            const record = useTrackDownloads
              .getState()
              .readyRecords.find((item) => item.fileName && !attemptedDownloads.has(item.fileName))
            if (!record?.fileName || !record.providerId) return
            attemptedDownloads.add(record.fileName)
            const item = readTrackItem(record.trackId)
            if (!item) continue
            if (repository.readDownloadLyrics(record.trackId, record.providerId)) {
              hits++
              continue
            }
            return {
              providerId: record.providerId,
              trackId: record.trackId,
              input: lyricsInput(
                catalogTrack(item),
                record.providerId,
                record.durationMs,
                record.trackId,
              ),
            }
          }
        })
        if (!next) break
        const { input, trackId, providerId } = next
        try {
          const lyrics = await queryClient.fetchQuery(lyricsQuery(input))
          if (lyrics) work.run(() => repository.writeDownloadLyrics(trackId, providerId, lyrics))
        } catch {
          failures++
          // A failed lookup can be retried when the app next becomes active.
        }
      }
      completed = true
    } finally {
      working = false
      work.fields.count = attemptedDownloads.size - initial
      work.fields.hits = hits
      work.fields.failures = failures
      work.finish(
        !completed || failures
          ? 'error'
          : stopped || AppState.currentState === 'background'
            ? 'cancelled'
            : 'ok',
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
  const downloads = useTrackDownloads.subscribe((state, previous) => {
    if (state.readyRecords === previous.readyRecords) return
    prefetchCurrent()
    void prefetchDownloads()
  })
  const appState = AppState.addEventListener('change', (state) => {
    if (state !== 'active') return
    attemptedDownloads.clear()
    prefetchCurrent()
    void prefetchDownloads()
  })
  prefetchCurrent()
  void prefetchDownloads()
  return () => {
    stopped = true
    playback()
    downloads()
    appState.remove()
  }
}
