import { gzipSync, strToU8 } from 'fflate'
import { type JournalReport, WEEK_MS } from './uploadRecords'

type JournalEvent = JournalReport['events'][number]
export type JournalChunk = {
  sessionId: string
  events: JournalEvent[]
}

export type JournalCursors = Record<
  string,
  {
    through: number
    acknowledgedAt: number
  }
>

const TARGET_BYTES = 128 * 1024
const TARGET_EVENTS = 256

export function* pendingJournalChunks(
  report: JournalReport,
  cursors: JournalCursors,
  now: number,
): Generator<JournalChunk> {
  if (report.schemaVersion !== 2) return
  const sessions = new Map<string, JournalEvent[]>()
  for (const event of report.events) {
    if (event.timestampMs < now - WEEK_MS || event.timestampMs > now + 300_000) continue
    if (event.sequence <= (cursors[event.sessionId]?.through ?? 0)) continue
    const events = sessions.get(event.sessionId)
    if (events) events.push(event)
    else
      sessions.set(event.sessionId, [
        event,
      ])
  }

  for (const [sessionId, records] of sessions) {
    records.sort((first, second) => first.sequence - second.sequence)
    let events: JournalEvent[] = []
    // Reserve space for the envelope and count the actual UTF-8 bytes of each event.
    let size = 256
    for (const event of records) {
      const eventBytes = strToU8(JSON.stringify(event)).byteLength + 1
      if (events.length && (size + eventBytes > TARGET_BYTES || events.length >= TARGET_EVENTS)) {
        yield {
          sessionId,
          events,
        }
        events = []
        size = 256
      }
      events.push(event)
      size += eventBytes
    }
    if (events.length)
      yield {
        sessionId,
        events,
      }
  }
}

export function encodeJournalChunk(chunk: JournalChunk) {
  return gzipSync(
    strToU8(
      JSON.stringify({
        schemaVersion: 1,
        ...chunk,
      }),
    ),
    {
      level: 6,
      mtime: 0,
    },
  )
}
