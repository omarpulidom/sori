import type { CatalogItem } from '@/api/Catalog/Catalog.Schemas'

export type RecentPlaylist = {
  id: string
  title: string
  trackAlbumIds: string[]
  trackIds?: string[]
  catalogSongs?: CatalogItem[]
  isFavorite?: boolean
  removedFromLibrary?: boolean
  lastPlayedAt: number
  addedAt: number
  updatedAt: number
}

const now = Date.now()
const hour = 60 * 60 * 1000

export const mockPlaylists: RecentPlaylist[] = [
  {
    id: 'en-repeticion',
    addedAt: now - 72 * hour,
    updatedAt: now - 48 * hour,
    title: 'En repetición',
    trackAlbumIds: [
      '1775462846',
      '1695650934',
      '1665293359',
      '1596868386',
      '1839980812',
      '1536861742',
    ],
    lastPlayedAt: now - hour,
  },
  {
    id: 'despues-del-sol',
    addedAt: now - 96 * hour,
    updatedAt: now - 36 * hour,
    title: 'Después del sol',
    trackAlbumIds: [
      '1695650934',
      '1596868386',
      '1665293359',
      '1536861742',
    ],
    lastPlayedAt: now - 9 * hour,
  },
  {
    id: 'de-madrugada',
    addedAt: now - 120 * hour,
    updatedAt: now - 24 * hour,
    title: 'De madrugada',
    trackAlbumIds: [
      '1839980812',
      '1775462846',
      '1536861742',
    ],
    lastPlayedAt: now - 24 * hour,
  },
  {
    id: 'fuera-de-orbita',
    addedAt: now - 144 * hour,
    updatedAt: now - 12 * hour,
    title: 'Fuera de órbita',
    trackAlbumIds: [
      '1665293359',
      '1695650934',
      '1596868386',
    ],
    lastPlayedAt: now - 48 * hour,
  },
]
