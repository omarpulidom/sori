import { expect, test } from 'bun:test'
import { prioritizeReleases } from '../src/lib/musicReleaseAudience'

const favorite = {
  id: 'favorite',
  title: 'Artista favorito',
}
const saved = {
  id: 'saved',
  title: 'Ártista guardado',
}
const related = {
  id: 'related',
  title: 'Artista relacionado',
}

function release(id, artists, subtitle) {
  return {
    provider: 'youtube-music',
    kind: 'album',
    id,
    title: id,
    artists,
    subtitle,
  }
}

test('saved and favorite artists precede a full shelf of related releases', () => {
  const relatedReleases = Array.from(
    {
      length: 10,
    },
    (_, index) =>
      release(`related-${index}`, [
        {
          id: `related-${index}`,
          title: `Artista relacionado ${index}`,
        },
      ]),
  )
  const firstFavorite = release('favorite-1', [
    related,
    favorite,
  ])
  const secondFavorite = release('favorite-2', [
    favorite,
  ])
  const savedRelease = release('saved-1', undefined, 'Artista guardado')
  const releases = prioritizeReleases(
    [
      ...relatedReleases,
      firstFavorite,
      secondFavorite,
      savedRelease,
    ],
    [
      favorite,
      saved,
    ],
  ).slice(0, 10)
  expect(releases.map((item) => item.id)).toEqual([
    'favorite-1',
    'saved-1',
    'related-0',
    'related-1',
    'related-2',
    'related-3',
    'related-4',
    'related-5',
    'related-6',
    'related-7',
  ])
  expect(releases[0].artists[0].id).toBe(favorite.id)
  expect(new Set(releases.map((item) => item.artists[0].id)).size).toBe(10)
})

test('only the first release of each related artist is selected', () => {
  const releases = [
    release('first', [
      related,
    ]),
    release('second', [
      related,
    ]),
    release('third', undefined, 'ARTISTA RELACIONADO'),
    release('fourth', [
      {
        id: 'other',
        title: 'Otro artista',
      },
    ]),
  ]
  expect(
    prioritizeReleases(releases, [
      favorite,
      saved,
    ]),
  ).toEqual([
    releases[0],
    releases[3],
  ])
})

test('provider release type takes precedence over the shelf and the track count', async () => {
  const { readReleaseType, resolveReleaseType } = await import(
    '../src/api/Catalog/Catalog.ReleaseTypes'
  )
  expect(readReleaseType('Sencillo • 2026')).toBe('single')
  expect(readReleaseType('EP · 2026')).toBe('ep')
  expect(readReleaseType('The Singles • 2026')).toBeUndefined()
  expect(resolveReleaseType('Álbum • 2026', 'single', 1)).toBe('album')
  expect(resolveReleaseType('Single • 2026', 'album', 3)).toBe('single')
  expect(resolveReleaseType('EP • 2026', 'single', 5)).toBe('ep')
  expect(resolveReleaseType(undefined, undefined, 1)).toBe('single')
  expect(resolveReleaseType(undefined, undefined, 10)).toBe('album')
})
