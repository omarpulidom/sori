import { AppState, Platform } from 'react-native'
import { storageMMKV } from '@/lib/mmkv/stores'
import {
  diagnostic,
  diagnosticFailure,
  diagnosticsAvailable,
  diagnosticsCanUpload,
  journalFiles,
  readDiagnosticJournal,
  subscribeToDiagnosticsCapture,
} from './index'
import { encodeJournalChunk, type JournalCursors, pendingJournalChunks } from './journalChunks'
import { isSyncEvent, type JournalIndex, readJournalPages } from './journalPages'
import { beginWork } from './performance'
import {
  DIAGNOSTIC_RECORDS_GZIP,
  encodeDiagnosticRecords,
  pendingUploadBatches,
  type Receipts,
  receiptKey,
  WEEK_MS,
} from './uploadRecords'

const url = process.env.EXPO_PUBLIC_SUPABASE_URL?.trim().replace(/\/$/, '')
const key = process.env.EXPO_PUBLIC_SUPABASE_KEY?.trim()
const configured = Boolean(url?.startsWith('https://') && key?.startsWith('sb_publishable_'))
const sessionKey = `diagnostics-upload-session:${url}`
const intervalMs = 2 * 60 * 1000
const firstRetryMs = 5_000
const maxRetryMs = 30 * 60 * 1000

type Session = {
  id: string
  accessToken: string
  refreshToken: string
  expiresAt: number
}

function readStored<T>(name: string): T | undefined {
  const value = storageMMKV.getString(name)
  if (!value) return
  try {
    return JSON.parse(value) as T
  } catch {
    storageMMKV.remove(name)
  }
}

export function diagnosticsSyncConfigured() {
  return configured && diagnosticsAvailable && (Platform.OS === 'ios' || Platform.OS === 'android')
}

export function getDiagnosticsInstallationId() {
  return diagnosticsSyncConfigured() ? readStored<Session>(sessionKey)?.id : undefined
}

class UploadError extends Error {
  constructor(
    public status: number,
    public retryAt = 0,
  ) {
    super(`Diagnostic upload HTTP ${status}`)
  }
}

async function post(
  path: string,
  body: unknown,
  signal: AbortSignal,
  accessToken?: string,
  contentType?: string,
) {
  const request = new AbortController()
  const abort = () => request.abort()
  signal.addEventListener('abort', abort, {
    once: true,
  })
  if (signal.aborted) abort()
  let timedOut = false
  const timeout = setTimeout(() => {
    timedOut = true
    abort()
  }, 12_000)
  const gzip = body instanceof Uint8Array ? body : undefined
  try {
    const response = await fetch(`${url}${path}`, {
      method: 'POST',
      signal: request.signal,
      headers: {
        apikey: key ?? '',
        'Content-Type': contentType ?? (gzip ? 'application/gzip' : 'application/json'),
        ...(accessToken
          ? {
              Authorization: `Bearer ${accessToken}`,
            }
          : {}),
      },
      body: gzip ? gzip.slice().buffer : JSON.stringify(body),
    })
    if (!response.ok) {
      const seconds = Number(response.headers.get('Retry-After'))
      const retryAt = Number.isFinite(seconds) && seconds > 0 ? Date.now() + seconds * 1000 : 0
      throw new UploadError(response.status, retryAt)
    }
    if (response.status !== 204 && (gzip || path.startsWith('/auth/'))) return await response.json()
  } catch (error) {
    if (timedOut && !signal.aborted) throw new Error('Tiempo de espera del envío de diagnósticos')
    throw error
  } finally {
    clearTimeout(timeout)
    signal.removeEventListener('abort', abort)
  }
}

