import type { CatalogItem } from '@/api/Catalog/Catalog.Schemas'

export type MusicReleaseAudience = {
  artistIds: string[]
  artistNames: string[]
  albumIds: string[]
  unresolvedArtistIds: string[]
  unresolvedArtistNames: string[]
}

export function artistNameKey(name: string) {
  return name
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .trim()
    .replace(/\s+/g, ' ')
    .toLocaleLowerCase('es')
}

export function artistCreditNames(credit?: string) {
  if (!credit) return []
  return [
    ...new Set(
      [
        credit,
        ...credit.split(/\s*(?:,|·|•|&|\bfeat\.?\s+|\bft\.?\s+)\s*/i),
      ]
        .map(artistNameKey)
        .filter(Boolean),
    ),
  ]
}

export function releaseMatchesAudience(
  release: CatalogItem,
  artistIds: ReadonlySet<string>,
  artistNames: ReadonlySet<string>,
) {
  const credits = release.artists ?? []

  if (
    credits.some(
      (artist) => artistIds.has(artist.id) || artistNames.has(artistNameKey(artist.title)),
    )
  )
    return true

  // Some shelves omit artist IDs and expose only the displayed credits.
  return artistCreditNames(release.subtitle).some((name) => artistNames.has(name))
}
