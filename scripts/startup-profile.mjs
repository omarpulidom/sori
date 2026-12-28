import { readFileSync } from 'node:fs'

export function startupProfiles(events) {
  const sessions = new Map()
  for (const { sessionId, component, event, fields } of events) {
    if (
      ![
        'app',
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
    if (!session.has(event)) session.set(event, fields)
  }
  const rows = []
  for (const session of sessions.values()) {
    const splash = session.get('splash_hidden') ?? {}
    const profile = splash.startupProfile
    if (profile !== 1 && profile !== 2) continue
    const info = session.get('session_start')
    const player = session.get('session_ready') ?? session.get('session_failed')
    const first = session.get('first_selection_finished')
    const engine = session.get('engine_ready')
    rows.push({
      profile,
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
}
