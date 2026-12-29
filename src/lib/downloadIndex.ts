import type { CatalogItem } from '@/api/Catalog/Catalog.Schemas'
import { DownloadRecordings, downloadIdentity } from './downloadRecordings'
import { getMusicRepository } from './musicDb/database'
import { type DownloadRecord, musicTrackId } from './musicDb/models'
import { recordingTitle } from './recordingIdentity'

const indexes = new WeakMap<readonly DownloadRecord[], DownloadIndex>()
export const downloadDatesBySet = new WeakMap<ReadonlySet<string>, ReadonlyMap<string, number>>()

// Recording comparisons never cross normalized titles. Keep provider links
// separate because they can connect two different titles.
class DownloadIndex {
  readonly repository = getMusicRepository()
  version = -1
  comparisons = 0
  byId = new Map<string, DownloadRecord>()
  private songs = new Map<string, CatalogItem>()
  private titles = new Map<string, Set<string>>()
  private aliases = new Map<string, Set<string>>()
  private groups = new Map<string, DownloadRecordings<CatalogItem>>()

  private link(song: CatalogItem, id: string, add: boolean) {
    function update(table: Map<string, Set<string>>, key: string) {
      const members = table.get(key) ?? new Set<string>()
      if (add) members.add(id)
      else members.delete(id)
      if (members.size) table.set(key, members)
      else table.delete(key)
    }
    const title = recordingTitle(song)
    update(this.titles, title)
    for (const alias of song.equivalentSongIds ?? []) update(this.aliases, alias)
    return title
  }
  update(
    records: readonly DownloadRecord[],
    changed?: ReadonlySet<string>,
    rows: readonly DownloadRecord[] = records,
  ) {
    const catalog = this.repository.songChangesSince(this.version)
    if (changed) for (const id of changed) this.byId.delete(id)
    for (const record of rows) this.byId.set(record.trackId, record)
    const reload = new Set<string>()
    if (!catalog) for (const id of this.byId.keys()) reload.add(id)
    else for (const id of catalog) if (this.byId.has(id)) reload.add(id)
    for (const row of rows) if (!this.songs.has(row.trackId)) reload.add(row.trackId)
    const removed = changed
      ? [
          ...changed,
        ].filter((id) => !this.byId.has(id))
      : []
    if (reload.size || removed.length) {
      const items = this.repository.readCatalogByIds('song', reload)
      let positions: Map<string, number> | undefined
      const order = (a: string, b: string) => {
        positions ??= new Map(
          records.map((r, i) => [
            r.trackId,
            i,
          ]),
        )
        return (positions.get(a) ?? 0) - (positions.get(b) ?? 0)
      }
      for (const id of [
        ...reload,
        ...removed,
      ]) {
        const old = this.songs.get(id)
        if (old) this.groups.delete(this.link(old, id, false))
        this.songs.delete(id)
        const song = items.get(id)
        if (!song) continue
        this.songs.set(id, song)
        const title = this.link(song, id, true)
        this.groups.delete(title)
        if (!changed) continue
        const reorder = (table: Map<string, Set<string>>, key: string) => {
          const members = table.get(key)
          if (members && members.size > 1)
            table.set(
              key,
              new Set(
                [
                  ...members,
                ].sort(order),
              ),
            )
        }
        reorder(this.titles, title)
        for (const alias of song.equivalentSongIds ?? []) reorder(this.aliases, alias)
      }
    }
    this.version = this.repository.getCatalogVersion()
  }

  linked(id: string) {
    const owner = this.aliases.get(id)?.values().next().value
    return this.songs.get(musicTrackId(id)) ?? (owner ? this.songs.get(owner) : undefined)
  }

  match(identity: ReturnType<typeof downloadIdentity>) {
    const { song } = identity
    for (const id of [
      song.id,
      ...(song.equivalentSongIds ?? []),
    ]) {
      const exact = this.linked(id)
      if (exact) return exact
    }
    const title = recordingTitle(song)
    let group = this.groups.get(title)
    if (!group) {
      const members = this.titles.get(title)
      if (!members) return
      group = new DownloadRecordings<CatalogItem>()
      for (const id of members) {
        const candidate = this.songs.get(id)
        if (candidate) group.add(downloadIdentity(candidate), candidate)
      }
      this.groups.set(title, group)
    }
    const before = group.comparisons
    const result = group.match(identity)
    this.comparisons += group.comparisons - before
    return result
  }
}

export function warmIndex(records: readonly DownloadRecord[]) {
  const cached = indexes.get(records)
  if (cached?.repository === getMusicRepository()) {
    if (cached.version !== cached.repository.getCatalogVersion())
      cached.update(records, new Set(), [])
    return cached
  }
}

export function downloadIndex(records: readonly DownloadRecord[]) {
  const cached = warmIndex(records)
  if (cached) return cached
  const index = new DownloadIndex()
  index.update(records)
  indexes.set(records, index)
  return index
}

// Transfer ownership. An older React snapshot can still build its own index.
export function transferIndex(
  previous: readonly DownloadRecord[],
  next: readonly DownloadRecord[],
  changed: ReadonlySet<string>,
  rows: readonly DownloadRecord[],
) {
  const index = indexes.get(previous)
  if (!index || previous === next) return
  indexes.delete(previous)
  index.update(next, changed, rows)
  indexes.set(next, index)
}
