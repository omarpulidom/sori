import type { ImageSourcePropType } from 'react-native'
import type { VinylAlbum } from '@/components/Elements/RecentVinyls/RecentVinyls'
import { recentVinyls } from './recentVinyls'

// Apple Music catalog entries for the discovery sections on Home.
export type CatalogAlbum = VinylAlbum & {
  year: number
  releaseType?: 'single' | 'ep'
}

export const catalogAlbums: CatalogAlbum[] = [
  ...recentVinyls,
  {
    id: '1787022393',
    year: 2025,
    title: 'DeBÍ TiRAR MáS FOToS',
    artist: 'Bad Bunny',
    artwork: require('./albums/debi-tirar-mas-fotos.jpg'),
  },
  {
    id: '1895423065',
    year: 2026,
    title: 'Loco X Volver',
    artist: 'Maluma',
    artwork: require('./albums/loco-x-volver.jpg'),
  },
  {
    id: '6833182488',
    year: 2026,
    title: 'CANDELA - Single',
    artist: 'YOVNGCHIMI & Rauw Alejandro',
    releaseType: 'single',
    artwork: require('./albums/candela.jpg'),
  },
  {
    id: '1875811658',
    year: 2026,
    title: 'Super Bowl LX Halftime Show (Live) - EP',
    artist: 'Bad Bunny',
    releaseType: 'ep',
    artwork: require('./albums/super-bowl-lx.jpg'),
  },
  {
    id: '6843133572',
    year: 2026,
    title: 'Loco x Volver (Versión Salsa) - Single',
    artist: 'Maluma & Grupo Niche',
    releaseType: 'single',
    artwork: require('./albums/loco-x-volver-salsa.jpg'),
  },
]

export type MusicArtist = {
  id: string
  name: string
  artwork: ImageSourcePropType
  albumIds: string[]
  topTrackIds: string[]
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
    topTrackIds: [
      '1596868387',
      '1695651429',
      '1665295987',
      '1775462855',
      '1596868392',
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
    topTrackIds: [
      '1787023936',
      '1787022842',
      '1787022572',
      '1787023929',
      '1787022587',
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
    topTrackIds: [
      '6763660630',
      '6763660843',
      '6763660844',
      '6763660845',
      '6763660841',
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
