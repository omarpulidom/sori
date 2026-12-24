import { AppState, Platform } from 'react-native'
import { storageMMKV } from '@/lib/mmkv/stores'
import {
  diagnosticsAvailable,
  diagnosticsCanUpload,
  readDiagnosticJournal,
  subscribeToDiagnosticsCapture,
} from './index'
import { encodeJournalChunk, type JournalCursors, pendingJournalChunks } from './journalChunks'
import { pendingUploadBatches, type Receipts, receiptKey, WEEK_MS } from './uploadRecords'

const url = process.env.EXPO_PUBLIC_SUPABASE_URL?.trim().replace(/\/$/, '')
const key = process.env.EXPO_PUBLIC_SUPABASE_KEY?.trim()
const configured = Boolean(url?.startsWith('https://') && key?.startsWith('sb_publishable_'))
const sessionKey = `diagnostics-upload-session:${url}`
const intervalMs = 2 * 60 * 1000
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

async function post(path: string, body: unknown, signal: AbortSignal, accessToken?: string) {
  const request = new AbortController()
  const abort = () => request.abort()
  signal.addEventListener('abort', abort, {
    once: true,
  })
  if (signal.aborted) abort()
  const timeout = setTimeout(abort, 12_000)
  const gzip = body instanceof Uint8Array ? body : undefined
  try {
    const response = await fetch(`${url}${path}`, {
      method: 'POST',
      signal: request.signal,
      headers: {
        apikey: key ?? '',
        'Content-Type': gzip ? 'application/gzip' : 'application/json',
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
    if (gzip || path.startsWith('/auth/')) return await response.json()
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

async function upload(signal: AbortSignal) {
  const journal = await readDiagnosticJournal()
  if (!journal?.events.length || signal.aborted) return
  const snapshot = journal
  let session = await getSession(signal)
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

  async function send(body: unknown) {
    const path = '/functions/v1/diagnostics-ingest'
    try {
      return await post(path, body, signal, session.accessToken)
    } catch (error) {
      if (!(error instanceof UploadError) || error.status !== 401) throw error
      const refreshed = await getSession(signal, true)
      if (refreshed.id !== session.id) throw new UploadError(401)
      session = refreshed
      return await post(path, body, signal, session.accessToken)
    }
  }

  async function uploadRecords(kind: 'session' | 'incident') {
    for (const batch of pendingUploadBatches(snapshot, receipts, now, kind)) {
      if (!canSend()) return
      await send({
        records: batch,
      })
      for (const record of batch) {
        receipts[receiptKey(record)] = {
          revision: record.revision,
          acknowledgedAt: now,
        }
      }
      storageMMKV.set(receiptsKey, JSON.stringify(receipts))
    }
  }

  // Advertise the journal head so the server can show incomplete sessions. Prioritize the
  // canonical journal over the incident excerpts, which may repeat the same events.
  await uploadRecords('session')
  for (const { sessionId, events } of pendingJournalChunks(snapshot, cursors, now)) {
    let pending = events.filter((event) => event.sequence > (cursors[sessionId]?.through ?? 0))
    while (pending.length) {
      if (!canSend()) return
      const result = await send(
        encodeJournalChunk({
          sessionId,
          events: pending,
        }),
      )
      const through = result?.confirmedThrough
      if (!Number.isSafeInteger(through) || through < pending[0].sequence) {
        throw new Error('Invalid diagnostics journal receipt')
      }
      cursors[sessionId] = {
        through,
        acknowledgedAt: now,
      }
      storageMMKV.set(cursorsKey, JSON.stringify(cursors))
      // If an acknowledged block grew before being retried, send just its unconfirmed tail.
      pending = pending.filter((event) => event.sequence > through)
    }
  }
  await uploadRecords('incident')
}

export function startDiagnosticsSync() {
  if (!diagnosticsSyncConfigured()) return

  let timer: ReturnType<typeof setTimeout> | undefined
  let running: AbortController | undefined
  let stopped = false
  let delay = intervalMs
  let retryAt = 0
  function schedule(wait: number) {
    clearTimeout(timer)
    if (!stopped && !running && diagnosticsCanUpload() && AppState.currentState === 'active') {
      timer = setTimeout(run, Math.max(wait, retryAt - Date.now()))
    }
  }
  function run() {
    if (stopped || running || !diagnosticsCanUpload() || AppState.currentState !== 'active') return
    const controller = new AbortController()
    running = controller
    void upload(controller.signal)
      .then(() => {
        retryAt = 0
        delay = intervalMs
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) return
        delay = Math.min(delay * 2, maxRetryMs)
        retryAt = error instanceof UploadError ? error.retryAt : 0
      })
      .finally(() => {
        running = undefined
        schedule(delay)
      })
  }
  const reconcile = () => {
    if (!diagnosticsCanUpload() || AppState.currentState !== 'active') running?.abort()
    schedule(10_000)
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
