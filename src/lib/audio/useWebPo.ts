import { useCallback, useRef, useState } from 'react'

export type WebPoJob = {
  id: number
  trackId: string
  onStage: (line: string) => void
  onToken: (token: Uint8Array) => void
  onError: (error: Error) => void
}

type PendingJob = WebPoJob & {
  start: () => void
}

export function useWebPo() {
  const [webPoJob, setWebPoJob] = useState<WebPoJob | null>(null)
  const [webPoVersion, setWebPoVersion] = useState(0)
  const nextWebPoJob = useRef(0)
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
    const jobs = pending.current.splice(0)
    if (active.current) jobs.push(active.current)
    for (const job of jobs) job.onError(new Error('Contexto WebPO renovado'))
    setWebPoVersion((version) => version + 1)
  }, [])

  const mintWebPo = useCallback(
    (trackId: string, signal: AbortSignal, onStage: (line: string) => void) => {
      return new Promise<Uint8Array>((resolve, reject) => {
        signal.throwIfAborted()
        const id = ++nextWebPoJob.current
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
          if (finish()) reject(error)
        }
        const abort = () => fail(new Error('Acreditación cancelada'))
        signal.addEventListener('abort', abort, {
          once: true,
        })
        pending.current.push({
          id,
          trackId,
          onStage,
          start: () => {
            timer = setTimeout(
              () => fail(new Error('Tiempo de espera de la acreditación WebPO')),
              45000,
            )
          },
          onToken: (token) => {
            if (finish()) {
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

  return {
    webPoJob,
    mintWebPo,
    webPoVersion,
    resetWebPo,
  }
}
