import { expect, test } from 'bun:test'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const testSwift = process.platform === 'darwin' && Bun.which('swiftc') ? test : test.skip
testSwift(
  'P06 Swift accepts only confirmed queue revisions and retains an audible occurrence across edits',
  () => {
    const dir = mkdtempSync(join(tmpdir(), 'sori-queue-test-'))
    try {
      // Compile the Foundation-only contract from the installed Bun patch.
      const source = readFileSync('node_modules/expo-audio/ios/AudioPlaylist.swift', 'utf8')
      const start = source.indexOf('struct SoriQueueEntry:')
      const end = source.indexOf('struct SoriQueueSource:', start)
      expect(start).toBeGreaterThan(0)
      expect(end).toBeGreaterThan(start)
      const file = join(dir, 'Order.swift')
      writeFileSync(file, `import Foundation\n${source.slice(start, end)}`)
      const binary = join(dir, 'verify')
      const build = Bun.spawnSync([
        'swiftc',
        '-module-cache-path',
        join(dir, 'modules'),
        file,
        'tests/native-queue.swift',
        '-o',
        binary,
      ])
      if (build.exitCode) throw Error(build.stderr.toString())
      const verified = join(dir, 'verified.txt')
      const result = Bun.spawnSync([
        binary,
        verified,
      ])
      expect(result.exitCode).toBe(0)
      expect(readFileSync(verified, 'utf8')).toContain('queue verified')
    } finally {
      rmSync(dir, {
        recursive: true,
        force: true,
      })
    }
  },
  30000,
)

// Opt in on a Mac with an audio output. Headless CI checks the contract above.
if (process.env.SORI_AVQUEUE_QA === '1')
  testSwift(
    'P06 real AVQueuePlayer advances ten silent files without JS',
    () => {
      const dir = mkdtempSync(join(tmpdir(), 'sori-avqueue-'))
      try {
        const source = readFileSync('node_modules/expo-audio/ios/AudioPlaylist.swift', 'utf8')
        const start = source.indexOf('struct SoriQueueEntry:')
        expect(start).toBeGreaterThan(0)
        const file = join(dir, 'Queue.swift')
        writeFileSync(file, `import Foundation\nimport AVFoundation\n${source.slice(start)}`)
        const binary = join(dir, 'engine')
        const build = Bun.spawnSync([
          'swiftc',
          '-module-cache-path',
          join(dir, 'modules'),
          'modules/sori-streaming/ios/SoriDiagnostics.swift',
          'modules/sori-streaming/ios/SoriAudioRegistry.swift',
          file,
          'tests/native-queue-engine.swift',
          '-o',
          binary,
        ])
        if (build.exitCode) throw Error(build.stderr.toString())
        const result = Bun.spawnSync([
          binary,
          dir,
        ])
        if (!result.success) throw Error(result.stderr.toString())
        expect(readFileSync(join(dir, 'result'), 'utf8')).toBe('10 starts')
      } finally {
        rmSync(dir, {
          recursive: true,
          force: true,
        })
      }
    },
    45000,
  )
