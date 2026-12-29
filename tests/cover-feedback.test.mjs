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

test('complete releases survive a cold cache and a later incomplete response', async () => {
  const { QueryClient } = await import('@tanstack/react-query')
  const queryClient = new QueryClient()
  const cache = new Map()
  mock.module('../src/lib/qc', () => ({
    queryClient,
  }))
  mock.module('../src/api/Catalog/Catalog.CollectionCache', () => ({
    collectionCacheFreshMs: 86400000,
    readCollectionSnapshot: (key) => cache.get(key),
    writeCollectionSnapshot: (key, data, updatedAt) =>
      cache.set(key, {
        data,
        updatedAt,
      }),
  }))
  const { releaseOptions } = await import('../src/api/Catalog/Catalog.ReleaseCache')
  const original = {
    ...service,
  }
  try {
    const single = {
      ...song,
      kind: 'album',
      id: 'one',
      releaseType: 'single',
    }
    service.trackArtworkVariants = async () => [
      {
        ...song,
        album: single,
      },
    ]
    service.albumMetadata = mock(async () => ({
      item: single,
      items: [
        song,
      ],
    }))
    await Promise.all([
      queryClient.fetchQuery(releaseOptions(song)),
      queryClient.fetchQuery(releaseOptions(song)),
    ])
    queryClient.clear()
    expect((await queryClient.fetchQuery(releaseOptions(song))).appearances).toEqual([
      single,
    ])
    expect(service.albumMetadata).toHaveBeenCalledTimes(1)
    service.albumMetadata = failed
    const result = await queryClient.fetchQuery({
      ...releaseOptions(song),
      staleTime: 0,
    })
    expect(result.partial).toBe(true)
    expect(result.appearances).toEqual([
      single,
    ])
  } finally {
    queryClient.clear()
    Object.assign(service, original)
  }
})

test('direct album is available before slow artwork searches and is only fetched once', async () => {
  const original = {
    ...service,
  }
  let finish
  const slow = new Promise((resolve) => {
    finish = resolve
  })
  const album = {
    ...song,
    kind: 'album',
    id: 'direct',
    releaseType: 'album',
  }
  const publish = mock()
  try {
    service.search = () => slow
    service.albumMetadata = mock(async () => ({
      item: album,
      items: [
        song,
      ],
    }))
    const pending = trackReleaseQuery(
      {
        ...song,
        album,
      },
      [],
      publish,
    ).queryFn({
      signal: new AbortController().signal,
    })
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(publish).toHaveBeenCalledWith(album)
    finish([])
    expect((await pending).appearances).toEqual([
      album,
    ])
    expect(service.albumMetadata).toHaveBeenCalledTimes(1)
  } finally {
    finish([])
    Object.assign(service, original)
  }
})
