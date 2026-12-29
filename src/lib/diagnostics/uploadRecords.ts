import type { DiagnosticEvent } from './events'

type Event = Omit<DiagnosticEvent, 'fields'> & {
  fields: Record<string, unknown>
  droppedBefore?: number
}

type Incident = {
  sessionId: string
  component: string
  kind: string
  attempts: number
  firstTimestampMs: number
  lastTimestampMs: number
  firstSequence: number
  lastSequence: number
  windowStartMs: number
  windowEndMs: number
  queueDisagreement?: boolean
}

export type JournalReport = {
  schemaVersion: number
  events: Event[]
  incidents: Incident[]
}

export type UploadRecord = {
  session_id: string
  kind: 'session' | 'incident'
  record_id: string
  revision: number
  occurred_at: string
  app_version: string | null
  build_version: string | null
  platform: 'ios' | 'android' | null
  payload: Record<string, unknown>
}

type Receipt = {
  revision: number
  acknowledgedAt: number
}

export type Receipts = Record<string, Receipt>

const MAX_BATCH_CHARS = 80_000
const MAX_CONTEXT_CHARS = 64_000
export const WEEK_MS = 7 * 24 * 60 * 60 * 1000

export function receiptKey(record: UploadRecord) {
  return `${record.session_id}/${record.kind}/${record.record_id}`
}

function metadataText(value: unknown) {
  return typeof value === 'number' || typeof value === 'string'
    ? String(value).slice(0, 64) || null
    : null
}

function incidentContext(events: Event[], incident: Incident) {
  const window = []
  const earlierContext = new Set<Event>()
  const interruptions = new Map<
    string,
    {
      began: Event
      system?: Event
    }
  >()
  let systemInterruption: Event | undefined

  for (const event of events) {
    if (event.timestampMs > incident.windowEndMs) break
    const inWindow = event.timestampMs >= incident.windowStartMs
    if (inWindow) window.push(event)

    if (event.component === 'audio_native' && event.event === 'audio_interruption') {
      // AVAudioSession.InterruptionType.began has a raw value of 1.
      systemInterruption = event.fields.type === 1 ? event : undefined
    }
    if (event.component !== 'queue_native' || typeof event.fields.playerId !== 'string') continue

    const playerId = event.fields.playerId
    if (event.event === 'interruption_began') {
      interruptions.set(playerId, {
        began: event,
        system: systemInterruption,
      })
    } else if (event.event === 'interruption_ended') {
      interruptions.delete(playerId)
    } else if (
      inWindow &&
      (event.fields.interrupted === true || event.fields.result === 'interrupted')
    ) {
      const interruption = interruptions.get(playerId)
      if (!interruption) continue
      for (const origin of [
        interruption.system,
        interruption.began,
      ]) {
        if (origin && origin.timestampMs < incident.windowStartMs) earlierContext.add(origin)
      }
    }
  }

  return [
    ...earlierContext,
  ]
    .sort(compareEventTime)
    .concat(window)
}

function compareEventTime(first: Event, second: Event) {
  return first.timestampMs - second.timestampMs || first.sequence - second.sequence
}

