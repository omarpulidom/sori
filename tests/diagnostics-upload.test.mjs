import { expect, test } from 'bun:test'
import { pendingUploadBatches, receiptKey } from '../src/lib/diagnostics/uploadRecords'
import { createDiagnosticsHandler } from '../supabase/functions/diagnostics-ingest/handler'

const now = Date.now()

function event(sequence, msAgo, fields = {}, name = 'timeline', sessionId = 'prior-session') {
  return {
    timestampMs: now - msAgo,
    sessionId,
    sequence,
    event: name,
    component: 'app',
    level: sequence === 3 ? 'warn' : 'info',
    fields,
  }
}

function report(context = []) {
  return {
    schemaVersion: 2,
    events: [
      event(
        1,
        81_000,
        {
          platform: 'ios',
          appVersion: '0.1.2',
        },
        'session_start',
      ),
      event(
        2,
        60_000,
        {
          appVersion: '0.1.2',
          buildVersion: '4',
        },
        'device_context',
      ),
      event(
        3,
        50_000,
        {
          searchText: 'artista',
          mediaTitle1: 'canción',
        },
        'problem_marked',
      ),
      ...context,
      event(4, 33_000),
      event(
        1,
        15_000,
        {
          platform: 'ios',
          appVersion: '0.1.3',
          buildVersion: '5',
        },
        'session_start',
        'current-session',
      ),
    ],
    incidents: [
      {
        sessionId: 'prior-session',
        firstSequence: 3,
        lastSequence: 3,
        firstTimestampMs: now - 50_000,
        lastTimestampMs: now - 50_000,
        windowStartMs: now - 80_000,
        windowEndMs: now - 35_000,
      },
    ],
  }
}

test('upload keeps original build, groups only the incident window and waits for repeated attempts', () => {
  const snapshot = report()
  expect(
    [
      ...pendingUploadBatches(snapshot, {}, now - 21_000),
    ]
      .flat()
      .map((record) => record.kind),
  ).toEqual([
    'session',
  ])
  const records = [
    ...pendingUploadBatches(snapshot, {}, now),
  ].flat()
  expect(
    records.map((record) => [
      record.kind,
      record.app_version,
      record.build_version,
    ]),
  ).toEqual([
    [
      'session',
      '0.1.2',
      '4',
    ],
    [
      'session',
      '0.1.3',
      '5',
    ],
    [
      'incident',
      '0.1.2',
      '4',
    ],
  ])
  expect(records[2].payload.events.map((entry) => entry.sequence)).toEqual([
    2,
    3,
  ])
  expect(records[2].payload.events[1].fields.searchText).toBe('artista')
  const receipts = Object.fromEntries(
    records.map((record) => [
      receiptKey(record),
      {
        revision: record.revision,
        acknowledgedAt: now,
      },
    ]),
  )
  expect([
    ...pendingUploadBatches(snapshot, receipts, now),
  ]).toEqual([])
})

test('interrupted play includes its start outside the incident window', () => {
  const playerId = 'active-player'
  const system = {
    ...event(
      10,
      100_000,
      {
        type: 1,
        reason: 1,
        reasonProvided: true,
      },
      'audio_interruption',
    ),
    component: 'audio_native',
  }
  function queueEvent(sequence, msAgo, fields, name) {
    return {
      ...event(sequence, msAgo, fields, name),
      component: 'queue_native',
    }
  }
  const began = queueEvent(
    11,
    99_000,
    {
      playerId,
    },
    'interruption_began',
  )
  const otherPlayer = queueEvent(
    12,
    98_000,
    {
      playerId: 'other-player',
    },
    'interruption_began',
  )
  const play = queueEvent(
    13,
    52_000,
    {
      playerId,
      result: 'interrupted',
    },
    'command',
  )
  const ended = queueEvent(
    14,
    92_000,
    {
      playerId,
    },
    'interruption_ended',
  )
  const uploadedSequences = (context) =>
    [
      ...pendingUploadBatches(report(context), {}, now),
    ]
      .flat()
      .find((record) => record.kind === 'incident')
      .payload.events.map((entry) => entry.sequence)

  expect(
    uploadedSequences([
      play,
      began,
      system,
      otherPlayer,
    ]),
  ).toEqual([
    10,
    11,
    2,
    13,
    3,
  ])
  expect(
    uploadedSequences([
      play,
      began,
      system,
      otherPlayer,
      ended,
    ]),
  ).toEqual([
    2,
    13,
    3,
  ])
})

