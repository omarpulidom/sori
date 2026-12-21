import type { CatalogItem } from '@/api/Catalog/Catalog.Schemas'
import type { VinylAlbum } from '@/components/Elements/RecentVinyls/RecentVinyls'
import { getMusicRepository } from '@/lib/musicDb/database'
import {
  MUSIC_TRACK_PREFIX,
  type MusicPlaylist,
  musicTrackId,
  type TrackLibraryData,
} from '@/lib/musicDb/models'
import { recordingTitle, sameRecording } from '@/lib/recordingIdentity'

export type PlayerTrack = VinylAlbum & {
  albumId: string
  albumTitle: string
  durationMs: number
}

export type RecentMusicEntry = {
  kind: 'album' | 'artist'
  id: string
}

export function catalogTrackId(item: CatalogItem) {
  return musicTrackId(item.id)
}

export function catalogAlbum(item: CatalogItem): VinylAlbum & {
  year?: number
  releaseType?: CatalogItem['releaseType']
} {
  return {
    id: item.id,
    title: item.title,
    artist:
      item.subtitle ||
      (item.kind === 'song'
        ? 'Canción'
        : item.kind === 'artist'
          ? 'Artista'
          : item.kind === 'playlist'
            ? 'Playlist'
            : 'Álbum'),
    artwork: item.artworkUri
      ? {
          uri: item.artworkUri,
        }
      : require('../assets/images/vinyl-record.png'),
    catalogItem: item,
    year: item.year,
    releaseType: item.releaseType,
  }
}

export function catalogTrack(item: CatalogItem): PlayerTrack {
  return {
    ...catalogAlbum(item),
    id: catalogTrackId(item),
    albumId: item.album?.id ?? '',
    albumTitle: item.album?.title ?? '',
    durationMs: item.durationMs ?? 0,
  }
}

export function catalogMusicItem(item: CatalogItem): VinylAlbum | PlayerTrack {
  return item.kind === 'song' ? catalogTrack(item) : catalogAlbum(item)
}

export function readAlbumItem(id: string) {
  return getMusicRepository().getCatalogItem('album', id)
}

export function readArtistItem(id: string) {
  return getMusicRepository().getCatalogItem('artist', id)
}

export function readTrackItem(id: string) {
  return id.startsWith(MUSIC_TRACK_PREFIX)
    ? getMusicRepository().getCatalogItem('song', id.slice(MUSIC_TRACK_PREFIX.length))
    : undefined
}

export function getAlbumTracks(albumId: string): PlayerTrack[] {
  return getMusicRepository().readAlbumCatalogTracks(albumId).map(catalogTrack)
}

type RecordingEntry = {
  id: string
  item?: CatalogItem
  albumDate?: number
  membership?: boolean
  addedAt?: number
  favorite: boolean
  inPlaylist: boolean
  downloaded: boolean
}

type RecordingGroup = RecordingEntry[]
const emptyPlaylists: readonly MusicPlaylist[] = []
export const emptyDownloadedIds: ReadonlySet<string> = new Set()

export function recordingStatus(group: readonly RecordingEntry[]) {
  const favorite = group.some((entry) => entry.favorite)
  const inPlaylist = group.some((entry) => entry.inPlaylist)
  const downloaded = group.some((entry) => entry.downloaded)
  const explicitlySaved = group.some((entry) => entry.membership === true)
  const excluded = group.some((entry) => entry.membership === false)
  const inherited = !excluded && group.some((entry) => entry.albumDate !== undefined)
  return {
    favorite,
    inPlaylist,
    downloaded,
    explicitlySaved,
    excluded,
    inLibrary: favorite || inPlaylist || downloaded || explicitlySaved || inherited,
  }
}

function oldest(dates: (number | undefined)[]) {
  return dates.reduce<number | undefined>(
    (result, date) =>
      date === undefined ? result : result === undefined ? date : Math.min(result, date),
    undefined,
  )
}

