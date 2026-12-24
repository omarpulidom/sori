/// <reference types="node" />

import { Buffer } from 'node:buffer'
import { gunzipSync } from 'node:zlib'

const MAX_BYTES = 256 * 1024
const MAX_RECORDS = 32
const RETENTION_MS = 14 * 24 * 60 * 60 * 1000
const MAX_JOURNAL_GZIP_BYTES = 192 * 1024
const MAX_JOURNAL_JSON_BYTES = 192 * 1024
const MAX_JOURNAL_EVENTS = 256

type Config = {
  url: string
  publishableKey: string
  serviceKey: string
}

function json(status: number, error: string, headers?: HeadersInit) {
  return Response.json(
    {
      error,
    },
    {
      status,
      headers,
    },
  )
}

function object(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

async function readBytes(stream: ReadableStream<Uint8Array> | null, limit: number) {
  const reader = stream?.getReader()
  if (!reader) throw new SyntaxError()
  const buffer = new Uint8Array(limit)
  let length = 0
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      if (length + value.byteLength > limit) {
        await reader.cancel()
        throw new RangeError()
      }
      buffer.set(value, length)
      length += value.byteLength
    }
  } finally {
    reader.releaseLock()
  }
  return buffer.subarray(0, length)
}

async function readPayload(request: Request): Promise<unknown> {
  if (Number(request.headers.get('Content-Length')) > MAX_BYTES) throw new RangeError()
  return JSON.parse(new TextDecoder().decode(await readBytes(request.body, MAX_BYTES)))
}

function journalMetadata(body: unknown, now: number) {
  if (
    !object(body) ||
    body.schemaVersion !== 1 ||
    typeof body.sessionId !== 'string' ||
    !/^[\w-]{1,80}$/.test(body.sessionId) ||
    !Array.isArray(body.events) ||
    !body.events.length ||
    body.events.length > MAX_JOURNAL_EVENTS
  )
    throw new SyntaxError()

  const missing: [
    number,
    number,
  ][] = []
  let firstSequence = 0
  let lastSequence = 0
  let firstAt = Infinity
  let lastAt = -Infinity
  let dropped = 0
  for (const event of body.events) {
    if (
      !object(event) ||
      event.sessionId !== body.sessionId ||
      typeof event.sequence !== 'number' ||
      !Number.isSafeInteger(event.sequence) ||
      event.sequence <= lastSequence ||
      typeof event.timestampMs !== 'number' ||
      !Number.isFinite(event.timestampMs) ||
      event.timestampMs < now - RETENTION_MS ||
      event.timestampMs > now + 300_000 ||
      typeof event.component !== 'string' ||
      !event.component.length ||
      event.component.length > 64 ||
      typeof event.event !== 'string' ||
      !event.event.length ||
      event.event.length > 96 ||
      !object(event.fields) ||
      (event.level !== 'info' && event.level !== 'warn' && event.level !== 'error')
    )
      throw new SyntaxError()
    if (!firstSequence) firstSequence = event.sequence
    else if (event.sequence > lastSequence + 1)
      missing.push([
        lastSequence + 1,
        event.sequence - 1,
      ])
    lastSequence = event.sequence
    firstAt = Math.min(firstAt, event.timestampMs)
    lastAt = Math.max(lastAt, event.timestampMs)
    if (event.droppedBefore != null) {
      if (
        typeof event.droppedBefore !== 'number' ||
        !Number.isSafeInteger(event.droppedBefore) ||
        event.droppedBefore < 0 ||
        !Number.isSafeInteger(dropped + event.droppedBefore)
      )
        throw new SyntaxError()
      dropped += event.droppedBefore
    }
  }

  return {
    p_session: body.sessionId,
    p_first_sequence: firstSequence,
    p_last_sequence: lastSequence,
    p_first_at: new Date(firstAt).toISOString(),
    p_last_at: new Date(lastAt).toISOString(),
    p_event_count: body.events.length,
    p_dropped_count: dropped,
    p_missing_ranges: missing,
  }
}

async function readJournalChunk(request: Request, now: number) {
  if (Number(request.headers.get('Content-Length')) > MAX_JOURNAL_GZIP_BYTES) throw new RangeError()
  const gzip = await readBytes(request.body, MAX_JOURNAL_GZIP_BYTES)
  const plain = gunzipSync(gzip, {
    maxOutputLength: MAX_JOURNAL_JSON_BYTES,
  })
  if (plain.byteLength > MAX_JOURNAL_JSON_BYTES) throw new RangeError()
  const metadata = journalMetadata(
    JSON.parse(
      new TextDecoder('utf-8', {
        fatal: true,
      }).decode(plain),
    ),
    now,
  )
  return {
    ...metadata,
    p_gzip: Buffer.from(gzip.buffer, gzip.byteOffset, gzip.byteLength).toString('base64'),
    p_raw_bytes: plain.byteLength,
  }
}