export function* pendingUploadBatches(
  report: JournalReport,
  receipts: Receipts,
  now: number,
  kind?: UploadRecord['kind'],
  summaries?: Iterable<UploadRecord>,
): Generator<UploadRecord[]> {
  if (report.schemaVersion !== 2) return

  const sessions = new Map<string, Event[]>()
  if (kind !== 'session' || !summaries)
    for (const event of report.events) {
      if (event.timestampMs < now - WEEK_MS || event.timestampMs > now) continue
      const events = sessions.get(event.sessionId)
      if (events) events.push(event)
      else
        sessions.set(event.sessionId, [
          event,
        ])
    }

  // The journal can receive events from several native threads. Sort by clock for
  // window lookup and use the maximum sequence for the summary revision.
  const sessionMetadata = new Map<
    string,
    {
      app_version: string | null
      build_version: string | null
      platform: UploadRecord['platform']
    }
  >()
  let batch: UploadRecord[] = []
  let chars = 0
  function* enqueue(record: UploadRecord) {
    if ((receipts[receiptKey(record)]?.revision ?? 0) >= record.revision) return
    const size = JSON.stringify(record).length + 1
    if (batch.length && (chars + size > MAX_BATCH_CHARS || batch.length >= 32)) {
      yield batch
      batch = []
      chars = 0
    }
    batch.push(record)
    chars += size
  }

  for (const [sessionId, events] of sessions) {
    events.sort(compareEventTime)
    const first = events[0]
    const last = events[events.length - 1]
    const start = events.find((event) => event.event === 'session_start')
    const device = events.find((event) => event.event === 'device_context')
    const platform =
      start?.fields.platform ??
      (device?.fields.sdkVersion != null
        ? 'android'
        : typeof device?.fields.simulator === 'boolean'
          ? 'ios'
          : undefined)
    const metadata = {
      app_version:
        metadataText(device?.fields.appVersion) ?? metadataText(start?.fields.appVersion),
      build_version:
        metadataText(device?.fields.buildVersion) ?? metadataText(start?.fields.buildVersion),
      platform: platform === 'ios' || platform === 'android' ? platform : null,
    } satisfies Pick<UploadRecord, 'app_version' | 'build_version' | 'platform'>
    sessionMetadata.set(sessionId, metadata)
    if (kind === 'incident') continue
    let revision = 0
    let warnings = 0
    let errors = 0
    let dropped = 0
    for (const event of events) {
      revision = Math.max(revision, event.sequence)
      warnings += Number(event.level === 'warn')
      errors += Number(event.level === 'error')
      dropped += event.droppedBefore ?? 0
    }
    yield* enqueue({
      ...metadata,
      session_id: sessionId,
      kind: 'session',
      record_id: 'summary',
      revision,
      occurred_at: new Date(last.timestampMs).toISOString(),
      payload: {
        sessionStartedAtMs: start?.timestampMs ?? null,
        firstRetainedEventAtMs: first.timestampMs,
        lastEventAtMs: last.timestampMs,
        lastEvent: last.event,
        retainedEventCount: events.length,
        warnings,
        errors,
        dropped,
        model: metadataText(device?.fields.model ?? start?.fields.model),
        osVersion: metadataText(device?.fields.osVersion ?? start?.fields.osVersion),
        simulator: device?.fields.simulator === true,
      },
    })
  }

  if (kind === 'session') {
    if (summaries) for (const summary of summaries) yield* enqueue(summary)
    if (batch.length) yield batch
    return
  }

  for (const incident of report.incidents) {
    // The local grouping accepts another attempt for 30 seconds. Wait for that
    // interval as well as the 15 seconds of events after the last attempt.
    if (incident.lastTimestampMs + 30_000 > now) continue
    const events = sessions.get(incident.sessionId)
    const metadata = sessionMetadata.get(incident.sessionId)
    if (!events || !metadata) continue
    const firstId = `${incident.firstSequence}-0`
    if (
      (receipts[`${incident.sessionId}/incident/${firstId}`]?.revision ?? 0) >=
      incident.lastSequence
    ) {
      continue
    }

    const parts: Event[][] = [
      [],
    ]
    let contextChars = 0
    for (const event of incidentContext(events, incident)) {
      const size = JSON.stringify(event).length + 1
      if (contextChars + size > MAX_CONTEXT_CHARS && parts[parts.length - 1].length) {
        parts.push([])
        contextChars = 0
      }
      parts[parts.length - 1].push(event)
      contextChars += size
    }

    const firstContext = parts[0][0]?.sequence ?? 0
    const lastPart = parts[parts.length - 1]
    const lastContext = lastPart[lastPart.length - 1]?.sequence ?? 0
    const contextId = `${firstContext}-${lastContext}`

    // Send part 0 last. Its receipt means every part of this incident was stored.
    for (let part = parts.length - 1; part >= 0; part -= 1) {
      yield* enqueue({
        ...metadata,
        session_id: incident.sessionId,
        kind: 'incident',
        record_id: part === 0 ? firstId : `${incident.firstSequence}-${part}-${contextId}`,
        revision: incident.lastSequence,
        occurred_at: new Date(incident.lastTimestampMs).toISOString(),
        payload: {
          incident,
          part,
          partCount: parts.length,
          contextId,
          events: parts[part],
        },
      })
    }
  }
  if (batch.length) yield batch
}
