import { expect, test } from 'bun:test'
import { chooseMatch } from '../src/api/PlaylistImport/PlaylistImport.Match'
import {
  parsePlaylistFile,
  parseSpotifyEmbed,
} from '../src/api/PlaylistImport/PlaylistImport.Parser'

test('CSV and JSON preserve quoted text, duplicates and source references', () => {
  const csv =
    'Track Name,Artist Name(s),Album Name,Duration (ms),Track URI\r\n"Song, Remix","Artist A, Artist B",Album,120000,spotify:track:1\r\n"Song, Remix","Artist A, Artist B",Album,120000,spotify:track:1'
  const playlist = parsePlaylistFile(csv, 'Music.csv')
  expect(playlist.title).toBe('Music')
  expect(playlist.tracks).toHaveLength(2)
  expect(playlist.tracks[0]).toMatchObject({
    title: 'Song, Remix',
    artist: 'Artist A, Artist B',
    durationMs: 120000,
    sourceId: 'spotify:track:1',
  })
  expect(
    parsePlaylistFile(
      JSON.stringify({
        title: 'Music',
        tracks: [
          {
            title: 'Song',
            artist: 'Artist',
            videoId: 'abcdefghijk',
          },
        ],
      }),
      'list.json',
    ).tracks[0].youtubeId,
  ).toBe('abcdefghijk')
  expect(() => parsePlaylistFile('Title,Artist\n,Artist', 'bad.csv')).toThrow()
})

test('Spotify embed parser detects a truncated public playlist', () => {
  const html = (total) =>
    `<script type="application/json" id="__NEXT_DATA__">${JSON.stringify({
      props: {
        pageProps: {
          state: {
            data: {
              entity: {
                name: 'Public',
                totalCount: total,
                trackList: [
                  {
                    title: 'Song',
                    subtitle: 'Artist',
                    duration: 123000,
                    uri: 'spotify:track:1',
                  },
                ],
              },
            },
          },
        },
      },
    })}</script>`
  expect(parseSpotifyEmbed(html(1), 'id').tracks[0]).toMatchObject({
    title: 'Song',
    artist: 'Artist',
    durationMs: 123000,
  })
  expect(() => parseSpotifyEmbed(html(2), 'id')).toThrow()
})

test('automatic matching prefers album audio and keeps alternate versions for review', () => {
  const song = {
    provider: 'youtube-music',
    kind: 'song',
    title: 'Song',
    subtitle: 'Artist',
    id: 'audio',
    durationMs: 123000,
    musicVideoType: 'MUSIC_VIDEO_TYPE_ATV',
  }
  const track = {
    title: 'Song',
    artist: 'Artist',
    durationMs: 123000,
    state: 'pending',
  }
  expect(
    chooseMatch(track, [
      {
        ...song,
        id: 'remix',
        title: 'Song (Remix)',
      },
      song,
    ]).match?.id,
  ).toBe('audio')
  expect(
    chooseMatch(track, [
      {
        ...song,
        title: 'Song (Live)',
      },
    ]).state,
  ).toBe('review')
  expect(chooseMatch(track, []).state).toBe('missing')
})
