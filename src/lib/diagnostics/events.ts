export type DiagnosticLevel = 'info' | 'warn' | 'error'
type DiagnosticValue = string | number | boolean | null
export type DiagnosticFields = Record<string, DiagnosticValue | undefined>

export type DiagnosticEvent = {
  timestampMs: number
  sessionId: string
  sequence: number
  component: string
  event: string
  level: DiagnosticLevel
  fields: DiagnosticFields
}

// Media titles and catalog search text are explicit local diagnostic fields.
// Provider credentials, file paths and arbitrary error messages stay out.
export function sanitizeDiagnosticFields(fields: DiagnosticFields) {
  const result: Record<string, DiagnosticValue> = {}
  for (const [key, value] of Object.entries(fields)) {
    if (
      !/^(?:mediaTitle[1-3]?|searchText)$/.test(key) &&
      /token|cookie|password|authorization|header|\burl\b|\buri\b|query|title|artist|script|signature/i.test(
        key,
      )
    )
      continue
    if (typeof value === 'string') {
      if (/https?:\/\/|file:\/\/|content:\/\/|\/Users\/|\/var\/|bearer\s/i.test(value)) continue
      result[key] = value.slice(0, 160)
    } else if (typeof value === 'number') {
      if (Number.isFinite(value)) result[key] = value
    } else if (typeof value === 'boolean' || value === null) {
      result[key] = value
    }
  }
  return result
}

export function diagnosticError(error: unknown): DiagnosticFields {
  const message = error instanceof Error ? error.message : ''
  const name = error instanceof Error ? error.name : 'UnknownError'
  const status = /(?:HTTP|status(?: code)?)\s*[:=]?\s*(\d{3})/i.exec(message)?.[1]
  const categories: [
    RegExp,
    string,
  ][] = [
    [
      /abort|cancelad/i,
      'cancelled',
    ],
    [
      /timeout|timed out|tiempo de espera|tiempo de carga|tiempo de resolución/i,
      'timeout',
    ],
    [
      /duración.*incompleta|audio incompleto/i,
      'incomplete_audio',
    ],
    [
      /dejó de avanzar|stall/i,
      'stall',
    ],
    [
      /dejó de cargar/i,
      'load_stall',
    ],
    [
      /webpo|acreditación|botguard/i,
      'webpo',
    ],
    [
      /intérprete|evaluator/i,
      'evaluator',
    ],
    [
      /segmento|transferencia.*incompleta/i,
      'segment',
    ],
    [
      /formato.*cambió/i,
      'format_changed',
    ],
    [
      /network|fetch|conexión|internet/i,
      'network',
    ],
    [
      /espacio|disk|storage/i,
      'storage',
    ],
    [
      /motor de audio/i,
      'audio_engine',
    ],
    [
      /sqlite|database|constraint/i,
      'database',
    ],
  ]
  return {
    errorName: /^[A-Za-z0-9_.-]{1,80}$/.test(name) ? name : 'Error',
    errorCategory: categories.find(([pattern]) => pattern.test(message))?.[1] ?? 'other',
    httpStatus: status ? Number(status) : undefined,
  }
}

export function diagnosticCrash(error: unknown): DiagnosticFields {
  const classification = diagnosticError(error)
  const frames: string[] = []
  if (error instanceof Error && typeof error.stack === 'string') {
    for (const line of error.stack.slice(0, 8192).split('\n').slice(1)) {
      // Record only bundle coordinates. Function names and source paths may contain private data.
      const frame =
        /(?:^|[(/\s])(?:[\w.-]+\.(?:bundle|jsbundle|hbc))(?:\?[^\s)]*?)?:([0-9]{1,9}):([0-9]{1,9})\)?\s*$/.exec(
          line,
        )
      if (frame) frames.push(`${frame[1]}:${frame[2]}`)
      if (frames.length === 5) break
    }
  }
  const framePositions = frames.join(',')
  let fingerprint = 2166136261
  for (const character of `${classification.errorName}:${classification.errorCategory}:${framePositions}`)
    fingerprint = Math.imul(fingerprint ^ character.charCodeAt(0), 16777619)
  return {
    ...classification,
    fingerprint: (fingerprint >>> 0).toString(16).padStart(8, '0'),
    framePositions: framePositions || undefined,
    frameCount: frames.length,
  }
}
