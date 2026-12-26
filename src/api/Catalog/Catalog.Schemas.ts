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

export const CatalogMusicVideoTypeSchema = z.enum([
  'MUSIC_VIDEO_TYPE_ATV',
  'MUSIC_VIDEO_TYPE_OMV',
  'MUSIC_VIDEO_TYPE_UGC',
])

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
      'album',
      'single',
      'ep',
    ])
    .optional(),
  durationMs: z.number().int().nonnegative().optional(),
  musicVideoType: CatalogMusicVideoTypeSchema.optional(),
  equivalentSongIds: z.array(z.string().min(1)).optional(),
  artists: z.array(CatalogReferenceSchema).optional(),
  album: CatalogReferenceSchema.optional(),
  albumAppearances: z.array(CatalogReferenceSchema).optional(),
})

export const CatalogPageSchema = z.object({
  items: z.array(CatalogItemSchema),
  cursor: z.string().min(1).optional(),
})

export const CatalogBrowseReferenceSchema = z.object({
  id: z.string().min(1),
  params: z.string().optional(),
})

export const CatalogArtistReleaseSourcesSchema = z.object({
  albums: CatalogBrowseReferenceSchema.optional(),
  singles: CatalogBrowseReferenceSchema.optional(),
})

export const CatalogDetailSchema = z.object({
  item: CatalogItemSchema,
  items: z.array(CatalogItemSchema),
  releaseSources: CatalogArtistReleaseSourcesSchema.optional(),
  providerStatus: z.string().optional(),
  providerReason: z.string().optional(),
  reportedAudioFormats: z.array(z.string()).optional(),
  directAudioFormats: z.array(z.string()).optional(),
  audioOnlyAvailability: z.string().optional(),
})

export const CatalogMediaUriSchema = z
  .url({
    protocol: /^https$/,
  })
  .refine((uri) => {
    const url = new URL(uri)
    return (
      (url.hostname === 'googlevideo.com' || url.hostname.endsWith('.googlevideo.com')) &&
      !url.username &&
      !url.password
    )
  }, 'Origen de audio inesperado')

export const CatalogAudioSourceSchema = z.object({
  provider: z.literal('youtube-music'),
  trackId: z.string().min(1),
  uri: CatalogMediaUriSchema,
  mimeType: z.string().startsWith('audio/'),
  headers: z.record(z.string(), z.string()),
  expiresAt: z.number().int().positive().optional(),
})

export type CatalogKind = z.infer<typeof CatalogKindSchema>
export type CatalogMusicVideoType = z.infer<typeof CatalogMusicVideoTypeSchema>
export type CatalogSearchKind = CatalogKind | 'all'
export type CatalogItem = z.infer<typeof CatalogItemSchema>
export type CatalogDetail = z.infer<typeof CatalogDetailSchema>
export type CatalogPage = z.infer<typeof CatalogPageSchema>
export type CatalogBrowseReference = z.infer<typeof CatalogBrowseReferenceSchema>
export type CatalogArtistReleaseSources = z.infer<typeof CatalogArtistReleaseSourcesSchema>
export type CatalogAudioSource = z.infer<typeof CatalogAudioSourceSchema>
