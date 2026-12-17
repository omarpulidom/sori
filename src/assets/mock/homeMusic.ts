import type { ImageSourcePropType } from 'react-native'
import type { VinylAlbum } from '@/components/Elements/RecentVinyls/RecentVinyls'
import { recentVinyls } from './recentVinyls'

// Apple Music catalog entries for the discovery sections on Home.
export const catalogAlbums: VinylAlbum[] = [
  ...recentVinyls,
  {
    id: '1787022393',
    title: 'DeBÍ TiRAR MáS FOToS',
    artist: 'Bad Bunny',
    artwork: require('./albums/debi-tirar-mas-fotos.jpg'),
  },
  {
    id: '1895423065',
    title: 'Loco X Volver',
    artist: 'Maluma',
    artwork: require('./albums/loco-x-volver.jpg'),
  },
  {
    id: '6833182488',
    title: 'CANDELA - Single',
    artist: 'YOVNGCHIMI & Rauw Alejandro',
    artwork: require('./albums/candela.jpg'),
  },
  {
    id: '1875811658',
    title: 'Super Bowl LX Halftime Show (Live) - EP',
    artist: 'Bad Bunny',
    artwork: require('./albums/super-bowl-lx.jpg'),
  },
  {
    id: '6843133572',
    title: 'Loco x Volver (Versión Salsa) - Single',
    artist: 'Maluma & Grupo Niche',
    artwork: require('./albums/loco-x-volver-salsa.jpg'),
  },
]

type MusicArtist = {
  id: string
  name: string
  artwork: ImageSourcePropType
  albumIds: string[]
}

export const musicArtists: MusicArtist[] = [
  {
    id: '1107186883',
    name: 'Rauw Alejandro',
    artwork: require('./artists/rauw.jpg'),
    albumIds: [
      '6833182488',
      ...recentVinyls.map((album) => album.id),
    ],
  },
  {
    id: '1126808565',
    name: 'Bad Bunny',
    artwork: require('./artists/bad-bunny.jpg'),
    albumIds: [
      '1875811658',
      '1787022393',
    ],
  },
  {
    id: '448916501',
    name: 'Maluma',
    artwork: require('./artists/maluma.jpg'),
    albumIds: [
      '6843133572',
      '1895423065',
    ],
  },
]

export type RecentMusicEntry = {
  kind: 'album' | 'artist'
  id: string
}

export const initialRecentlyPlayed: RecentMusicEntry[] = [
  {
    kind: 'artist',
    id: '1107186883',
  },
  {
    kind: 'album',
    id: '1787022393',
  },
  {
    kind: 'artist',
    id: '448916501',
  },
  {
    kind: 'album',
    id: '1775462846',
  },
  {
    kind: 'artist',
    id: '1126808565',
  },
  {
    kind: 'album',
    id: '1895423065',
  },
]

export const lastReleases = [
  {
    artistId: '1107186883',
    albumId: '6833182488',
    date: '4 dic 2026',
    type: 'Single',
  },
  {
    artistId: '1126808565',
    albumId: '1875811658',
    date: '8 feb 2026',
    type: 'Live EP',
  },
  {
    artistId: '448916501',
    albumId: '6843133572',
    date: '7 dic 2026',
    type: 'Single',
  },
]
