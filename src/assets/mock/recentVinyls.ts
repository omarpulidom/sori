import type { VinylAlbum } from '@/components/Elements/RecentVinyls/RecentVinyls'

export function getInitialVinylIndex(albumCount: number) {
  return Math.min(1, Math.max(0, albumCount - 1))
}

export const recentVinyls: (VinylAlbum & {
  year: number
})[] = [
  {
    id: '1839980812',
    year: 2025,
    title: 'Cosa Nuestra: Capítulo 0',
    artist: 'Rauw Alejandro',
    artwork: require('./albums/cosa-nuestra-capitulo-0.jpg'),
  },
  {
    id: '1775462846',
    year: 2024,
    title: 'Cosa Nuestra',
    artist: 'Rauw Alejandro',
    artwork: require('./albums/cosa-nuestra.jpg'),
  },
  {
    id: '1695650934',
    year: 2023,
    title: 'Playa Saturno',
    artist: 'Rauw Alejandro',
    artwork: require('./albums/playa-saturno.jpg'),
  },
  {
    id: '1665293359',
    year: 2022,
    title: 'Saturno',
    artist: 'Rauw Alejandro',
    artwork: require('./albums/saturno.jpg'),
  },
  {
    id: '1596868386',
    year: 2021,
    title: 'Vice Versa',
    artist: 'Rauw Alejandro',
    artwork: require('./albums/vice-versa.jpg'),
  },
  {
    id: '1536861742',
    year: 2020,
    title: 'Afrodisíaco',
    artist: 'Rauw Alejandro',
    artwork: require('./albums/afrodisiaco.jpg'),
  },
]
