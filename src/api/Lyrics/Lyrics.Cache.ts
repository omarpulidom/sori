import { queryOptions } from '@tanstack/react-query'
import z from 'zod'
import { clientStorage } from '@/lib/mmkv'
import type { PlayerTrack } from '@/lib/musicData'
import { getMusicRepository } from '@/lib/musicDb/database'
import { type DownloadRecord, MUSIC_TRACK_PREFIX } from '@/lib/musicDb/models'
import { queryClient } from '@/lib/qc'
import { usePlayerStore } from '@/store/player'
import { findDownload, useTrackDownloads } from '@/store/trackDownloads'
import { type Lyrics, LyricsSchema, type LyricsTrack } from './Lyrics.Schemas'
import { LyricsService } from './Lyrics.Service'

const resumeKey = 'sori-current-lyrics-v1'
const ResumeLyricsSchema = z.object({
  trackId: z.string(),
  providerId: z.string().optional(),
  lyrics: LyricsSchema,
})

function readResumeLyrics() {
  try {
    const value = clientStorage.getItem(resumeKey)
    return value ? ResumeLyricsSchema.safeParse(JSON.parse(value)).data : undefined
  } catch {
    return undefined
  }
}

let resumeLyrics = readResumeLyrics()

export function clearStaleResumeLyrics(trackId?: string, providerId?: string) {
  if (!resumeLyrics) return
  if (resumeLyrics.trackId === trackId && (!providerId || resumeLyrics.providerId === providerId))
    return
  clientStorage.removeItem(resumeKey)
  resumeLyrics = undefined
}

export function lyricsInput(
  track: PlayerTrack,
  providerId = track.catalogItem?.id ??
    (track.id.startsWith(MUSIC_TRACK_PREFIX)
      ? track.id.slice(MUSIC_TRACK_PREFIX.length)
      : undefined),
  durationMs = track.durationMs,
  id = track.id,
): LyricsTrack {
  return {
    id,
    providerId,
    title: track.title,
    artist: track.artist,
    albumTitle: track.albumTitle,
    durationMs,
  }
}

export function currentLyricsInput(
  track: PlayerTrack,
  providerId: string | undefined,
  durationMs: number,
  downloads: readonly DownloadRecord[],
) {
  const restoredProvider = resumeLyrics?.trackId === track.id ? resumeLyrics.providerId : undefined
  const download = findDownload(downloads, track.id, track.catalogItem)
  if (download?.providerId && (!providerId || download.providerId === providerId))
    return lyricsInput(track, download.providerId, download.durationMs, download.trackId)

  return lyricsInput(track, providerId ?? restoredProvider, durationMs || track.durationMs)
}

function currentLyricsRequest() {
  const state = usePlayerStore.getState()
  const track = state.queue[state.trackIndex]
  if (!track) return undefined
  return {
    trackId: track.id,
    input: currentLyricsInput(
      track,
      state.playbackProviderId,
      state.durationMs,
      useTrackDownloads.getState().readyRecords,
    ),
  }
}

export function saveCurrentLyrics(input: LyricsTrack, lyrics: Lyrics) {
  const current = currentLyricsRequest()
  if (current?.input.id !== input.id || current.input.providerId !== input.providerId) return
  if (
    resumeLyrics?.trackId === current.trackId &&
    resumeLyrics.providerId === input.providerId &&
    resumeLyrics.lyrics === lyrics
  )
    return
  const snapshot = {
    trackId: current.trackId,
    providerId: input.providerId,
    lyrics,
  }
  clientStorage.setItem(resumeKey, JSON.stringify(snapshot))
  resumeLyrics = snapshot
}

function localLyrics(input: LyricsTrack) {
  if (input.providerId) {
    const downloaded = getMusicRepository().readDownloadLyrics(input.id, input.providerId)
    if (downloaded) return downloaded
  }
  const current = currentLyricsRequest()
  if (
    current?.input.id === input.id &&
    current.input.providerId === input.providerId &&
    resumeLyrics?.trackId === current.trackId &&
    resumeLyrics.providerId === input.providerId
  )
    return resumeLyrics.lyrics
}

const missingRetryMs = 5 * 60_000
const failureRetryMs = 60_000

function lyricsKey(id?: string, providerId?: string) {
  return [
    'lyrics',
    id,
    providerId,
  ] as const
}

// A negative result is different from a temporary network error. Use the
// query timestamps so panel requests and prefetch share the same cooldown.
export function deferLyricsLookup(id: string, providerId?: string) {
  const state = queryClient.getQueryState(lyricsKey(id, providerId))
  if (!state) return false
  if (state.status === 'error') return Date.now() - state.errorUpdatedAt < failureRetryMs
  return state.data === null && Date.now() - state.dataUpdatedAt < missingRetryMs
}

export function lyricsQuery(input?: LyricsTrack) {
  return queryOptions({
    queryKey: lyricsKey(input?.id, input?.providerId),
    queryFn: async () => {
      if (!input) return null
      // Keep in-flight lookups alive when the panel closes or playback advances.
      const lyrics = localLyrics(input) ?? (await LyricsService.get(input))
      if (lyrics) saveCurrentLyrics(input, lyrics)
      return lyrics
    },
    initialData: () => (input ? localLyrics(input) : undefined),
    enabled: input !== undefined,
    networkMode: 'always',
    staleTime: (query) => (query.state.data === null ? missingRetryMs : Infinity),
    retry: false,
  })
}
