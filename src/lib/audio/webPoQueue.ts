type WebPoRequest = {
  isPrefetch: () => boolean
}

// Explicit requests share one FIFO. They can take the slot from a speculative job.
export function takeNextWebPoJob<T extends WebPoRequest>(pending: T[], active?: T) {
  if (active && !active.isPrefetch()) return
  const foregroundIndex = pending.findIndex((job) => !job.isPrefetch())
  if (active && foregroundIndex < 0) return
  return pending.splice(Math.max(0, foregroundIndex), 1)[0]
}
