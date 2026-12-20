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

const SuggestionTextSchema = z
  .object({
    simpleText: z.string().optional(),
    runs: z
      .array(
        z.object({
          text: z.string(),
        }),
      )
      .optional(),
  })
  .transform((text) => text.simpleText ?? text.runs?.map((run) => run.text).join('') ?? '')

const SuggestionRowSchema = z.object({
  searchSuggestionRenderer: z
    .object({
      suggestion: SuggestionTextSchema,
    })
    .optional(),
  historySuggestionRenderer: z
    .object({
      suggestion: SuggestionTextSchema,
    })
    .optional(),
})

const SuggestionsSectionSchema = z.object({
  contents: z.array(SuggestionRowSchema).default([]),
})

export const CatalogSuggestionsResponseSchema = z
  .object({
    contents: z
      .array(
        z.object({
          searchSuggestionsSectionRenderer: SuggestionsSectionSchema.optional(),
          musicShelfRenderer: SuggestionsSectionSchema.optional(),
        }),
      )
      .default([]),
  })
  .transform(({ contents }) =>
    [
      ...new Set(
        contents.flatMap(
          (section) =>
            (
              section.searchSuggestionsSectionRenderer ?? section.musicShelfRenderer
            )?.contents.flatMap((row) => {
              const suggestion =
                row.searchSuggestionRenderer?.suggestion ??
                row.historySuggestionRenderer?.suggestion
              return suggestion?.trim()
                ? [
                    suggestion.trim(),
                  ]
                : []
            }) ?? [],
        ),
      ),
    ].slice(0, 8),
  )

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
})

export type CatalogKind = z.infer<typeof CatalogKindSchema>
export type CatalogSearchKind = CatalogKind | 'all'
export type CatalogItem = z.infer<typeof CatalogItemSchema>
export type CatalogDetail = z.infer<typeof CatalogDetailSchema>
export type CatalogPage = z.infer<typeof CatalogPageSchema>
export type CatalogBrowseReference = z.infer<typeof CatalogBrowseReferenceSchema>
export type CatalogArtistReleaseSources = z.infer<typeof CatalogArtistReleaseSourcesSchema>
