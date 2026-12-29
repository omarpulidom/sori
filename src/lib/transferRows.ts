import type { DownloadRecord } from './musicDb/models'
import type { MusicRepository } from './musicDb/repository'

export function pendingTransferRows(
  repository: MusicRepository,
  records: readonly DownloadRecord[],
) {
  const pending = records.filter((record) => record.status !== 'ready')
  const items = repository.readCatalogByIds(
    'song',
    pending.map((record) => record.trackId),
  )
  return pending.flatMap((record) => {
    const item = items.get(record.trackId)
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
