import { requireOptionalNativeModule } from 'expo'
import { AppState } from 'react-native'
import { nativeAudioRegistry } from '@/lib/audio/nativeAudioRegistry'
import { openProgressiveSabrAudio } from '@/lib/audio/progressiveSabr'
import { attestationExpiresAt } from '@/lib/audio/sourceResolution'
import browserBundle from '@/lib/audio/webPoBrowser.bundle.json'
import { diagnostic, diagnosticFailure } from '@/lib/diagnostics'

type Request = {
  providerId: string
  delayMs: number
  reuse: boolean
}
type Result = {
  providerId: string
  state: 'scheduled' | 'running' | 'completed' | 'failed'
  startState?: string
  finishState?: string
  generation: number
  scheduledAtMs?: number
  startedAtMs?: number
  finishedAtMs?: number
  token?: number[]
  estimatedTtlSecs?: number
  reusedMinter?: boolean
  errorCategory?: string
}

type Probe = {
  startWebPoProbe(bundle: string, requests: string): Promise<string>
  webPoProbeSnapshot(id: string): Promise<string | null>
  stopWebPoProbe(): Promise<void>
}

const probe = requireOptionalNativeModule<Probe>('SoriStreaming')

export async function verifyNativeWebPo(
  shortId: string,
  longId: string,
  signal: AbortSignal,
  mint: (id: string) => Promise<Uint8Array>,
  report: (message: string) => void,
) {
  if (!probe?.startWebPoProbe || !nativeAudioRegistry?.invalidateAudioTrack)
    throw new Error('Recompila el cliente para probar N06')
  const registry = nativeAudioRegistry
  const native = probe

  async function checkAudio(id: string, token: Uint8Array) {
    registry.invalidateAudioTrack?.(id)
    const controller = new AbortController()
    const abort = () => controller.abort()
    signal.addEventListener('abort', abort, {
      once: true,
    })
    if (signal.aborted) abort()
    const timeout = setTimeout(abort, 120_000)
    let source: Awaited<ReturnType<typeof openProgressiveSabrAudio>> | undefined
    try {
      source = await openProgressiveSabrAudio(
        id,
        0,
        controller.signal,
        (resolvedId) => {
          if (id !== resolvedId) throw new Error('La acreditación pertenece a otra pista')
          return Promise.resolve(token)
        },
        {
          transport: 'native',
          prefetch: true,
        },
      )
      await source.completed
      if (source.transport !== 'native' || source.error)
        throw source.error ?? new Error('La fuente ya estaba en caché')
      diagnostic('webpo', 'probe_audio_accepted', {
        providerId: id,
        transport: 'native',
      })
    } finally {
      controller.abort()
      clearTimeout(timeout)
      signal.removeEventListener('abort', abort)
      source?.dispose()
      await source?.completed
      registry.invalidateAudioTrack?.(id)
    }
  }

  async function run(requests: Request[]) {
    const id = await native.startWebPoProbe(browserBundle.script, JSON.stringify(requests))
    const deadline = Date.now() + 240_000
    try {
      while (true) {
        signal.throwIfAborted()
        const raw = await native.webPoProbeSnapshot(id)
        if (!raw) throw new Error('Diagnóstico WebKit cancelado')
        const { results } = JSON.parse(raw) as {
          results: Result[]
        }
        if (results.every((result) => result.state === 'completed' || result.state === 'failed'))
          return results
        if (Date.now() > deadline) throw new Error('Tiempo de espera de la prueba WebKit')
        await new Promise<void>((resolve) => setTimeout(resolve, 500))
      }
    } finally {
      await native.stopWebPoProbe()
    }
  }

  // The existing React WebView serves as a reference. Each credential is
  // checked against SABR for the exact provider ID.
  for (const id of [
    shortId,
    longId,
  ]) {
    await checkAudio(id, await mint(id))
    report('N06 · acreditación de referencia aceptada por SABR')
  }
  const baseline = await run([
    {
      providerId: shortId,
      delayMs: 0,
      reuse: true,
    },
    {
      providerId: longId,
      delayMs: 0,
      reuse: true,
    },
  ])
  for (const result of baseline) {
    if (!result.token) {
      report(`N06 · WebKit nativo: ${result.errorCategory ?? result.state}`)
      continue
    }
    try {
      await checkAudio(result.providerId, Uint8Array.from(result.token))
    } catch (error) {
      signal.throwIfAborted()
      diagnosticFailure('webpo', 'native_probe_audio_failed', error, {
        providerId: result.providerId,
      })
      report('N06 · la prueba SABR de la acreditación nativa falló')
      continue
    }
    report(
      `N06 · WebKit nativo aceptado · minter reutilizado: ${result.reusedMinter ? 'sí' : 'no'}`,
    )
  }

  report(
    'N06 · bloquea el iPhone durante 90 segundos mientras suena música; después vuelve a esta pantalla.',
  )
  const compareReference = async () => {
    const scheduledAt = Date.now() + 30_000
    while (Date.now() < scheduledAt) {
      signal.throwIfAborted()
      await new Promise<void>((resolve) =>
        setTimeout(resolve, Math.min(1000, scheduledAt - Date.now())),
      )
    }
    const startState = AppState.currentState
    const delayMs = Date.now() - scheduledAt
    let token: Uint8Array | undefined
    try {
      token = await mint(longId)
    } catch (error) {
      signal.throwIfAborted()
      diagnosticFailure('webpo', 'reference_background_failed', error, {
        startState,
        delayMs,
      })
    }
    const finishState = AppState.currentState
    diagnostic('webpo', 'reference_background_probe', {
      startState,
      finishState,
      scheduleDelayMs: delayMs,
      completed: !!token,
    })
    return {
      token,
      startState,
      finishState,
      delayMs,
    }
  }
  const [backgroundResult, referenceResult] = await Promise.allSettled([
    run([
      {
        providerId: shortId,
        delayMs: 0,
        reuse: true,
      },
      {
        providerId: longId,
        delayMs: 30_000,
        reuse: true,
      },
    ]),
    compareReference(),
  ])
  signal.throwIfAborted()
  if (backgroundResult.status !== 'fulfilled') throw backgroundResult.reason
  const background = backgroundResult.value
  const foregroundDeadline = Date.now() + 120_000
  while (AppState.currentState !== 'active' && Date.now() < foregroundDeadline) {
    signal.throwIfAborted()
    await new Promise<void>((resolve) => setTimeout(resolve, 500))
  }
  if (referenceResult.status === 'fulfilled') {
    const reference = referenceResult.value
    report(
      `N06 · WebView de React · ${reference.startState} → ${reference.finishState} · retraso ${Math.round(reference.delayMs / 1000)} s`,
    )
    if (reference.token && (attestationExpiresAt(reference.token) ?? 0) > Date.now()) {
      try {
        await checkAudio(longId, reference.token)
        report('N06 · acreditación de referencia después de la espera aceptada por SABR')
      } catch (error) {
        signal.throwIfAborted()
        diagnosticFailure('webpo', 'reference_probe_audio_failed', error, {
          providerId: longId,
        })
      }
    }
  }
  for (const result of background) {
    const delay = Math.max(0, (result.startedAtMs ?? 0) - (result.scheduledAtMs ?? 0))
    report(
      `N06 · ${result.state} · ${result.startState ?? '?'} → ${result.finishState ?? '?'} · retraso ${Math.round(delay / 1000)} s`,
    )
    if (result.token && result.startState === 'background' && result.finishState === 'background') {
      const expiresAt = (result.finishedAtMs ?? 0) + (result.estimatedTtlSecs ?? 0) * 1000
      if (expiresAt > Date.now() + 30_000) {
        await checkAudio(result.providerId, Uint8Array.from(result.token))
        report('N06 · acreditación generada en segundo plano aceptada por SABR')
      } else report('N06 · vigencia vencida antes de comprobar SABR')
    }
  }
  if (
    !background.some(
      (result) => result.startState === 'background' && result.finishState === 'background',
    )
  )
    report(
      `N06 · ejecución WebKit en segundo plano no demostrada · estado actual ${AppState.currentState}`,
    )
}
