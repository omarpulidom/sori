import { expect, test } from 'bun:test'
import { preferAlbumTrackAudio } from '../src/api/Catalog/Catalog.AlbumTracks'
import {
  appendSearchResults,
  hasAudioVersion,
  hasVideoSongCredits,
  isSearchVideoCandidate,
  uniqueMusicVideos,
  videoSongQuery,
} from '../src/api/Catalog/Catalog.VideoFallback'

const song = {
  provider: 'youtube-music',
  kind: 'song',
  id: 'album-audio',
  title: 'Candy',
  subtitle: 'Plan B',
  durationMs: 208000,
  artists: [
    {
      id: 'UCplanb',
      title: 'Plan B',
    },
  ],
  album: {
    id: 'MPREalbum',
    title: 'Love And Sex',
  },
  musicVideoType: 'MUSIC_VIDEO_TYPE_ATV',
}
const officialVideo = {
  ...song,
  id: 'official-video',
  album: undefined,
  musicVideoType: 'MUSIC_VIDEO_TYPE_OMV',
  durationMs: 222000,
}

test('album audio still matches when the video title adds a media label or heart', () => {
  const video = {
    ...officialVideo,
    title: 'De Cora 💙 (Official Video)',
    durationMs: 195000,
  }
  const audio = {
    ...song,
    title: 'De Cora <3',
    durationMs: 191000,
  }
  expect(
    preferAlbumTrackAudio(video, [
      audio,
    ]).id,
  ).toBe(audio.id)

  const labelledVideo = {
    ...officialVideo,
    title: 'Aquel Nap ZzZz (Audio Official)',
  }
  const albumAudio = {
    ...song,
    title: 'Aquel Nap ZzZz',
  }
  expect(
    preferAlbumTrackAudio(labelledVideo, [
      albumAudio,
    ]).id,
  ).toBe(albumAudio.id)
})

test('album audio matches a credited remix without replacing it with the original', () => {
  const guest = {
    id: 'UCguest',
    title: 'Camilo',
  }
  const video = {
    ...officialVideo,
    title: 'Tattoo (Remix)',
    durationMs: 223000,
  }
  const original = {
    ...song,
    title: 'Tattoo',
    durationMs: 223000,
  }
  const remix = {
    ...original,
    id: 'remix',
    title: 'Tattoo (Remix with Camilo)',
    artists: [
      ...song.artists,
      guest,
    ],
  }
  expect(
    preferAlbumTrackAudio(video, [
      original,
    ]),
  ).toBe(video)
  expect(
    preferAlbumTrackAudio(video, [
      original,
      remix,
    ]).id,
  ).toBe(remix.id)
})

test('new search pages and videos that finish verification later append to the visible results', () => {
  const audioOne = {
    ...song,
    id: 'audio-one',
    title: 'First song',
  }
  const audioTwo = {
    ...song,
    id: 'audio-two',
    title: 'Second song',
  }
  const laterVideo = {
    ...officialVideo,
    id: 'later-video',
    title: 'Later video',
  }
  const firstVideo = {
    ...officialVideo,
    id: 'first-video',
    title: 'First video',
  }
  const initial = appendSearchResults(
    [],
    [
      audioOne,
      laterVideo,
    ],
  )
  expect(
    appendSearchResults(initial, [
      audioOne,
      audioTwo,
      firstVideo,
      laterVideo,
    ]).map((item) => item.id),
  ).toEqual([
    'audio-one',
    'later-video',
    'audio-two',
    'first-video',
  ])
})

test('a late duplicate keeps the already displayed video and disabled video results can disappear', () => {
  const original = {
    ...officialVideo,
    id: 'original',
  }
  const duplicate = {
    ...officialVideo,
    id: 'duplicate',
    durationMs: original.durationMs + 1000,
  }
  const audio = {
    ...song,
    id: 'audio',
    title: 'Another song',
  }
  const initial = appendSearchResults(
    [],
    [
      audio,
      original,
    ],
  )
  const next = appendSearchResults(initial, [
    audio,
    duplicate,
    original,
  ])
  expect(next.map((item) => item.id)).toEqual([
    'audio',
    'original',
  ])
  expect(
    appendSearchResults(next, [
      audio,
    ]).map((item) => item.id),
  ).toEqual([
    'audio',
  ])
})

test('video fallback removes backing tracks, mashups, mixes and edits even when classified as music', () => {
  const rejected = [
    '50 Cent - Candy Shop (instrumental)',
    'Candy - Rosalía | Karaoke con Letra',
    'CAYO LA NOCHE x SOY PEOR (Alex Martini Mashup)',
    'Bad Bunny - Diles (After Mix)',
    'Plan B MIX (Es un Secreto, Candy y más)',
    'Duki, BAD BUNNY - Diles REMIX [IA] (1 HORA)',
    'Diles / Bad Bunny s l o w e d',
    'Candy (Sped Up + Reverb)',
    'Candy - Piano Cover',
    'FREE Reggaeton Type Beat',
  ]
  for (const title of rejected) {
    expect(
      isSearchVideoCandidate({
        ...officialVideo,
        title,
        musicVideoType: 'MUSIC_VIDEO_TYPE_UGC',
      }),
    ).toBe(false)
  }
  expect(
    isSearchVideoCandidate({
      ...officialVideo,
      title: rejected[2],
    }),
  ).toBe(false)
  expect(
    isSearchVideoCandidate({
      ...song,
      title: rejected[0],
    }),
  ).toBe(false)
})

