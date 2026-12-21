import { useQuery } from '@tanstack/react-query'
import type { PlayerTrack } from '@/lib/musicData'
import { MUSIC_TRACK_PREFIX } from '@/lib/musicDb/models'
import { usePlayerStore } from '@/store/player'
import type { LyricsTrack } from './Lyrics.Schemas'
import { LyricsService } from './Lyrics.Service'

export class LyricsHooks {
  static useLyrics(track: PlayerTrack | undefined) {
    const durationMs = usePlayerStore((state) => (track ? track.durationMs || state.durationMs : 0))
    const input: LyricsTrack | null = track
      ? {
          id: track.id,
          providerId:
            track.catalogItem?.id ??
            (track.id.startsWith(MUSIC_TRACK_PREFIX)
              ? track.id.slice(MUSIC_TRACK_PREFIX.length)
              : undefined),
          title: track.title,
          artist: track.artist,
          albumTitle: track.albumTitle,
          durationMs,
        }
      : null
    return useQuery({
      queryKey: [
        'lyrics',
        input,
      ],
      queryFn: ({ signal }) => {
        if (!input) throw new Error('Selecciona una canción')
        return LyricsService.get(input, signal)
      },
      enabled: input !== null,
      staleTime: (query) => (query.state.data === null ? 5 * 60_000 : Infinity),
      retry: false,
    })
  }
}
