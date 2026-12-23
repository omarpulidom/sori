export type SourcePurpose = 'playback' | 'prefetch' | 'download'
export type SabrMint = (providerId: string, signal?: AbortSignal) => Promise<Uint8Array>

type Work<T> = {
  controller: AbortController
  promise: Promise<T>
  users: number
  settled: boolean
  expiresAt: number
}

// Credentials and descriptors remain in memory. Each caller can cancel its
// subscription independently; the underlying request stops with its last user.
export class SourceResolution<T> {
  private jobs = new Map<string, Work<T>>()

  constructor(private readonly maxEntries = 24) {}

  invalidate(key?: string) {
    for (const [id, work] of this.jobs) {
      if (key !== undefined && id !== key) continue
      this.jobs.delete(id)
      if (!work.settled) work.controller.abort()
    }
  }

  async get(
    key: string,
    signal: AbortSignal,
    create: (signal: AbortSignal) => Promise<{
      value: T
      expiresAt: number
    }>,
    onReuse?: (pending: boolean) => void,
  ): Promise<T> {
    signal.throwIfAborted()
    let work = this.jobs.get(key)
    if (work?.settled && work.expiresAt <= Date.now()) {
      this.jobs.delete(key)
      work = undefined
    }
    if (work) onReuse?.(!work.settled)
    else {
      const controller = new AbortController()
      const entry: Work<T> = {
        controller,
        users: 0,
        settled: false,
        expiresAt: 0,
        promise: Promise.resolve()
          .then(() => {
            controller.signal.throwIfAborted()
            return create(controller.signal)
          })
          .then(({ value, expiresAt }) => {
            controller.signal.throwIfAborted()
            entry.settled = true
            entry.expiresAt = expiresAt
            if (expiresAt <= Date.now() && this.jobs.get(key) === entry) this.jobs.delete(key)
            for (const [id, candidate] of this.jobs) {
              if (this.jobs.size <= this.maxEntries) break
              if (candidate.settled && candidate !== entry) this.jobs.delete(id)
            }
            return value
          })
          .catch((error) => {
            entry.settled = true
            if (this.jobs.get(key) === entry) this.jobs.delete(key)
            throw error
          }),
      }
      this.jobs.set(key, entry)
      work = entry
    }
    const entry = work
    entry.users++
    return new Promise<T>((resolve, reject) => {
      let done = false
      const finish = () => {
        if (done) return false
        done = true
        signal.removeEventListener('abort', abort)
        entry.controller.signal.removeEventListener('abort', abort)
        entry.users--
        if (!entry.users && !entry.settled) {
          if (this.jobs.get(key) === entry) this.jobs.delete(key)
          entry.controller.abort()
        }
        return true
      }
      const abort = () => {
        if (finish()) reject(new Error('Resolución de audio cancelada'))
      }
      signal.addEventListener('abort', abort, {
        once: true,
      })
      entry.controller.signal.addEventListener('abort', abort, {
        once: true,
      })
      entry.promise.then(
        (value) => {
          if (finish()) resolve(value)
        },
        (error) => {
          if (finish()) reject(error)
        },
      )
      if (signal.aborted || entry.controller.signal.aborted) abort()
    })
  }
}

const validity = new WeakMap<Uint8Array, number>()
let contextGeneration = 0

export function sourceContextGeneration() {
  return contextGeneration
}

export function advanceSourceContext() {
  contextGeneration++
}

// The provider's TTL is an estimate. Renew ahead of it and cap our local
// reuse window. An unspecified TTL permits only the immediate operation.
export function rememberAttestation(token: Uint8Array, estimatedTtlSecs?: number) {
  const ttl = Number.isFinite(estimatedTtlSecs) ? Math.max(0, estimatedTtlSecs ?? 0) : 0
  const expiresAt = Date.now() + Math.max(0, Math.min(300, ttl - 30)) * 1000
  validity.set(token, expiresAt)
  return expiresAt
}

export function attestationExpiresAt(token?: Uint8Array) {
  return token ? validity.get(token) : undefined
}