async function getSession(signal: AbortSignal, forceRefresh = false): Promise<Session> {
  const stored = readStored<Session>(sessionKey)
  if (stored && !forceRefresh && stored.expiresAt > Date.now() + 60_000) return stored
  let response: Awaited<ReturnType<typeof post>>
  if (stored) {
    try {
      response = await post(
        '/auth/v1/token?grant_type=refresh_token',
        {
          refresh_token: stored.refreshToken,
        },
        signal,
      )
    } catch (error) {
      if (
        !(error instanceof UploadError) ||
        ![
          400,
          401,
          403,
        ].includes(error.status)
      )
        throw error
      storageMMKV.remove(sessionKey)
      storageMMKV.remove(`${sessionKey}:receipts:${stored.id}`)
      storageMMKV.remove(`${sessionKey}:journal:${stored.id}`)
      storageMMKV.remove(`${sessionKey}:index:${stored.id}`)
    }
  }
  response ??= await post(
    '/auth/v1/signup',
    {
      data: {},
    },
    signal,
  )
  if (
    typeof response?.access_token !== 'string' ||
    typeof response.refresh_token !== 'string' ||
    typeof response.expires_in !== 'number' ||
    typeof response.user?.id !== 'string' ||
    response.user.is_anonymous !== true
  ) {
    throw new Error('Invalid diagnostics session')
  }
  const session = {
    id: response.user.id,
    accessToken: response.access_token,
    refreshToken: response.refresh_token,
    expiresAt: Date.now() + response.expires_in * 1000,
  }
  storageMMKV.set(sessionKey, JSON.stringify(session))
  return session
}

type SyncProgress = {
  timings: {
    exportMs: number
    parseMs: number
    compressionMs: number
    uploadMs: number
    bytes: number
    maxCompressionMs: number
  }
  stage: string
  pending: boolean
  summaries: number
  batches: number
  events: number
  incidents: number
  oldestPendingMs?: number
  confirmedThrough?: number
}

