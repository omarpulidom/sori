import { expect, test } from 'bun:test'
import { gunzipSync, gzipSync, strFromU8, strToU8 } from 'fflate'
import { encodeJournalChunk, pendingJournalChunks } from '../src/lib/diagnostics/journalChunks'
import { createDiagnosticsHandler } from '../supabase/functions/diagnostics-ingest/handler'

const now = Date.now()
const config = {
  url: 'https://example.test',
  publishableKey: 'sb_publishable_test',
  serviceKey: 'sb_secret_test',
}

function event(sequence, sessionId = 'session-a', fields = {}) {
  return {
    sessionId,
    sequence,
    // Capture times need not match sequence order across native threads.
    timestampMs: now - sequence,
    component: 'queue_native',
    event: 'sample',
    level: 'info',
    fields,
  }
}

function request(bytes, token = 'allowed') {
  return new Request(`${config.url}/functions/v1/diagnostics-ingest`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/gzip',
      Authorization: `Bearer ${token}`,
    },
    body: bytes,
  })
}

test('journal resumes by session sequence and preserves normal events in UTF-8 bounded gzip blocks', () => {
  const original = Array.from(
    {
      length: 260,
    },
    (_, index) =>
      event(index + 1, 'session-a', {
        detail: '漢🧊'.repeat(300),
      }),
  )
  const report = {
    schemaVersion: 2,
    events: [
      ...original,
    ]
      .reverse()
      .concat(event(1, 'session-b')),
    incidents: [],
  }
  const chunks = [
    ...pendingJournalChunks(
      report,
      {
        'session-a': {
          through: 3,
          acknowledgedAt: now,
        },
      },
      now,
    ),
  ]
  const decoded = chunks.map((chunk) => {
    const compressed = encodeJournalChunk(chunk)
    const bytes = gunzipSync(compressed)
    expect(bytes.byteLength).toBeLessThan(128 * 1024)
    expect(compressed.byteLength).toBeLessThan(bytes.byteLength)
    return JSON.parse(strFromU8(bytes))
  })
  expect(
    decoded.filter((chunk) => chunk.sessionId === 'session-a').flatMap((chunk) => chunk.events),
  ).toEqual(original.slice(3))
  expect(decoded.find((chunk) => chunk.sessionId === 'session-b').events).toEqual([
    event(1, 'session-b'),
  ])
})

test('gzip ingest verifies authorization, enforces both byte ceilings and returns the server cursor', async () => {
  const calls = []
  let outcome = {
    status: 'ok',
    confirmedThrough: 4,
  }
  const handler = createDiagnosticsHandler(config, async (url, options) => {
    calls.push({
      url,
      options,
    })
    if (url.endsWith('/user')) {
      return options.headers.Authorization === 'Bearer allowed'
        ? Response.json({
            id: 'verified-installation',
            is_anonymous: true,
          })
        : Response.json(
            {},
            {
              status: 401,
            },
          )
    }
    return Response.json(outcome)
  })
  const bytes = encodeJournalChunk({
    sessionId: 'session-a',
    events: [
      event(2),
      {
        ...event(4),
        droppedBefore: 2,
      },
    ],
  })

  expect((await handler(request(bytes, 'forged'))).status).toBe(401)
  expect((await handler(request(new Uint8Array(192 * 1024 + 1)))).status).toBe(413)
  expect((await handler(request(gzipSync(strToU8('x'.repeat(192 * 1024 + 1)))))).status).toBe(413)
  expect((await handler(request(Uint8Array.of(0, 1, 2)))).status).toBe(400)
  expect(
    (
      await handler(
        request(
          encodeJournalChunk({
            sessionId: 'session-b',
            events: [
              event(1),
            ],
          }),
        ),
      )
    ).status,
  ).toBe(400)
  expect(calls.every((call) => call.url.endsWith('/user'))).toBe(true)

  const response = await handler(request(bytes))
  expect(response.status).toBe(200)
  expect(await response.json()).toEqual({
    confirmedThrough: 4,
  })
  const accepted = calls.at(-1)
  expect(accepted.url).toEndWith('/rpc/sori_ingest_diagnostic_journal')
  expect(JSON.parse(accepted.options.body)).toMatchObject({
    p_installation: 'verified-installation',
    p_session: 'session-a',
    p_first_sequence: 2,
    p_last_sequence: 4,
    p_event_count: 2,
    p_missing_ranges: [
      [
        3,
        3,
      ],
    ],
    p_dropped_count: 2,
    p_gzip: Buffer.from(bytes).toString('base64'),
  })

  outcome = {
    status: 'quota',
  }
  const limited = await handler(request(bytes))
  expect(limited.status).toBe(429)
  expect(Number(limited.headers.get('Retry-After'))).toBeGreaterThan(0)
})

test('a journal retry with a growing suffix only submits the unconfirmed events for storage', async () => {
  const blocks = []
  const handler = createDiagnosticsHandler(config, async (url, options) => {
    if (url.endsWith('/user')) {
      return Response.json({
        id: 'verified-installation',
        is_anonymous: true,
      })
    }
    const { p_gzip } = JSON.parse(options.body)
    const { events } = JSON.parse(strFromU8(gunzipSync(Buffer.from(p_gzip, 'base64'))))
    blocks.push(events.map((event) => event.sequence))
    return Response.json({
      status: 'ok',
      confirmedThrough: blocks.length === 1 ? 160 : 170,
    })
  })
  const bytes = encodeJournalChunk({
    sessionId: 'session-a',
    events: [
      event(100),
      event(160),
      event(161),
      event(170),
    ],
  })
  const response = await handler(request(bytes))
  expect(await response.json()).toEqual({
    confirmedThrough: 170,
  })
  expect(blocks).toEqual([
    [
      100,
      160,
      161,
      170,
    ],
    [
      161,
      170,
    ],
  ])
})
