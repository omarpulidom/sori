import { useCallback, useRef, useState } from 'react'
import { diagnostic, diagnosticFailure } from '@/lib/diagnostics'
import { startupMark } from '@/lib/diagnostics/startup'
import {
  advanceSourceContext,
  attestationExpiresAt,
  rememberAttestation,
  SourceResolution,
  sourceContextGeneration,
} from './sourceResolution'

export type WebPoJob = {
  id: number
  trackId: string
  onStage: (line: string) => void
  onToken: (token: Uint8Array, estimatedTtlSecs?: number) => void
  onError: (error: Error) => void
}

type PendingJob = WebPoJob & {
  start: () => void
}

export function useWebPo() {
  const [webPoJob, setWebPoJob] = useState<WebPoJob | null>(null)
  const [webPoVersion, setWebPoVersion] = useState(0)
  const nextWebPoJob = useRef(0)
  const credentials = useRef(new SourceResolution<Uint8Array>())
  const pending = useRef<PendingJob[]>([])
  const active = useRef<PendingJob | undefined>(undefined)

  const pump = useCallback(() => {
    if (active.current) return
    const job = pending.current.shift()
    active.current = job
    setWebPoJob(job ?? null)
    job?.start()
  }, [])

  const resetWebPo = useCallback(() => {
    diagnostic('webpo', 'context_reset', {
      pendingCount: pending.current.length,
      active: !!active.current,
    })
    advanceSourceContext()
    const jobs = pending.current.splice(0)
    if (active.current) jobs.push(active.current)
    credentials.current.invalidate()
    for (const job of jobs) job.onError(new Error('Contexto WebPO renovado'))
    setWebPoVersion((version) => version + 1)
  }, [])

  const issueWebPo = useCallback(
    (
      trackId: string,
      signal: AbortSignal,
      onStage: (line: string) => void,
      purpose?: 'playback' | 'prefetch',
    ) => {
      return new Promise<Uint8Array>((resolve, reject) => {
        signal.throwIfAborted()
        const id = ++nextWebPoJob.current
        const queuedAt = Date.now()
        let startedAt = queuedAt
        let challengeStartedAt: number | undefined
        startupMark('web_job_queued', {
          purpose: purpose ?? 'other',
          jobId: id,
        })
        diagnostic('webpo', 'job_queued', {
          jobId: id,
          providerId: trackId,
          pendingCount: pending.current.length,
        })
        let settled = false
        let timer: ReturnType<typeof setTimeout> | undefined
        const finish = () => {
          if (settled) return false
          settled = true
          clearTimeout(timer)
          signal.removeEventListener('abort', abort)
          pending.current = pending.current.filter((job) => job.id !== id)
          if (active.current?.id === id) {
            active.current = undefined
            pump()
          }
          return true
        }
        const fail = (error: Error) => {
          if (finish()) {
            diagnosticFailure(
              'webpo',
              signal.aborted ? 'job_cancelled' : 'job_failed',
              error,
              {
                jobId: id,
                providerId: trackId,
                elapsedMs: Date.now() - startedAt,
                afterChallengeMs:
                  challengeStartedAt === undefined ? undefined : Date.now() - challengeStartedAt,
                purpose: purpose ?? 'other',
                cancelled: signal.aborted,
              },
              signal.aborted ? 'info' : 'error',
            )
            reject(error)
          }
        }
        const abort = () => fail(new Error('Acreditación cancelada'))
        signal.addEventListener('abort', abort, {
          once: true,
        })
        pending.current.push({
          id,
          trackId,
          onStage: (stage) => {
            // The browser emits fixed stage strings. Store a stage code only.
            if (stage === 'Solicitando acreditación WebPO') {
              challengeStartedAt ??= Date.now()
              diagnostic('webpo', 'challenge_requested', {
                jobId: id,
                providerId: trackId,
              })
            }
            onStage(stage)
          },
          start: () => {
            startedAt = Date.now()
            startupMark('web_job_active', {
              jobId: id,
            })
            diagnostic('webpo', 'job_started', {
              jobId: id,
              providerId: trackId,
              queueWaitMs: startedAt - queuedAt,
            })
            timer = setTimeout(() => {
              advanceSourceContext()
              fail(new Error('Tiempo de espera de la acreditación WebPO'))
            }, 45000)
          },
          onToken: (token, estimatedTtlSecs) => {
            if (finish()) {
              const completedAt = Date.now()
              startupMark('web_job_completed', {
                jobId: id,
              })
              diagnostic('webpo', 'job_completed', {
                jobId: id,
                providerId: trackId,
                elapsedMs: completedAt - startedAt,
                beforeChallengeMs:
                  challengeStartedAt === undefined ? undefined : challengeStartedAt - startedAt,
                afterChallengeMs:
                  challengeStartedAt === undefined ? undefined : completedAt - challengeStartedAt,
              })
              rememberAttestation(token, estimatedTtlSecs)
              onStage('Acreditación WebPO recibida')
              resolve(token)
            }
          },
          onError: fail,
        })
        if (signal.aborted) abort()
        else pump()
      })
    },
    [
      pump,
    ],
  )

  const mintWebPo = useCallback(
    (
      trackId: string,
      signal: AbortSignal,
      onStage: (line: string) => void,
      purpose?: 'playback' | 'prefetch',
    ) =>
      credentials.current.get(
        `${sourceContextGeneration()}:${trackId}`,
        signal,
        async (workSignal) => {
          const value = await issueWebPo(trackId, workSignal, onStage, purpose)
          return {
            value,
            expiresAt: attestationExpiresAt(value) ?? 0,
          }
        },
        (pending) =>
          diagnostic('webpo', 'job_reused', {
            providerId: trackId,
            pending,
          }),
      ),
    [
      issueWebPo,
    ],
  )

  const contextLost = useCallback((preservePending = false) => {
    advanceSourceContext()
    // The replacement view can finish subscriptions waiting for their original job.
    // New resolutions use the new generation and cannot reuse the old cache key.
    if (!preservePending) credentials.current.invalidate()
  }, [])

  return {
    contextLost,
    webPoJob,
    mintWebPo,
    mintFreshWebPo: issueWebPo,
    webPoVersion,
    resetWebPo,
  }
}