async function upload(signal: AbortSignal, progress: SyncProgress) {
  const stored = readStored<Session>(sessionKey)
  const snapshotAt = Date.now()
  const previousCursors = stored
    ? (readStored<JournalCursors>(`${sessionKey}:journal:${stored.id}`) ?? {})
    : {}
  for (const [id, cursor] of Object.entries(previousCursors))
    if (cursor.acknowledgedAt < snapshotAt - WEEK_MS) delete previousCursors[id]
  const previous = stored ? readStored<JournalIndex>(`${sessionKey}:index:${stored.id}`) : undefined
  progress.stage = 'list'
  const files = await journalFiles()
  progress.stage = 'pages'
  const pages = await readJournalPages(
    files,
    previous,
    previousCursors,
    snapshotAt,
    signal,
    (stage) => {
      progress.stage = stage
    },
  )
  if (!pages || signal.aborted) return
  progress.stage = 'snapshot_ready'
  Object.assign(progress.timings, pages.metrics)
  const snapshot = pages.report
  if (!pages.incidentsDue && !snapshot.events.some((e) => !isSyncEvent(e))) {
    if (stored && !snapshot.events.length && pages.metrics.bytes && diagnosticsCanUpload()) {
      storageMMKV.set(`${sessionKey}:index:${stored.id}`, JSON.stringify(pages.index))
    }
    return
  }
  progress.pending = pages.incidentsDue
  for (const event of snapshot.events) {
    if (
      isSyncEvent(event) ||
      event.sequence <= (previousCursors?.[event.sessionId]?.through ?? 0) ||
      event.timestampMs < snapshotAt - WEEK_MS
    )
      continue
    progress.pending = true
    progress.oldestPendingMs = Math.max(
      progress.oldestPendingMs ?? 0,
      snapshotAt - event.timestampMs,
    )
  }
  // A previous run's own diagnostics should not continuously trigger new uploads.
  progress.stage = 'authenticate'
  let session = await getSession(signal)
  if (stored && stored.id !== session.id) throw new UploadError(401)
  const now = Date.now()

  // A replacement auth identity must get its own receipts. If the old identity
  // disappears during a run, the next run rebuilds the batch for the new one.
  const receiptsKey = `${sessionKey}:receipts:${session.id}`
  const receipts: Receipts = readStored<Receipts>(receiptsKey) ?? {}
  for (const [id, receipt] of Object.entries(receipts)) {
    if (receipt.acknowledgedAt < now - WEEK_MS) delete receipts[id]
  }

  const cursorsKey = `${sessionKey}:journal:${session.id}`
  const cursors = readStored<JournalCursors>(cursorsKey) ?? {}
  for (const [id, cursor] of Object.entries(cursors)) {
    if (cursor.acknowledgedAt < now - WEEK_MS) delete cursors[id]
  }

  const canSend = () =>
    !signal.aborted && diagnosticsCanUpload() && AppState.currentState === 'active'

  async function send(body: Uint8Array, contentType?: string) {
    const start = performance.now()
    try {
      return await sendWithRefresh(body, contentType)
    } finally {
      progress.timings.uploadMs += performance.now() - start
    }
  }

  async function sendWithRefresh(body: Uint8Array, contentType?: string) {
    const path = '/functions/v1/diagnostics-ingest'
    try {
      return await post(path, body, signal, session.accessToken, contentType)
    } catch (error) {
      if (!(error instanceof UploadError) || error.status !== 401) throw error
      const refreshed = await getSession(signal, true)
      if (refreshed.id !== session.id) throw new UploadError(401)
      session = refreshed
      return await post(path, body, signal, session.accessToken, contentType)
    }
  }

  async function uploadRecords(kind: 'session' | 'incident') {
    if (kind === 'incident' && !pages?.incidentsDue) return
    const source = kind === 'incident' ? await readDiagnosticJournal(progress.timings) : snapshot
    if (!source || !pages) return
    for (const batch of pendingUploadBatches(
      source,
      receipts,
      now,
      kind,
      pages.summaries.values(),
    )) {
      if (!canSend()) return
      const start = performance.now()
      const compressed = encodeDiagnosticRecords(batch)
      const elapsed = performance.now() - start
      progress.timings.compressionMs += elapsed
      progress.timings.maxCompressionMs = Math.max(progress.timings.maxCompressionMs, elapsed)
      await send(compressed, DIAGNOSTIC_RECORDS_GZIP)
      if (kind === 'session') progress.summaries += batch.length
      else progress.incidents += batch.length
      for (const record of batch) {
        receipts[receiptKey(record)] = {
          revision: record.revision,
          acknowledgedAt: now,
        }
      }
      storageMMKV.set(receiptsKey, JSON.stringify(receipts))
    }
  }

  // Advertise the journal head, then publish events before sending references to them.
  if (progress.pending)
    diagnostic('diagnostics_sync', 'upload_started', {
      oldestPendingMs: progress.oldestPendingMs,
    })
  progress.stage = 'summaries'
  if (progress.pending) await uploadRecords('session')
  progress.stage = 'journal'
  for (const { sessionId, events } of pendingJournalChunks(snapshot, cursors, now)) {
    if (!progress.pending) break
    let pending = events.filter((event) => event.sequence > (cursors[sessionId]?.through ?? 0))
    while (pending.length) {
      if (!canSend()) return
      const start = performance.now()
      const compressed = encodeJournalChunk({
        sessionId,
        events: pending,
      })
      const elapsed = performance.now() - start
      progress.timings.compressionMs += elapsed
      progress.timings.maxCompressionMs = Math.max(progress.timings.maxCompressionMs, elapsed)
      const result = await send(compressed)
      const through = result?.confirmedThrough
      if (!Number.isSafeInteger(through) || through < pending[0].sequence) {
        throw new Error('Invalid diagnostics journal receipt')
      }
      cursors[sessionId] = {
        through,
        acknowledgedAt: now,
      }
      storageMMKV.set(cursorsKey, JSON.stringify(cursors))
      progress.batches++
      progress.events += pending.filter((event) => event.sequence <= through).length
      progress.confirmedThrough = through
      // If an acknowledged block grew before being retried, send just its unconfirmed tail.
      pending = pending.filter((event) => event.sequence > through)
    }
  }
  progress.stage = 'incidents'
  if (canSend()) await uploadRecords('incident')
  // A failed request, lost receipt or foreground cancellation must not advance the file offsets.
  if (
    canSend() &&
    snapshot.events.every((e) => e.sequence <= (cursors[e.sessionId]?.through ?? 0))
  ) {
    storageMMKV.set(`${sessionKey}:index:${session.id}`, JSON.stringify(pages.index))
  }
}

