import type { DiagnosticFields } from './events'

type Operation =
  | 'download_prepare'
  | 'download_refresh'
  | 'queue_restore'
  | 'queue_save'
  | 'queue_select'
  | 'lyrics_scan'
  | 'artwork_maintenance'
  | 'menu_open'
  | 'menu_catalog'
  | 'playlist_edit'
  | 'import_save'
  | 'import_finish'
  | 'cache_sample'
  | 'journal_sync'
  | 'library_index'
  | 'library_albums'
  | 'home_preload'
  | 'release_audience'
type Outcome = 'ok' | 'cancelled' | 'error'
type Fields = Record<string, number | boolean | undefined> & {
  count?: number
  bytes?: number
  cacheHit?: boolean
}
type Sink = (component: string, event: string, fields: DiagnosticFields) => void
type Span = {
  id: number
  reads: number
  writes: number
  rows: number
  parent?: Span
}
const full =
  (typeof __DEV__ !== 'undefined' && __DEV__) || process.env.EXPO_PUBLIC_PERFORMANCE_MODE === 'qa'
const enabled = process.env.EXPO_PUBLIC_PERFORMANCE_MODE !== 'off'

export function createPerformanceRecorder(
  now: () => number,
  random: () => number,
  captureAll: boolean,
) {
  let sink: Sink | undefined
  let serial = 0
  let current: Span | undefined
  const pending: [
    string,
    string,
    DiagnosticFields,
  ][] = []
  const totals = new Map<
    Operation,
    {
      calls: number
      totalMs: number
      maxMs: number
      hits: number
      bytes: number
      reads: number
      writes: number
      rows: number
      chars: number
    }
  >()
  function emit(component: string, event: string, fields: DiagnosticFields) {
    try {
      if (sink) sink(component, event, fields)
      else if (pending.length < 32)
        pending.push([
          component,
          event,
          fields,
        ])
    } catch {
      // Recording must never change the result of the observed operation.
    }
  }
  function connect(record: Sink) {
    sink = record
    for (const entry of pending.splice(0)) emit(...entry)
  }
  let indexHits = 0
  let albumHits = 0
  function hit(kind: 'library_index' | 'library_albums') {
    if (kind === 'library_index') indexHits++
    else albumHits++
  }
  function flush() {
    if (indexHits || albumHits)
      emit('performance', 'library_cache_hits', {
        indexHits,
        albumHits,
      })
    indexHits = albumHits = 0
    for (const [operation, counts] of totals)
      emit('performance', 'operation_totals', {
        operation,
        ...counts,
      })
    totals.clear()
  }
  function sql(key: string, result: unknown) {
    for (let span = current; span; span = span.parent) {
      if (key === 'getAllSync' || key === 'getFirstSync') {
        span.reads++
        span.rows += Array.isArray(result) ? result.length : Number(result != null)
      } else span.writes++
    }
  }
  function begin(
    operation: Operation,
    reason?:
      | 'cold'
      | 'catalog'
      | 'downloads'
      | 'playlists'
      | 'membership'
      | 'refresh'
      | 'hydrate'
      | 'delta'
      | 'external'
      | 'revision_gap'
      | 'missing_file'
      | 'init'
      | 'selection'
      | 'layout'
      | 'progress'
      | 'edit'
      | 'history',
    startup?: (fields: DiagnosticFields, at: number) => boolean,
  ) {
    const start = now()
    const span: Span = {
      id: ++serial,
      reads: 0,
      writes: 0,
      rows: 0,
    }
    const fields: Fields = {}
    let closed = false
    let maxBlockMs = 0
    let segments = 0
    let parentId = current?.id
    const sampled = captureAll || random() < 0.01
    const stream = operation === 'queue_save' || operation === 'import_save'
    const started = !startup && sampled && !stream && operation !== 'journal_sync'
    if (started)
      emit('performance', 'operation_started', {
        operation,
        opId: span.id,
        parentId,
        reason,
      })
    function run<T>(body: () => T) {
      const before = now()
      const previous = current
      span.parent = previous
      parentId ??= previous?.id
      current = span
      try {
        return body()
      } finally {
        current = previous
        span.parent = undefined
        maxBlockMs = Math.max(maxBlockMs, now() - before)
        segments++
      }
    }
    function finish(outcome: Outcome = 'ok') {
      if (closed) return
      closed = true
      const end = now()
      const durationMs = end - start
      const data = {
        ...fields,
        startMs: start,
        opId: span.id,
        parentId,
        reason,
        outcome,
        durationMs,
        maxBlockMs: segments ? maxBlockMs : undefined,
        reads: segments ? span.reads : undefined,
        writes: segments ? span.writes : undefined,
        rows: segments ? span.rows : undefined,
      }
      if (startup?.(data, end)) return
      if (
        outcome !== 'ok' ||
        reason === 'revision_gap' ||
        reason === 'external' ||
        reason === 'missing_file' ||
        durationMs >= 50 ||
        maxBlockMs >= 50 ||
        (!stream && sampled) ||
        operation === 'cache_sample' ||
        operation === 'journal_sync'
      ) {
        emit('performance', operation, data)
        return
      }
      const t = totals.get(operation) ?? {
        calls: 0,
        totalMs: 0,
        maxMs: 0,
        hits: 0,
        bytes: 0,
        reads: 0,
        writes: 0,
        rows: 0,
        chars: 0,
      }
      t.calls++
      t.totalMs += durationMs
      t.maxMs = Math.max(t.maxMs, durationMs)
      t.hits += Number(!!fields.cacheHit)
      t.bytes += fields.bytes ?? 0
      t.chars += Number(fields.chars ?? 0)
      t.reads += span.reads
      t.writes += span.writes
      t.rows += span.rows
      totals.set(operation, t)
    }
    return {
      fields,
      run,
      finish,
    }
  }
  return {
    connect,
    hit,
    begin,
    sql,
    flush,
  }
}

export const performanceRecorder = createPerformanceRecorder(
  () => performance.now(),
  Math.random,
  full,
)
export const beginWork = performanceRecorder.begin
export function connectPerformance(sink: Sink) {
  performanceRecorder.connect(enabled ? sink : () => {})
}
export function measureWork<T>(
  operation: Operation,
  body: (fields: Fields) => T,
  reason?: Parameters<typeof beginWork>[1],
  startup?: Parameters<typeof beginWork>[2],
): T {
  if (!enabled && !startup) return body({})
  const work = beginWork(operation, reason, startup)
  let ok = false
  try {
    const value = work.run(() => body(work.fields))
    ok = true
    return value
  } finally {
    work.finish(ok ? 'ok' : 'error')
  }
}

// Count payload bytes without allocating a second buffer for a large JSON draft.
export function utf8Length(value: string) {
  if (!/[\u0080-\uffff]/.test(value)) return value.length
  let bytes = 0
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i)
    if (code < 128) bytes++
    else if (code < 2048) bytes += 2
    else if (
      code >= 0xd800 &&
      code <= 0xdbff &&
      value.charCodeAt(i + 1) >= 0xdc00 &&
      value.charCodeAt(i + 1) <= 0xdfff
    ) {
      i++
      bytes += 4
    } else bytes += 3
  }
  return bytes
}
