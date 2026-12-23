import { expect, test } from 'bun:test'
import { diagnosticError, sanitizeDiagnosticFields } from '../src/lib/diagnostics/events'

test('diagnostic fields preserve playback measurements and omit sensitive values', () => {
  const fields = sanitizeDiagnosticFields({
    playbackId: 7,
    positionMs: 69892,
    providerId: 'abcdefghijk',
    buffering: true,
    bufferedUntilMs: 120000,
    token: 'secret',
    cookie: 'secret',
    searchQuery: 'private search',
    title: 'private title',
    remote: 'https://example.com/audio?signature=secret',
    local: 'file:///private/var/audio.m4a',
    duration: Number.NaN,
  })
  expect(fields).toEqual({
    playbackId: 7,
    positionMs: 69892,
    providerId: 'abcdefghijk',
    buffering: true,
    bufferedUntilMs: 120000,
  })
})

test('error diagnostics classify provider errors without retaining message content', () => {
  const fields = diagnosticError(
    new Error('WebPO rechazado HTTP 403 https://example.com/?token=secret'),
  )
  expect(fields).toEqual({
    errorName: 'Error',
    errorCategory: 'webpo',
    httpStatus: 403,
  })
  expect(JSON.stringify(fields)).not.toContain('secret')
})
