import { openDatabaseSync } from 'expo-sqlite'
import { MusicRepository } from './repository'

const DATABASE_NAME = 'sori-music.db'
let repository: MusicRepository | undefined

export function getMusicRepository() {
  if (repository) return repository
  const database = openDatabaseSync(DATABASE_NAME)
  try {
    const instance = new MusicRepository(database)
    repository = instance
    return instance
  } catch (error) {
    database.closeSync()
    throw error
  }
}
