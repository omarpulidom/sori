import { useQuery } from '@tanstack/react-query'
import type { PlayerTrack } from '@/lib/musicData'
import { usePlayerStore } from '@/store/player'
import { currentLyricsInput, lyricsQuery } from './Lyrics.Cache'

export class LyricsHooks {
  static useLyrics(track: PlayerTrack | undefined) {
    const providerId = usePlayerStore((state) => (track ? state.playbackProviderId : undefined))
    const durationMs = usePlayerStore((state) => (track ? state.durationMs : 0))
    return useQuery(
      lyricsQuery(track ? currentLyricsInput(track, providerId, durationMs) : undefined),
    )
  }
}
