import { expect, test } from 'bun:test'
import { encodeJournalChunk, pendingJournalChunks } from '../src/lib/diagnostics/journalChunks'
import { isSyncEvent, readJournalPages } from '../src/lib/diagnostics/journalPages'
import { pendingUploadBatches } from '../src/lib/diagnostics/uploadRecords'

const now = Date.now()
function event(sequence, extra = {}) {
  return {
    timestampMs: now - 1000 + sequence,
    sequence,
    sessionId: 'one',
    level: 'info',
    component: 'performance',
    event: 'menu_open',
    fields: {
      count: 1,
    },
    ...extra,
  }
}
const line = (e) => `${JSON.stringify(e)}\n`
function file(name, content) {
  const data = Buffer.from(content)
  return {
    name,
    size: data.length,
    read: async (offset, length) => data.subarray(offset, offset + length),
  }
}
const cursor = (through) => ({
  one: {
    through,
    acknowledgedAt: now,
  },
})
const read = (files, index, cursors = {}, time = now) =>
  readJournalPages(files, index, cursors, time, new AbortController().signal)
test('resume only after receipt, UTF-8 tails, partial writes, gaps, rotation, missing cursor', async () => {
  const a = line(
    event(1, {
      event: 'session_start',
      fields: {
        platform: 'ios',
        appVersion: '1',
      },
    }),
  )
  const b = line(
    event(2, {
      fields: {
        mediaTitle: 'Canción 🎧',
      },
    }),
  )
  const first = await read([
    file('a', a + b.slice(0, -2)),
  ])
  expect(first.index.files.a.offset).toBe(Buffer.byteLength(a))
  const next = await read(
    [
      file('a', a + b),
    ],
    first.index,
    cursor(1),
  )
  expect(next.metrics.bytes).toBe(Buffer.byteLength(b))
  expect(next.report.events.map((e) => e.sequence)).toEqual([
    2,
  ])
  expect(next.summaries.get('one').payload.retainedEventCount).toBe(2)
  expect(next.summaries.get('one').platform).toBe('ios')
  const retry = await read(
    [
      file('a', a + b),
    ],
    next.index,
    cursor(1),
  )
  expect(retry.report.events).toEqual(next.report.events)
  const idle = await read(
    [
      file('a', a + b),
    ],
    next.index,
    cursor(2),
  )
  expect(idle.metrics.bytes).toBe(0)
  const gap = await read(
    [
      file('b', line(event(5))),
    ],
    next.index,
    cursor(2),
  )
  expect(gap.metrics).toMatchObject({
    rotated: 1,
    gaps: 2,
  })
  expect(gap.summaries.get('one').payload.retainedEventCount).toBe(1)
  expect(
    (
      await read(
        [
          file('a', a + b),
        ],
        next.index,
      )
    ).report.events.length,
  ).toBe(2)
})

test('delayed incident survives upload and background, sync does not trigger itself', async () => {
  const f = file(
    'a',
    line(
      event(1, {
        level: 'warn',
      }),
    ) +
      line(
        event(2, {
          event: 'problem_marked',
        }),
      ),
  )
  const first = await read([
    f,
  ])
  expect(first.incidentsDue).toBe(false)
  const later = await read(
    [
      f,
    ],
    first.index,
    cursor(2),
    now + 45000,
  )
  expect(later.incidentsDue).toBe(true)
  expect(later.metrics.bytes).toBe(0)
  expect(
    (
      await read(
        [
          f,
        ],
        later.index,
        cursor(2),
        now + 300000,
      )
    ).incidentsDue,
  ).toBe(false)
  expect(
    isSyncEvent(
      event(3, {
        event: 'journal_sync',
      }),
    ),
  ).toBe(true)
  expect(
    isSyncEvent(
      event(4, {
        component: 'diagnostics_sync',
      }),
    ),
  ).toBe(true)
  const abort = new AbortController()
  abort.abort()
  expect(
    await readJournalPages(
      [
        f,
      ],
      undefined,
      {},
      now,
      abort.signal,
    ),
  ).toBeUndefined()
})

test('empty, 1 MiB and near 12 MiB snapshots preserve totals and skip all confirmed files', async () => {
  for (const count of [
    0,
    4,
    48,
  ]) {
    let id = 0
    const files = Array.from(
      {
        length: count,
      },
      (_, i) => {
        let text = ''
        while (text.length < 253000)
          text += line(
            event(++id, {
              timestampMs: now - 1,
              fields: {
                detail: 'a'.repeat(850),
              },
            }),
          )
        return file(String(i), text)
      },
    )
    const result = await read(files)
    const idle = await read(files, result.index, cursor(id))
    expect(idle.metrics.bytes).toBe(0)
    expect(result.report.events.length).toBe(id)
    expect([
      ...pendingUploadBatches(result.report, {}, now, 'session', result.summaries.values()),
    ]).toEqual([
      ...pendingUploadBatches(result.report, {}, now, 'session'),
    ])
    let maxCompressionMs = 0
    for (const chunk of pendingJournalChunks(result.report, {}, now)) {
      const t = performance.now()
      encodeJournalChunk(chunk)
      maxCompressionMs = Math.max(maxCompressionMs, performance.now() - t)
    }
    console.log({
      count,
      id,
      maxCompressionMs,
      ...result.metrics,
    })
  }
}, 30000)
