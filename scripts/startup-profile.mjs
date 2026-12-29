import { readFileSync } from 'node:fs'

export function startupSummary(timeline) {
  const first = (name) => timeline.find((item) => item.event === name)
  const at = (name) => first(name)?.atMs
  const diff = (a, b) => (Number.isFinite(a) && Number.isFinite(b) && b >= a ? b - a : undefined)
  const samples = timeline.filter(
    (item) =>
      [
        'sample',
        'stall',
      ].includes(item.event) && !item.background,
  )
  const max = (key) =>
    samples.reduce(
      (v, item) => (Number.isFinite(item[key]) ? Math.max(v ?? 0, item[key]) : v),
      undefined,
    )
  const selection = at('selection_begin')
  const selectedEnd = at('selection_finished')
  const queued = timeline.find(
    (item) =>
      item.event === 'web_job_queued' &&
      item.purpose === 'playback' &&
      item.atMs >= selection &&
      (selectedEnd === undefined || item.atMs <= selectedEnd),
  )
  const jobMark = (name) =>
    queued &&
    timeline.find(
      (item) => item.event === name && item.jobId === queued.jobId && item.atMs >= queued.atMs,
    )
  const active = jobMark('web_job_active')
  const dispatched = jobMark('web_job_dispatched')
  const phases = jobMark('web_job_phases')
  const page = (name) =>
    dispatched &&
    timeline.findLast(
      (item) =>
        item.event === name &&
        item.generation === dispatched.generation &&
        item.navigation === dispatched.navigation &&
        item.atMs <= dispatched.atMs,
    )
  const loaded = page('web_js_finish')
  const doc = first('web_document')
  const web = first('web_start')
  const finish = first('web_finish')
  const synchronized = first('js_entry')?.synced
  const single =
    timeline.filter((item) => item.event === 'web_start').length === 1 &&
    timeline.filter((item) => item.event === 'web_js_start').length === 1
  return {
    launch: first('launch_context')?.launch,
    processKnown: first('registered')?.processKnown,
    delegate: at('delegate_init'),
    entry: synchronized ? at('js_entry') : undefined,
    imports: diff(at('js_entry'), at('layout_evaluated')),
    fonts: at('fonts_ready'),
    preloadMs: first('home_preload')?.durationMs,
    preloadReads: first('home_preload')?.reads,
    indexBuilds: timeline.filter((item) => item.event === 'library_index').length || undefined,
    indexMs: first('library_index')?.durationMs,
    indexReads: first('library_index')?.reads,
    albumMs: first('library_albums')?.durationMs,
    albumReads: first('library_albums')?.reads,
    audienceMs: first('release_audience')?.durationMs,
    audienceReads: first('release_audience')?.reads,
    appReady: at('app_ready'),
    hide: synchronized ? diff(at('hide_requested'), at('splash_removed')) : undefined,
    removed: at('splash_removed'),
    mainMax: max('mainDelayMs'),
    jsMax: max('jsDelayMs'),
    monitorMax: max('monitorDelayMs'),
    refresh: at('refresh_after_splash'),
    wkCreate: first('web_request')?.createMs ?? web?.createMs,
    wkRequest: at('web_request'),
    policy: single ? diff(at('web_policy_begin'), at('web_policy_end')) : undefined,
    policyToJS:
      single && synchronized ? diff(at('web_policy_begin'), at('web_policy_js')) : undefined,
    wkStart: web?.atMs,
    wkResponse: single ? diff(web?.atMs, at('web_response')) : undefined,
    wkFinish: finish?.atMs,
    delivery: single && synchronized ? diff(finish?.atMs, at('web_js_finish')) : undefined,
    dns: doc?.dnsMs,
    connect: doc?.connectMs,
    ttfb: doc?.ttfbMs,
    body: doc?.bodyMs,
    dom: doc?.domAtMs,
    resources: doc?.resourcesMs,
    load: doc?.loadAtMs,
    tapAfterSplash: synchronized ? diff(at('splash_removed'), selection) : undefined,
    tapToWebPo: diff(selection, queued?.atMs),
    domToLoad: diff(page('web_dom_ready')?.atMs, loaded?.atMs),
    queueWait: diff(queued?.atMs, active?.atMs),
    pageWait: active && loaded ? Math.max(0, loaded.atMs - active.atMs) : undefined,
    dispatchWait: diff(active?.atMs, dispatched?.atMs),
    playbackWait: diff(queued?.atMs, dispatched?.atMs),
    playbackJob: diff(dispatched?.atMs, jobMark('web_job_completed')?.atMs),
    bundle: phases?.bundleMs,
    challenge: phases?.challengeMs,
    client: phases?.clientMs,
    snapshot: phases?.snapshotMs,
    integrity: phases?.integrityMs,
    minter: phases?.minterMs,
    mint: phases?.mintMs,
    postDomCount: doc?.postDomCount,
    overlap: doc?.postDomBusyMs,
    tail: doc?.tailMs,
    longTasks: doc?.longTaskMs,
    webWait:
      first('web_job_queued')?.jobId === first('web_job_dispatched')?.jobId
        ? diff(at('web_job_queued'), at('web_job_dispatched'))
        : undefined,
    job:
      first('web_job_dispatched')?.jobId === first('web_job_completed')?.jobId
        ? diff(at('web_job_dispatched'), at('web_job_completed'))
        : undefined,
  }
}

