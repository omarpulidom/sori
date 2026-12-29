import type { ImageSourcePropType } from 'react-native'
import { preloadArtworkSource } from '@/components/Elements/Artwork/Artwork'
import { measureLibraryWork } from '@/lib/diagnostics/startup'
import { getInitialVinylIndex, getLibraryAlbums, recentLibraryAlbums } from '@/lib/musicData'
import { getMusicRepository } from '@/lib/musicDb/database'
import { useAlbumLibrary } from '@/store/albumLibrary'
import { usePlaylistStore } from '@/store/playlists'
import { useTrackDownloads } from '@/store/trackDownloads'
import { useTrackLibrary } from '@/store/trackLibrary'
import { SessionCache } from './sessionCache'

export type HomeAlbum = {
  id: string
  artwork: ImageSourcePropType
  catalogParam?: string
  collectionView?: 'library'
}

export function initialHomeAlbum() {
  const albums = recentLibraryAlbums(
    getLibraryAlbums(
      useAlbumLibrary.getState().addedAtById,
      useTrackLibrary.getState(),
      usePlaylistStore.getState().playlists,
      useTrackDownloads.getState().trackIds,
    ),
  )
  return albums[getInitialVinylIndex(albums.length)]
}
const attemptedArtwork = new SessionCache<boolean>(64, 45 * 60_000)
let artworkInFlight: Promise<boolean> | undefined

export function hasRequestedHomeArtwork(id: string) {
  return attemptedArtwork.get(id) === true
}

export function preloadHomeArtwork(album: HomeAlbum) {
  if (artworkInFlight) return artworkInFlight
  attemptedArtwork.set(album.id, true)
  const request = preloadArtworkSource(album.artwork).finally(() => {
    artworkInFlight = undefined
  })
  artworkInFlight = request
  return request
}

export function preloadInitialHomeAlbumArtwork() {
  const album = measureLibraryWork(
    'home_preload',
    (fields) => {
      fields.catalogVersion = getMusicRepository().getCatalogVersion()
      // PlaybackProvider may not have mounted yet. Include offline-only albums.
      useTrackDownloads.getState().refresh('delta')
      return initialHomeAlbum()
    },
    'init',
  )
  if (album && !hasRequestedHomeArtwork(album.id)) {
    void preloadHomeArtwork(album)
  }
}
