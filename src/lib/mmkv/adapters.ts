import type { StateStorage } from 'zustand/middleware'
import { watchStartupIO } from '@/lib/diagnostics/startup'
import { reactQueryStorage, storageMMKV } from './stores'
import type { JSONStorage } from './type'

export const clientStorage: JSONStorage = {
  setItem: (key, value) => {
    reactQueryStorage.set(key, value)
  },
  getItem: (key) => {
    const value = reactQueryStorage.getString(key)
    return value === undefined ? null : value
  },
  removeItem: (key) => {
    reactQueryStorage.remove(key)
  },
}

export const zustandMMKVStorage: StateStorage = {
  setItem: (name, value) => {
    return storageMMKV.set(name, value)
  },
  getItem: (name) => {
    const value = storageMMKV.getString(name)
    return value ?? null
  },
  removeItem: (name) => {
    storageMMKV.remove(name)
  },
}

watchStartupIO(zustandMMKVStorage, 'mmkv', [
  'getItem',
  'setItem',
  'removeItem',
])
