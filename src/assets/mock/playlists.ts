export type RecentPlaylist = {
  id: string
  title: string
  trackAlbumIds: string[]
  lastPlayedAt: number
}

const now = Date.now()
const hour = 60 * 60 * 1000

export const mockPlaylists: RecentPlaylist[] = [
  {
    id: 'en-repeticion',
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
    title: 'Fuera de órbita',
    trackAlbumIds: [
      '1665293359',
      '1695650934',
      '1596868386',
    ],
    lastPlayedAt: now - 48 * hour,
  },
]
