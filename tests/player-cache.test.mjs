import { expect, test } from 'bun:test'
import 'youtubei.js'
import Player from '../node_modules/youtubei.js/dist/src/core/Player.js'
import { serialize } from '../node_modules/youtubei.js/dist/src/utils/BinarySerializer.js'
import { startupProfiles } from '../scripts/startup-profile.mjs'
import { PlayerCache } from '../src/api/Catalog/Catalog.PlayerCache'
import { sanitizeDiagnosticFields } from '../src/lib/diagnostics/events'

function memoryStore() {
  const values = new Map()
  return {
    getBuffer: (key) => values.get(key),
    set: (key, value) => values.set(key, value.slice(0)),
    remove: (key) => values.delete(key),
    getAllKeys: () => [
      ...values.keys(),
    ],
  }
}

const data = {
  output: 'const sample = 4;',
  exported: [
    'sample',
  ],
}
const seed = (cache, id = 'fixture') =>
  Player.fromSource(id, {
    cache,
    data,
    signature_timestamp: 123,
  })

test('new adapter reuses the library binary and skips fetching and analyzing', async () => {
  const store = memoryStore()
  const first = new PlayerCache(() => store)
  await seed(first)
  expect(first.metrics().playerCacheStored).toBe(true)
  const next = new PlayerCache(() => store)
  const timings = {
    start: performance.now(),
  }
  const offline = Object.assign(
    async () => {
      throw new Error('unexpected request')
    },
    {
      soriPlayerTimings: timings,
    },
  )
  const player = await Player.create(next, offline, undefined, 'fixture')
  expect(player.data).toEqual(data)
  expect(player.po_token).toBeUndefined()
  expect(timings.cacheHit).toBe(1)
  expect(timings.analysisMs).toBeUndefined()
  expect(timings.playerMs).toBeGreaterThanOrEqual(timings.lookupMs)
  const fields = sanitizeDiagnosticFields(next.metrics())
  expect(fields.playerCacheFound).toBe(true)
  expect(fields.playerCacheBytes).toBeGreaterThan(0)
  expect(fields.playerCacheReadMs).toBeGreaterThanOrEqual(0)
})

test('wrong id, malformed binary and stale library versions fall back', async () => {
  const store = memoryStore()
  const cache = new PlayerCache(() => store)
  await seed(cache)
  const original = await cache.get('fixture')
  await cache.set('other', original)
  expect(await Player.fromCache(cache, 'other')).toBeNull()
  expect(await cache.get('fixture')).toBeUndefined()
  await cache.set('other', new ArrayBuffer(4))
  expect(await Player.fromCache(cache, 'other')).toBeNull()
  await cache.set(
    'other',
    serialize({
      playerId: 'other',
      data,
      signatureTimestamp: 123,
      libraryVersion: '0.0.1',
    }),
  )
  const timings = {
    start: performance.now(),
  }
  const local = Object.assign(async () => new Response('const sample = 4;'), {
    soriPlayerTimings: timings,
  })
  await Player.create(cache, local, undefined, 'other')
  expect(timings.cacheHit).toBe(0)
  expect(timings.analysisMs).toBeGreaterThanOrEqual(0)
})

test('only the latest bounded player persists, without session or OAuth data', async () => {
  const store = memoryStore()
  const cache = new PlayerCache(() => store)
  await seed(cache)
  await seed(cache, 'new-id')
  for (const id of [
    'innertube_session_data',
    'youtubei_oauth_credentials',
    '../bad',
    '',
  ]) {
    await cache.set(id, new ArrayBuffer(8))
    expect(await cache.get(id)).toBeUndefined()
  }
  await cache.set('large', new ArrayBuffer(2 * 1024 * 1024 + 1))
  expect(cache.metrics().playerCacheOversized).toBe(true)
  expect(store.getAllKeys()).toEqual([
    'player:new-id',
  ])
  await cache.remove('new-id')
  expect(store.getAllKeys()).toEqual([])
})

test('unavailable storage does not prevent creation of a fresh player', async () => {
  const cache = new PlayerCache(() => {
    throw new Error('storage unavailable')
  })
  expect(await cache.get('fixture')).toBeUndefined()
  expect((await seed(cache)).data).toEqual(data)
  await cache.remove('fixture')
  expect(cache.metrics().playerCacheReadError).toBe(true)
  expect(cache.metrics().playerCacheWriteError).toBe(true)
})

test('profile 2 distinguishes accepted binaries from rejected ones', () => {
  const rows = startupProfiles(
    [
      true,
      false,
    ].flatMap((hit, i) => [
      {
        sessionId: i,
        component: 'app',
        event: 'splash_hidden',
        fields: {
          startupProfile: 2,
        },
      },
      {
        sessionId: i,
        component: 'catalog',
        event: 'session_ready',
        fields: {
          playback: true,
          playerCacheFound: true,
          playerCacheHit: hit,
        },
      },
    ]),
  )
  expect(rows.map((row) => row.cache)).toEqual([
    'hit',
    'rejected',
  ])
})
