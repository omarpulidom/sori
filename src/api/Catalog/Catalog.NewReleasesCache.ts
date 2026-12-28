import z from 'zod'
import { clientStorage } from '@/lib/mmkv'
import { NEW_RELEASE_LIMIT } from '@/lib/musicReleaseAudience'
import { type CatalogItem, CatalogItemSchema } from './Catalog.Schemas'

const cacheKey = 'sori-latest-releases-v1'
const artistArtworkKey = 'sori-latest-releases-artists-v1'
const snapshotSchema = z.object({
  audienceKey: z.string().min(1),
  items: z
    .array(
      CatalogItemSchema.extend({
        kind: z.literal('album'),
      }),
    )
    .max(NEW_RELEASE_LIMIT),
})
const artistArtworkSchema = z.object({
  releaseId: z.string().min(1),
  id: z.string().min(1),
  title: z.string().min(1),
  artworkUri: CatalogItemSchema.shape.artworkUri.unwrap(),
})
const artistArtworkCacheSchema = z.array(artistArtworkSchema).max(NEW_RELEASE_LIMIT)

type ReleaseArtistArtwork = z.infer<typeof artistArtworkSchema>
let lastArtistArtworkRaw: string | null | undefined
let lastArtistArtwork: readonly ReleaseArtistArtwork[] = []

export function readNewReleasesCache() {
  try {
    const raw = clientStorage.getItem(cacheKey)
    if (!raw) return undefined
    const snapshot = snapshotSchema.safeParse(JSON.parse(raw))
    return snapshot.success ? snapshot.data : undefined
  } catch {
    return undefined
  }
}

export function writeNewReleasesCache(audienceKey: string, items: CatalogItem[]) {
  try {
    const snapshot = JSON.stringify({
      audienceKey,
      items,
    })
    if (clientStorage.getItem(cacheKey) !== snapshot) clientStorage.setItem(cacheKey, snapshot)
  } catch {
    // The release query remains available in memory if storage is unavailable.
  }
}

export function readNewReleaseArtistArtwork(): readonly ReleaseArtistArtwork[] {
  try {
    const raw = clientStorage.getItem(artistArtworkKey)
    if (raw === lastArtistArtworkRaw) return lastArtistArtwork
    const parsed = raw ? artistArtworkCacheSchema.safeParse(JSON.parse(raw)) : undefined
    lastArtistArtworkRaw = raw
    lastArtistArtwork = parsed?.data ?? []
    return lastArtistArtwork
  } catch {
    return []
  }
}

export function rememberNewReleaseArtistArtwork(artwork: ReleaseArtistArtwork) {
  const previous = readNewReleaseArtistArtwork()
  const existing = previous.find(({ releaseId }) => releaseId === artwork.releaseId)
  if (
    existing?.id === artwork.id &&
    existing.title === artwork.title &&
    existing.artworkUri === artwork.artworkUri
  )
    return previous

  const next = [
    artwork,
    ...previous.filter(({ releaseId }) => releaseId !== artwork.releaseId),
  ].slice(0, NEW_RELEASE_LIMIT)
  try {
    clientStorage.setItem(artistArtworkKey, JSON.stringify(next))
    return next
  } catch {
    return previous
  }
}
