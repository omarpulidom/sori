import type { CatalogItem } from '@/api/Catalog/Catalog.Schemas'

export const MUSIC_TRACK_PREFIX = 'youtube-music:'

export function musicTrackId(providerId: string) {
  return `${MUSIC_TRACK_PREFIX}${providerId}`
}

export type MusicProvider = 'youtube-music'
export type ProviderReference = {
  provider: MusicProvider
  externalId: string
}

export type Artist = {
  id: string
  source: ProviderReference
  name: string | null
  artworkUri?: string
}

export type Album = {
  id: string
  source: ProviderReference
  title: string | null
  artist: string | null
  year?: number
  releaseType?: 'single' | 'ep'
  artistIds?: string[]
  artworkUri?: string
}

export type Track = {
  id: string
  source: ProviderReference
  title: string | null
  artist: string | null
  albumId?: string
  durationMs?: number
  artistIds?: string[]
  artworkUri?: string
}

export type PlaylistEntry = {
  id: number
  position: number
  trackId: string
}

export type MusicPlaylist = {
  id: string
  title: string
  artworkUri?: string
  trackIds: string[]
  isFavorite?: boolean
  removedFromLibrary?: boolean
  lastPlayedAt: number
  addedAt: number
  updatedAt: number
}

export type PlaylistDetails = Pick<MusicPlaylist, 'title' | 'artworkUri'>

export type AlbumLibraryData = {
  addedAtById: Record<string, number>
  favoriteIds: string[]
}

export type TrackLibraryData = {
  membershipById: Partial<Record<string, boolean>>
  addedAtById: Record<string, number>
  favoriteIds: string[]
}

export type ArtistLibraryData = {
  addedAtById: Record<string, number>
  favoriteIds: string[]
}

export type PlaylistData = {
  playlists: MusicPlaylist[]
}

export type SearchHistoryData = {
  catalogRecent: CatalogItem[]
}

export type DownloadStatus = 'queued' | 'downloading' | 'waiting' | 'failed' | 'ready'
export type DownloadRecord = {
  trackId: string
  status: DownloadStatus
  requestedAt: number
  scopes: string[]
  fileName?: string
  providerId?: string
  durationMs?: number
  byteSize?: number
  checksum?: string
  recentAlbum?: CatalogItem
  error?: string
}
export type DownloadAsset = Required<
  Pick<DownloadRecord, 'fileName' | 'providerId' | 'durationMs' | 'byteSize' | 'checksum'>
> &
  Pick<DownloadRecord, 'recentAlbum'>
