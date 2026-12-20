import type { ImageSourcePropType } from 'react-native'
import { getInitialVinylIndex, recentVinyls } from '@/assets/mock/recentVinyls'
import { preloadArtworkSource } from '@/components/Elements/Artwork/Artwork'

export type HomeAlbum = {
  id: string
  artwork: ImageSourcePropType
  catalogParam?: string
}

export const initialHomeAlbum = recentVinyls[getInitialVinylIndex(recentVinyls.length)]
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
  if (initialHomeAlbum && !hasRequestedHomeArtwork(initialHomeAlbum.id)) {
    void preloadHomeArtwork(initialHomeAlbum)
  }
}
