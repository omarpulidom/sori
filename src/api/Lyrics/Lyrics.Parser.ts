import type { TimedLyric } from './Lyrics.Schemas'

export function parseLrc(lrc: string): TimedLyric[] {
  const offsetMs = Number(lrc.match(/\[offset:\s*([+-]?\d+)\]/i)?.[1] ?? 0)
  const lines: TimedLyric[] = []
  for (const row of lrc.split(/\r?\n/)) {
    const timestamps = /\[(\d+):([0-5]\d)(?:[.:](\d{1,3}))?\]/g
    const text = row.replace(timestamps, '').trim()
    for (const match of row.matchAll(timestamps)) {
      const startMs =
        (Number(match[1]) * 60 + Number(match[2])) * 1000 +
        Number((match[3] ?? '').padEnd(3, '0')) -
        offsetMs
      lines.push({
        startMs: Math.max(0, startMs),
        text,
      })
    }
  }
  return lines.some((line) => line.text) ? lines.sort((a, b) => a.startMs - b.startMs) : []
}

export function activeLyricIndex(lines: readonly TimedLyric[], positionMs: number, offsetMs = 0) {
  const adjustedPosition = positionMs - offsetMs
  let low = 0
  let high = lines.length
  while (low < high) {
    const middle = Math.floor((low + high) / 2)
    if (lines[middle].startMs <= adjustedPosition) low = middle + 1
    else high = middle
  }
  return low - 1
}

export function lyricSeekPosition(line: TimedLyric, offsetMs: number, durationMs: number) {
  return Math.max(0, Math.min(durationMs, line.startMs + offsetMs))
}