function buildRecordingIndex(
  albumDates: Record<string, number>,
  library: TrackLibraryData,
  playlists: readonly MusicPlaylist[],
  downloadedIds: ReadonlySet<string>,
) {
  const entries = new Map<string, RecordingEntry>()
  const favorites = new Set(library.favoriteIds)
  const playlistIds = new Set(
    playlists
      .filter((playlist) => !playlist.removedFromLibrary)
      .flatMap((playlist) => playlist.trackIds),
  )
  function entry(id: string, item?: CatalogItem) {
    let result = entries.get(id)
    if (!result) {
      result = {
        id,
        item: item ?? readTrackItem(id),
        membership: library.membershipById[id],
        addedAt: library.addedAtById[id],
        favorite: favorites.has(id),
        inPlaylist: playlistIds.has(id),
        downloaded: downloadedIds.has(id),
      }
      entries.set(id, result)
    }
    return result
  }
  // Prefer the saved album recording as the representative, while retaining every source ID.
  for (const [albumId, date] of Object.entries(albumDates)) {
    for (const track of getAlbumTracks(albumId)) {
      const value = entry(track.id, track.catalogItem)
      value.albumDate = oldest([
        value.albumDate,
        date,
      ])
    }
  }
  for (const id of new Set([
    ...Object.keys(library.membershipById),
    ...favorites,
    ...playlistIds,
    ...downloadedIds,
  ]))
    entry(id)

  const groups: RecordingGroup[] = []
  const byId = new Map<string, RecordingGroup>()
  const byTitle = new Map<string, Set<RecordingGroup>>()
  const byAlias = new Map<string, RecordingGroup>()
  function confirmedGroups(id: string, item?: CatalogItem) {
    const matches = new Set<RecordingGroup>()
    for (const key of [
      id,
      ...(item?.equivalentSongIds ?? []).map(musicTrackId),
    ]) {
      const actual = byId.get(key)
      const linked = byAlias.get(key)
      if (actual) matches.add(actual)
      if (linked) matches.add(linked)
    }
    return [
      ...matches,
    ]
  }

  function metadataMatch(item?: CatalogItem) {
    if (!item) return undefined
    const candidates = [
      ...(byTitle.get(recordingTitle(item)) ?? []),
    ]
    const matches = candidates.filter((group) => {
      const representative =
        group.find(
          (entry) => entry.item?.musicVideoType === 'MUSIC_VIDEO_TYPE_ATV' && entry.item.durationMs,
        ) ??
        group.find((entry) => entry.albumDate !== undefined && entry.item?.durationMs) ??
        group.find((entry) => entry.item?.durationMs) ??
        group.find((entry) => entry.item)
      return representative?.item && sameRecording(item, representative.item)
    })
    return matches.length === 1 ? matches[0] : undefined
  }

  function register(value: RecordingEntry, group: RecordingGroup) {
    byId.set(value.id, group)
    if (!value.item) return
    const title = recordingTitle(value.item)
    const candidates = byTitle.get(title) ?? new Set<RecordingGroup>()
    candidates.add(group)
    byTitle.set(title, candidates)
    for (const alias of value.item.equivalentSongIds ?? []) byAlias.set(musicTrackId(alias), group)
  }

  // Resolve known-duration recordings first so incomplete metadata cannot pick
  // one of several already saved versions just because it was encountered first.
  const orderedEntries = [
    ...entries.values(),
  ]
  const entryOrder = new Map(
    orderedEntries.map((entry, position) => [
      entry.id,
      position,
    ]),
  )
  orderedEntries.sort(
    (first, second) => Number(!!second.item?.durationMs) - Number(!!first.item?.durationMs),
  )
  for (const value of orderedEntries) {
    const confirmed = confirmedGroups(value.id, value.item)
    let group = confirmed[0] ?? metadataMatch(value.item)
    if (!group) {
      group = []
      groups.push(group)
    }
    // A provider-confirmed link can connect recordings that previously had insufficient metadata.
    for (const merged of confirmed.slice(1)) {
      groups.splice(groups.indexOf(merged), 1)
      for (const member of merged) {
        if (member.item) byTitle.get(recordingTitle(member.item))?.delete(merged)
        group.push(member)
        register(member, group)
      }
    }
    group.push(value)
    register(value, group)
  }

  for (const group of groups)
    group.sort(
      (first, second) => (entryOrder.get(first.id) ?? 0) - (entryOrder.get(second.id) ?? 0),
    )
  groups.sort(
    (first, second) => (entryOrder.get(first[0].id) ?? 0) - (entryOrder.get(second[0].id) ?? 0),
  )

  const knownItems = new Map<string, CatalogItem | undefined>()
  function find(id: string, item?: CatalogItem): RecordingGroup | undefined {
    const confirmed = confirmedGroups(id, item)[0]
    if (confirmed) return confirmed
    // Search results may omit the provider links already obtained during playback.
    if (!knownItems.has(id)) knownItems.set(id, readTrackItem(id))
    const known = knownItems.get(id)
    return confirmedGroups(id, known)[0] ?? metadataMatch(item) ?? metadataMatch(known)
  }

  return {
    groups,
    find,
  }
}

