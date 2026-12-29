import { z } from 'zod'
import { queryClient } from '@/lib/qc'
import {
  collectionCacheFreshMs,
  readCollectionSnapshot,
  writeCollectionSnapshot,
} from './Catalog.CollectionCache'
import { type CatalogItem, CatalogItemSchema } from './Catalog.Schemas'
import { trackReleaseQuery } from './Catalog.TrackReleases'

const schema = z.object({
  items: z.array(CatalogItemSchema),
  appearances: z.array(CatalogItemSchema),
  partial: z.boolean().optional(),
})
type Result = z.infer<typeof schema>

export function verifiedKey(id?: string) {
  return [
    'song-release-appearances',
    id,
    'verified',
  ] as const
}

export function releaseOptions(song?: CatalogItem, hints: readonly CatalogItem[] = []) {
  const base = trackReleaseQuery(song, hints, (release) => {
    queryClient.setQueryData<CatalogItem[]>(verifiedKey(song?.id), (old) => [
      release,
      ...(old ?? []).filter((item) => item.id !== release.id),
    ])
  })
  const key = `song-releases-v1:${song?.id}`
  const cached =
    song && !queryClient.getQueryData(base.queryKey)
      ? readCollectionSnapshot(key, schema)
      : undefined
  return {
    ...base,
    initialData: cached?.data,
    initialDataUpdatedAt: cached?.updatedAt,
    staleTime: (query: {
      state: {
        data?: Result
      }
    }) =>
      query.state.data?.partial
        ? 0
        : query.state.data?.appearances.length
          ? collectionCacheFreshMs
          : 600000,
    queryFn: async ({ signal }: { signal: AbortSignal }): Promise<Result> => {
      const previous = queryClient.getQueryData<Result>(base.queryKey) ?? cached?.data
      const result: Result = await base.queryFn({
        signal,
      })
      signal.throwIfAborted()
      const appearances = [
        ...result.appearances,
      ]
      for (const release of previous?.appearances ?? [])
        if (!appearances.some((r) => r.id === release.id)) appearances.push(release)
      const merged = {
        ...result,
        appearances,
      }
      if (appearances.length && !result.partial) writeCollectionSnapshot(key, merged, Date.now())
      return merged
    },
  }
}