test('music recordings that only exist as videos can still pass the fallback', () => {
  const upload = {
    ...officialVideo,
    musicVideoType: 'MUSIC_VIDEO_TYPE_UGC',
  }
  for (const title of [
    'Bad Bunny - Diles Original (Audio Oficial)',
    'Bad Bunny - Diles (Version Original) 2016',
    'Plan B - Candy (Remix)',
    'Plan B - Candy (Live)',
    'Song (Official Audio)',
    'Artist - Song (Original Mix)',
    'Artist - Cover Me',
  ]) {
    expect(
      hasVideoSongCredits(
        {
          ...upload,
          title,
        },
        false,
      ),
    ).toBe(true)
  }
  expect(
    hasVideoSongCredits(
      {
        ...upload,
        title: 'An unreleased song',
      },
      true,
    ),
  ).toBe(true)
  expect(
    hasVideoSongCredits(
      {
        ...upload,
        title: 'Random upload',
      },
      false,
    ),
  ).toBe(false)
  expect(
    hasVideoSongCredits(
      {
        ...upload,
        title: 'Artist - Song (Instrumental)',
      },
      true,
    ),
  ).toBe(false)
  expect(hasVideoSongCredits(officialVideo, false)).toBe(true)
})

test('album audio takes precedence over the official video, even with a video intro', () => {
  expect(
    hasAudioVersion(officialVideo, [
      song,
    ]),
  ).toBe(true)
  expect(
    hasAudioVersion(
      {
        ...officialVideo,
        title: 'Candy (Live)',
      },
      [
        song,
      ],
    ),
  ).toBe(false)
  expect(
    hasAudioVersion(
      {
        ...officialVideo,
        title: 'Candy (Remix)',
      },
      [
        song,
      ],
    ),
  ).toBe(false)
  expect(
    hasAudioVersion(officialVideo, [
      {
        ...song,
        artists: [
          {
            id: 'UCother',
            title: 'Other',
          },
        ],
      },
    ]),
  ).toBe(false)
  expect(hasAudioVersion(officialVideo, [])).toBe(false)
})

test('video uploads use the track credits in the title instead of treating the uploader as the artist', () => {
  const upload = {
    ...song,
    id: 'lyrics-upload',
    title: 'Plan B - Candy (Letra)',
    subtitle: 'Uploader',
    artists: [
      {
        id: 'UCuploader',
        title: 'Uploader',
      },
    ],
    musicVideoType: 'MUSIC_VIDEO_TYPE_UGC',
  }
  expect(
    hasAudioVersion(upload, [
      song,
    ]),
  ).toBe(true)
  expect(videoSongQuery(upload)).toBe('plan b - candy')
  expect(
    hasAudioVersion(
      {
        ...upload,
        title: 'Plan B - Candy (Remix)',
      },
      [
        song,
      ],
    ),
  ).toBe(false)
})

test('a provider-confirmed version wins and duplicate video results collapse without deleting different recordings', () => {
  expect(
    hasAudioVersion(
      {
        ...officialVideo,
        title: 'Alternative title',
        equivalentSongIds: [
          song.id,
        ],
      },
      [
        song,
      ],
    ),
  ).toBe(true)
  expect(
    uniqueMusicVideos([
      officialVideo,
      {
        ...officialVideo,
        id: 'another-video',
        durationMs: 223000,
      },
      {
        ...officialVideo,
        id: 'live',
        title: 'Candy (Live)',
      },
    ]).map((item) => item.id),
  ).toEqual([
    'official-video',
    'live',
  ])
})

test('featured artists and lyric upload credits match the same release', () => {
  const albumSong = {
    ...song,
    title: 'Tu No Vive Asi (con Mambo Kingz y DJ Luian)',
    artists: [
      {
        id: 'UCarcangel',
        title: 'Arcangel',
      },
      {
        id: 'UCbunny',
        title: 'Bad Bunny',
      },
    ],
    durationMs: 269000,
  }
  const video = {
    ...officialVideo,
    title: 'Tu No Vive Asi',
    artists: [
      ...albumSong.artists,
      {
        id: 'UCluian',
        title: 'DJ Luian',
      },
    ],
    durationMs: 277000,
  }
  expect(
    hasAudioVersion(video, [
      albumSong,
    ]),
  ).toBe(true)
  expect(
    hasAudioVersion(
      {
        ...video,
        title: 'Arcangel, Bad Bunny - Tu No Vive Asi (Letra/Lyrics)',
        musicVideoType: 'MUSIC_VIDEO_TYPE_UGC',
        artists: [
          {
            id: 'UClyrics',
            title: 'Uploader',
          },
        ],
        durationMs: 269000,
      },
      [
        albumSong,
      ],
    ),
  ).toBe(true)
  expect(
    hasAudioVersion(
      {
        ...video,
        title: 'Tu No Vive Asi (Remix)',
      },
      [
        albumSong,
      ],
    ),
  ).toBe(false)
  expect(
    hasAudioVersion(
      {
        ...video,
        title: 'Letra Arcangel Ft Bad Bunny - Tu No Vives Asi',
        musicVideoType: 'MUSIC_VIDEO_TYPE_UGC',
        artists: [
          {
            id: 'UClyrics',
            title: 'Uploader',
          },
        ],
        durationMs: 271000,
      },
      [
        albumSong,
      ],
    ),
  ).toBe(true)
})