export function startupProfiles(events) {
  const sessions = new Map()
  for (const { sessionId, component, event, fields } of events) {
    if (
      ![
        'app',
        'startup',
        'catalog',
        'webpo',
        'playback',
        'artwork',
      ].includes(component)
    )
      continue
    if (event === 'session_ready' || event === 'session_failed') {
      if (
        !fields.playback ||
        sessions.get(sessionId)?.has('session_failed') ||
        sessions.get(sessionId)?.has('session_ready')
      )
        continue
    }
    const session = sessions.get(sessionId) ?? new Map()
    sessions.set(sessionId, session)
    if (component === 'startup') {
      const timeline = session.get('timeline') ?? []
      timeline.push({
        event,
        ...fields,
      })
      session.set('timeline', timeline)
      continue
    }
    if (!session.has(event)) session.set(event, fields)
  }
  const rows = []
  for (const session of sessions.values()) {
    const timeline = (session.get('timeline') ?? []).sort((a, b) => a.atMs - b.atMs)
    const splash = session.get('splash_hidden') ?? {}
    const profile = splash.startupProfile ?? (timeline.length ? 3 : undefined)
    if (
      ![
        1,
        2,
        3,
      ].includes(profile)
    )
      continue
    const info = session.get('session_start')
    const player = session.get('session_ready') ?? session.get('session_failed')
    const first = session.get('first_selection_finished')
    const engine = session.get('engine_ready')
    rows.push({
      profile,
      timeline,
      ...startupSummary(timeline),
      cache:
        player?.playerCacheHit === true
          ? 'hit'
          : player?.playerCacheHit === false
            ? player.playerCacheFound
              ? 'rejected'
              : 'miss'
            : undefined,
      lookup: player?.playerCacheLookupMs,
      read: player?.playerCacheReadMs,
      write: player?.playerCacheWriteMs,
      bytes: player?.playerCacheBytes,
      stored: player?.playerCacheStored,
      cacheError:
        player?.playerCacheReadError ||
        player?.playerCacheWriteError ||
        player?.playerCacheOversized,
      mode: info ? (info.development ? 'dev' : 'release') : undefined,
      splash: splash.elapsedMs,
      warmup: splash.catalogLoad,
      webState: splash.webViewLoad,
      failed: session.has('session_failed'),
      web: session.get('webview_loaded')?.elapsedMs,
      covers: session.get('cache_initialized')?.elapsedMs,
      splashLag: splash.startupJsDelayMs,
      session: player?.elapsedMs,
      config: player?.configMs,
      discovery: player?.discoveryMs,
      download: player?.downloadMs,
      analyzer: player?.analyzerMs,
      extractor: player?.extractorMs,
      build: player?.buildMs,
      analysis: player?.analysisMs,
      'analysis%':
        player?.elapsedMs > 0 && Number.isFinite(player.analysisMs)
          ? (100 * player.analysisMs) / player.elapsedMs
          : undefined,
      construct: player?.constructMs,
      lagAfterRead: player?.afterBodyReadMs === undefined ? undefined : player.jsDelayMs,
      lagOnHit: player?.playerCacheHit ? player.jsDelayMs : undefined,
      engine: engine?.elapsedMs ?? (engine ? engine.createMs + engine.modeMs : undefined),
      progress: first?.outcome === 'advanced' ? first.elapsedMs : first?.outcome,
    })
  }
  return rows
}

