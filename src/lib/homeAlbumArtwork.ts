import type { ImageSourcePropType } from 'react-native'
import { preloadArtworkSource } from '@/components/Elements/Artwork/Artwork'
import { getInitialVinylIndex, savedHomeAlbums } from '@/lib/musicData'
import { getMusicRepository } from '@/lib/musicDb/database'

export type HomeAlbum = {
  id: string
  artwork: ImageSourcePropType
  catalogParam?: string
  collectionView?: 'library'
}

export function initialHomeAlbum() {
  const albums = savedHomeAlbums(getMusicRepository().readAlbumLibrary().addedAtById)
  return albums[getInitialVinylIndex(albums.length)]
}
const attemptedArtwork = new Set<string>()
let artworkInFlight: Promise<boolean> | undefined

export function hasRequestedHomeArtwork(id: string) {
  return attemptedArtwork.has(id)
}

export function preloadHomeArtwork(album: HomeAlbum) {
  if (artworkInFlight) return artworkInFlight
  attemptedArtwork.add(album.id)
  const request = preloadArtworkSource(album.artwork).finally(() => {
    artworkInFlight = undefined
  })
  artworkInFlight = request
  return request
}

export function preloadInitialHomeAlbumArtwork() {
  const album = initialHomeAlbum()
  if (album && !hasRequestedHomeArtwork(album.id)) {
    void preloadHomeArtwork(album)
  }
}
