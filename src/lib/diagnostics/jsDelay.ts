export function sampleJsDelay() {
  const intervalMs = 50
  let nextAt = performance.now() + intervalMs
  let maxDelay = 0
  const sample = () => {
    const now = performance.now()
    maxDelay = Math.max(maxDelay, now - nextAt)
    nextAt = now + intervalMs
  }
  const timer = setInterval(sample, intervalMs)
  return () => {
    clearInterval(timer)
    sample()
    return Math.round(maxDelay)
  }
}