export function startDiagnosticsSync() {
  if (!diagnosticsSyncConfigured()) return

  let timer: ReturnType<typeof setTimeout> | undefined
  let running: AbortController | undefined
  let stopped = false
  let failureDelay = 0
  let retryAt = 0
  let foregroundPending = false
  function schedule(wait: number) {
    clearTimeout(timer)
    if (!stopped && !running && diagnosticsCanUpload() && AppState.currentState === 'active') {
      timer = setTimeout(run, Math.max(wait, retryAt - Date.now()))
    }
  }
  function run() {
    if (stopped || running || !diagnosticsCanUpload() || AppState.currentState !== 'active') return
    const controller = new AbortController()
    const startedAt = performance.now()
    const progress: SyncProgress = {
      timings: {
        exportMs: 0,
        parseMs: 0,
        compressionMs: 0,
        uploadMs: 0,
        bytes: 0,
        maxCompressionMs: 0,
      },
      stage: 'snapshot',
      pending: false,
      summaries: 0,
      batches: 0,
      events: 0,
      incidents: 0,
    }
    running = controller
    foregroundPending = false
    const metrics = () => ({
      stage: progress.stage,
      summaryCount: progress.summaries,
      batchCount: progress.batches,
      eventCount: progress.events,
      incidentCount: progress.incidents,
      oldestPendingMs: progress.oldestPendingMs,
      lastConfirmedThrough: progress.confirmedThrough,
      elapsedMs: performance.now() - startedAt,
    })
    const work = beginWork('journal_sync')
    let failed = false
    void upload(controller.signal, progress)
      .then(() => {
        if (controller.signal.aborted) return
        retryAt = 0
        failureDelay = 0
        if (progress.pending) diagnostic('diagnostics_sync', 'upload_finished', metrics())
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) return
        failed = true
        failureDelay = Math.min(Math.max(firstRetryMs, failureDelay * 2), maxRetryMs)
        retryAt = Math.max(
          Date.now() + failureDelay,
          error instanceof UploadError ? error.retryAt : 0,
        )
        diagnosticFailure(
          'diagnostics_sync',
          'upload_retry_scheduled',
          error,
          {
            ...metrics(),
            status: error instanceof UploadError ? error.status : undefined,
            retryDelayMs: Math.max(0, retryAt - Date.now()),
          },
          'info',
        )
      })
      .finally(() => {
        if (controller.signal.aborted && progress.pending)
          diagnostic('diagnostics_sync', 'upload_paused', metrics())
        if (progress.pending || failed || progress.timings.exportMs) {
          Object.assign(work.fields, progress.timings, {
            count: progress.events,
            through: progress.confirmedThrough,
            oldestPendingMs: progress.oldestPendingMs,
          })
          work.finish(controller.signal.aborted ? 'cancelled' : failed ? 'error' : 'ok')
        }
        running = undefined
        schedule(foregroundPending || failureDelay ? 0 : intervalMs)
      })
  }
  const reconcile = () => {
    const active = diagnosticsCanUpload() && AppState.currentState === 'active'
    foregroundPending = active
    if (!active) running?.abort()
    schedule(0)
  }
  const appState = AppState.addEventListener('change', reconcile)
  const unsubscribe = subscribeToDiagnosticsCapture(reconcile)
  reconcile()
  return () => {
    stopped = true
    clearTimeout(timer)
    running?.abort()
    appState.remove()
    unsubscribe()
  }
}
