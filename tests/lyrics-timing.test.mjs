import { expect, test } from 'bun:test'
import { activeLyricIndex, lyricSeekPosition, parseLrc } from '../src/api/Lyrics/Lyrics.Parser'

test('the manual offset delays or advances both highlighting and seeks', () => {
  const lines = parseLrc('[offset:100]\n[00:01.10]First\n[00:03.10]Second')
  for (const offsetMs of [
    -250,
    0,
    250,
  ]) {
    const start = 3000 + offsetMs
    expect(activeLyricIndex(lines, start - 1, offsetMs)).toBe(0)
    expect(activeLyricIndex(lines, start, offsetMs)).toBe(1)
    expect(lyricSeekPosition(lines[1], offsetMs, 5000)).toBe(start)
  }
})

test('delaying the first line preserves the lead-in and seeks stay inside the song', () => {
  const lines = parseLrc('[00:00.00]First\n[00:04.90]Last')
  expect(activeLyricIndex(lines, 0, 250)).toBe(-1)
  expect(lyricSeekPosition(lines[0], -250, 5000)).toBe(0)
  expect(lyricSeekPosition(lines[1], 250, 5000)).toBe(5000)
})
