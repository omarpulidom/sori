import { createMMKV } from 'react-native-mmkv'
import { startupMark } from '@/lib/diagnostics/startup'

startupMark('mmkv_begin')
const MAIN_STORE_ID = 'main-store-id'
const ENCRYPTION_KEY = 'encryption-key'

const storageMMKV = createMMKV({
  id: MAIN_STORE_ID,
  encryptionKey: ENCRYPTION_KEY,
})

const REACT_QUERY_STORAGE_ID = 'react-query-storage-id'
// MMKV v3 used the first 16 bytes of this AES-128 key.
const REACT_QUERY_ENCRYPTION_KEY = 'react-query-encr'

const reactQueryStorage = createMMKV({
  id: REACT_QUERY_STORAGE_ID,
  encryptionKey: REACT_QUERY_ENCRYPTION_KEY,
})

startupMark('mmkv_ready')

function WARNING_CLEAR_ALL_MMKVS_INSTANCES() {
  console.log('Clearing all MMKV instances...')

  try {
    storageMMKV.clearAll()
    console.log('Main storage cleared')
  } catch (error) {
    console.error('Error clearing main storage:', error)
  }

  try {
    reactQueryStorage.clearAll()
    console.log('React Query storage cleared')
  } catch (error) {
    console.error('Error clearing React Query storage:', error)
  }
}

export { storageMMKV, reactQueryStorage, WARNING_CLEAR_ALL_MMKVS_INSTANCES }
