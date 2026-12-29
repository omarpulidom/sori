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

import { detectLink, normalizeLink } from '../src/api/PlaylistImport/PlaylistImport.Link'
import {
  chooseTrack,
  importCounts,
  resolveImport,
  reviewCandidates,
} from '../src/api/PlaylistImport/PlaylistImport.Progress'

test('detects playlist services and rejects non-playlists and misleading hosts', () => {
  for (const link of [
    'https://open.spotify.com/playlist/abc123?si=example',
    'https://open.spotify.com/intl-es/playlist/abc123/',
    'spotify:playlist:abc123',
  ]) {
    expect(detectLink(link)).toBe('spotify')
    expect(normalizeLink(link, 'spotify')).toBe('abc123')
  }
  expect(detectLink('https://spotify.link/abc')).toBe('spotify')
  expect(detectLink('https://spoti.fi/abc')).toBe('spotify')
  expect(detectLink('PL1234567890')).toBe('youtube')
  for (const link of [
    'https://music.youtube.com/playlist?list=PLabc',
    'https://youtu.be/example?list=PLabc',
  ]) {
    expect(detectLink(link)).toBe('youtube')
    expect(normalizeLink(link, 'youtube')).toBe('PLabc')
  }
  for (const link of [
    '',
    'http://open.spotify.com/playlist/abc',
    'https://open.spotify.com.fake/playlist/abc',
    'https://open.spotify.com/track/abc',
    'https://user@spotify.link/abc',
    'https://youtube.com/watch?v=abc',
    'https://youtube.com/playlist?list=VL',
    'unrelatedClipboardText',
  ])
    expect(detectLink(link)).toBeUndefined()
})

const draft = {
  id: 'draft',
  source: 'spotify',
  title: 'Collection',
  tracks: [
    'A',
    'A',
    'B',
    'C',
  ].map((title) => ({
    title,
    state: 'pending',
  })),
}
function matched(track) {
  return {
    ...track,
    state: 'matched',
    match: {
      provider: 'youtube-music',
      kind: 'song',
      id: track.title,
      title: track.title,
    },
  }
}

test('pause keeps committed results, resumes only unfinished rows and preserves duplicates', async () => {
  const controller = new AbortController()
  const calls = []
  const resolve = async (track) => {
    calls.push(track.title)
    return matched(track)
  }
  let checkpoint
  await expect(
    resolveImport(
      draft,
      controller.signal,
      resolve,
      (value, processing, processed) => {
        checkpoint = value
        if (processed === 2) {
          expect(processing).toEqual([
            2,
            3,
          ])
          controller.abort()
        }
      },
      false,
    ),
  ).rejects.toThrow()
  expect(calls).toEqual([
    'A',
  ])
  expect(importCounts(checkpoint)).toEqual({
    matched: 2,
    pending: 2,
    review: 2,
    total: 4,
  })
  const finished = await resolveImport(
    checkpoint,
    new AbortController().signal,
    resolve,
    () => {},
    false,
  )
  expect(calls).toEqual([
    'A',
    'B',
    'C',
  ])
  expect(finished.tracks.map((item) => item.match.id)).toEqual([
    'A',
    'A',
    'B',
    'C',
  ])
})

test('a network error keeps successful matches from the same batch', async () => {
  let checkpoint
  await expect(
    resolveImport(
      draft,
      new AbortController().signal,
      async (track) => {
        if (track.title === 'B') throw new Error('offline')
        return matched(track)
      },
      (value) => {
        checkpoint = value
      },
      false,
    ),
  ).rejects.toThrow('offline')
  expect(checkpoint.tracks.map((item) => item.state)).toEqual([
    'matched',
    'matched',
    'pending',
    'matched',
  ])
})

