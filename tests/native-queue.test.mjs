import { expect, mock, test } from 'bun:test'

// All recordings, transport events and files are synthetic. Exercise the real
// store, queue adapter, cancellation and lease lifetime without a provider.
let engine
const events = []
const app = {
  currentState: 'active',
  addEventListener: (_, fn) => {
    app.change = fn
    return {
      remove() {},
    }
  },
}
mock.module('react-native', () => ({
  Alert: {},
  Platform: {
    OS: 'ios',
  },
  AppState: app,
}))
mock.module('expo-audio', () => ({
  createAudioPlaylist: () => engine,
  setAudioModeAsync: async () => {},
}))
mock.module('../src/lib/mmkv', () => ({
  zustandMMKVStorage: {
    getItem: () => null,
    setItem() {},
    removeItem() {},
  },
}))
mock.module('../src/lib/diagnostics', () => ({
  diagnosticsAvailable: true,
  diagnostic: (_, event, fields) =>
    events.push({
      event,
      fields,
    }),
  diagnosticFailure: (_, event) =>
    events.push({
      event,
    }),
}))
mock.module('../src/lib/musicDb/database', () => ({
  getMusicRepository: () => ({
    rememberCatalogSongs() {},
  }),
}))
mock.module('../src/lib/musicData', () => ({
  catalogTrack: (item) => item,
  readTrackItem: () => undefined,
}))
mock.module('../src/lib/audio/progressiveSabr', () => ({
  verifyProgressiveTransport: async () => true,
}))
mock.module('../src/lib/audio/sabrAudio', () => ({
  initializePlaybackCache() {},
}))
mock.module('../src/lib/i18n', () => ({
  translateNow: (s) => s,
}))
mock.module('../src/api/Catalog/Catalog.Service', () => ({
  CatalogService: {},
}))
mock.module('../src/api/Catalog/Catalog.Versions', () => ({
  musicalTitle: (s) => s,
}))
mock.module('../src/lib/artworkCache', () => ({
  getCachedArtwork: () => undefined,
}))
mock.module('../src/store/trackDownloads', () => ({
  acquireDownloadedAudio: (track) => engine.download?.(track),
  useTrackDownloads: {
    subscribe: () => () => {},
  },
}))
globalThis.__DEV__ = false
const { usePlayerStore: player, occurrenceIndex } = await import('../src/store/player')
const { startNativePlayback } = await import('../src/lib/audio/nativePlayback')
const state = player.getState
const tick = () => new Promise((resolve) => setImmediate(resolve))
const wait = async (fn) => {
  const deadline = performance.now() + 2000
  while (!fn()) {
    if (performance.now() > deadline) throw Error('queue did not settle')
    await tick()
  }
}
function tracks(n) {
  return Array.from(
    {
      length: n,
    },
    (_, i) => ({
      id: `youtube-music:test-${i}`,
      title: 'Synthetic',
      artist: 'Test',
      albumTitle: 'Album',
      albumId: 'fixture',
      durationMs: 180000,
    }),
  )
}
function setup(n, mode = 'download') {
  events.length = 0
  const items = tracks(n)
  state().playQueue(items)
  const messages = []
  const supplied = []
  const held = []
  const released = []
  let listener
  let order = []
  const current = {
    revision: 0,
    generation: 0,
    sequence: 0,
    request: 0,
    positionMs: 0,
    durationMs: 180000,
    playing: false,
    interrupted: false,
    intent: true,
    occurrenceId: '',
    sourceId: '',
    state: 'idle',
    starts: [],
    retainedSourceIds: [],
    preparedOccurrenceIds: [],
  }
  function emit(patch = {}) {
    Object.assign(current, patch)
    current.sequence++
    const snapshot = JSON.stringify(current)
    listener({
      snapshot,
    })
    return snapshot
  }
  function select(id) {
    return emit({
      occurrenceId: id,
      generation: current.generation + 1,
      request: current.request + 1,
      sourceId: '',
      positionMs: 0,
      state: 'waitingSource',
      playing: false,
      retainedSourceIds: [],
    })
  }
  function file(track) {
    return {
      providerId: track.id,
      durationMs: 180000,
      file: {
        uri: 'file:///synthetic.m4a',
      },
      release: () => released.push(track.id),
    }
  }
  engine = {
    id: 'synthetic',
    soriEnable: async () => '{}',
    addListener: (_, fn) => {
      listener = fn
      return {
        remove() {},
      }
    },
    soriProgress: async () => JSON.stringify(current),
    soriSnapshot: async () =>
      JSON.stringify({
        ...current,
        order,
      }),
    soriApplyQueue: async (raw) => {
      const config = JSON.parse(raw)
      messages.push(config)
      if (config.entries) order = config.entries.map((e) => e.id)
      else if (engine.reject || config.baseRevision !== current.revision) {
        engine.reject = false
        return 'resync'
      }
      current.revision = config.revision
      if (engine.transition) {
        const id = engine.transition
        engine.transition = undefined
        order.splice(1, 0, id)
        return emit({
          occurrenceId: id,
          positionMs: 7345,
          generation: current.generation + 1,
          request: current.request + 1,
        })
      }
      if (!config.select) return emit()
      current.intent = config.intent
      return select(config.selected)
    },
    soriQueueCommand: async (raw) => {
      const cmd = JSON.parse(raw)
      if (cmd.command === 'seek')
        return emit({
          positionMs: cmd.positionMs,
          reason: 'seek',
        })
      return emit({
        intent: !current.intent,
        playing: false,
      })
    },
    soriSupplySource: async (id, revision, request, json) => {
      if (request < 0) return 'stale'
      if (
        current.occurrenceId !== id ||
        revision !== current.revision ||
        request !== current.request
      )
        return 'stale'
      supplied.push(id)
      const source = JSON.parse(json)
      emit({
        sourceId: source.id,
        retainedSourceIds: [
          source.id,
        ],
        playing: current.intent,
        state: 'playing',
        positionMs: 1,
      })
      return 'accepted'
    },
    download: (track) =>
      mode === 'download' && track === items[state().trackIndex]
        ? {
            ...file(track),
            local: true,
          }
        : undefined,
    setActiveForLockScreen() {},
    pause() {},
    clearLockScreenControls() {},
    soriClose: async () => {},
  }
  const stop = startNativePlayback({
    extendedReserve: true,
    cached: () => undefined,
    clearCached() {},
    setActiveProgressive() {},
    resolve: async (track, signal, _, prefetch) => {
      if (prefetch)
        return new Promise((_, reject) =>
          signal.addEventListener('abort', () => reject(Error('cancelled')), {
            once: true,
          }),
        )
      if (engine.offline) throw Error('synthetic network loss')
      if (mode === 'held')
        await new Promise((resolve) =>
          held.push({
            resolve,
            signal,
          }),
        )
      if (mode === 'remote') await Bun.sleep(3)
      return file(track)
    },
  })
  return {
    current,
    held,
    messages,
    supplied,
    select,
    emit,
    released,
    stop,
  }
}

