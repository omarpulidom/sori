import type z from 'zod'
import { getMusicRepository } from '@/lib/musicDb/database'

export const collectionCacheFreshMs = 24 * 60 * 60 * 1000

export function readCollectionSnapshot<T>(key: string, schema: z.ZodType<T>) {
  try {
    const row = getMusicRepository().readCollectionCache(key)
    if (!row) return undefined
    const result = schema.safeParse(JSON.parse(row.payload))
    if (result.success) {
      return {
        data: result.data,
        updatedAt: row.updated_at,
      }
    }
  } catch {
    // Missing or invalid snapshots fall back to the catalog.
  }
}

export function writeCollectionSnapshot(key: string, data: unknown, updatedAt: number) {
  try {
    const payload = JSON.stringify(data)
    if (payload && payload.length <= 256 * 1024)
      getMusicRepository().writeCollectionCache(key, payload, updatedAt)
  } catch {
    // The in-memory query remains available if a snapshot cannot be written.
  }
}