test('review advances by occurrence, wraps and never retries skipped or confirmed songs', async () => {
  const value = {
    ...draft,
    tracks: [
      {
        title: 'A',
        state: 'missing',
      },
      matched(draft.tracks[1]),
      {
        title: 'B',
        state: 'review',
      },
      {
        title: 'C',
        state: 'missing',
      },
    ],
  }
  const first = chooseTrack(value, 2, matched(value.tracks[2]).match)
  expect(first.next).toBe(3)
  const original = first.draft.tracks[2].match
  const replacement = {
    ...original,
    id: 'manual-replacement',
  }
  const corrected = chooseTrack(first.draft, 2, replacement)
  expect(first.draft.tracks[2].match).toBe(original)
  expect(corrected.draft.tracks[2].match).toBe(replacement)
  expect(
    reviewCandidates({
      ...corrected.draft.tracks[2],
      candidates: [
        original,
      ],
    }),
  ).toEqual([
    replacement,
    original,
  ])
  expect(
    reviewCandidates({
      ...corrected.draft.tracks[2],
      candidates: [
        original,
        replacement,
      ],
    }),
  ).toEqual([
    replacement,
    original,
  ])
  const skip = chooseTrack(first.draft, first.next)
  expect(skip.next).toBe(0)
  const requested = []
  const progress = []
  const final = await resolveImport(
    skip.draft,
    new AbortController().signal,
    async (track) => {
      requested.push(track.title)
      return matched(track)
    },
    (_, __, processed) => progress.push(processed),
    true,
  )
  expect(requested).toEqual([
    'A',
  ])
  expect(progress).toEqual([
    3,
    4,
  ])
  expect(importCounts(final)).toEqual({
    total: 4,
    matched: 3,
    pending: 0,
    review: 0,
  })
  expect(chooseTrack(skip.draft, 0, matched(value.tracks[0]).match).next).toBe(-1)
})

test('P08 UTF-8 checkpoint payloads grow linearly with duplicate multibyte CSV and JSON rows', async () => {
  const { importCheckpoint } = await import('../src/api/PlaylistImport/PlaylistImport.Progress')
  const { utf8Length } = await import('../src/lib/diagnostics/performance')
  async function size(n, format) {
    const row = {
      title: 'Café 🎧 東京',
      artist: 'Ángel',
    }
    const input =
      format === 'csv'
        ? `Track Name,Artist Name(s)\n${Array(n).fill(`${row.title},${row.artist}`).join('\n')}`
        : JSON.stringify({
            title: 'Álbum',
            tracks: Array(n).fill(row),
          })
    const original = {
      ...parsePlaylistFile(input, `Álbum.${format}`),
      id: 'test',
      source: 'file',
    }
    expect(original.tracks).toHaveLength(n)
    let bytes = 0,
      revision = 0,
      previous
    await resolveImport(
      original,
      new AbortController().signal,
      async (track) => matched(track),
      (draft, _active, _done, changes) => {
        const { header, rows } = importCheckpoint(draft, revision++, previous, changes)
        expect(JSON.parse(rows)).toHaveLength(previous ? 2 : n)
        expect(utf8Length(header) + utf8Length(rows)).toBe(
          Buffer.byteLength(header) + Buffer.byteLength(rows),
        )
        bytes += Buffer.byteLength(header) + Buffer.byteLength(rows)
        previous = draft
      },
      false,
    )
    expect(previous.tracks.every((track) => track.state === 'matched')).toBe(true)
    return bytes
  }
  for (const format of [
    'csv',
    'json',
  ])
    expect((await size(1000, format)) / (await size(500, format))).toBeLessThanOrEqual(2.5)
})

test('automatic preview requires an HTTPS playlist URL, not a raw ID or a track', async () => {
  const { playlistUrlService } = await import('../src/api/PlaylistImport/PlaylistImport.Link')
  for (const invalid of [
    '',
    '  ',
    'PL1234567890',
    'spotify:playlist:abc',
    'https://spotify.link/',
    'https://open.spotify.com/track/abc',
    'https://music.youtube.com/playlist?list=',
    'https://open.spotify.com.evil/playlist/abc',
    'http://open.spotify.com/playlist/abc',
    'https://spoti.fi/abc def',
    'https://user@spoti.fi/abc',
  ])
    expect(playlistUrlService(invalid)).toBeUndefined()
  expect(playlistUrlService(' https://music.youtube.com/playlist?list=PLabc ')).toBe('youtube')
  expect(playlistUrlService('https://open.spotify.com/playlist/abc123?si=abc')).toBe('spotify')
  expect(playlistUrlService('https://spotify.link/abc')).toBe('spotify')
})
