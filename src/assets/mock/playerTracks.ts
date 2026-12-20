import type { CatalogItem } from '@/api/Catalog/Catalog.Schemas'
import type { VinylAlbum } from '@/components/Elements/RecentVinyls/RecentVinyls'
import albumTracks from './albumTracks.json'
import { catalogAlbums } from './homeMusic'
import type { RecentPlaylist } from './playlists'
import { recentVinyls } from './recentVinyls'

export type PlayerTrack = VinylAlbum & {
  albumId: string
  albumTitle: string
  durationMs: number
}

export function catalogTrackId(item: CatalogItem) {
  return `youtube-music:${item.id}`
}

export function catalogAlbum(item: CatalogItem): VinylAlbum {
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
      : require('../images/vinyl-record.png'),
    catalogItem: item,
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

// Metadata from the iTunes Lookup catalog for the albums and releases.
const catalog: Record<
  string,
  {
    id: string
    title: string
    artist: string
    durationMs: number
  }[]
> = albumTracks

const tracksByAlbum = new Map(
  catalogAlbums.map((album) => [
    album.id,
    (catalog[album.id] ?? []).map(
      (track): PlayerTrack => ({
        ...track,
        albumId: album.id,
        albumTitle: album.title,
        artwork: album.artwork,
      }),
    ),
  ]),
)

export function getAlbumTracks(albumId: string): PlayerTrack[] {
  return tracksByAlbum.get(albumId) ?? []
}

export const catalogTracks = catalogAlbums.flatMap((album) => getAlbumTracks(album.id))
const tracksById = new Map(
  catalogTracks.map((track) => [
    track.id,
    track,
  ]),
)

// Each existing mock playlist entry represents one song through its album ID.
const representativeTrackIds: Record<string, string> = {
  '1839980812': '1839980820',
  '1775462846': '1775462852',
  '1695650934': '1695651429',
  '1665293359': '1665295987',
  '1596868386': '1596868387',
  '1536861742': '1536861744',
}

export const mockPlayerTracks = recentVinyls.flatMap((album) => {
  const track = getAlbumTracks(album.id).find(
    (item) => item.id === representativeTrackIds[album.id],
  )
  return track
    ? [
        track,
      ]
    : []
})

export function getPlaylistAlbumTrack(albumId: string): PlayerTrack | undefined {
  return mockPlayerTracks.find((track) => track.albumId === albumId)
}

export function getPlaylistTracks(
  playlist?: Pick<RecentPlaylist, 'trackAlbumIds' | 'trackIds' | 'catalogSongs'>,
): PlayerTrack[] {
  if (!playlist) return []
  const seedTracks = playlist.trackAlbumIds.flatMap((albumId) => {
    const track = getPlaylistAlbumTrack(albumId)
    return track
      ? [
          track,
        ]
      : []
  })
  return seedTracks.concat(
    (playlist.trackIds ?? []).flatMap((id) => {
      const remote = playlist.catalogSongs?.find((item) => catalogTrackId(item) === id)
      const track = tracksById.get(id) ?? (remote && catalogTrack(remote))
      return track
        ? [
            track,
          ]
        : []
    }),
  )
}
