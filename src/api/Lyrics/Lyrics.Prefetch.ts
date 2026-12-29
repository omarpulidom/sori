import { AppState } from 'react-native'
import { beginWork } from '@/lib/diagnostics/performance'
import { catalogTrack } from '@/lib/musicData'
import { getMusicRepository } from '@/lib/musicDb/database'
import { queryClient } from '@/lib/qc'
import { usePlayerStore } from '@/store/player'
import { useTrackDownloads } from '@/store/trackDownloads'
import {
  clearStaleResumeLyrics,
  currentLyricsInput,
  deferLyricsLookup,
  lyricsInput,
  lyricsQuery,
  saveCurrentLyrics,
} from './Lyrics.Cache'

export function startLyricsPrefetch() {
  const repository = getMusicRepository()
  let changed = false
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
    } else if (state.isPlaying && !deferLyricsLookup(input.id, input.providerId)) {
      void queryClient.fetchQuery(query).then(
        (lyrics) => {
          if (lyrics) saveCurrentLyrics(input, lyrics)
        },
        () => undefined,
      )
    }
  }

  function canScan() {
    const state = usePlayerStore.getState()
    return (
      !stopped &&
      AppState.currentState !== 'background' &&
      (!state.playRequested || state.isPlaying)
    )
  }

  async function prefetchDownloads() {
    changed = true
    if (working || !canScan()) return
    working = true
    const work = beginWork('lyrics_scan')
    const pageSize = 32
    let count = 0,
      failures = 0,
      deferred = 0
    try {
      let cursor = ''
      while (canScan()) {
        if (changed) cursor = ''
        changed = false
        const page = work.run(() => repository.readPendingLyrics(cursor, pageSize))
        if (!page.length) break
        cursor = page[page.length - 1].trackId
        const due = page.filter((row) => !deferLyricsLookup(row.trackId, row.providerId))
        deferred += page.length - due.length
        const items = work.run(() =>
          repository.readCatalogByIds(
            'song',
            due.map((row) => row.trackId),
          ),
        )
        // One background consumer leaves the active track its own lane.
        for (const { trackId, providerId, durationMs } of due) {
          if (changed || !canScan()) break
          const item = items.get(trackId)
          if (!item) continue
          const input = lyricsInput(catalogTrack(item), providerId, durationMs, trackId)
          count++
          try {
            const lyrics = await queryClient.fetchQuery(lyricsQuery(input))
            if (!stopped && lyrics)
              work.run(() => repository.writeDownloadLyrics(trackId, providerId, lyrics))
          } catch {
            failures++
          }
        }
        if (!changed && page.length < pageSize) break
        await new Promise((resolve) => setTimeout(resolve, 0))
      }
      if (!canScan()) changed = true
    } catch {
      failures++
    } finally {
      working = false
      work.fields.count = count
      work.fields.deferred = deferred
      work.fields.failures = failures
      work.finish(failures ? 'error' : !canScan() ? 'cancelled' : 'ok')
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
    if (changed && !working && canScan()) void prefetchDownloads()
  })
  const downloads = useTrackDownloads.subscribe((state, previous) => {
    if (state.readyRecords === previous.readyRecords) return
    prefetchCurrent()
    void prefetchDownloads()
  })
  const appState = AppState.addEventListener('change', (state) => {
    if (state !== 'active') return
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
