// Drop waiting checks immediately on abort. In-flight provider calls keep their
// slot until they settle, even when the observer has already left.
export function verificationQueue(limit: number) {
  const waiting = new Set<() => void>()
  let active = 0
  return function run<T>(signal: AbortSignal | undefined, check: () => Promise<T>) {
    return new Promise<T>((resolve, reject) => {
      signal?.throwIfAborted()
      function cancel() {
        waiting.delete(start)
        reject(signal?.reason)
      }
      function start() {
        waiting.delete(start)
        signal?.removeEventListener('abort', cancel)
        active++
        void Promise.resolve()
          .then(check)
          .then(resolve, reject)
          .finally(() => {
            active--
            waiting.values().next().value?.()
          })
      }
      if (active < limit) start()
      else {
        waiting.add(start)
        signal?.addEventListener('abort', cancel, {
          once: true,
        })
      }
    })
  }
}