function validRecords(
  value: unknown,
  now: number,
): value is {
  records: Record<string, unknown>[]
} {
  if (
    !object(value) ||
    !Array.isArray(value.records) ||
    !value.records.length ||
    value.records.length > MAX_RECORDS
  ) {
    return false
  }
  const keys = new Set<string>()
  for (const row of value.records) {
    if (!object(row) || typeof row.session_id !== 'string' || !/^[\w-]{1,80}$/.test(row.session_id))
      return false
    if (
      typeof row.record_id !== 'string' ||
      !Number.isSafeInteger(row.revision) ||
      Number(row.revision) < 1
    )
      return false
    if (!object(row.payload) || typeof row.occurred_at !== 'string') return false
    const occurred = Date.parse(row.occurred_at)
    if (!(occurred >= now - RETENTION_MS && occurred <= now + 300_000)) return false
    if (
      ![
        null,
        'ios',
        'android',
      ].includes(row.platform as string | null)
    )
      return false
    if (
      ![
        row.app_version,
        row.build_version,
      ].every((part) => part === null || (typeof part === 'string' && part.length <= 64))
    )
      return false

    if (row.kind === 'session') {
      const started = row.payload.sessionStartedAtMs
      if (
        row.record_id !== 'summary' ||
        !(
          started === null ||
          (typeof started === 'number' && Number.isSafeInteger(Math.trunc(started)))
        )
      )
        return false
    } else if (row.kind === 'incident') {
      if (
        !/^\d{1,16}-(?:0|[1-9]\d{0,5}-\d{1,16}-\d{1,16})$/.test(row.record_id) ||
        !object(row.payload.incident) ||
        !Array.isArray(row.payload.events)
      )
        return false
    } else {
      return false
    }

    const key = `${row.session_id}/${row.kind}/${row.record_id}`
    if (keys.has(key)) return false
    keys.add(key)
  }
  return true
}

export function createDiagnosticsHandler(config: Config, requestFetch = fetch) {
  return async (request: Request) => {
    if (request.method !== 'POST')
      return json(405, 'method_not_allowed', {
        Allow: 'POST',
      })
    const authorization = request.headers.get('Authorization')
    if (!authorization?.startsWith('Bearer ') || authorization.length > 8192) {
      return json(401, 'invalid_session')
    }
    const journal =
      request.headers.get('Content-Type')?.split(';', 1)[0].trim() === 'application/gzip'
    const now = Date.now()
    let records: Record<string, unknown>[] | undefined
    if (!journal) {
      let body: unknown
      try {
        body = await readPayload(request)
      } catch (error) {
        return error instanceof RangeError ? json(413, 'too_large') : json(400, 'invalid_json')
      }
      if (!validRecords(body, now)) return json(400, 'invalid_records')
      records = body.records
    }

    try {
      // This checks the JWT with this project's Auth server. The installation ID
      // always comes from its verified user response.
      const auth = await requestFetch(`${config.url}/auth/v1/user`, {
        headers: {
          Authorization: authorization,
          apikey: config.publishableKey,
        },
        signal: AbortSignal.timeout(5000),
      })
      if (
        [
          400,
          401,
          403,
        ].includes(auth.status)
      )
        return json(401, 'invalid_session')
      if (!auth.ok) return json(503, 'auth_unavailable')
      const user = (await auth.json()) as {
        id?: string
        is_anonymous?: boolean
      }
      if (!user.id || user.is_anonymous !== true) return json(403, 'anonymous_session_required')

      let parameters: Record<string, unknown>
      if (journal) {
        try {
          parameters = await readJournalChunk(request, now)
        } catch (error) {
          return error instanceof RangeError ? json(413, 'too_large') : json(400, 'invalid_journal')
        }
      } else {
        parameters = {
          p_records: records,
        }
      }
      const rpc = journal ? 'sori_ingest_diagnostic_journal' : 'sori_ingest_diagnostics'
      const result = await requestFetch(`${config.url}/rest/v1/rpc/${rpc}`, {
        method: 'POST',
        headers: {
          apikey: config.serviceKey,
          ...(config.serviceKey.startsWith('sb_secret_')
            ? {}
            : {
                Authorization: `Bearer ${config.serviceKey}`,
              }),
          'Content-Type': 'application/json',
        },
        signal: AbortSignal.timeout(5000),
        body: JSON.stringify(
          {
            p_installation: user.id,
            ...parameters,
          },
          (_name, value: unknown) =>
            typeof value === 'string' ? value.toWellFormed().replaceAll('\u0000', '\uFFFD') : value,
        ),
      })
      if (!result.ok) return json(503, 'storage_unavailable')
      const outcome = await result.json()
      if (
        journal &&
        object(outcome) &&
        outcome.status === 'ok' &&
        Number.isSafeInteger(outcome.confirmedThrough) &&
        Number(outcome.confirmedThrough) > 0
      ) {
        return Response.json({
          confirmedThrough: outcome.confirmedThrough,
        })
      }
      if (!journal && outcome === 'ok')
        return new Response(null, {
          status: 204,
        })
      if (outcome === 'quota' || (object(outcome) && outcome.status === 'quota')) {
        const utcDay = 24 * 60 * 60 * 1000
        const seconds = Math.ceil((utcDay - (now % utcDay)) / 1000)
        return json(429, 'daily_upload_limit', {
          'Retry-After': String(seconds),
        })
      }
      return json(503, 'storage_unavailable')
    } catch {
      return json(503, 'service_unavailable')
    }
  }
}
