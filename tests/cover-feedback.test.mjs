import { expect, mock, test } from 'bun:test'

const song = {
  kind: 'song',
  id: 's',
  title: 'Song',
  provider: 'youtube-music',
}
const empty = async () => []
const failed = async () => {
  throw new Error('offline')
}
const service = {
  search: empty,
  searchPage: async () => ({
    items: [],
  }),
  trackArtworkVariants: empty,
  albumMetadata: failed,
}
mock.module('../src/api/Catalog/Catalog.Service', () => ({
  CatalogService: service,
}))
const { trackReleaseQuery } = await import('../src/api/Catalog/Catalog.TrackReleases')
function query(item = song, signal = new AbortController().signal) {
  return trackReleaseQuery(item).queryFn({
    signal,
  })
}
test('a successful empty cover lookup is definitive', async () => {
  expect(await query()).toEqual({
    items: [],
    appearances: [],
    partial: false,
  })
})
test('a failed metadata lookup leaves cover results incomplete', async () => {
  expect(
    (
      await query({
        ...song,
        album: {
          id: 'a',
          title: 'Album',
        },
      })
    ).partial,
  ).toBe(true)
})
test('partial results keep successful variants and total failure rejects', async () => {
  const variant = {
    ...song,
    id: 'variant',
  }
  const original = {
    ...service,
  }
  try {
    service.search = failed
    service.trackArtworkVariants = async () => [
      variant,
    ]
    const result = await query()
    expect(result.partial).toBe(true)
    expect(result.items).toContain(variant)
    service.searchPage = service.trackArtworkVariants = failed
    await expect(query()).rejects.toThrow()
  } finally {
    Object.assign(service, original)
  }
})
test('a cancelled request cannot publish an empty result', async () => {
  const request = new AbortController()
  request.abort()
  await expect(query(song, request.signal)).rejects.toThrow()
})

test('linked singles remain valid destinations without a direct album reference', async () => {
  const { preferredRelease } = await import('../src/api/Catalog/Catalog.TrackReleases')
  const original = {
    ...service,
  }
  const single = {
    ...song,
    kind: 'album',
    id: 'single',
    releaseType: 'single',
  }
  const ep = {
    ...single,
    id: 'ep',
    releaseType: 'ep',
  }
  const album = {
    ...single,
    id: 'album',
    releaseType: 'album',
  }
  try {
    service.trackArtworkVariants = async () => [
      {
        ...song,
        album: single,
      },
    ]
    service.albumMetadata = async () => ({
      item: single,
      items: [
        song,
      ],
    })
    const publish = mock()
    const result = await trackReleaseQuery(song, [], publish).queryFn({
      signal: new AbortController().signal,
    })
    expect(publish).toHaveBeenCalledWith(single)
    expect(preferredRelease(result.appearances)).toEqual(single)
    expect(
      preferredRelease([
        single,
        ep,
      ]),
    ).toBe(ep)
    expect(
      preferredRelease([
        single,
        ep,
        album,
      ]),
    ).toBe(album)
  } finally {
    Object.assign(service, original)
  }
})
