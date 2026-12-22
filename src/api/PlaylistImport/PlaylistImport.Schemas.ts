import z from 'zod'
import { CatalogItemSchema } from '@/api/Catalog/Catalog.Schemas'

export const ImportSourceSchema = z.enum([
  'youtube',
  'spotify',
  'file',
])
export type ImportSource = z.infer<typeof ImportSourceSchema>

export const ImportedTrackSchema = z.object({
  title: z.string().trim().min(1),
  artist: z.string().optional(),
  album: z.string().optional(),
  durationMs: z.number().int().positive().optional(),
  sourceId: z.string().optional(),
  youtubeId: z.string().optional(),
  isrc: z.string().optional(),
  state: z
    .enum([
      'pending',
      'matched',
      'review',
      'missing',
      'skipped',
    ])
    .default('pending'),
  match: CatalogItemSchema.optional(),
  candidates: z.array(CatalogItemSchema).optional(),
})

export const ImportDraftSchema = z.object({
  id: z.string(),
  source: ImportSourceSchema,
  title: z.string().trim().min(1),
  artworkUri: z.string().optional(),
  sourceUrl: z.string().optional(),
  warning: z.string().optional(),
  tracks: z.array(ImportedTrackSchema),
})

export type ImportedTrack = z.infer<typeof ImportedTrackSchema>
export type ImportDraft = z.infer<typeof ImportDraftSchema>