for (const n of [
  1,
  100,
  1000,
  5000,
]) {
  test(`P06 ${n} rapid selections, late completions, stale snapshots and full recovery`, async () => {
    const q = setup(n, 'held')
    try {
      const ids = state().queueOccurrenceIds
      await wait(() => q.held.length === 1)
      const stale = {
        ...q.current,
      }
      state().playQueueTrack(Math.min(n - 1, 1))
      await wait(() => q.held.length === 2)
      state().playQueueTrack(n - 1)
      await wait(() => q.held.length === 3)
      await state().togglePlaying()
      await wait(() => !state().playRequested)
      expect(q.held.every((h) => h.signal.aborted)).toBe(true)
      for (const h of q.held.toReversed()) h.resolve()
      await tick()
      expect(q.supplied).toHaveLength(0)
      expect(q.released).toHaveLength(3)
      expect(state().trackIndex).toBe(n - 1)
      expect(state().isPlaying).toBe(false)
      expect(q.messages[0].entries).toHaveLength(n)
      expect(q.messages.slice(1).every((m) => !m.entries && JSON.stringify(m).length < 256)).toBe(
        true,
      )
      const before = q.messages.length
      state().playQueueTrack(0)
      state().playQueueTrack(n - 1)
      await state().togglePlaying()
      await wait(() => q.messages.length > before)
      expect(q.messages).toHaveLength(before + 1)
      expect(q.messages.at(-1).intent).toBe(false)
      expect(q.messages.at(-1).selected).toBe(ids.at(-1))
      const active = {
        ...q.current,
      }
      q.emit({
        ...stale,
        sequence: 5000,
        playing: true,
        intent: true,
      })
      q.emit({
        ...active,
        generation: 0,
        sequence: 5001,
        playing: true,
        intent: true,
      })
      expect(state().isPlaying).toBe(false)
      Object.assign(q.current, active)
      engine.reject = true
      state().cycleRepeat()
      await wait(() => q.messages.length === before + 3)
      expect(q.messages.at(-1).entries).toHaveLength(n)
      expect(q.messages.at(-1).revision).toBe(q.messages.at(-2).revision)
      const count = q.messages.length
      for (let i = 0; i < 100; i++)
        q.emit({
          positionMs: i * 200,
        })
      expect(q.messages).toHaveLength(count)
      expect(state().positionMs).toBe(19800)
    } finally {
      q.stop()
      await tick()
    }
  })
}

test('P06 indexes a reversed shuffle of 5000 occurrences', () => {
  const ids = Array.from(
    {
      length: 5000,
    },
    (_, i) => `queue-synthetic-${i}`,
  )
  const order = ids.toReversed()
  const times = []
  for (let i = 0; i < 21; i++) {
    const copy = ids.slice()
    const start = performance.now()
    const map = occurrenceIndex(copy)
    const result = order.map((id) => map.get(id))
    times.push(performance.now() - start)
    expect(occurrenceIndex(copy)).toBe(map)
    expect(result.every((value, i) => value === 4999 - i)).toBe(true)
  }
  console.log('P06 shuffle ms', times.sort((a, b) => a - b)[10])
})

