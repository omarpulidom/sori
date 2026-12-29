export const WHEEL_MARGIN = 24
export const WHEEL_OPTIONS_WIDTH = 78
export const TRACK_ACTION_WIDTH = 50
export const TRACK_ACTION_HEIGHT = 40
const FADE_DISTANCE = 3.2

export type WheelMetrics = {
  width: number
  height: number
  centerY: number
  rowHeight: number
}

export function clampWheelPosition(position: number, count: number) {
  'worklet'
  return Math.max(0, Math.min(Math.max(0, count - 1), Number.isFinite(position) ? position : 0))
}

export function wheelIndex(position: number, count: number) {
  'worklet'
  return clampWheelPosition(Math.round(position), count)
}

function smoothstep(value: number) {
  'worklet'
  const t = Math.max(0, Math.min(1, value))
  return t * t * (3 - 2 * t)
}

export function wheelDistance(index: number, position: number) {
  'worklet'
  return Math.max(-FADE_DISTANCE, Math.min(FADE_DISTANCE, index - position))
}

/** Every row is positioned relative to the stationary selection. */
export function wheelGeometry(distance: number, metrics: WheelMetrics) {
  'worklet'
  const absolute = Math.abs(distance)
  // Math.round selects the higher index at a half-way position.
  const active = distance > -0.5 && distance <= 0.5
  if (active) {
    return {
      x: 0,
      y: 0,
      angle: 0,
      opacity: 1 - 0.12 * smoothstep((absolute - 0.35) / 0.15),
    }
  }

  if (absolute >= FADE_DISTANCE) {
    return {
      x: 0,
      y: Math.sign(distance) * (metrics.height + metrics.rowHeight),
      angle: 0,
      opacity: 0,
    }
  }

  // Leave the focal slot clear, fading a neighboring row in as it leaves the center.
  const nearCenter = smoothstep((absolute - 0.5) / 0.5)
  const arcDistance = absolute < 1 ? 0.72 + 0.28 * nearCenter : absolute
  const direction = Math.sign(distance)
  const opacity =
    absolute <= 1
      ? 0.9 * nearCenter
      : absolute <= 2
        ? 0.9 - (absolute - 1) * 0.42
        : (0.48 * (FADE_DISTANCE - absolute)) / (FADE_DISTANCE - 2)

  return {
    x: Math.min(arcDistance * arcDistance * metrics.width * 0.045, metrics.width * 0.46),
    y: direction * arcDistance * metrics.rowHeight,
    angle: -direction * Math.min(46, arcDistance * 15),
    opacity,
  }
}

export function wheelArtworkSize(rowHeight: number) {
  'worklet'
  return Math.round(rowHeight * 0.79)
}

export function wheelOptionsHit(x: number, y: number, metrics: WheelMetrics) {
  'worklet'
  const centerX = metrics.width - WHEEL_MARGIN - WHEEL_OPTIONS_WIDTH / 2
  return (
    Math.abs(x - centerX) <= TRACK_ACTION_WIDTH / 2 + 4 &&
    Math.abs(y - metrics.centerY) <= TRACK_ACTION_HEIGHT / 2 + 4
  )
}

export function wheelTrackHit(
  x: number,
  y: number,
  position: number,
  count: number,
  metrics: WheelMetrics,
) {
  'worklet'
  if (count === 0) return -1
  const active = wheelIndex(position, count)
  const starts = Math.max(0, active - Math.ceil(FADE_DISTANCE))
  const ends = Math.min(count - 1, active + Math.ceil(FADE_DISTANCE))
  const contentWidth = Math.max(0, metrics.width - WHEEL_MARGIN * 2 - WHEEL_OPTIONS_WIDTH)
  const hit = (index: number) => {
    const geometry = wheelGeometry(wheelDistance(index, position), metrics)
    if (geometry.opacity < 0.12) return false
    // Undo the row's translation and rotation around its left-center origin.
    const dx = x - WHEEL_MARGIN - geometry.x
    const dy = y - metrics.centerY - geometry.y
    const angle = (geometry.angle * Math.PI) / 180
    const localX = dx * Math.cos(angle) + dy * Math.sin(angle)
    const localY = -dx * Math.sin(angle) + dy * Math.cos(angle)
    return localX >= 0 && localX <= contentWidth && Math.abs(localY) <= metrics.rowHeight / 2
  }
  if (hit(active)) return active
  for (let index = ends; index >= starts; index--) {
    if (index !== active && hit(index)) return index
  }
  return -1
}

// Shift the window in small steps so overlapping rows retain their occurrence
// keys. Keep extra rows on either side while React commits the next window.
export const WHEEL_WINDOW_RADIUS = 15
export function wheelWindowCenter(position: number, count: number) {
  'worklet'
  return wheelIndex(Math.round(position / 6) * 6, count)
}

export function wheelWindowIndices(center: number, count: number, prepared: boolean) {
  const radius = prepared ? WHEEL_WINDOW_RADIUS : Math.ceil(FADE_DISTANCE)
  const start = Math.max(0, center - radius)
  const end = Math.min(count, center + radius + 1)
  return Array.from(
    {
      length: Math.max(0, end - start),
    },
    (_, offset) => start + offset,
  )
}
