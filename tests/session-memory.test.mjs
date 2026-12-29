import { expect, mock, test } from 'bun:test'
import { InfiniteQueryObserver, QueryObserver, timeoutManager } from '@tanstack/react-query'
import { verificationQueue } from '../src/api/Catalog/verificationQueue'
import { cacheCounts } from '../src/lib/queryRetention'
import { SessionCache } from '../src/lib/sessionCache'

mock.module('../src/lib/mmkv', () => ({
  clientStorage: {
    removeItem() {},
  },
}))
mock.module('../src/lib/diagnostics', () => ({
  diagnostic() {},
  diagnosticFailure() {},
}))
mock.module('../src/lib/diagnostics/events', () => ({
  diagnosticCrash() {
    return {}
  },
}))
const { queryClient: client } = await import('../src/lib/qc')
const key = (family, id) => [
  'catalog',
  'youtube-music',
  family,
  id,
]
const cache = client.getQueryCache()

test('three long sessions return to the observed search and current lyrics', () => {
  let now = 0,
    id = 0
  const timers = new Map()
  timeoutManager.setTimeoutProvider({
    setTimeout(callback, ms) {
      timers.set(++id, {
        at: now + ms,
        callback,
      })
      return id
    },
    clearTimeout(token) {
      timers.delete(token)
    },
    setInterval,
    clearInterval,
  })
  function advance(minutes) {
    now += minutes * 60000
    for (const [token, timer] of timers)
      if (timer.at <= now) {
        timers.delete(token)
        timer.callback()
      }
  }
  function observe(queryKey) {
    client.setQueryData(queryKey, 'protected')
    return new QueryObserver(client, {
      queryKey,
      queryFn: async () => 'refetched',
    }).subscribe(() => {})
  }
  const search = observe(key('search-pages-v4', 'active'))
  const lyrics = observe([
    'lyrics',
    'current',
  ])
  for (let round = 0; round < 3; round++) {
    for (let i = 0; i < 50; i++) {
      client.setQueryData(key('search-pages-v4', i), {
        pages: [
          i,
        ],
      })
      if (i % 2 === 0) {
        client.setQueryData(key('music-video-pages', i), [
          i,
        ])
        client.setQueryData(key('verified-video-only-v2', i), null)
      }
      if (i < 10)
        for (const kind of [
          'album',
          'artist',
        ])
          client.setQueryData(
            [
              ...key('detail-v8', kind),
              i,
            ],
            [
              i,
            ],
          )
      if (i < 20)
        client.setQueryData(
          [
            'song-release-appearances',
            i,
          ],
          [
            i,
          ],
        )
      if (i < 10) observe(key('search-pages-v4', i))()
    }
    expect(cache.getAll()).toHaveLength(142)
    expect(cacheCounts(client)).toEqual({
      count: 142,
      inactive: 140,
      catalog: 121,
      search: 51,
      video: 50,
      detail: 20,
      menus: 20,
      lyrics: 1,
    })
    advance(4)
    expect(cache.getAll()).toHaveLength(142)
    advance(6)
    expect(cache.getAll()).toHaveLength(92)
    advance(5)
    expect(cache.getAll()).toHaveLength(42)
    advance(45)
    expect(cache.getAll()).toHaveLength(2)
  }
  search()
  lyrics()
  advance(60)
  expect(cache.getAll()).toHaveLength(0)
  expect(timers.size).toBe(0)
})

test('a blurred search keeps loaded pages and their cursor without starting another request', async () => {
  const queryKey = key('search-pages-v4', 'current')
  const queryFn = mock(async ({ pageParam }) => pageParam ?? 'first')
  const options = {
    queryKey,
    queryFn,
    initialPageParam: undefined,
    getNextPageParam: (last) => (last === 'second' ? 'third' : 'second'),
  }
  client.setQueryData(queryKey, {
    pages: [
      'first',
      'second',
    ],
    pageParams: [
      undefined,
      'second',
    ],
  })
  const observer = new InfiniteQueryObserver(client, options)
  const unsubscribe = observer.subscribe(() => {})
  try {
    observer.setOptions({
      ...options,
      enabled: false,
    })
    expect(
      cache
        .find({
          queryKey,
        })
        .getObserversCount(),
    ).toBe(1)
    await client.refetchQueries({
      queryKey,
    })
    expect(queryFn).not.toHaveBeenCalled()
    observer.setOptions(options)
    expect(observer.getCurrentResult().data.pages).toEqual([
      'first',
      'second',
    ])
    await observer.fetchNextPage({
      cancelRefetch: false,
    })
    expect(observer.getCurrentResult().data.pages).toEqual([
      'first',
      'second',
      'third',
    ])
  } finally {
    unsubscribe()
    client.clear()
  }
})

test('recent search stays fresh, subscriber changes abort only obsolete requests', async () => {
  const first = key('search-pages-v4', 'old')
  const next = key('search-pages-v4', 'new')
  let oldSignal, finish
  const late = new Promise((resolve) => {
    finish = resolve
  })
  const options = {
    queryKey: first,
    queryFn: ({ signal }) => {
      oldSignal = signal
      return late
    },
  }
  const results = []
  const observer = new QueryObserver(client, options)
  const leave = observer.subscribe((result) => results.push(result.data))
  const shared = new QueryObserver(client, options).subscribe(() => {})
  observer.setOptions({
    queryKey: next,
    queryFn: async () => 'new',
  })
  expect(oldSignal.aborted).toBe(false)
  shared()
  expect(oldSignal.aborted).toBe(true)
  finish('old')
  await Bun.sleep(1)
  expect(results).not.toContain('old')
  expect(results.at(-1)).toBe('new')
  expect(client.getQueryData(first)).toBeUndefined()
  leave()
  expect(
    await client.fetchQuery({
      queryKey: next,
      queryFn: async () => 'incorrect',
    }),
  ).toBe('new')
  client.clear()
})

test('slow video requests keep three slots, canceled backlog never reaches provider, failures release slots', async () => {
  const run = verificationQueue(3)
  let active = 0,
    peak = 0,
    started = 0,
    finish
  const slow = new Promise((resolve) => {
    finish = resolve
  })
  const check = async () => {
    started++
    active++
    peak = Math.max(peak, active)
    await slow
    active--
    return 'ok'
  }
  const controllers = Array.from(
    {
      length: 1000,
    },
    () => new AbortController(),
  )
  const results = Promise.allSettled(controllers.map((c) => run(c.signal, check)))
  await Promise.resolve()
  for (const c of controllers.slice(3)) c.abort()
  const failure = run(undefined, async () => {
    throw Error('offline')
  }).catch((e) => e.message)
  const next = run(undefined, check)
  expect(started).toBe(3)
  finish()
  expect(await next).toBe('ok')
  expect(await failure).toBe('offline')
  expect((await results).filter((r) => r.status === 'rejected')).toHaveLength(997)
  expect(peak).toBe(3)
  expect(started).toBe(4)
})

test('artwork references expire by age and least recent use', () => {
  let now = 0
  const files = new SessionCache(2, 10, () => now)
  files.set('a', 1)
  files.set('b', 2)
  now = 8
  expect(files.get('a')).toBe(1)
  files.set('c', 3)
  expect(files.get('b')).toBeUndefined()
  now = 10
  expect(files.get('a')).toBeUndefined()
  expect(files.get('c')).toBe(3)
  files.delete('c')
  expect(files.get('c')).toBeUndefined()
})
