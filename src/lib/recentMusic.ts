import type { CatalogItem } from '@/api/Catalog/Catalog.Schemas'
import type { RecentMusicEntry } from '@/lib/musicData'

export function albumFromSong(song?: CatalogItem): CatalogItem | undefined {
  if (!song?.album) return undefined
  // Guests belong to the recording. Only the release can confirm joint album credits.
  const solo = song.artists?.length === 1 ? song.artists : undefined
  return {
    provider: song.provider,
    kind: 'album',
    id: song.album.id,
    title: song.album.title,
    subtitle: solo?.[0].title,
    artworkUri: song.artworkUri,
    artists: solo,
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
