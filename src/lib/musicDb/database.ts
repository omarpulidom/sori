import { openDatabaseSync } from 'expo-sqlite'
import { diagnostic, diagnosticFailure } from '@/lib/diagnostics'
import { MusicRepository } from './repository'
import { MUSIC_DATABASE_VERSION, type MusicDatabase } from './schema'

const DATABASE_NAME = 'sori-music.db'
let repository: MusicRepository | undefined

export function getMusicRepository() {
  if (repository) return repository
  const started = Date.now()
  let database: ReturnType<typeof openDatabaseSync> | undefined
  try {
    database = openDatabaseSync(DATABASE_NAME)
    const db = database
    const observed: MusicDatabase = {
      execSync: db.execSync.bind(db),
      runSync: db.runSync.bind(db),
      getAllSync: db.getAllSync.bind(db),
      getFirstSync: db.getFirstSync.bind(db),
      withTransactionSync(task) {
        const start = Date.now()
        try {
          db.withTransactionSync(task)
          diagnostic('database', 'transaction_committed', {
            elapsedMs: Date.now() - start,
          })
        } catch (error) {
          diagnosticFailure('database', 'transaction_failed', error, {
            elapsedMs: Date.now() - start,
          })
          throw error
        }
      },
    }
    const instance = new MusicRepository(observed)
    repository = instance
    diagnostic('database', 'opened', {
      schemaVersion: MUSIC_DATABASE_VERSION,
      elapsedMs: Date.now() - started,
    })
    return instance
  } catch (error) {
    diagnosticFailure('database', 'open_failed', error, {
      elapsedMs: Date.now() - started,
    })
    database?.closeSync()
    throw error
  }
}
