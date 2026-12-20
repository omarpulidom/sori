import z from 'zod'

export const CatalogKindSchema = z.enum([
  'song',
  'album',
  'artist',
  'playlist',
])

const CatalogReferenceSchema = z.object({
  id: z.string().min(1),
  title: z.string().min(1),
})

export const CatalogItemSchema = z.object({
  provider: z.literal('youtube-music'),
  kind: CatalogKindSchema,
  id: z.string().min(1),
  title: z.string().trim().min(1),
  subtitle: z.string().optional(),
  artworkUri: z
    .url({
      protocol: /^https$/,
    })
    .optional(),
  year: z.number().int().optional(),
  releaseType: z
    .enum([
      'single',
      'ep',
    ])
    .optional(),
  durationMs: z.number().int().nonnegative().optional(),
  artists: z.array(CatalogReferenceSchema).optional(),
  album: CatalogReferenceSchema.optional(),
})

export const CatalogPageSchema = z.object({
  items: z.array(CatalogItemSchema),
  cursor: z.string().min(1).optional(),
})

export const CatalogDetailSchema = z.object({
  item: CatalogItemSchema,
  items: z.array(CatalogItemSchema),
})

export type CatalogKind = z.infer<typeof CatalogKindSchema>
export type CatalogSearchKind = CatalogKind | 'all'
export type CatalogItem = z.infer<typeof CatalogItemSchema>
export type CatalogDetail = z.infer<typeof CatalogDetailSchema>
export type CatalogPage = z.infer<typeof CatalogPageSchema>
