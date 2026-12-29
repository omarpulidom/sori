import { expect, test } from 'bun:test'
import {
  wheelDistance,
  wheelGeometry,
  wheelIndex,
  wheelWindowCenter,
  wheelWindowIndices,
} from '../src/components/Elements/TrackWheel/wheelGeometry'

const metrics = {
  width: 390,
  height: 780,
  rowHeight: 90,
  centerY: 390,
}

test('the initial and scrolling windows include every visible row, including at the ends', () => {
  for (const count of [
    0,
    1,
    8,
    31,
    5000,
  ]) {
    const end = Math.max(0, count - 1)
    for (let step = 0; step <= 160; step++) {
      for (const position of [
        Math.min(step / 8, end),
        Math.max(0, end - step / 8),
        end / 2,
      ]) {
        const focus = wheelIndex(position, count)
        const first = wheelWindowIndices(focus, count, false)
        const window = wheelWindowIndices(wheelWindowCenter(position, count), count, true)
        expect(first.length).toBeLessThanOrEqual(9)
        expect(window.length).toBeLessThanOrEqual(31)
        for (let i = Math.max(0, focus - 5); i <= Math.min(end, focus + 5) && i < count; i++) {
          if (wheelGeometry(wheelDistance(i, position), metrics).opacity > 0) {
            expect(first).toContain(i)
            expect(window).toContain(i)
          }
        }
      }
    }
  }
})

test('successive windows retain overlapping rows and handle long jumps', () => {
  const rows = (index) => wheelWindowIndices(wheelWindowCenter(index, 5000), 5000, true)
  const current = rows(120)
  expect(rows(126).filter((index) => current.includes(index))).toHaveLength(25)
  expect(rows(4999).at(-1)).toBe(4999)
  expect(rows(0)[0]).toBe(0)
})
