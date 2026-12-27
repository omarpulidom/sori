/** Positions are absolute milliseconds, including the offset of a partial HLS source. */
export function isExpectedPlaybackEnd(
  positionMs: number,
  durationMs: number,
  sourceEnded: boolean,
) {
  return (
    sourceEnded &&
    Number.isFinite(positionMs) &&
    Number.isFinite(durationMs) &&
    durationMs > 0 &&
    positionMs >= durationMs - 1500
  )
}

export function completedSourceReason(elapsedWithoutProgressMs: number, playRequested: boolean) {
  if (!playRequested) return undefined
  if (elapsedWithoutProgressMs >= 2500) return 'stall'
}

export function coversCompleteAudio(startMs: number, endMs: number, durationMs: number) {
  return startMs >= 0 && startMs <= 150 && durationMs > 0 && Math.abs(endMs - durationMs) <= 150
}
