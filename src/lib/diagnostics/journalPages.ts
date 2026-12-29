import { strFromU8 } from 'fflate'
import type { JournalCursors } from './journalChunks'
import {
  type JournalReport,
  pendingUploadBatches,
  type UploadRecord,
  WEEK_MS,
} from './uploadRecords'

type Event = JournalReport['events'][number]
export type JournalFile = {
  name: string
  size: number
  read: (offset: number, length: number) => Promise<Uint8Array>
}
type FileIndex = {
  offset: number
  summaries: UploadRecord[]
}
export type JournalIndex = {
  files: Record<string, FileIndex>
  incidentDue?: number[]
}

export function isSyncEvent(event: Event) {
  return (
    event.component === 'diagnostics_sync' ||
    (event.component === 'performance' && event.event === 'journal_sync')
  )
}

// Only the native report groups incidents. Request it once the grouping window closes,
// including when the journal cursor was acknowledged in a previous foreground cycle.
function mayStartIncident(e: Event) {
  return (
    e.level === 'warn' ||
    e.level === 'error' ||
    e.event === 'problem_marked' ||
    e.event === 'next_disagreement' ||
    (e.event === 'transition_outcome' && e.fields.transitionReportedProblem === true) ||
    (e.event === 'command' &&
      [
        'interrupted',
        'current_missing',
        'no_destination',
      ].includes(String(e.fields.result)))
  )
}

function merge(summaries: Map<string, UploadRecord>, next: UploadRecord) {
  const id = next.session_id
  const old = summaries.get(id)
  if (!old) {
    summaries.set(id, next)
    return
  }
  const a = old.payload,
    b = next.payload
  const latest = old.occurred_at > next.occurred_at ? old : next
  summaries.set(id, {
    ...latest,
    revision: Math.max(old.revision, next.revision),
    app_version: old.app_version ?? next.app_version,
    build_version: old.build_version ?? next.build_version,
    platform: old.platform ?? next.platform,
    payload: {
      ...latest.payload,
      sessionStartedAtMs: a.sessionStartedAtMs ?? b.sessionStartedAtMs,
      firstRetainedEventAtMs: Math.min(
        Number(a.firstRetainedEventAtMs),
        Number(b.firstRetainedEventAtMs),
      ),
      retainedEventCount: Number(a.retainedEventCount) + Number(b.retainedEventCount),
      warnings: Number(a.warnings) + Number(b.warnings),
      errors: Number(a.errors) + Number(b.errors),
      dropped: Number(a.dropped) + Number(b.dropped),
      model: a.model ?? b.model,
      osVersion: a.osVersion ?? b.osVersion,
      simulator: a.simulator || b.simulator,
    },
  })
}

const pageBytes = 64 * 1024
export async function readJournalPages(
  files: JournalFile[],
  previous: JournalIndex | undefined,
  cursors: JournalCursors,
  now: number,
  signal: AbortSignal,
  stage?: (name: 'index' | 'read' | 'parse' | 'summarize') => void,
) {
  stage?.('index')
  if (previous && (!previous.files || !Array.isArray(previous.incidentDue))) previous = undefined
  const index: JournalIndex = {
    files: {},
  }
  const report: JournalReport = {
    schemaVersion: 2,
    events: [],
    incidents: [],
  }
  const summaries = new Map<string, UploadRecord>()
  const metrics = {
    bytes: 0,
    readMs: 0,
    parseMs: 0,
    maxPageMs: 0,
    invalid: 0,
    rotated: 0,
    gaps: 0,
  }
  const cutoff = now - WEEK_MS
  const heads = new Map<string, number>()
  let incidentsDue = false
  const dueTimes = new Set<number>()
  for (const due of previous?.incidentDue ?? []) {
    if (due <= now) incidentsDue = true
    else dueTimes.add(due)
  }
  for (const file of files) {
    const cached = previous?.files[file.name]
    // Never skip a byte range whose receipt was lost or whose retention boundary moved.
    const reusable =
      cached &&
      Number.isSafeInteger(cached.offset) &&
      cached.offset >= 0 &&
      cached.offset <= file.size &&
      Array.isArray(cached.summaries) &&
      cached.summaries.every(
        (s) =>
          s.revision <= (cursors[s.session_id]?.through ?? 0) &&
          Number(s.payload.firstRetainedEventAtMs) >= cutoff,
      )
    let offset = reusable ? cached.offset : 0
    const local = new Map<string, UploadRecord>()
    if (reusable) for (const summary of cached.summaries) local.set(summary.session_id, summary)
    while (offset < file.size) {
      if (signal.aborted) return
      stage?.('read')
      const started = performance.now()
      const bytes = await file.read(offset, Math.min(pageBytes, file.size - offset))
      if (signal.aborted) return
      stage?.('parse')
      const parse = performance.now()
      metrics.readMs += parse - started
      metrics.bytes += bytes.length
      const end = bytes.lastIndexOf(10)
      // A native append can race the directory listing. Retry the partial tail next time.
      if (end < 0) {
        if (bytes.length === pageBytes) throw new Error('Invalid journal line length')
        break
      }
      const page: Event[] = []
      for (const line of strFromU8(bytes.subarray(0, end)).split('\n')) {
        let e: Event
        try {
          e = JSON.parse(line)
        } catch {
          metrics.invalid++
          continue
        }
        if (
          !e ||
          typeof e.sessionId !== 'string' ||
          !Number.isSafeInteger(e.sequence) ||
          !Number.isFinite(e.timestampMs) ||
          !e.fields
        ) {
          metrics.invalid++
          continue
        }
        if (e.timestampMs < cutoff || e.timestampMs > now + 300000) continue
        page.push(e)
        if (mayStartIncident(e)) {
          const due = e.timestampMs + 30000
          if (due <= now) incidentsDue = true
          else dueTimes.add(due)
        }
        if (e.sequence > (cursors[e.sessionId]?.through ?? 0)) report.events.push(e)
      }
      stage?.('summarize')
      for (const batch of pendingUploadBatches(
        {
          ...report,
          events: page,
        },
        {},
        now,
        'session',
      )) {
        for (const summary of batch) merge(local, summary)
      }
      offset += end + 1
      const elapsed = performance.now() - parse
      metrics.parseMs += elapsed
      metrics.maxPageMs = Math.max(metrics.maxPageMs, elapsed)
      if (bytes.length >= pageBytes || elapsed > 4)
        await new Promise((resolve) => setTimeout(resolve, 0))
    }
    const entries = Array.from(local.values())
    index.files[file.name] = {
      offset,
      summaries: entries,
    }
    for (const summary of entries) merge(summaries, summary)
  }
  index.incidentDue = Array.from(dueTimes)
  for (const name of Object.keys(previous?.files ?? {})) if (!index.files[name]) metrics.rotated++
  report.events.sort((a, b) => a.sequence - b.sequence)
  for (const e of report.events) {
    const head = heads.get(e.sessionId) ?? cursors[e.sessionId]?.through ?? 0
    metrics.gaps += Math.max(0, e.sequence - head - 1)
    heads.set(e.sessionId, e.sequence)
  }
  return {
    index,
    report,
    summaries,
    metrics,
    incidentsDue,
  }
}
