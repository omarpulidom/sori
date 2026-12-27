import { queryOptions } from '@tanstack/react-query'
import z from 'zod'
import { clientStorage } from '@/lib/mmkv'
import type { PlayerTrack } from '@/lib/musicData'
import { MUSIC_TRACK_PREFIX } from '@/lib/musicDb/models'
import { usePlayerStore } from '@/store/player'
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

function lyricsInput(
  track: PlayerTrack,
  providerId = track.catalogItem?.id ??
    (track.id.startsWith(MUSIC_TRACK_PREFIX)
      ? track.id.slice(MUSIC_TRACK_PREFIX.length)
      : undefined),
  durationMs = track.durationMs,
): LyricsTrack {
  return {
    id: track.id,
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
) {
  const restoredProvider = resumeLyrics?.trackId === track.id ? resumeLyrics.providerId : undefined
  return lyricsInput(track, providerId ?? restoredProvider, durationMs || track.durationMs)
}

function currentLyricsRequest() {
  const state = usePlayerStore.getState()
  const track = state.queue[state.trackIndex]
  if (!track) return undefined
  return {
    trackId: track.id,
    input: currentLyricsInput(track, state.playbackProviderId, state.durationMs),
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
  const current = currentLyricsRequest()
  if (
    current?.input.id === input.id &&
    current.input.providerId === input.providerId &&
    resumeLyrics?.trackId === current.trackId &&
    resumeLyrics.providerId === input.providerId
  )
    return resumeLyrics.lyrics
}

export function lyricsQuery(input?: LyricsTrack) {
  return queryOptions({
    queryKey: [
      'lyrics',
      input?.id,
      input?.providerId,
    ],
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
    staleTime: (query) => (query.state.data === null ? 5 * 60_000 : Infinity),
    retry: false,
  })
}
