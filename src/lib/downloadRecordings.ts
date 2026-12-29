import type { CatalogItem } from '@/api/Catalog/Catalog.Schemas'
import { artistKey, recordingTitle, sameRecording } from './recordingIdentity'

export function downloadIdentity(song: CatalogItem) {
  const ids = song.artists?.map((artist) => artist.id).sort()
  const title = recordingTitle(song)
  const credit = artistKey(song)
  return {
    song,
    ids:
      ids?.length && ids.every(Boolean)
        ? JSON.stringify([
            title,
            ids,
          ])
        : undefined,
    names: credit
      ? JSON.stringify([
          title,
          credit,
        ])
      : undefined,
    bucket: song.durationMs ? Math.floor(song.durationMs / 3000) : undefined,
  }
}

type Identity = ReturnType<typeof downloadIdentity>
type Entry<T> = {
  value: T
  song: CatalogItem
  order: number
}

// Keep exact IDs ahead of aliases. Buckets only narrow the search. sameRecording
// still decides across bucket boundaries and for fallback credits.
export class DownloadRecordings<T> {
  private ids = new Map<string, T>()
  private aliases = new Map<string, T>()
  private buckets = new Map<string, Map<number, Entry<T>[]>>()
  private albums = new Map<string, Entry<T> | null>()
  private unknown = new Map<string, Entry<T> | null>()
  private possibilities = new Map<string, CatalogItem>()
  private order = 0
  comparisons = 0

  link(song: CatalogItem, value: T) {
    this.ids.set(song.id, value)
    for (const id of song.equivalentSongIds ?? [])
      if (!this.aliases.has(id)) this.aliases.set(id, value)
  }
  byId(id: string) {
    return this.ids.get(id) ?? this.aliases.get(id)
  }
  private confirmed(song: CatalogItem) {
    const exact = this.byId(song.id)
    if (exact) return exact
    for (const alias of song.equivalentSongIds ?? []) {
      const linked = this.byId(alias)
      if (linked) return linked
    }
  }
  add(identity: Identity, value: T) {
    const { song, ids, names, bucket } = identity
    this.link(song, value)
    const entry = {
      value,
      song,
      order: this.order++,
    }
    if (ids && (bucket === undefined || song.album)) {
      const table = bucket === undefined ? this.unknown : this.albums
      const previous = table.get(ids)
      if (previous === undefined) table.set(ids, entry)
      else if (previous?.value !== value) table.set(ids, null)
    }
    if (bucket === undefined) return
    function insert(table: Map<string, Map<number, Entry<T>[]>>, key: string, bin: number) {
      const bins = table.get(key) ?? new Map<number, Entry<T>[]>()
      const entries = bins.get(bin) ?? []
      entries.push(entry)
      bins.set(bin, entries)
      table.set(key, bins)
    }
    if (ids) insert(this.buckets, ids, bucket)
    if (names) insert(this.buckets, (ids ? 'full:' : 'text:') + names, bucket)
  }
  // An already downloaded item with no duration must not absorb two distinct
  // album versions in a later request. Inspect all possibilities before choosing.
  considerAlbum({ song, ids, bucket }: Identity) {
    if (!ids || bucket === undefined || !song.album || !this.unknown.get(ids)) return
    const first = this.possibilities.get(ids)
    if (!first) this.possibilities.set(ids, song)
    else if (!sameRecording(first, song)) this.unknown.set(ids, null)
  }

  match(identity: Identity) {
    const { song, ids, names, bucket } = identity
    const linked = this.confirmed(song)
    if (linked) return linked
    const matches = (entry: Entry<T>) => {
      this.comparisons++
      return sameRecording(entry.song, song)
    }
    if (bucket === undefined) {
      const album = ids && this.albums.get(ids)
      return album && matches(album) ? album.value : undefined
    }
    let best: Entry<T> | undefined
    const search = (key: string) => {
      const bins = this.buckets.get(key)
      if (!bins) return
      for (let bin = bucket - 1; bin <= bucket + 1; bin++) {
        for (const entry of bins.get(bin) ?? []) {
          if (best && best.order <= entry.order) break
          if (matches(entry)) {
            best = entry
            break
          }
        }
      }
    }
    if (ids) search(ids)
    if (names) {
      search(`text:${names}`)
      if (!ids) search(`full:${names}`)
    }
    if (best) return best.value
    const missing = ids && song.album && this.unknown.get(ids)
    return missing && matches(missing) ? missing.value : undefined
  }
}
