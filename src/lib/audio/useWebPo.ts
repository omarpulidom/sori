import { useCallback, useRef, useState } from 'react'

export type WebPoJob = {
  id: number
  trackId: string
  onStage: (line: string) => void
  onToken: (token: Uint8Array) => void
  onError: (error: Error) => void
}

export function useWebPo() {
  const [webPoJob, setWebPoJob] = useState<WebPoJob | null>(null)
  const nextWebPoJob = useRef(0)
  const mintWebPo = useCallback(
    (trackId: string, signal: AbortSignal, onStage: (line: string) => void) => {
      return new Promise<Uint8Array>((resolve, reject) => {
        signal.throwIfAborted()
        const id = ++nextWebPoJob.current
        let settled = false
        const finish = () => {
          if (settled) return false
          settled = true
          clearTimeout(timer)
          signal.removeEventListener('abort', abort)
          setWebPoJob((job) => (job?.id === id ? null : job))
          return true
        }
        const fail = (error: Error) => {
          if (finish()) reject(error)
        }
        const abort = () => fail(new Error('Acreditación cancelada'))
        const timer = setTimeout(
          () => fail(new Error('Tiempo de espera de la acreditación WebPO')),
          45000,
        )
        signal.addEventListener('abort', abort, {
          once: true,
        })
        setWebPoJob({
          id,
          trackId,
          onStage,
          onToken: (token) => {
            if (finish()) {
              onStage('Acreditación WebPO recibida')
              resolve(token)
            }
          },
          onError: fail,
        })
      })
    },
    [],
  )

  return {
    webPoJob,
    mintWebPo,
  }
}
