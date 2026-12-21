import z from 'zod'

export const LrcRecordSchema = z.object({
  trackName: z.string(),
  artistName: z.string(),
  albumName: z.string(),
  duration: z.number().nonnegative(),
  instrumental: z.boolean(),
  plainLyrics: z.string().nullable(),
  syncedLyrics: z.string().nullable(),
})

export type LrcRecord = z.infer<typeof LrcRecordSchema>

export type TimedLyric = {
  startMs: number
  text: string
}

export type Lyrics =
  | {
      kind: 'synced'
      source: string
      lines: TimedLyric[]
    }
  | {
      kind: 'plain'
      source: string
      text: string
    }
  | {
      kind: 'instrumental'
      source: string
    }

export type LyricsTrack = {
  id: string
  providerId?: string
  title: string
  artist: string
  albumTitle: string
  durationMs: number
}
