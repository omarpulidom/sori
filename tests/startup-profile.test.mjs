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

test('WebView reports only clipped, non-overlapping resource time and bounded public fields', async () => {
  const { runInNewContext } = await import('node:vm')
  const { webTimingScript, webTimingFields } = await import('../src/lib/diagnostics/webTiming')
  const messages = []
  const navigation = {
    domContentLoadedEventEnd: 100,
    domComplete: 300,
    loadEventEnd: 320,
  }
  const resources = [
    {
      initiatorType: 'script',
      startTime: 25,
      responseEnd: 150,
      transferSize: 15,
      name: 'private',
    },
    {
      initiatorType: 'img',
      startTime: 125,
      responseEnd: 170,
      transferSize: 0,
    },
    {
      initiatorType: 'link',
      startTime: 200,
      responseEnd: 250,
      transferSize: 22,
      name: 'private.woff2',
    },
    {
      initiatorType: 'fetch',
      startTime: 345,
      responseEnd: 380,
    },
  ]
  const window = {
    ReactNativeWebView: {
      postMessage: (message) => messages.push(JSON.parse(message)),
    },
  }
  window.top = window
  const context = {
    window,
    location: {
      origin: 'https://www.youtube.com',
    },
    document: {
      readyState: 'complete',
    },
    performance: {
      now: () => 2,
      getEntriesByType: (type) =>
        type === 'navigation'
          ? [
              navigation,
            ]
          : resources,
    },
    setTimeout: (fn) => fn(),
  }
  runInNewContext(webTimingScript, context)
  runInNewContext(webTimingScript, context)
  expect(messages).toHaveLength(1)
  expect(JSON.stringify(messages)).not.toContain('private')
  const [message] = messages
  message.details.url = 'private'
  message.details.cssCount = -1
  const fields = webTimingFields(message)
  expect(fields).toMatchObject({
    postDomCount: 3,
    postDomBusyMs: 120,
    tailMs: 50,
    jsAssetMaxMs: 50,
    fontCount: 1,
    transferBytes: 37,
    sizedCount: 2,
    longTasksSupported: false,
  })
  const exported = sanitizeDiagnosticFields(fields)
  expect(exported).toMatchObject({
    jsAssetCount: 1,
    jsAssetMaxMs: 50,
    jsAssetBytes: 15,
  })
  expect(fields.longTaskMs).toBeUndefined()
  expect(fields.cssCount).toBeUndefined()
  expect(JSON.stringify(fields)).not.toContain('private')
})

test('first playback separates splash, queued work, page readiness and minting across navigations', async () => {
  const { startupSummary } = await import('../scripts/startup-profile.mjs')
  const mark = (event, atMs, fields = {}) => ({
    event,
    atMs,
    ...fields,
  })
  const job = {
    jobId: 2,
    generation: 0,
    navigation: 2,
  }
  const timeline = [
    mark('js_entry', 1, {
      synced: true,
    }),
    mark('web_js_finish', 50, {
      generation: 0,
      navigation: 1,
    }),
    mark('splash_removed', 100),
    mark('selection_begin', 185),
    mark('web_job_queued', 190, {
      jobId: 1,
      purpose: 'prefetch',
    }),
    mark('web_job_queued', 200, {
      jobId: 2,
      purpose: 'playback',
    }),
    mark('web_job_active', 240, job),
    mark('web_dom_ready', 280, job),
    mark('web_js_finish', 450, job),
    mark('web_job_dispatched', 455, job),
    mark('web_job_phases', 558, {
      ...job,
      challengeMs: 48,
    }),
    mark('web_job_completed', 560, job),
    mark('selection_finished', 800),
  ]
  expect(startupSummary(timeline)).toMatchObject({
    tapAfterSplash: 85,
    tapToWebPo: 15,
    queueWait: 40,
    pageWait: 210,
    dispatchWait: 215,
    playbackWait: 255,
    playbackJob: 105,
    challenge: 48,
    domToLoad: 170,
  })
  expect(
    startupSummary(timeline.filter((item) => item.purpose !== 'playback')).playbackWait,
  ).toBeUndefined()
  expect(startupSummary(timeline.filter((item) => item.atMs !== 450)).pageWait).toBeUndefined()
})

test('WebView observes DOM before load and clips long tasks to document completion', async () => {
  const { runInNewContext } = await import('node:vm')
  const { webTimingScript, webTimingFields } = await import('../src/lib/diagnostics/webTiming')
  const messages = []
  const listeners = {}
  const observers = []
  class Observer {
    static supportedEntryTypes = [
      'longtask',
      'resource',
    ]
    observe({ type }) {
      this.type = type
      observers.push(this)
    }
    takeRecords() {
      return this.type === 'longtask'
        ? [
            {
              startTime: 45,
              duration: 90,
            },
            {
              startTime: 190,
              duration: 90,
            },
          ]
        : [
            {
              startTime: 110,
              responseEnd: 205,
              initiatorType: 'script',
            },
          ]
    }
    disconnect() {
      this.closed = true
    }
  }
  const window = {
    ReactNativeWebView: {
      postMessage: (m) => messages.push(JSON.parse(m)),
    },
    addEventListener: (event, fn) => {
      listeners[event] = fn
    },
  }
  window.top = window
  runInNewContext(webTimingScript, {
    window,
    PerformanceObserver: Observer,
    location: {
      origin: 'https://www.youtube.com',
    },
    document: {
      readyState: 'loading',
      addEventListener: window.addEventListener,
    },
    performance: {
      now: () => 2,
      getEntriesByType: () => [
        {
          domContentLoadedEventEnd: 100,
          domComplete: 200,
          loadEventEnd: 220,
        },
      ],
    },
    setTimeout: (fn) => fn(),
  })
  listeners.DOMContentLoaded()
  expect(messages[0].type).toBe('soriDomReady')
  listeners.load()
  expect(webTimingFields(messages[1])).toMatchObject({
    longTasksSupported: true,
    longTaskCount: 2,
    longTaskMs: 45,
    postDomBusyMs: 90,
    tailMs: 0,
  })
  expect(observers.every((observer) => observer.closed)).toBe(true)
})

test('startup reports separate library builds and preserve zero reads', () => {
  const rows = startupProfiles(
    [
      'library_index',
      'library_albums',
      'home_preload',
      'release_audience',
      'library_index',
    ].map((event, i) => ({
      event,
      component: 'startup',
      sessionId: 'sample',
      fields: {
        atMs: i,
        durationMs: i + 1,
        reads: [
          2,
          1,
          5,
          0,
          2,
        ][i],
      },
    })),
  )
  expect(rows[0]).toMatchObject({
    indexBuilds: 2,
    indexReads: 2,
    albumReads: 1,
    preloadReads: 5,
    audienceReads: 0,
    audienceMs: 4,
  })
})
