import { expect, test } from 'bun:test'
import {
  completedSourceReason,
  coversCompleteAudio,
  isExpectedPlaybackEnd,
} from '../src/lib/audio/playbackRecovery'
import { diagnosticError } from '../src/lib/diagnostics/events'

test('premature native end notifications preserve the actual song and position', () => {
  expect(isExpectedPlaybackEnd(22773, 181000, true)).toBe(false)
  expect(isExpectedPlaybackEnd(114824, 174000, true)).toBe(false)
  expect(isExpectedPlaybackEnd(173998, 174000, true)).toBe(true)
  expect(isExpectedPlaybackEnd(174000, 174000, false)).toBe(false)
  expect(isExpectedPlaybackEnd(Number.NaN, 174000, true)).toBe(false)
})

test('a complete file is promoted during playback or after 2.5 seconds of no progress', () => {
  expect(completedSourceReason(true, 100, true)).toBe('complete')
  expect(completedSourceReason(false, 2499, true)).toBeUndefined()
  expect(completedSourceReason(false, 2500, true)).toBe('stall')
  expect(completedSourceReason(false, 3000, false)).toBeUndefined()
})

test('a complete HLS suffix cannot be promoted to a full file', () => {
  expect(coversCompleteAudio(60000, 247840, 247840)).toBe(false)
  expect(coversCompleteAudio(0, 69855, 247840)).toBe(false)
  expect(coversCompleteAudio(0, 247840, 247840)).toBe(true)
})

test('SABR timed out errors have a safe technical category', () => {
  expect(diagnosticError(new Error('Request timed out')).errorCategory).toBe('timeout')
})
