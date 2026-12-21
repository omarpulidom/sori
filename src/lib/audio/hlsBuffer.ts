const initialBufferMs = 8000
const refreshMarginMs = 2000

export function hasInitialHlsBuffer(
  positionMs: number,
  bufferedUntilMs: number,
  targetDurationSec: number,
  reachesEnd: boolean,
) {
  // The first EVENT playlist must cover a manifest reload plus some playback
  // margin. A single ~10 s segment would otherwise start too close to its end.
  return (
    reachesEnd ||
    bufferedUntilMs - positionMs >=
      Math.max(initialBufferMs, targetDurationSec * 1000 + refreshMarginMs)
  )
}
