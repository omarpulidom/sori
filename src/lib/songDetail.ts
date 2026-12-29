import type { CatalogItem } from '@/api/Catalog/Catalog.Schemas'
import { getMusicRepository } from '@/lib/musicDb/database'

export function songDetail(item: CatalogItem, repository = getMusicRepository()) {
  const stored = repository.getCatalogItem('song', item.id)
  const artists = item.artists?.length ? item.artists : (stored?.artists ?? [])
  const directAlbum = item.album ?? stored?.album
  const album = directAlbum ?? item.albumAppearances?.[0] ?? stored?.albumAppearances?.[0]
  const song: CatalogItem = {
    ...stored,
    ...item,
    artists,
    album,
    subtitle: item.subtitle || stored?.subtitle || artists.map((artist) => artist.title).join(', '),
    artworkUri: item.artworkUri ?? stored?.artworkUri,
  }
  const unique = new Map(
    artists.map((artist) => [
      artist.id,
      artist,
    ]),
  )
  const photos = repository.readCatalogByIds('artist', unique.keys())
  const references: CatalogItem[] = Array.from(
    unique.values(),
    (artist) =>
      photos.get(artist.id) ?? {
        provider: item.provider,
        kind: 'artist',
        ...artist,
      },
  )
  if (album) {
    const saved = repository.getCatalogItem('album', album.id)
    references.push({
      provider: item.provider,
      kind: 'album',
      ...album,
      ...saved,
    })
    song.artworkUri ??= saved?.artworkUri
  }
  return {
    song,
    references,
    directAlbum,
  }
}
