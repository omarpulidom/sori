import { expect, test } from 'bun:test'
import { sanitizeDiagnosticFields } from '../src/lib/diagnostics/events'
import { createPerformanceRecorder, utf8Length } from '../src/lib/diagnostics/performance'

function setup(qa = true, rate = 1) {
  let time = 0
  const log = []
  const recorder = createPerformanceRecorder(
    () => time,
    () => rate,
    qa,
  )
  recorder.connect((component, event, fields) =>
    log.push({
      component,
      event,
      fields: sanitizeDiagnosticFields(fields),
    }),
  )
  return {
    recorder,
    log,
    tick: (n) => {
      time += n
    },
  }
}

test('nested synchronous attribution excludes asynchronous waits and unrelated SQL', () => {
  const { recorder: r, log, tick } = setup()
  const outer = r.begin('lyrics_scan')
  outer.run(() => {
    tick(3)
    r.sql('getAllSync', [
      {},
      {},
    ])
    const child = r.begin('download_refresh')
    child.run(() => {
      tick(4)
      r.sql('getFirstSync', null)
    })
    child.finish()
  })
  tick(100)
  r.sql('runSync')
  outer.run(() => {
    tick(2)
    r.sql('runSync')
  })
  outer.finish('cancelled')
  outer.finish()
  expect(log.map((x) => x.event)).toEqual([
    'operation_started',
    'operation_started',
    'download_refresh',
    'lyrics_scan',
  ])
  expect(log[2].fields).toMatchObject({
    parentId: log[0].fields.opId,
    reads: 1,
    rows: 0,
    writes: 0,
  })
  expect(log[3].fields).toMatchObject({
    durationMs: 109,
    maxBlockMs: 7,
    reads: 2,
    rows: 2,
    writes: 1,
    outcome: 'cancelled',
  })
})

test('production samples 1%, preserves slow and failed operations, aggregates hot writes', () => {
  const { recorder: r, log, tick } = setup(false)
  for (let i = 0; i < 100; i++) {
    const work = r.begin('queue_save')
    work.fields.chars = 100
    work.finish()
  }
  const fast = r.begin('menu_open')
  fast.finish()
  const slow = r.begin('menu_open')
  tick(50)
  slow.finish()
  r.begin('download_prepare').finish('error')
  expect(log.map((x) => x.event)).toEqual([
    'menu_open',
    'download_prepare',
  ])
  r.flush()
  r.flush()
  expect(log[2].fields).toMatchObject({
    operation: 'queue_save',
    calls: 100,
    chars: 10000,
  })
  expect(log.length).toBe(4)
  const sampled = setup(false, 0.009)
  sampled.recorder.begin('menu_open').finish()
  expect(sampled.log.length).toBe(2)
  expect(utf8Length('Música 🎵界')).toBe(Buffer.byteLength('Música 🎵界'))
})

test('startup crosses 30s once, SQL wrappers still count at five minutes without content', async () => {
  let now = 0
  const old = Object.getOwnPropertyDescriptor(performance, 'now')
  Object.defineProperty(performance, 'now', {
    value: () => now,
    configurable: true,
  })
  try {
    const { watchStartupIO, measureLibraryWork, connectStartup } = await import(
      '../src/lib/diagnostics/startup'
    )
    const log = []
    connectStartup((component, event, fields) =>
      log.push({
        component,
        event,
        fields: sanitizeDiagnosticFields(fields),
      }),
    )
    const db = {
      getAllSync: () => [
        {
          title: 'secret',
        },
      ],
      runSync: () => {},
    }
    watchStartupIO(db, 'sqlite', [
      'getAllSync',
      'runSync',
    ])
    function build() {
      measureLibraryWork('library_index', () => {
        db.getAllSync('secret')
        db.runSync()
        now += 60
      })
    }
    build()
    now = 29990
    build()
    now = 300000
    const lateDb = {
      ...db,
      getAllSync: () => [
        {},
      ],
      runSync: () => {},
    }
    watchStartupIO(lateDb, 'sqlite', [
      'getAllSync',
      'runSync',
    ])
    measureLibraryWork('library_index', () => {
      lateDb.getAllSync()
      lateDb.runSync()
      now += 60
    })
    expect(() =>
      measureLibraryWork('library_albums', () => {
        throw Error('secret')
      }),
    ).toThrow()
    const builds = log.filter((x) => x.event === 'library_index')
    expect(builds.map((x) => x.component)).toEqual([
      'startup',
      'performance',
      'performance',
    ])
    expect(builds[2].fields).toMatchObject({
      reads: 1,
      writes: 1,
      rows: 1,
    })
    expect(log.at(-1).fields.outcome).toBe('error')
    expect(JSON.stringify(log)).not.toContain('secret')
    expect(
      sanitizeDiagnosticFields({
        artist: 'x',
        query: 'x',
        url: 'x',
        path: 'file:///private/a',
        token: 'x',
        reads: 2,
      }),
    ).toEqual({
      reads: 2,
    })
  } finally {
    if (old) Object.defineProperty(performance, 'now', old)
    else Reflect.deleteProperty(performance, 'now')
  }
})

test('profiles separate native phases, aggregate totals and complete samples', async () => {
  const { performanceProfiles } = await import('../scripts/startup-profile.mjs')
  const events = Array.from(
    {
      length: 20,
    },
    (_, i) => ({
      component: 'performance',
      event: 'menu_open',
      fields: {
        durationMs: i + 1,
        reads: 2,
      },
    }),
  )
  events.push({
    component: 'performance',
    event: 'operation_totals',
    fields: {
      operation: 'queue_save',
      calls: 200,
      maxMs: 5,
    },
  })
  events.push({
    component: 'performance',
    event: 'queue_select',
    fields: {
      native: true,
      durationMs: 11,
    },
  })
  const rows = performanceProfiles(events)
  expect(rows[0]).toMatchObject({
    medianMs: 10.5,
    p95Ms: 19,
    reads: 40,
  })
  expect(rows[1]).toMatchObject({
    samples: 0,
    calls: 200,
    p95Ms: undefined,
  })
  expect(rows[2].phase).toBe('native')
})
