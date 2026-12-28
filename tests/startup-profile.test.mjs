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

test('process clock, thread stalls and WebKit milestones stay on the same launch', () => {
  const mark = (event, atMs, extra = {}) => ({
    sessionId: 'a',
    component: 'startup',
    event,
    fields: {
      atMs,
      ...extra,
    },
  })
  const events = [
    mark('splash_removed', 3800),
    mark('registered', 100, {
      processKnown: true,
    }),
    mark('js_entry', 800, {
      synced: true,
    }),
    mark('layout_evaluated', 1200),
    mark('hide_requested', 3760),
    mark('web_policy_begin', 1320),
    mark('web_policy_js', 1520),
    mark('web_policy_end', 1530),
    mark('web_js_start', 1550),
    mark('web_start', 1600, {
      createMs: 30,
    }),
    mark('web_response', 1800),
    mark('web_finish', 3900),
    mark('web_js_finish', 4000),
    mark('web_document', 4100, {
      domAtMs: 200,
    }),
    mark('stall', 2000, {
      jsDelayMs: 650,
      mainDelayMs: 5,
      monitorDelayMs: 1,
    }),
    mark('sample', 5000, {
      background: true,
      mainDelayMs: 9999,
    }),
    {
      sessionId: 'a',
      component: 'app',
      event: 'splash_hidden',
      fields: {
        startupProfile: 3,
      },
    },
  ]
  const [row] = startupProfiles(events)
  expect(row.imports).toBe(400)
  expect(row.hide).toBe(40)
  expect(row.delivery).toBe(100)
  expect(row.policy).toBe(210)
  expect(row.policyToJS).toBe(200)
  expect(row.wkResponse).toBe(200)
  expect(row.mainMax).toBe(5)
  expect(row.jsMax).toBe(650)
  expect(row.dom).toBe(200)
  expect(row.timeline[0].event).toBe('registered')
  expect(
    startupProfiles([
      ...events,
      mark('web_start', 5300),
    ])[0].delivery,
  ).toBeUndefined()
  expect(
    startupProfiles([
      mark('js_entry', 50, {
        synced: false,
      }),
      mark('splash_removed', 500),
    ])[0].entry,
  ).toBeUndefined()
})

test('web timing ignores private values, malformed timestamps and credential messages', async () => {
  const { webTimingFields } = await import('../src/lib/diagnostics/webTiming')
  expect(
    webTimingFields({
      requestId: 1,
      token: [
        1,
      ],
    }),
  ).toBeUndefined()
  const fields = webTimingFields({
    type: 'soriNavigationTiming',
    request: 30,
    response: 125,
    received: 150,
    dom: 220,
    complete: 210,
    load: Infinity,
    url: 'https://invalid.example',
    title: 'private',
  })
  expect(fields.ttfbMs).toBe(95)
  expect(fields.bodyMs).toBe(25)
  expect(fields.resourcesMs).toBeUndefined()
  expect(fields.loadAtMs).toBeUndefined()
  expect(JSON.stringify(fields)).not.toContain('private')
  expect(JSON.stringify(fields)).not.toContain('http')
})
