import type { CatalogItem } from '@/api/Catalog/Catalog.Schemas'

export const NEW_RELEASE_LIMIT = 10

export type ReleaseArtist = {
  id: string
  title?: string
}

export type MusicReleaseAudience = {
  priorityArtists: ReleaseArtist[]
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

export function releaseMatchesArtist(release: CatalogItem, artist: ReleaseArtist) {
  const name = artist.title ? artistNameKey(artist.title) : undefined
  return (
    (release.artists ?? []).some(
      (credit) => credit.id === artist.id || (!!name && artistNameKey(credit.title) === name),
    ) ||
    (!!name && artistCreditNames(release.subtitle).includes(name))
  )
}

export function prioritizeReleases(
  releases: readonly CatalogItem[],
  priorityArtists: readonly ReleaseArtist[],
  artistIds: ReadonlySet<string> = new Set(),
  artistNames: ReadonlySet<string> = new Set(),
) {
  const priorityReleases: CatalogItem[] = []
  const relatedReleases: CatalogItem[] = []
  for (const release of releases) {
    if (priorityArtists.some((artist) => releaseMatchesArtist(release, artist)))
      priorityReleases.push(release)
    else relatedReleases.push(release)
  }

  const seenIds = new Set<string>()
  const seenNames = new Set<string>()
  const selected: CatalogItem[] = []
  for (const release of [
    ...priorityReleases,
    ...relatedReleases,
  ]) {
    const matches = priorityArtists.filter((artist) => releaseMatchesArtist(release, artist))
    const priority = matches.find(
      (artist) =>
        !seenIds.has(artist.id) && (!artist.title || !seenNames.has(artistNameKey(artist.title))),
    )
    if (matches.length && !priority) continue
    const credit = priority?.title
      ? {
          id: priority.id,
          title: priority.title,
        }
      : priority
        ? release.artists?.find((artist) => artist.id === priority.id)
        : (release.artists?.find(
            (artist) => artistIds.has(artist.id) || artistNames.has(artistNameKey(artist.title)),
          ) ?? release.artists?.[0])
    const names = artistCreditNames(release.subtitle)
    const name = credit
      ? artistNameKey(credit.title)
      : (names.find((name) => artistNames.has(name)) ?? names[0])
    const id = credit?.id ?? priority?.id
    if (!id && !name) continue
    if ((id && seenIds.has(id)) || (name && seenNames.has(name))) continue
    if (id) seenIds.add(id)
    if (name) seenNames.add(name)
    selected.push(
      credit
        ? {
            ...release,
            artists: [
              credit,
              ...(release.artists ?? []).filter((artist) => artist.id !== credit.id),
            ],
          }
        : release,
    )
  }
  return selected
}
