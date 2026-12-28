import type { MMKV } from 'react-native-mmkv'
import type { Types } from 'youtubei.js/react-native'

type Storage = Pick<MMKV, 'getBuffer' | 'set' | 'remove' | 'getAllKeys'>
const maxBytes = 2 * 1024 * 1024

// ICache is also used for session data and OAuth. Only accept player identifiers.
function playerKey(id: string) {
  if (id === 'innertube_session_data' || id === 'youtubei_oauth_credentials') return
  if (/^[a-zA-Z0-9_-]{1,128}$/.test(id)) return `player:${id}`
}

// One adapter per session, backed by a dedicated shared MMKV instance.
// The library owns the binary format and checks its version before reuse.
export class PlayerCache implements Types.ICache {
  readonly cache_dir = ''
  private found = false
  private wrote = false
  private readMs?: number
  private writeMs?: number
  private bytes?: number
  private readError = false
  private writeError = false
  private oversized = false

  constructor(private readonly storage: () => Storage) {}

  async get(id: string) {
    const key = playerKey(id)
    if (!key) return
    const start = performance.now()
    try {
      const value = this.storage().getBuffer(key)
      if (!value) return
      this.bytes = value.byteLength
      if (!value.byteLength || value.byteLength > maxBytes) {
        this.storage().remove(key)
        return
      }
      this.found = true
      return value
    } catch {
      this.readError = true
      return
    } finally {
      this.readMs = performance.now() - start
    }
  }

  async set(id: string, value: ArrayBuffer) {
    const key = playerKey(id)
    if (!key) return
    this.bytes = value.byteLength
    if (!value.byteLength || value.byteLength > maxBytes) {
      this.oversized = true
      return
    }
    const start = performance.now()
    try {
      const store = this.storage()
      store.set(key, value)
      this.wrote = true
      // Keep the last successfully stored player. Leave the old entry intact if writing fails.
      for (const previous of store.getAllKeys()) {
        if (previous !== key && previous.startsWith('player:')) store.remove(previous)
      }
    } catch {
      this.writeError = true
    } finally {
      this.writeMs = performance.now() - start
    }
  }

  async remove(id: string) {
    const key = playerKey(id)
    if (!key) return
    try {
      this.storage().remove(key)
    } catch {
      this.writeError = true
    }
  }

  metrics() {
    return {
      playerCacheFound: this.found,
      playerCacheStored: this.wrote,
      playerCacheBytes: this.bytes,
      playerCacheReadMs: this.readMs,
      playerCacheWriteMs: this.writeMs,
      playerCacheReadError: this.readError,
      playerCacheWriteError: this.writeError,
      playerCacheOversized: this.oversized,
    }
  }
}