let recordingIndexes: {
  repository: ReturnType<typeof getMusicRepository>
  version: number
  albumDates: Record<string, number>
  membership: TrackLibraryData['membershipById']
  dates: TrackLibraryData['addedAtById']
  favorites: TrackLibraryData['favoriteIds']
  playlists: readonly MusicPlaylist[]
  downloadedIds: ReadonlySet<string>
  index: ReturnType<typeof buildRecordingIndex>
}[] = []

export function getLibraryRecordingIndex(
  albumDates: Record<string, number>,
  library: TrackLibraryData,
  playlists: readonly MusicPlaylist[] = emptyPlaylists,
  downloadedIds: ReadonlySet<string> = emptyDownloadedIds,
) {
  const repository = getMusicRepository()
  const version = repository.getCatalogVersion()
  const cached = recordingIndexes.find(
    (entry) =>
      entry.repository === repository &&
      entry.version === version &&
      entry.albumDates === albumDates &&
      entry.membership === library.membershipById &&
      entry.dates === library.addedAtById &&
      entry.favorites === library.favoriteIds &&
      entry.playlists === playlists &&
      entry.downloadedIds === downloadedIds,
  )
  if (cached) return cached.index
  const index = buildRecordingIndex(albumDates, library, playlists, downloadedIds)
  recordingIndexes = [
    {
      repository,
      version,
      albumDates,
      membership: library.membershipById,
      dates: library.addedAtById,
      favorites: library.favoriteIds,
      playlists,
      downloadedIds,
      index,
    },
    ...recordingIndexes.filter(
      (entry) => entry.repository === repository && entry.version === version,
    ),
  ].slice(0, 4)
  return index
}

export function getLibraryTracks(
  albumDates: Record<string, number>,
  library: TrackLibraryData,
  favoriteOnly: boolean,
  playlists: readonly MusicPlaylist[] = emptyPlaylists,
  downloadedIds: ReadonlySet<string> = emptyDownloadedIds,
) {
  return getLibraryRecordingIndex(albumDates, library, playlists, downloadedIds).groups.flatMap(
    (group) => {
      const status = recordingStatus(group)
      if (!status.inLibrary || (favoriteOnly && !status.favorite)) return []
      const representative =
        group.find((entry) => entry.item && entry.downloaded) ??
        group.find(
          (entry) => entry.item && entry.albumDate !== undefined && entry.membership !== false,
        ) ??
        group.find((entry) => entry.item && entry.membership === true) ??
        group.find((entry) => entry.item)
      if (!representative?.item) return []
      const addedAt =
        oldest(group.map((entry) => entry.addedAt)) ??
        (status.excluded ? undefined : oldest(group.map((entry) => entry.albumDate)))
      return [
        {
          ...catalogTrack(representative.item),
          addedAt,
        },
      ]
    },
  )
}

export function getPlaylistTracks(playlist?: Pick<MusicPlaylist, 'trackIds'>): PlayerTrack[] {
  return (playlist?.trackIds ?? []).flatMap((id) => {
    const item = readTrackItem(id)
    return item
      ? [
          catalogTrack(item),
        ]
      : []
  })
}

export function getInitialVinylIndex(albumCount: number) {
  return Math.min(1, Math.max(0, albumCount - 1))
}

export function savedHomeAlbums(addedAtById: Record<string, number>) {
  return Object.keys(addedAtById)
    .sort((a, b) => addedAtById[b] - addedAtById[a])
    .flatMap((id) => {
      const item = readAlbumItem(id)
      return item
        ? [
            catalogAlbum(item),
          ]
        : []
    })
    .slice(0, 6)
}
