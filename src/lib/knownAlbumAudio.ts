import { albumTrackTitle, preferAlbumTrackAudio } from '@/api/Catalog/Catalog.AlbumTracks'
import type { CatalogItem } from '@/api/Catalog/Catalog.Schemas'
import { isMusicVideo } from '@/api/Catalog/Catalog.VideoFallback'
import { getMusicRepository } from '@/lib/musicDb/database'

const indexes = new WeakMap<
  ReturnType<typeof getMusicRepository>,
  {
    version: number
    byId: Map<string, CatalogItem[]>
    byTitle: Map<string, CatalogItem[]>
  }
>()

function add(index: Map<string, CatalogItem[]>, key: string, track: CatalogItem) {
  const existing = index.get(key)
  if (existing) existing.push(track)
  else
    index.set(key, [
      track,
    ])
}

export function preferKnownAlbumAudio(track: CatalogItem) {
  if (!isMusicVideo(track)) return track
  const repository = getMusicRepository()
  const version = repository.getCatalogVersion()
  let index = indexes.get(repository)
  if (index?.version !== version) {
    index = {
      version,
      byId: new Map(),
      byTitle: new Map(),
    }
    for (const audio of repository.readCatalogItems('song')) {
      if (audio.musicVideoType !== 'MUSIC_VIDEO_TYPE_ATV') continue
      add(index.byTitle, albumTrackTitle(audio), audio)
      for (const id of [
        audio.id,
        ...(audio.equivalentSongIds ?? []),
      ])
        add(index.byId, id, audio)
    }
    indexes.set(repository, index)
  }
  const candidates = new Set(index.byTitle.get(albumTrackTitle(track)))
  for (const id of [
    track.id,
    ...(track.equivalentSongIds ?? []),
  ]) {
    for (const audio of index.byId.get(id) ?? []) candidates.add(audio)
  }
  return preferAlbumTrackAudio(track, Array.from(candidates))
}
