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

const TimedLyricSchema = z.object({
  startMs: z.number().nonnegative(),
  text: z.string(),
})

export const LyricsSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('synced'),
    source: z.string(),
    lines: z.array(TimedLyricSchema).min(1),
  }),
  z.object({
    kind: z.literal('plain'),
    source: z.string(),
    text: z.string().min(1),
  }),
  z.object({
    kind: z.literal('instrumental'),
    source: z.string(),
  }),
])

export type TimedLyric = z.infer<typeof TimedLyricSchema>
export type Lyrics = z.infer<typeof LyricsSchema>

export type LyricsTrack = {
  id: string
  providerId?: string
  title: string
  artist: string
  albumTitle: string
  durationMs: number
}
