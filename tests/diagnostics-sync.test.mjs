import { expect, mock, test } from 'bun:test'
import { gunzipSync, strFromU8 } from 'fflate'
import { connectPerformance } from '../src/lib/diagnostics/performance'

test('foreground retry keeps the server cursor, resumes the tail and ignores sync-only events', async () => {
  const url = 'https://example.invalid'
  const key = `diagnostics-upload-session:${url}`
  const journalKey = `${key}:journal:test`
  const indexKey = `${key}:index:test`
  const env = process.env
  const previousUrl = env.EXPO_PUBLIC_SUPABASE_URL
  const previousKey = env.EXPO_PUBLIC_SUPABASE_KEY
  env.EXPO_PUBLIC_SUPABASE_URL = url
  env.EXPO_PUBLIC_SUPABASE_KEY = 'sb_publishable_test'
  const data = new Map([
    [
      key,
      JSON.stringify({
        id: 'test',
        expiresAt: Date.now() + 1000000,
        accessToken: 'local',
      }),
    ],
    [
      indexKey,
      JSON.stringify({
        files: {},
        incidentDue: 1,
      }),
    ],
  ])
  const storageMMKV = {
    set: (k, v) => data.set(k, v),
    getString: (k) => data.get(k),
    remove: (k) => data.delete(k),
  }
  const current = []
  const events = []
  const stages = []
  const sent = []
  const reports = []
  const offsets = []
  let fail = true
  const append = (component, event) =>
    current.push(
      JSON.stringify({
        component,
        event,
        sessionId: 'a',
        sequence: current.length + 1,
        level: 'info',
        fields: {},
        timestampMs: Date.now() - 100,
      }),
    )
  append('performance', 'queue_restore')
  append('performance', 'lyrics_scan')
  function diagnostic(component, event, fields) {
    events.push(event)
    append(component, event)
    stages.push(fields.stage)
  }
  connectPerformance(diagnostic)
  mock.module('react-native', () => ({
    Platform: {
      OS: 'ios',
    },
    AppState: {
      currentState: 'active',
      addEventListener: () => ({
        remove() {},
      }),
    },
  }))
  mock.module('../src/lib/mmkv/stores', () => ({
    storageMMKV,
  }))
  mock.module('../src/lib/diagnostics/index', () => ({
    diagnostic,
    diagnosticFailure: (c, e, _err, f) => diagnostic(c, e, f),
    diagnosticsAvailable: true,
    diagnosticsCanUpload: () => true,
    subscribeToDiagnosticsCapture: () => () => {},
    readDiagnosticJournal: () => {
      throw Error('unexpected native export')
    },
    journalFiles: async () => {
      const bytes = Buffer.from(`${current.join('\n')}\n`)
      return [
        {
          name: 'file',
          size: bytes.length,
          read: async (start, len) => {
            offsets.push(start)
            return bytes.subarray(start, start + len)
          },
        },
      ]
    },
  }))
  const oldFetch = globalThis.fetch
  globalThis.fetch = async (_, options) => {
    const body = JSON.parse(strFromU8(gunzipSync(new Uint8Array(options.body))))
    if (options.headers['Content-Type'] === 'application/x-sori-diagnostics+gzip') {
      reports.push(body.records[0])
      return new Response(null, {
        status: 204,
      })
    }
    sent.push(body.events.map((e) => e.sequence))
    if (fail && sent.length === 2) throw Error('network')
    return Response.json({
      confirmedThrough: fail ? 1 : body.events.at(-1).sequence,
    })
  }
  try {
    const { startDiagnosticsSync } = await import('../src/lib/diagnostics/sync')
    async function cycle() {
      const n = offsets.length
      const stop = startDiagnosticsSync()
      try {
        for (let i = 0; i < 100 && offsets.length === n; i++) await Bun.sleep(5)
        await Bun.sleep(10)
      } finally {
        stop()
      }
    }
    await cycle()
    expect(JSON.parse(data.get(journalKey)).a.through).toBe(1)
    expect(JSON.parse(data.get(indexKey)).incidentDue).toBe(1)
    expect(events).toContain('upload_retry_scheduled')
    expect(stages).toContain('journal')
    fail = false
    await cycle()
    expect(sent[2][0]).toBe(2)
    expect(events).toContain('upload_finished')
    const confirmed = JSON.parse(data.get(journalKey)).a.through
    expect(JSON.parse(data.get(indexKey)).files.file.offset).toBeGreaterThan(0)
    const before = sent.length
    await cycle()
    expect(sent.length).toBe(before)
    expect(offsets.at(-1)).toBeGreaterThan(0)
    append('performance', 'library_albums')
    await cycle()
    expect(sent.at(-1)[0]).toBe(confirmed + 1)
    expect(reports.at(-1).payload.retainedEventCount).toBe(sent.at(-1).at(-1))
  } finally {
    globalThis.fetch = oldFetch
    if (previousUrl === undefined) delete env.EXPO_PUBLIC_SUPABASE_URL
    else env.EXPO_PUBLIC_SUPABASE_URL = previousUrl
    if (previousKey === undefined) delete env.EXPO_PUBLIC_SUPABASE_KEY
    else env.EXPO_PUBLIC_SUPABASE_KEY = previousKey
  }
})
