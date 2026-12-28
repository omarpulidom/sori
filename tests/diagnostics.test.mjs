import { expect, test } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  diagnosticCrash,
  diagnosticError,
  sanitizeDiagnosticFields,
} from '../src/lib/diagnostics/events'
import { sampleJsDelay } from '../src/lib/diagnostics/jsDelay'

test('startup sampling captures a stall even if the session ends before the timer runs', () => {
  const stop = sampleJsDelay()
  Bun.sleepSync(150)
  expect(stop()).toBeGreaterThanOrEqual(90)
})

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

test('crash fingerprints retain only bounded bundle coordinates', () => {
  const error = new TypeError('private title /Users/person')
  error.stack = [
    'TypeError: private title /Users/person',
    '    at sensitiveName (address at /Users/person/main.jsbundle:1:1300)',
    '    at doWork (http://example.test/index.bundle?secret=value:12:30)',
    '    at arbitrary (/Users/person/private.ts:20:40)',
  ].join('\n')
  const fields = sanitizeDiagnosticFields(diagnosticCrash(error))
  expect(fields.framePositions).toBe('1:1300,12:30')
  expect(fields.frameCount).toBe(2)
  expect(JSON.stringify(fields)).not.toMatch(/private|person|secret|sensitiveName|example\.test/)
  const equivalent = new TypeError('different private message')
  equivalent.stack = error.stack.replace('sensitiveName', 'otherName')
  expect(diagnosticCrash(equivalent).fingerprint).toBe(fields.fingerprint)
  equivalent.stack = error.stack.replace('1:1300', '1:1301')
  expect(diagnosticCrash(equivalent).fingerprint).not.toBe(fields.fingerprint)
})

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
