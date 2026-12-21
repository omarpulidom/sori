import type { CatalogItem } from '@/api/Catalog/Catalog.Schemas'
import type { RecentMusicEntry } from '@/lib/musicData'

export function albumFromSong(song?: CatalogItem): CatalogItem | undefined {
  if (!song?.album) return undefined
  return {
    provider: song.provider,
    kind: 'album',
    id: song.album.id,
    title: song.album.title,
    subtitle: song.subtitle,
    artworkUri: song.artworkUri,
    artists: song.artists,
  }
}

export function rememberRecent(history: RecentMusicEntry[], ...entries: RecentMusicEntry[]) {
  return [
    ...entries,
    ...history,
  ]
    .filter(
      (entry, index, all) =>
        all.findIndex((other) => other.kind === entry.kind && other.id === entry.id) === index,
    )
    .slice(0, 12)
}