for (const mode of [
  'download',
  'remote',
]) {
  for (const n of [
    1,
    100,
    1000,
    5000,
  ]) {
    test(`P06 ${mode} ${n} background transitions, seek and first progress`, async () => {
      const q = setup(n, mode)
      try {
        await wait(() => state().isPlaying)
        const samples = []
        for (let i = 0; i < 20; i++) {
          const start = performance.now()
          state().playQueueTrack(n - 1 - (i % n))
          await wait(() => state().isPlaying)
          samples.push(performance.now() - start)
        }
        samples.sort((a, b) => a - b)
        console.log('P06 first synthetic progress ms', mode, n, samples[9], samples[18])
        expect(q.messages.filter((m) => m.entries)).toHaveLength(1)
        app.currentState = 'background'
        app.change('background')
        const ids = state().queueOccurrenceIds
        for (const id of ids.slice(0, 10)) {
          q.select(id)
          await wait(() => state().isPlaying)
          expect(ids[state().trackIndex]).toBe(id)
        }
        await state().seek(state().queue[state().trackIndex].id, 22345)
        q.emit({
          interrupted: true,
          playing: false,
        })
        expect(state().positionMs).toBe(22345)
        expect(state().playRequested).toBe(false)
        q.emit({
          interrupted: false,
          playing: true,
        })
        expect(state().positionMs).toBe(22345)
        expect(q.supplied).toHaveLength(21 + Math.min(10, n))
        if (n > 1) {
          const before = state().playbackId
          const nextId = ids[10]
          const raw = q.select(nextId)
          const nav = {
            origin: 'bluetooth',
            command: 'next',
            sequence: 1,
            revision: q.current.revision,
            fromOccurrenceId: ids[9],
            result: 'applied',
          }
          q.emit({
            navigation: nav,
          })
          await wait(() => state().isPlaying)
          q.emit({
            navigation: nav,
          })
          expect(state().playbackId).toBe(before + 1)
          expect(state().trackIndex).toBe(10)
          expect(q.supplied.at(-1)).toBe(nextId)
          expect(JSON.parse(raw).occurrenceId).toBe(nextId)
        }
        expect(events.some((e) => e.event === 'queue_confirmed')).toBe(true)
        expect(events.some((e) => e.event === 'native_operation_failed')).toBe(false)
      } finally {
        app.currentState = 'active'
        q.stop()
        await tick()
      }
    })
  }
}

test('P06 recovers the full shuffled order when a compact transition overtakes the edit', async () => {
  const q = setup(1000)
  try {
    await wait(() => state().isPlaying)
    state().toggleShuffle()
    await wait(() => q.messages.length === 2)
    const index = state().shuffleOrder[1]
    const audible = state().queueOccurrenceIds[index]
    const track = state().queue[index]
    engine.transition = audible
    state().removeFromQueue(index)
    await wait(() => state().queueOccurrenceIds[state().trackIndex] === audible)
    expect(state().queue[state().trackIndex]).toBe(track)
    expect(state().queue).toHaveLength(1000)
    expect(state().shuffleOrder[1]).toBe(state().trackIndex)
    expect(state().positionMs).toBe(7345)
    expect(q.messages.at(-1).select).toBe(false)
  } finally {
    q.stop()
    await tick()
  }
})

test('P06 synthetic selection at 500 ms survives offline background and recovers once', async () => {
  const q = setup(100, 'remote')
  try {
    await wait(() => state().isPlaying)
    await Bun.sleep(500)
    app.currentState = 'background'
    app.change('background')
    engine.offline = true
    state().playQueueTrack(25)
    await wait(() => events.some((e) => e.event === 'source_resolution_deferred'))
    expect(q.supplied).toHaveLength(1)
    expect(state().playRequested).toBe(true)
    expect(state().isPlaying).toBe(false)
    engine.offline = false
    app.currentState = 'active'
    app.change('active')
    await wait(() => state().isPlaying)
    expect(q.supplied).toHaveLength(2)
    expect(state().trackIndex).toBe(25)
  } finally {
    app.currentState = 'active'
    q.stop()
    await tick()
  }
})

test('repeated row taps during startup preserve intent, the explicit pause still cancels it', () => {
  const items = tracks(2)
  state().playQueue(items)
  const id = state().playbackId
  state().toggleTrackRow()
  state().toggleTrackRow()
  expect(state().playRequested).toBe(true)
  expect(state().playbackId).toBe(id)
  state().togglePlaying()
  expect(state().playRequested).toBe(false)
  state().toggleTrackRow()
  expect(state().playRequested).toBe(true)
  player.setState({
    isPlaying: true,
  })
  state().toggleTrackRow()
  expect(state().playRequested).toBe(false)
})
