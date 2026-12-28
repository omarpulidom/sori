import { expect, test } from 'bun:test'
import 'youtubei.js'
import Player from '../node_modules/youtubei.js/dist/src/core/Player.js'
import { startupProfiles } from '../scripts/startup-profile.mjs'
import { sanitizeDiagnosticFields } from '../src/lib/diagnostics/events'

test('player patch times an isolated synthetic program without recording its contents', async () => {
  const timings = {
    start: performance.now(),
  }
  const local = Object.assign(async () => new Response('const example = 1;'), {
    soriPlayerTimings: timings,
  })
  await Player.create(undefined, local, undefined, 'fixture')
  const fields = sanitizeDiagnosticFields(timings)
  expect(fields.analysisMs).toBeCloseTo(fields.analyzerMs + fields.extractorMs + fields.buildMs, 5)
  for (const key of [
    'discoveryMs',
    'downloadMs',
    'constructMs',
    'configMs',
    'playerMs',
  ])
    expect(fields[key]).toBeGreaterThanOrEqual(0)
  expect(Object.values(fields).every(Number.isFinite)).toBe(true)
})

test('profiles isolate launches and ignore old reports, browsing and interrupted starts', () => {
  const entry = (sessionId, event, fields) => ({
    sessionId,
    event,
    fields,
    component: event === 'session_ready' ? 'catalog' : 'app',
  })
  const rows = startupProfiles([
    entry('old', 'splash_hidden', {}),
    entry('current', 'splash_hidden', {
      startupProfile: 1,
    }),
    entry('current', 'session_ready', {
      playback: false,
      elapsedMs: 20,
    }),
    entry('current', 'session_ready', {
      playback: true,
      elapsedMs: 500,
      analysisMs: 175,
    }),
    entry('current', 'first_selection_finished', {
      outcome: 'interrupted',
      elapsedMs: 400,
    }),
    entry('next', 'splash_hidden', {
      startupProfile: 1,
    }),
  ])
  expect(rows).toHaveLength(2)
  expect(rows[0]['analysis%']).toBe(35)
  expect(rows[0].progress).toBe('interrupted')
  expect(rows[1]['analysis%']).toBeUndefined()
})
