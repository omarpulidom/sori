import type { DiagnosticFields } from './events'

// Imported before Expo Router. Keep this module independent of Expo and the stores.
const entryMs = performance.now()
type Sink = (component: string, event: string, fields: DiagnosticFields) => void
let sink: Sink | undefined
let offset = 0
let synced = false
const early: {
  event: string
  fields: DiagnosticFields
  at: number
}[] = []
const observed = new Set<string>()

export function startupMark(event: string, fields: DiagnosticFields = {}, at = performance.now()) {
  if (at - entryMs > 30000) return
  if (!sink) {
    if (early.length < 32)
      early.push({
        event,
        fields,
        at,
      })
    return
  }
  sink('startup', event, {
    ...fields,
    atMs: at + offset,
    synced,
  })
}

export function startupOnce(event: string, fields: DiagnosticFields = {}) {
  if (observed.has(event)) return
  observed.add(event)
  startupMark(event, fields)
}

export function connectStartup(record: Sink, pulse?: () => number) {
  if (sink) return
  const start = performance.now()
  let elapsed: number | undefined
  try {
    elapsed = pulse?.()
  } catch {
    /* Older clients may not expose this method. */
  }
  const end = performance.now()
  synced = elapsed !== undefined && Number.isFinite(elapsed)
  offset = synced ? (elapsed ?? 0) - (start + end) / 2 : -entryMs
  sink = record
  startupMark(
    'js_entry',
    {
      clockRoundTripMs: end - start,
    },
    entryMs,
  )
  for (const mark of early) startupMark(mark.event, mark.fields, mark.at)
  early.length = 0
  let previous = end
  const timer = setInterval(() => {
    const now = performance.now()
    const delayMs = now - previous - 100
    previous = now
    if (delayMs > 200)
      startupMark('js_late', {
        delayMs,
      })
    if (now - entryMs >= 30000) {
      clearInterval(timer)
      return
    }
    if (synced) {
      try {
        pulse?.()
      } catch {
        clearInterval(timer)
      }
    }
  }, 100)
}

export function recordRuntimeTiming() {
  const timing = (
    performance as Performance & {
      rnStartupTiming?: Record<string, number | null>
    }
  ).rnStartupTiming
  if (!timing) return
  for (const [phase, key] of [
    [
      'rn_start',
      'startTime',
    ],
    [
      'runtime_init',
      'initializeRuntimeStart',
    ],
    [
      'bundle_start',
      'executeJavaScriptBundleEntryPointStart',
    ],
    [
      'rn_end',
      'endTime',
    ],
  ] as const) {
    const value = timing[key]
    if (
      typeof value === 'number' &&
      Number.isFinite(value) &&
      value > 0 &&
      value <= performance.now() &&
      value + offset >= 0
    )
      startupMark(phase, {}, value)
  }
}

let sqliteReads = 0

// For synchronous work only. Never record SQL or parameters.
export function measureLibraryWork(
  event: 'library_index' | 'library_albums' | 'release_audience' | 'home_preload',
) {
  const start = performance.now()
  const reads = sqliteReads
  return (count?: number) =>
    startupMark(event, {
      durationMs: performance.now() - start,
      reads: sqliteReads - reads,
      count,
    })
}

// Temporarily wrap only the selected synchronous operations. Restore the original
// methods once startup sampling ends. Never log parameters, keys or return values.
export function watchStartupIO<T extends object>(
  target: T,
  source: 'sqlite' | 'mmkv',
  keys: readonly (keyof T & string)[],
) {
  if (performance.now() - entryMs > 30000) return
  const restore: (() => void)[] = []
  const totals = new Map<
    string,
    {
      calls: number
      totalMs: number
      maxMs: number
    }
  >()
  for (const key of keys) {
    const original = target[key]
    if (typeof original !== 'function') continue
    const counts = {
      calls: 0,
      totalMs: 0,
      maxMs: 0,
    }
    totals.set(key, counts)
    const measured = function (this: T, ...args: unknown[]) {
      const begin = performance.now()
      try {
        return Reflect.apply(original, this, args)
      } finally {
        const durationMs = performance.now() - begin
        if (source === 'sqlite' && (key === 'getFirstSync' || key === 'getAllSync')) sqliteReads++
        counts.calls++
        counts.totalMs += durationMs
        counts.maxMs = Math.max(counts.maxMs, durationMs)
        if (durationMs >= 40)
          startupMark('slow_io', {
            source,
            operation: key,
            durationMs,
          })
      }
    }
    Reflect.set(target, key, measured)
    restore.push(() => {
      if (target[key] === measured) Reflect.set(target, key, original)
    })
  }
  const flush = () => {
    for (const [operation, counts] of totals) {
      if (counts.calls > 0)
        startupMark('io_totals', {
          source,
          operation,
          ...counts,
        })
      counts.calls = counts.totalMs = counts.maxMs = 0
    }
  }
  const timer = setInterval(flush, 2000)
  setTimeout(
    () => {
      clearInterval(timer)
      for (const reset of restore) reset()
      flush()
    },
    Math.max(0, 29000 - (performance.now() - entryMs)),
  )
}
