// A notification can arrive while a snapshot is in flight. Keep it until the
// next wait so the producer always reads snapshots serially.
export function createSabrPoll(signal: AbortSignal, jobId: string) {
  let pending = false
  let wake: (() => void) | undefined

  return {
    notify(event: { jobId: string }) {
      if (event.jobId !== jobId || signal.aborted) return false
      if (wake) wake()
      else pending = true
      return true
    },
    async wait() {
      signal.throwIfAborted()
      if (pending) {
        pending = false
        return
      }
      await new Promise<void>((resolve) => {
        const finish = () => {
          clearTimeout(timer)
          signal.removeEventListener('abort', finish)
          wake = undefined
          resolve()
        }
        const timer = setTimeout(finish, 250)
        wake = finish
        signal.addEventListener('abort', finish)
      })
      signal.throwIfAborted()
    },
  }
}
