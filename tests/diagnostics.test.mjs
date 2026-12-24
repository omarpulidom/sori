import { expect, test } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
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
    mediaTitle1: 'Título de la siguiente pista',
    searchText: 'artista consultado',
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
    mediaTitle1: 'Título de la siguiente pista',
    searchText: 'artista consultado',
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

const testSwift = process.platform === 'darwin' && Bun.which('swiftc') ? test : test.skip
testSwift(
  'local diagnostic reports group repeated commands and retain previous-session context',
  () => {
    const directory = mkdtempSync(join(tmpdir(), 'sori-observability-'))
    try {
      const binary = join(directory, 'journal-test')
      const compile = Bun.spawnSync([
        'swiftc',
        '-module-cache-path',
        join(directory, 'modules'),
        'modules/sori-streaming/ios/SoriDiagnostics.swift',
        'tests/native-observability.swift',
        '-o',
        binary,
      ])
      expect(compile.stderr.toString()).toBe('')
      expect(compile.exitCode).toBe(0)
      const result = Bun.spawnSync([
        binary,
        join(directory, 'journal'),
      ])
      expect(result.stderr.toString()).toBe('')
      expect(result.exitCode).toBe(0)
    } finally {
      rmSync(directory, {
        recursive: true,
        force: true,
      })
    }
  },
  30000,
)
