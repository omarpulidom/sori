import type { CatalogItem } from '@/api/Catalog/Catalog.Schemas'

export const NEW_RELEASE_LIMIT = 10

export type ReleaseArtist = {
  id: string
  title?: string
}

export type MusicReleaseAudience = {
  recentArtistIds?: string[]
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

// Reorder the already selected cards locally. Recency cannot displace a
// saved artist, change the representative credit or introduce duplicates.
export function orderRecentReleases(items: CatalogItem[], audience: MusicReleaseAudience) {
  const recent = audience.recentArtistIds ?? []
  if (!recent.length || items.length < 2) return items
  const positions = new Map(
    recent.map((id, i) => [
      id,
      i,
    ]),
  )
  const saved = new Set(audience.priorityArtists.map((a) => a.id))
  const names = new Set(
    audience.priorityArtists.flatMap((a) =>
      a.title
        ? [
            artistNameKey(a.title),
          ]
        : [],
    ),
  )
  function rank(item: CatalogItem) {
    const artist = item.artists?.[0]
    const priority = artist
      ? saved.has(artist.id) || names.has(artistNameKey(artist.title))
      : artistCreditNames(item.subtitle).some((name) => names.has(name))
    const position = artist ? positions.get(artist.id) : undefined
    return (priority ? 0 : recent.length + 1) + (position ?? recent.length)
  }
  return [
    ...items,
  ].sort((a, b) => rank(a) - rank(b))
}

// A queued callback can outlive cancellation when the native idle queue has
// already handed it off. Each focus/input generation owns its cleanup.
export function scheduleReleaseAudience(defer: boolean, publish: () => void) {
  let cancelled = false
  let idle: number | undefined
  let timer: ReturnType<typeof setTimeout> | undefined
  function schedule() {
    if (cancelled) return
    idle = requestIdleCallback(
      () => {
        if (!cancelled) publish()
      },
      {
        timeout: 1000,
      },
    )
  }
  const frame = requestAnimationFrame(() => {
    if (cancelled) return
    if (defer) timer = setTimeout(schedule, 800)
    else schedule()
  })
  return () => {
    cancelled = true
    cancelAnimationFrame(frame)
    if (timer !== undefined) clearTimeout(timer)
    if (idle !== undefined) cancelIdleCallback(idle)
  }
}
