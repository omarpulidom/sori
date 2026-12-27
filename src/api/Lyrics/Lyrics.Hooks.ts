import { useQuery } from '@tanstack/react-query'
import type { PlayerTrack } from '@/lib/musicData'
import { usePlayerStore } from '@/store/player'
import { useTrackDownloads } from '@/store/trackDownloads'
import { currentLyricsInput, lyricsQuery } from './Lyrics.Cache'

export class LyricsHooks {
  static useLyrics(track: PlayerTrack | undefined) {
    const providerId = usePlayerStore((state) => (track ? state.playbackProviderId : undefined))
    const durationMs = usePlayerStore((state) => (track ? state.durationMs : 0))
    const downloads = useTrackDownloads((state) => (track ? state.readyRecords : undefined))
    return useQuery(
      lyricsQuery(
        track && downloads
          ? currentLyricsInput(track, providerId, durationMs, downloads)
          : undefined,
      ),
    )
  }
}