if (import.meta.main) {
  if (!process.argv[2]) throw new Error('Uso: bun scripts/startup-profile.mjs informe.json')
  const rows = startupProfiles(JSON.parse(readFileSync(process.argv[2], 'utf8')).events)
  if (!rows.length) throw new Error('Sin aperturas con el nuevo perfil de arranque.')
  console.log('Tiempos en ms. analysis% es el porcentaje de la sesión dedicado al análisis.')
  const formatted = rows.map((row) =>
    Object.fromEntries(
      Object.entries(row).map(([key, value]) => [
        key,
        typeof value === 'number' ? Math.round(value * 100) / 100 : (value ?? '—'),
      ]),
    ),
  )
  for (const keys of [
    [
      'profile',
      'mode',
      'splash',
      'warmup',
      'webState',
      'web',
      'covers',
      'splashLag',
      'engine',
      'progress',
    ],
    [
      'preloadMs',
      'preloadReads',
      'indexBuilds',
      'indexMs',
      'indexReads',
      'albumMs',
      'albumReads',
      'audienceMs',
      'audienceReads',
    ],
    [
      'cache',
      'lookup',
      'read',
      'write',
      'bytes',
      'stored',
      'cacheError',
    ],
    [
      'session',
      'failed',
      'config',
      'discovery',
      'download',
      'analyzer',
      'extractor',
      'build',
      'analysis',
      'analysis%',
      'construct',
      'lagAfterRead',
      'lagOnHit',
    ],
    [
      'launch',
      'processKnown',
      'delegate',
      'entry',
      'imports',
      'fonts',
      'appReady',
      'hide',
      'removed',
      'refresh',
      'mainMax',
      'jsMax',
      'monitorMax',
    ],
    [
      'wkCreate',
      'wkRequest',
      'policy',
      'policyToJS',
      'wkStart',
      'wkResponse',
      'wkFinish',
      'delivery',
      'dns',
      'connect',
      'ttfb',
      'body',
      'dom',
      'resources',
      'load',
      'webWait',
      'job',
    ],
    [
      'resources',
      'postDomCount',
      'overlap',
      'tail',
      'longTasks',
      'domToLoad',
      'tapAfterSplash',
      'tapToWebPo',
      'queueWait',
      'pageWait',
      'dispatchWait',
      'playbackWait',
      'playbackJob',
    ],
    [
      'bundle',
      'challenge',
      'client',
      'snapshot',
      'integrity',
      'minter',
      'mint',
    ],
  ])
    console.table(
      formatted.map((row) =>
        Object.fromEntries(
          keys.map((key) => [
            key,
            row[key],
          ]),
        ),
      ),
    )

  if (process.argv[3] !== undefined) {
    const selected = rows[Number(process.argv[3])]
    if (!selected) throw new Error('Índice de apertura inválido')
    for (const { event, atMs, ...fields } of selected.timeline)
      console.log(
        Math.round(atMs),
        event,
        JSON.stringify(fields, (_, v) => (typeof v === 'number' ? Math.round(v * 100) / 100 : v)),
      )
  }
}
