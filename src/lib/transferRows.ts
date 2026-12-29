import type { LibraryRecordingIndex } from './musicData'
import type { DownloadRecord } from './musicDb/models'
import type { MusicRepository } from './musicDb/repository'

export function pendingTransferRows(
  repository: MusicRepository,
  records: readonly DownloadRecord[],
  favorites?: LibraryRecordingIndex,
) {
  const pending = records.filter((record) => record.status !== 'ready')
  const items = repository.readCatalogByIds(
    'song',
    pending.map((record) => record.trackId),
  )
  return pending.flatMap((record) => {
    const item = items.get(record.trackId)
    if (item && favorites && !favorites.findStored(item)?.some((entry) => entry.favorite)) return []
    return item
      ? [
          {
            key: record.trackId,
            record,
            item,
          },
        ]
      : []
  })
}
export type TransferRowData = ReturnType<typeof pendingTransferRows>[number]
