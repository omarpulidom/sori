import { expect, test } from 'bun:test'
import { hasInitialHlsBuffer } from '../src/lib/audio/hlsBuffer'

test('the first HLS playlist covers a manifest reload with playback margin', () => {
  expect(hasInitialHlsBuffer(0, 9949, 10, false)).toBe(false)
  expect(hasInitialHlsBuffer(0, 19934, 10, false)).toBe(true)
  expect(hasInitialHlsBuffer(0, 9985, 6, false)).toBe(true)
  expect(hasInitialHlsBuffer(60000, 69985, 10, false)).toBe(false)
  expect(hasInitialHlsBuffer(60000, 79970, 10, false)).toBe(true)
  expect(hasInitialHlsBuffer(0, 9949, 10, true)).toBe(true)
})
