import type { CatalogItem } from '@/api/Catalog/Catalog.Schemas'
import type { VinylAlbum } from '@/components/Elements/RecentVinyls/RecentVinyls'
import { getMusicRepository } from '@/lib/musicDb/database'
import { MUSIC_TRACK_PREFIX, type MusicPlaylist, musicTrackId } from '@/lib/musicDb/models'

export type PlayerTrack = VinylAlbum & {
  albumId: string
  albumTitle: string
  durationMs: number
}

export type RecentMusicEntry = {
  kind: 'album' | 'artist'
  id: string
}

export function catalogTrackId(item: CatalogItem) {
  return musicTrackId(item.id)
}

export function catalogAlbum(item: CatalogItem): VinylAlbum & {
  year?: number
  releaseType?: 'single' | 'ep'
} {
  return {
    id: item.id,
    title: item.title,
    artist:
      item.subtitle ||
      (item.kind === 'song'
        ? 'Canción'
        : item.kind === 'artist'
          ? 'Artista'
          : item.kind === 'playlist'
            ? 'Playlist'
            : 'Álbum'),
    artwork: item.artworkUri
      ? {
          uri: item.artworkUri,
        }
      : require('../assets/images/vinyl-record.png'),
    catalogItem: item,
    year: item.year,
    releaseType: item.releaseType,
  }
}

export function catalogTrack(item: CatalogItem): PlayerTrack {
  return {
    ...catalogAlbum(item),
    id: catalogTrackId(item),
    albumId: item.album?.id ?? '',
    albumTitle: item.album?.title ?? '',
    durationMs: item.durationMs ?? 0,
  }
}

export function catalogMusicItem(item: CatalogItem): VinylAlbum | PlayerTrack {
  return item.kind === 'song' ? catalogTrack(item) : catalogAlbum(item)
}

export function readAlbumItem(id: string) {
  return getMusicRepository().getCatalogItem('album', id)
}

export function readArtistItem(id: string) {
  return getMusicRepository().getCatalogItem('artist', id)
}

export function readTrackItem(id: string) {
  return id.startsWith(MUSIC_TRACK_PREFIX)
    ? getMusicRepository().getCatalogItem('song', id.slice(MUSIC_TRACK_PREFIX.length))
    : undefined
}

export function getAlbumTracks(albumId: string): PlayerTrack[] {
  return getMusicRepository().readAlbumCatalogTracks(albumId).map(catalogTrack)
}

export function getPlaylistTracks(playlist?: Pick<MusicPlaylist, 'trackIds'>): PlayerTrack[] {
  return (playlist?.trackIds ?? []).flatMap((id) => {
    const item = readTrackItem(id)
    return item
      ? [
          catalogTrack(item),
        ]
      : []
  })
}

export function getInitialVinylIndex(albumCount: number) {
  return Math.min(1, Math.max(0, albumCount - 1))
}

export function savedHomeAlbums(addedAtById: Record<string, number>) {
  return Object.keys(addedAtById)
    .sort((a, b) => addedAtById[b] - addedAtById[a])
    .flatMap((id) => {
      const item = readAlbumItem(id)
      return item
        ? [
            catalogAlbum(item),
          ]
        : []
    })
    .slice(0, 6)
}
