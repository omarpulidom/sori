import type { CatalogItem } from '@/api/Catalog/Catalog.Schemas'
import { measureLibraryWork } from '@/lib/diagnostics/startup'
import { catalogTrackId, type LibraryRecordingIndex, type RecentMusicEntry } from '@/lib/musicData'
import { getMusicRepository } from '@/lib/musicDb/database'
import {
  artistCreditNames,
  artistNameKey,
  type MusicReleaseAudience,
} from '@/lib/musicReleaseAudience'

function addCredits(
  ids: Set<string>,
  names: Set<string>,
  knownNames: Set<string>,
  item?: CatalogItem,
) {
  if (!item) return
  for (const artist of item.artists ?? []) {
    ids.add(artist.id)
    names.add(artistNameKey(artist.title))
    knownNames.add(artistNameKey(artist.title))
  }
  if (!item.artists?.length) for (const name of artistCreditNames(item.subtitle)) names.add(name)
}

const creditsByIndex = new WeakMap<
  LibraryRecordingIndex,
  {
    ids: Set<string>
    knownNames: Set<string>
    names: Set<string>
  }
>()
function trackCredits(index: LibraryRecordingIndex) {
  const cached = creditsByIndex.get(index)
  if (cached) return cached
  const ids = new Set<string>()
  const names = new Set<string>()
  const knownNames = new Set<string>()
  for (const entry of index.entries.values()) {
    if (entry.inPlaylist || entry.membership || entry.favorite)
      addCredits(ids, names, knownNames, entry.item)
  }
  const credits = {
    ids,
    knownNames,
    names,
  }
  creditsByIndex.set(index, credits)
  return credits
}

export function homeReleaseAudience(
  index: LibraryRecordingIndex,
  inputs: {
    addedArtists: Record<string, number>
    favoriteArtists: string[]
    addedAlbums: Record<string, number>
    favoriteAlbums: string[]
    history: RecentMusicEntry[]
    catalogRecent: CatalogItem[]
  },
): MusicReleaseAudience {
  return measureLibraryWork(
    'release_audience',
    (fields) => {
      fields.cacheHit = creditsByIndex.has(index)
      const { addedArtists, favoriteArtists, addedAlbums, favoriteAlbums, history, catalogRecent } =
        inputs
      const repository = getMusicRepository()
      const credits = trackCredits(index)
      const knownIds = new Set(credits.ids)
      const names = new Set(credits.names)
      const knownNames = new Set(credits.knownNames)
      const priorityIds = Array.from(
        new Set([
          ...Object.keys(addedArtists),
          ...favoriteArtists,
        ]),
      ).sort()
      const artists = new Set(priorityIds)
      const albums = new Set([
        ...Object.keys(addedAlbums),
        ...favoriteAlbums,
      ])
      for (const entry of history) (entry.kind === 'artist' ? artists : albums).add(entry.id)
      const artistItems = repository.readCatalogByIds('artist', artists)
      for (const item of artistItems.values()) {
        knownIds.add(item.id)
        names.add(artistNameKey(item.title))
        knownNames.add(artistNameKey(item.title))
      }
      const albumItems = repository.readCatalogByIds('album', albums)
      const albumIds: string[] = []
      for (const id of albums) {
        const item = albumItems.get(id)
        addCredits(knownIds, names, knownNames, item)
        if (!item?.artists?.length) albumIds.push(id)
      }
      for (const item of catalogRecent) {
        if (item.kind !== 'song') continue
        const entry = index.entries.get(catalogTrackId(item))
        if (entry?.membership || entry?.favorite) addCredits(knownIds, names, knownNames, item)
      }
      const artistIds = Array.from(
        new Set([
          ...artists,
          ...knownIds,
        ]),
      ).sort()
      const artistNames = Array.from(names).filter(Boolean).sort()
      const result = {
        priorityArtists: priorityIds.map((id) => ({
          id,
          title: artistItems.get(id)?.title,
        })),
        artistIds,
        artistNames,
        albumIds: albumIds.filter(Boolean).sort(),
        unresolvedArtistIds: artistIds.filter((id) => !knownIds.has(id)),
        unresolvedArtistNames: artistNames.filter((name) => !knownNames.has(name)),
      }
      fields.count = artistIds.length
      return result
    },
    'history',
  )
}