test('large windows survive chunking and the first part is only acknowledged after the rest', () => {
  const context = Array.from(
    {
      length: 120,
    },
    (_, index) =>
      event(index + 5, 45_000, {
        value: '漢字'.repeat(1200),
      }),
  )
  const snapshot = report(context)
  const batches = [
    ...pendingUploadBatches(snapshot, {}, now),
  ]
  for (const records of batches) {
    expect(
      Buffer.byteLength(
        JSON.stringify({
          records,
        }),
      ),
    ).toBeLessThan(256 * 1024)
  }
  const parts = batches.flat().filter((item) => item.kind === 'incident')
  expect(parts.length).toBeGreaterThan(2)
  expect(parts.at(-1).payload.part).toBe(0)
  expect(parts.flatMap((part) => part.payload.events)).toHaveLength(122)

  const first = parts[0]
  const receipts = {
    [receiptKey(first)]: {
      revision: first.revision,
      acknowledgedAt: now,
    },
  }
  const retry = [
    ...pendingUploadBatches(snapshot, receipts, now),
  ].flat()
  expect(retry.map(receiptKey)).not.toContain(receiptKey(first))
  expect(retry.at(-1).payload.part).toBe(0)
})

function request(body, authorization = 'Bearer anonymous-jwt') {
  return new Request('https://example.test/functions/v1/diagnostics-ingest', {
    method: 'POST',
    headers: {
      Authorization: authorization,
    },
    body: JSON.stringify(body),
  })
}

test('ingestion derives the installation from Auth, enforces limits and reports the daily quota', async () => {
  const calls = []
  let quota = false
  const handler = createDiagnosticsHandler(
    {
      url: 'https://example.test',
      publishableKey: 'sb_publishable_test',
      serviceKey: 'sb_secret_test',
    },
    async (url, options) => {
      calls.push({
        url,
        options,
      })
      if (url.endsWith('/user')) {
        return options.headers.Authorization === 'Bearer anonymous-jwt'
          ? Response.json({
              id: 'verified-installation',
              is_anonymous: true,
            })
          : new Response(null, {
              status: 401,
            })
      }
      return Response.json(quota ? 'quota' : 'ok')
    },
  )
  const records = [
    ...pendingUploadBatches(report(), {}, now),
  ].flat()
  expect(
    (
      await handler(
        request(
          {
            records,
          },
          'Bearer invalid',
        ),
      )
    ).status,
  ).toBe(401)
  expect(calls).toHaveLength(1)
  expect(
    (
      await handler(
        request({
          records: [
            records[0],
            records[0],
          ],
        }),
      )
    ).status,
  ).toBe(400)
  expect(
    (
      await handler(
        request({
          value: 'é'.repeat(140_000),
        }),
      )
    ).status,
  ).toBe(413)
  expect(calls).toHaveLength(1)
  expect(
    (
      await handler(
        request({
          records,
          installationId: 'forged',
        }),
      )
    ).status,
  ).toBe(204)
  expect(JSON.parse(calls.at(-1).options.body).p_installation).toBe('verified-installation')
  expect(calls.at(-1).options.headers.apikey).toBe('sb_secret_test')

  quota = true
  const limited = await handler(
    request({
      records,
    }),
  )
  expect(limited.status).toBe(429)
  expect(Number(limited.headers.get('Retry-After'))).toBeGreaterThan(0)
})
