import { expect, test } from 'bun:test'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const canCompileSwift = process.platform === 'darwin' && Bun.which('swiftc')
const testSwift = canCompileSwift ? test : test.skip

testSwift(
  'native audio registry confirms fragments, publishes fixed EVENT ranges, assembles and retains shared files',
  () => {
    const directory = mkdtempSync(join(tmpdir(), 'sori-registry-test-'))
    try {
      const binary = join(directory, 'registry-test')
      const compile = Bun.spawnSync([
        'swiftc',
        '-module-cache-path',
        join(directory, 'module-cache'),
        'modules/sori-streaming/ios/SoriDiagnostics.swift',
        'modules/sori-streaming/ios/SoriAudioRegistry.swift',
        'tests/native-audio-registry.swift',
        '-o',
        binary,
      ])
      expect(compile.stderr.toString()).toBe('')
      expect(compile.exitCode).toBe(0)
      const verified = join(directory, 'verified.txt')
      const result = Bun.spawnSync(
        [
          binary,
          verified,
        ],
        {
          stdout: 'pipe',
          stderr: 'pipe',
        },
      )
      expect(result.stderr.toString()).toBe('')
      expect(result.exitCode).toBe(0)
      expect(readFileSync(verified, 'utf8')).toContain('reference ownership verified')
    } finally {
      rmSync(directory, {
        recursive: true,
        force: true,
      })
    }
  },
  30000,
)
