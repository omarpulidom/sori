import { preferAlbumTrackAudio } from '@/api/Catalog/Catalog.AlbumTracks'
import type { CatalogItem } from '@/api/Catalog/Catalog.Schemas'
import type { VinylAlbum } from '@/components/Elements/RecentVinyls/RecentVinyls'
import { performanceRecorder } from '@/lib/diagnostics/performance'
import { measureLibraryWork } from '@/lib/diagnostics/startup'
import { downloadDatesBySet } from '@/lib/downloadIndex'
import { preferKnownAlbumAudio } from '@/lib/knownAlbumAudio'
import { getMusicRepository } from '@/lib/musicDb/database'
import {
  MUSIC_TRACK_PREFIX,
  type MusicPlaylist,
  musicTrackId,
  type TrackLibraryData,
} from '@/lib/musicDb/models'
import { artistNameKey } from '@/lib/musicReleaseAudience'
import { albumFromSong } from '@/lib/recentMusic'
import { recordingTitle, sameRecording } from '@/lib/recordingIdentity'

export type PlayerTrack = VinylAlbum & {
  albumRowKey?: string
  albumTrackNumber?: number
  playlistPosition?: number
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

export function catalogAlbumTrack(item: CatalogItem, album: CatalogItem | undefined): PlayerTrack {
  const track = catalogTrack(item)
  if (!album) return track
  return {
    ...track,
    albumId: album.id,
    albumTitle: album.title,
    artwork: album.artworkUri
      ? {
          uri: album.artworkUri,
        }
      : track.artwork,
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

export function artistDestination(artist: NonNullable<CatalogItem['artists']>[number]) {
  const kind = 'artist'
  return {
    kind,
    id: artist.id,
    catalogItem: JSON.stringify({
      provider: 'youtube-music',
      kind,
      ...artist,
    }),
  } as const
}

export function readTrackItem(id: string) {
  return id.startsWith(MUSIC_TRACK_PREFIX)
    ? getMusicRepository().getCatalogItem('song', id.slice(MUSIC_TRACK_PREFIX.length))
    : undefined
}

export function getAlbumTracks(albumId: string): PlayerTrack[] {
  const repository = getMusicRepository()
  const album = readAlbumItem(albumId)
  return repository.readAlbumCatalogTracks(albumId).map((track, index) => ({
    ...catalogAlbumTrack(preferKnownAlbumAudio(track), album),
    albumTrackNumber: index + 1,
  }))
}

type RecordingEntry = {
  id: string
  item?: CatalogItem
  albumDate?: number
  savedAlbumId?: string
  savedReleaseIds?: string[]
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
        item,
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
  const albumTracks = getMusicRepository().readTracksByAlbum(Object.keys(albumDates))
  for (const [albumId, date] of Object.entries(albumDates)) {
    for (const track of albumTracks.get(albumId) ?? []) {
      const value = entry(catalogTrackId(track), track)
      if (value.albumDate === undefined || date < value.albumDate) value.savedAlbumId = albumId
      value.savedReleaseIds ??= []
      if (value.savedReleaseIds.at(-1) !== albumId) value.savedReleaseIds.push(albumId)
      value.albumDate = oldest([
        value.albumDate,
        date,
      ])
    }
  }
  const pending = new Set([
    ...Object.keys(library.membershipById),
    ...favorites,
    ...playlistIds,
    ...downloadedIds,
  ])
  for (const id of entries.keys()) pending.delete(id)
  const songs = getMusicRepository().readCatalogByIds('song', pending)
  for (const id of pending) entry(id, songs.get(id))

  return groupRecordings(entries)
}

type Grouping = {
  groups: RecordingGroup[]
  entries: Map<string, RecordingEntry>
  byId: Map<string, RecordingGroup>
  byTitle: Map<string, Set<RecordingGroup>>
  byAlias: Map<string, RecordingGroup>
}

// Include all peers of both the old and new keys. A changed credit can split
// a group and a provider link can join two previously unrelated titles.
function updateRecordings(
  previous: Grouping,
  downloaded: ReadonlySet<string>,
  before: ReadonlySet<string>,
  catalog: ReadonlySet<string>,
) {
  const changed = new Set<string>()
  for (const id of before) if (!downloaded.has(id)) changed.add(id)
  for (const id of downloaded) if (!before.has(id)) changed.add(id)
  for (const id of catalog) if (previous.entries.has(id) || downloaded.has(id)) changed.add(id)
  const items = getMusicRepository().readCatalogByIds(
    'song',
    [
      ...changed,
    ].filter((id) => catalog.has(id) || !previous.entries.has(id)),
  )
  const entries = new Map(previous.entries)
  const affected = new Set<RecordingGroup>()
  function include(group?: RecordingGroup) {
    if (group) affected.add(group)
  }
  function expand(id: string, item?: CatalogItem) {
    include(previous.byId.get(id))
    include(previous.byAlias.get(id))
    if (!item) return
    for (const group of previous.byTitle.get(recordingTitle(item)) ?? []) include(group)
    for (const alias of item.equivalentSongIds ?? []) {
      include(previous.byId.get(musicTrackId(alias)))
      include(previous.byAlias.get(musicTrackId(alias)))
    }
  }
  for (const id of changed) {
    const old = entries.get(id)
    expand(id, old?.item)
    if (
      !downloaded.has(id) &&
      old?.membership === undefined &&
      !old?.favorite &&
      !old?.inPlaylist &&
      old?.albumDate === undefined
    ) {
      entries.delete(id)
      continue
    }
    const item = catalog.has(id) || !old ? items.get(id) : old.item
    expand(id, item)
    entries.set(id, {
      id,
      favorite: false,
      inPlaylist: false,
      ...old,
      item,
      downloaded: downloaded.has(id),
    })
  }
  // Set iteration includes groups discovered transitively while expanding.
  for (const group of affected) for (const entry of group) expand(entry.id, entry.item)
  // Download-only entries follow request order, even for out-of-order completions.
  for (const id of downloaded) {
    const entry = entries.get(id)
    if (
      entry &&
      !entry.inPlaylist &&
      !entry.favorite &&
      entry.membership === undefined &&
      entry.albumDate === undefined
    ) {
      entries.delete(id)
      entries.set(id, entry)
    }
  }
  return groupRecordings(entries, {
    previous,
    affected,
  })
}

function groupRecordings(
  entries: Map<string, RecordingEntry>,
  patch?: {
    previous: Grouping
    affected: Set<RecordingGroup>
  },
) {
  const summaries = new WeakMap<
    string[],
    {
      count: number
      artworks: PlayerTrack['artwork'][]
    }
  >()
  const groups: RecordingGroup[] = patch
    ? patch.previous.groups.filter((g) => !patch.affected.has(g))
    : []
  const retained = groups.length
  const byId = new Map<string, RecordingGroup>(patch?.previous.byId)
  const byTitle = new Map<string, Set<RecordingGroup>>(patch?.previous.byTitle)
  const byAlias = new Map<string, RecordingGroup>(patch?.previous.byAlias)
  if (patch)
    for (const group of patch.affected)
      for (const entry of group) {
        byId.delete(entry.id)
        if (entry.item) byTitle.delete(recordingTitle(entry.item))
        for (const alias of entry.item?.equivalentSongIds ?? []) byAlias.delete(musicTrackId(alias))
      }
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
  const pending = patch ? orderedEntries.filter((entry) => !byId.has(entry.id)) : orderedEntries
  pending.sort(
    (first, second) => Number(!!second.item?.durationMs) - Number(!!first.item?.durationMs),
  )
  for (const value of pending) {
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

  for (const group of groups.slice(retained))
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
    entries,
    summaries,
    byTitle,
    byAlias,
    byId,
    findStored(item: CatalogItem) {
      return confirmedGroups(catalogTrackId(item), item)[0] ?? metadataMatch(item)
    },
    find,
  }
}

// Playlist updates preserve the immutable trackIds array for presentation
// changes. Only inspect playlist headers, never traverse their tracks here.
function sameLibraryPlaylists(a: readonly MusicPlaylist[], b: readonly MusicPlaylist[]) {
  return (
    a === b ||
    (a.length === b.length &&
      a.every((list, i) => {
        const other = b[i]
        return (
          list === other ||
          (list.id === other.id &&
            list.trackIds === other.trackIds &&
            Boolean(list.removedFromLibrary) === Boolean(other.removedFromLibrary))
        )
      }))
  )
}

function samePlaylistDates(a: readonly MusicPlaylist[], b: readonly MusicPlaylist[]) {
  return (
    a === b ||
    (a.length === b.length &&
      a.every((list, i) => list.removedFromLibrary || list.addedAt === b[i].addedAt))
  )
}

// Only for recording and date consumers. Cards must subscribe to the current
// playlist objects so that their titles, covers and play order stay live.
let previousInput: readonly MusicPlaylist[] = emptyPlaylists
let libraryPlaylists: readonly MusicPlaylist[] = emptyPlaylists
export function selectLibraryPlaylists({ playlists }: { playlists: readonly MusicPlaylist[] }) {
  if (previousInput !== playlists) {
    if (
      !sameLibraryPlaylists(libraryPlaylists, playlists) ||
      !samePlaylistDates(libraryPlaylists, playlists)
    )
      libraryPlaylists = playlists
    previousInput = playlists
  }
  return libraryPlaylists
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
  const compatible = recordingIndexes.filter(
    (entry) =>
      entry.repository === repository &&
      entry.albumDates === albumDates &&
      entry.membership === library.membershipById &&
      entry.dates === library.addedAtById &&
      entry.favorites === library.favoriteIds &&
      sameLibraryPlaylists(entry.playlists, playlists),
  )
  const cached = compatible.find(
    (entry) => entry.version === version && entry.downloadedIds === downloadedIds,
  )
  if (cached) {
    performanceRecorder.hit('library_index')
    return cached.index
  }
  const prior = compatible[0]
  const changed = prior && repository.catalogChangesSince(prior.version)
  const last = recordingIndexes[0]
  const reason =
    !last || last.repository !== repository
      ? 'cold'
      : last.version !== version
        ? 'catalog'
        : last.downloadedIds !== downloadedIds
          ? 'downloads'
          : last.playlists !== playlists
            ? 'playlists'
            : 'membership'
  const index = measureLibraryWork(
    'library_index',
    (fields) => {
      const built =
        prior && changed
          ? updateRecordings(prior.index, downloadedIds, prior.downloadedIds, changed)
          : buildRecordingIndex(albumDates, library, playlists, downloadedIds)
      fields.catalogVersion = version
      fields.incremental = !!changed
      const completions = prior && repository.completedAlbumsSince(prior.version)
      if (prior && completions) {
        const cached = trackCaches.get(prior.index)
        if (cached) {
          if (!completions.size) trackCaches.set(built, cached)
          else {
            const next = new WeakMap<RecordingGroup, PlayerTrack>()
            for (const group of built.groups) {
              const track = cached.get(group)
              if (
                track &&
                !group.some((entry) => entry.savedReleaseIds?.some((id) => completions.has(id)))
              )
                next.set(group, track)
            }
            trackCaches.set(built, next)
          }
        }
        if (!completions.size) {
          const known = releaseSongsByIndex.get(prior.index)
          if (known) releaseSongsByIndex.set(built, known)
          const groups = albumGroupsByIndex.get(prior.index)
          // A track already contributing its release through a playlist, favorite
          // or explicit save only changes the latest date when downloaded.
          if (
            groups &&
            built.entries.size === prior.index.entries.size &&
            built.groups.every((group) =>
              group.every(
                (entry) =>
                  prior.index.entries.get(entry.id) === entry ||
                  (prior.index.entries.has(entry.id) &&
                    (entry.membership || entry.favorite || entry.inPlaylist)),
              ),
            )
          )
            albumGroupsByIndex.set(built, groups)
        }
        const releases = releaseCaches.get(prior.index)
        if (releases) {
          const next = completions.size ? new Map(releases) : releases
          for (const id of completions) next.delete(id)
          releaseCaches.set(built, next)
        }
      }
      fields.count = built.entries.size
      fields.cacheHit = false
      return built
    },
    changed ? 'delta' : reason,
  )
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

const trackCaches = new WeakMap<LibraryRecordingIndex, WeakMap<RecordingGroup, PlayerTrack>>()
export function getLibraryTracks(
  albumDates: Record<string, number>,
  library: TrackLibraryData,
  favoriteOnly: boolean,
  playlists: readonly MusicPlaylist[] = emptyPlaylists,
  downloadedIds: ReadonlySet<string> = emptyDownloadedIds,
) {
  return libraryTracksFromIndex(
    getLibraryRecordingIndex(albumDates, library, playlists, downloadedIds),
    favoriteOnly,
  )
}

export function libraryTracksFromIndex(index: LibraryRecordingIndex, favoriteOnly: boolean) {
  const cache = trackCaches.get(index) ?? new WeakMap<RecordingGroup, PlayerTrack>()
  trackCaches.set(index, cache)
  const missing = index.groups.filter(
    (group) =>
      !cache.has(group) &&
      recordingStatus(group).inLibrary &&
      (!favoriteOnly || group.some((e) => e.favorite)),
  )
  const dates = missing.length
    ? getMusicRepository().readLibraryDates(missing.flatMap((group) => group.map((e) => e.id)))
    : new Map<
        string,
        {
          added_at: number
          batch_position: number
        }
      >()
  const albums = getMusicRepository().readCatalogByIds(
    'album',
    new Set(missing.flatMap((group) => group.flatMap((e) => e.savedReleaseIds ?? []))),
  )
  const readRelease = (id: string) => albums.get(id)
  return index.groups.flatMap((group) => {
    const status = recordingStatus(group)
    if (!status.inLibrary || (favoriteOnly && !status.favorite)) return []
    const cached = cache.get(group)
    if (cached)
      return [
        cached,
      ]
    const representative =
      group.find((entry) => entry.item && entry.downloaded) ??
      group.find(
        (entry) => entry.item && entry.albumDate !== undefined && entry.membership !== false,
      ) ??
      group.find((entry) => entry.item && entry.membership === true) ??
      group.find((entry) => entry.item)
    if (!representative?.item) return []
    const groupedAudio = preferAlbumTrackAudio(
      representative.item,
      group.flatMap((entry) =>
        entry.item
          ? [
              entry.item,
            ]
          : [],
      ),
    )
    const displayed =
      groupedAudio === representative.item ? preferKnownAlbumAudio(groupedAudio) : groupedAudio
    const albumEntry =
      group.find((entry) => entry.savedAlbumId && entry.savedAlbumId === displayed.album?.id) ??
      group.find((entry) => entry.savedAlbumId)
    const savedAlbumId = albumEntry?.savedAlbumId
    const album = savedAlbumId ? readRelease(savedAlbumId) : undefined
    const albumCover =
      album?.releaseType === 'album' && album.artworkUri
        ? album
        : group
            .flatMap((entry) => entry.savedReleaseIds ?? [])
            .map(readRelease)
            .find((release) => release?.releaseType === 'album' && release.artworkUri)
    const track = catalogAlbumTrack(displayed, album)
    let first: ReturnType<typeof dates.get>
    for (const entry of group) {
      const date = dates.get(entry.id)
      if (
        date &&
        (!first ||
          date.added_at < first.added_at ||
          (date.added_at === first.added_at && date.batch_position < first.batch_position))
      )
        first = date
    }
    const addedAt =
      first?.added_at ??
      oldest(
        group.flatMap((entry) => [
          entry.addedAt,
          status.excluded ? undefined : entry.albumDate,
        ]),
      )
    const result = {
      ...track,
      artwork: albumCover?.artworkUri
        ? {
            uri: albumCover.artworkUri,
          }
        : track.artwork,
      id: representative.id,
      catalogItem: representative.item,
      addedAt,
      batchPosition: first?.batch_position,
    }
    cache.set(group, result)
    return [
      result,
    ]
  })
}

export function getPlaylistEditRows(id: string, tracks: readonly PlayerTrack[]) {
  const byId = new Map(
    tracks.map((track) => [
      track.id,
      track,
    ]),
  )
  return getMusicRepository()
    .readPlaylistEntries(id)
    .map((entry) => ({
      key: String(entry.id),
      index: entry.position,
      track: byId.get(entry.trackId),
    }))
}

export function getPlaylistTracks(playlist?: Pick<MusicPlaylist, 'trackIds'>): PlayerTrack[] {
  if (!playlist?.trackIds.length) return []
  const songs = getMusicRepository().readCatalogByIds('song', playlist.trackIds)
  return playlist.trackIds.flatMap((id, playlistPosition) => {
    const item = songs.get(id)
    return item
      ? [
          {
            ...catalogTrack(item),
            playlistPosition,
          },
        ]
      : []
  })
}

export function getInitialVinylIndex(albumCount: number) {
  return Math.min(1, Math.max(0, albumCount - 1))
}

// An album reached through a saved song is still a library album, but it does
// not imply membership for the rest of its catalog.
export type LibraryAlbum = ReturnType<typeof catalogAlbum> & {
  collectionView: 'library'
  equivalentAlbumIds: readonly string[]
  addedAt?: number
}

export type LibraryRecordingIndex = ReturnType<typeof getLibraryRecordingIndex>

export function playlistSummary(
  index: LibraryRecordingIndex,
  playlist: Pick<MusicPlaylist, 'trackIds'>,
) {
  const cached = index.summaries.get(playlist.trackIds)
  if (cached) return cached
  const artworks: PlayerTrack['artwork'][] = []
  let count = 0
  for (const id of playlist.trackIds) {
    const item = index.entries.get(id)?.item
    if (!item) continue
    count++
    if (artworks.length < 3) artworks.push(catalogAlbum(item).artwork)
  }
  const summary = {
    count,
    artworks,
  }
  index.summaries.set(playlist.trackIds, summary)
  return summary
}

function primarilySaved(entry: RecordingEntry, group: RecordingGroup) {
  return (
    entry.membership === true ||
    entry.favorite ||
    entry.inPlaylist ||
    entry.downloaded ||
    (entry.albumDate !== undefined && !recordingStatus(group).excluded)
  )
}

type LibraryAlbumGroup = {
  items: CatalogItem[]
  representative: CatalogItem
}

const albumGroupsByIndex = new WeakMap<LibraryRecordingIndex, LibraryAlbumGroup[]>()

function albumArtistKey(item: CatalogItem) {
  return (
    item.artists?.length
      ? item.artists.map((artist) => artist.title)
      : (item.subtitle?.split(/\s*(?:,|·|•)\s*/) ?? [])
  )
    .map(artistNameKey)
    .filter(Boolean)
    .sort()
    .join('|')
}

const releaseSongsByIndex = new WeakMap<LibraryRecordingIndex, Map<string, CatalogItem[]>>()
const releaseCaches = new WeakMap<LibraryRecordingIndex, Map<string, CatalogItem | undefined>>()
function releasesFor(index: LibraryRecordingIndex, ids: Iterable<string>) {
  let cache = releaseCaches.get(index)
  if (!cache) {
    cache = new Map()
    releaseCaches.set(index, cache)
  }
  const missing = new Set<string>()
  for (const id of ids) if (!cache.has(id)) missing.add(id)
  if (!missing.size) return cache
  const items = getMusicRepository().readCatalogByIds('album', missing)
  for (const id of missing) cache.set(id, items.get(id))
  return cache
}
// Resolve missing references too, so fallback covers and dates use the
// same snapshot even when the catalog only knows part of a release.
const appearancesByIndex = new WeakMap<
  LibraryRecordingIndex,
  Map<string, CatalogItem | undefined>
>()
function appearancesFor(index: LibraryRecordingIndex) {
  const cached = appearancesByIndex.get(index)
  if (cached) return cached
  const ids = new Set<string>()
  for (const entry of index.entries.values()) {
    if (entry.membership || entry.favorite || entry.inPlaylist || entry.downloaded) {
      for (const album of entry.item?.albumAppearances ?? []) ids.add(album.id)
    }
  }
  const resolved = releasesFor(index, ids)
  const items = new Map<string, CatalogItem | undefined>()
  for (const id of ids) items.set(id, resolved.get(id))
  appearancesByIndex.set(index, items)
  return items
}

function librarySongReleases(
  items: ReadonlyMap<string, CatalogItem | undefined>,
  song?: CatalogItem,
) {
  const original = albumFromSong(song)
  const verified = (song?.albumAppearances ?? [])
    .map((album) => items.get(album.id))
    .filter((album): album is CatalogItem => album !== undefined)
  const albums = verified.filter(
    (album) => album.releaseType === 'album' || album.releaseType === 'ep',
  )
  if (albums.length) return albums
  return original && !verified.some((album) => album.id === original.id)
    ? [
        ...verified,
        original,
      ]
    : verified
}

function libraryAlbumGroups(albumDates: Record<string, number>, index: LibraryRecordingIndex) {
  const cached = albumGroupsByIndex.get(index)
  if (cached) return cached
  const appearances = appearancesFor(index)
  const releases = new Map<string, CatalogItem | undefined>()
  function add(id: string, fallback?: CatalogItem) {
    if (!releases.get(id)) releases.set(id, fallback)
  }
  for (const id of Object.keys(albumDates)) add(id)
  for (const group of index.groups) {
    if (!recordingStatus(group).inLibrary) continue
    for (const entry of group) {
      if (!entry.membership && !entry.favorite && !entry.inPlaylist && !entry.downloaded) continue
      for (const album of librarySongReleases(appearances, entry.item)) add(album.id, album)
    }
  }

  const stored = releasesFor(index, releases.keys())
  const candidates = new Map<string, CatalogItem>()
  for (const [id, fallback] of releases) {
    const item = stored.get(id) ?? fallback
    if (item) candidates.set(id, item)
  }
  const knownSongs = releaseSongsByIndex.get(index) ?? new Map<string, CatalogItem[]>()
  releaseSongsByIndex.set(index, knownSongs)
  const credits = new Map<
    CatalogItem,
    {
      ids: string
      names: string
    }
  >()
  const byCredit = new Map<string, CatalogItem[]>()
  const bucketsByItem = new Map<CatalogItem, CatalogItem[][]>()
  const compareSongs = new Set<string>()
  function compatible(first: CatalogItem, second: CatalogItem) {
    if (first.releaseType && second.releaseType && first.releaseType !== second.releaseType)
      return false
    const a = credits.get(first)
    const b = credits.get(second)
    if (!a || !b) return false
    return a.ids && b.ids ? a.ids === b.ids : !!a.names && a.names === b.names
  }
  for (const item of candidates.values()) {
    const title = artistNameKey(item.title)
    const ids =
      item.artists
        ?.map((artist) => artist.id)
        .sort()
        .join('|') ?? ''
    const names = albumArtistKey(item)
    credits.set(item, {
      ids,
      names,
    })
    const buckets: CatalogItem[][] = []
    bucketsByItem.set(item, buckets)
    for (const key of [
      ids && `id:${ids}`,
      names && `name:${names}`,
    ]) {
      if (!key) continue
      const bucket = `${title}\0${key}`
      const peers = byCredit.get(bucket) ?? []
      for (const peer of peers) {
        if (!compatible(item, peer)) continue
        if (item.year !== undefined && peer.year !== undefined && item.year !== peer.year) continue
        compareSongs.add(item.id)
        compareSongs.add(peer.id)
      }
      buckets.push(peers)
      peers.push(item)
      byCredit.set(bucket, peers)
    }
  }
  const missing = [
    ...compareSongs,
  ].filter((id) => !knownSongs.has(id))
  if (missing.length) {
    const loaded = getMusicRepository().readReleaseSongs(missing)
    for (const id of missing) knownSongs.set(id, loaded.get(id) ?? [])
  }
  function albumSongs(id: string) {
    return knownSongs.get(id) ?? []
  }
  function equivalent(first: CatalogItem, second: CatalogItem) {
    if (!compatible(first, second)) return false
    if (first.year !== undefined && second.year !== undefined) return first.year === second.year
    return albumSongs(first.id).some((song) =>
      albumSongs(second.id).some((other) => sameRecording(song, other)),
    )
  }

  const groups: CatalogItem[][] = []
  const groupByItem = new Map<CatalogItem, CatalogItem[]>()
  for (const item of candidates.values()) {
    const possible = new Set<CatalogItem[]>()
    for (const bucket of bucketsByItem.get(item) ?? [])
      for (const peer of bucket) {
        if (peer === item) break
        const group = groupByItem.get(peer)
        if (group) possible.add(group)
      }
    const matches = [
      ...possible,
    ].filter((group) => group.every((other) => equivalent(item, other)))
    const target = matches.length === 1 ? matches[0] : []
    if (!target.length) groups.push(target)
    target.push(item)
    groupByItem.set(item, target)
  }
  function savedRecordingCount(album: CatalogItem) {
    return new Set(
      albumSongs(album.id).flatMap((item) => {
        const group = index.findStored(item)
        return group && recordingStatus(group).inLibrary
          ? [
              group,
            ]
          : []
      }),
    ).size
  }
  const result = groups.map((items) => {
    const explicitlySaved = items.filter((item) => albumDates[item.id] !== undefined)
    const choices = explicitlySaved.length ? explicitlySaved : items
    const representative =
      choices.length === 1
        ? choices[0]
        : choices.reduce((best, candidate) =>
            savedRecordingCount(candidate) > savedRecordingCount(best) ? candidate : best,
          )
    return {
      items,
      representative,
    }
  })
  albumGroupsByIndex.set(index, result)
  return result
}

const albumsByIndex = new WeakMap<
  LibraryRecordingIndex,
  {
    albums: LibraryAlbum[]
    playlists: readonly MusicPlaylist[]
  }
>()
export function libraryAlbumsFromIndex(
  albumDates: Record<string, number>,
  index: LibraryRecordingIndex,
  playlists: readonly MusicPlaylist[],
  downloadedIds: ReadonlySet<string>,
): LibraryAlbum[] {
  const cached = albumsByIndex.get(index)
  if (cached && samePlaylistDates(playlists, cached.playlists)) {
    performanceRecorder.hit('library_albums')
    return cached.albums
  }
  return measureLibraryWork(
    'library_albums',
    (fields) => {
      const appearances = appearancesFor(index)
      fields.uniqueCount = appearances.size
      fields.catalogVersion = getMusicRepository().getCatalogVersion()
      const datesByAlbum = new Map<string, number>()
      const playlistDates = new Map<string, number>()
      for (const playlist of playlists) {
        if (playlist.removedFromLibrary) continue
        for (const id of playlist.trackIds) {
          playlistDates.set(id, Math.max(playlistDates.get(id) ?? 0, playlist.addedAt))
        }
      }
      const downloadDates =
        downloadDatesBySet.get(downloadedIds) ??
        new Map(
          downloadedIds.size
            ? getMusicRepository()
                .readDownloads([
                  ...downloadedIds,
                ])
                .filter((record) => record.status === 'ready')
                .map(
                  (record) =>
                    [
                      record.trackId,
                      record.requestedAt,
                    ] as const,
                )
            : [],
        )
      function addDate(id: string, date?: number) {
        if (date !== undefined) datesByAlbum.set(id, Math.max(datesByAlbum.get(id) ?? date, date))
      }

      for (const [id, date] of Object.entries(albumDates)) addDate(id, date)
      for (const group of index.groups) {
        if (!recordingStatus(group).inLibrary) continue
        for (const entry of group) {
          if (!entry.membership && !entry.favorite && !entry.inPlaylist && !entry.downloaded)
            continue
          const dates = [
            entry.addedAt,
            entry.albumDate,
            entry.inPlaylist ? playlistDates.get(entry.id) : undefined,
            entry.downloaded ? downloadDates.get(entry.id) : undefined,
          ].filter((date): date is number => date !== undefined)
          const date = dates.length ? Math.max(...dates) : undefined
          for (const album of librarySongReleases(appearances, entry.item)) addDate(album.id, date)
        }
      }
      const albums: LibraryAlbum[] = libraryAlbumGroups(albumDates, index).map(
        ({ items, representative }) => {
          const equivalentAlbumIds = items.map((item) => item.id)
          const dates = equivalentAlbumIds.flatMap((id) => {
            const date = datesByAlbum.get(id)
            return date === undefined
              ? []
              : [
                  date,
                ]
          })
          return {
            ...catalogAlbum(representative),
            collectionView: 'library',
            equivalentAlbumIds,
            addedAt: dates.length ? Math.max(...dates) : undefined,
          }
        },
      )
      albumsByIndex.set(index, {
        albums,
        playlists,
      })
      fields.count = albums.length
      fields.cacheHit = false
      return albums
    },
    'membership',
  )
}

export function getLibraryAlbums(
  albumDates: Record<string, number>,
  library: TrackLibraryData,
  playlists: readonly MusicPlaylist[] = emptyPlaylists,
  downloadedIds: ReadonlySet<string> = emptyDownloadedIds,
) {
  return libraryAlbumsFromIndex(
    albumDates,
    getLibraryRecordingIndex(albumDates, library, playlists, downloadedIds),
    playlists,
    downloadedIds,
  )
}

export function libraryAlbumTracksFromIndex(
  albumId: string,
  albumDates: Record<string, number>,
  index: LibraryRecordingIndex,
  catalogTracks?: readonly PlayerTrack[],
): PlayerTrack[] {
  const tracks: PlayerTrack[] = []
  const represented = new Set<RecordingGroup>()
  const seenIds = new Set<string>()
  const wholeAlbum = albumDates[albumId] !== undefined
  const equivalentAlbums = libraryAlbumGroups(albumDates, index).find(({ items }) =>
    items.some((item) => item.id === albumId),
  )
  const albumIds = new Set(
    equivalentAlbums?.items.map((item) => item.id) ?? [
      albumId,
    ],
  )

  // The provider's track order takes precedence when it is available.
  for (const track of catalogTracks?.length ? catalogTracks : getAlbumTracks(albumId)) {
    const group = index.find(track.id, track.catalogItem)
    const status = recordingStatus(group ?? [])
    if (!status.inLibrary && (!wholeAlbum || status.excluded)) continue
    if (seenIds.has(track.id) || (group && represented.has(group))) continue
    tracks.push(track)
    seenIds.add(track.id)
    if (group) represented.add(group)
  }

  const album = readAlbumItem(albumId)
  // A song saved individually has no ordered album_tracks row until the album
  // has been fetched or saved. Keep those recordings visible even offline.
  for (const group of index.groups) {
    if (represented.has(group) || !recordingStatus(group).inLibrary) continue
    const entry = group.find(
      (value) =>
        ((value.item?.album && albumIds.has(value.item.album.id)) ||
          value.item?.albumAppearances?.some((album) => albumIds.has(album.id))) &&
        primarilySaved(value, group),
    )
    if (!entry?.item || seenIds.has(entry.id)) continue
    const track = catalogAlbumTrack(preferKnownAlbumAudio(entry.item), album)
    if (seenIds.has(track.id)) continue
    tracks.push(track)
    seenIds.add(track.id)
    seenIds.add(entry.id)
    represented.add(group)
  }
  return tracks
}

const recentByAlbums = new WeakMap<LibraryAlbum[], LibraryAlbum[]>()
export function recentLibraryAlbums(albums: LibraryAlbum[]) {
  const cached = recentByAlbums.get(albums)
  if (cached) return cached
  const recent = [
    ...albums,
  ]
    .sort((a, b) => (b.addedAt ?? -1) - (a.addedAt ?? -1))
    .slice(0, 6)
  recentByAlbums.set(albums, recent)
  return recent
}
