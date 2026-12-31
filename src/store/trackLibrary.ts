import { useMemo } from 'react'
import { create } from 'zustand'
import { releaseOptions } from '@/api/Catalog/Catalog.ReleaseCache'
import type { CatalogItem } from '@/api/Catalog/Catalog.Schemas'
import { refreshLibraryArtwork } from '@/lib/artworkCache'
import { diagnosticFailure } from '@/lib/diagnostics'
import {
  emptyDownloadedIds,
  getLibraryRecordingIndex,
  libraryAlbumsFromIndex,
  libraryAlbumTracksFromIndex,
  type PlayerTrack,
  readTrackItem,
  recordingStatus,
  selectLibraryPlaylists,
} from '@/lib/musicData'
import { getMusicRepository } from '@/lib/musicDb/database'
import type { TrackLibraryData } from '@/lib/musicDb/models'
import { withMusicPersistence } from '@/lib/musicDb/persistence'
import { queryClient } from '@/lib/qc'
import { useVisibleSnapshot, useVisibleStore } from '@/lib/useVisibleStore'
import { useAlbumLibrary } from '@/store/albumLibrary'
import { usePlaylistStore } from '@/store/playlists'

type TrackLibrary = TrackLibraryData & {
  setMembership: (
    id: string,
    inLibrary: boolean,
    item?: CatalogItem,
    searchReleases?: readonly CatalogItem[],
  ) => void
  saveTracks: (tracks: readonly PlayerTrack[]) => void
  toggleFavorite: (id: string, item?: CatalogItem) => void
}

function currentRecordingIndex(state: TrackLibraryData) {
  return getLibraryRecordingIndex(
    useAlbumLibrary.getState().addedAtById,
    state,
    usePlaylistStore.getState().playlists,
  )
}

export const useTrackLibrary = create<TrackLibrary>()(
  withMusicPersistence<TrackLibrary, TrackLibraryData>(
    (set) => ({
      membershipById: {},
      addedAtById: {},
      favoriteIds: [],
      saveTracks: (tracks) => {
        getMusicRepository().rememberCatalogItems(
          tracks.flatMap((track) =>
            track.catalogItem
              ? [
                  track.catalogItem,
                ]
              : [],
          ),
        )
        set((state) => {
          const membershipById = {
            ...state.membershipById,
          }
          const addedAtById = {
            ...state.addedAtById,
          }
          const now = Date.now()
          // Include the entire batch once so equivalent songs share a representative.
          const candidates = {
            ...membershipById,
          }
          for (const track of tracks) {
            if (!(track.id in candidates)) candidates[track.id] = undefined
          }
          const index = currentRecordingIndex({
            ...state,
            membershipById: candidates,
          })
          for (const track of tracks) {
            const group = index.find(track.id, track.catalogItem) ?? []
            const id = group[0]?.id ?? track.id
            if (membershipById[id] === true || recordingStatus(group).explicitlySaved) continue
            membershipById[id] = true
            addedAtById[id] = now
          }
          return {
            membershipById,
            addedAtById,
          }
        })
      },
      setMembership: (id, inLibrary, item, searchReleases) => {
        if (item) getMusicRepository().rememberCatalogItem(item)
        let savedId: string | undefined
        const savedAt = Date.now()
        set((state) => {
          const group = currentRecordingIndex(state).find(id, item ?? readTrackItem(id)) ?? []
          const membershipById = {
            ...state.membershipById,
          }
          const addedAtById = {
            ...state.addedAtById,
          }
          if (inLibrary) {
            if (recordingStatus(group).explicitlySaved) return state
            const targetId = group[0]?.id ?? id
            membershipById[targetId] = true
            addedAtById[targetId] = savedAt
            savedId = targetId
          } else {
            for (const targetId of new Set([
              id,
              ...group.map((entry) => entry.id),
            ])) {
              membershipById[targetId] = false
              delete addedAtById[targetId]
            }
          }
          return {
            membershipById,
            addedAtById,
          }
        })
        const savedTrackId = savedId
        if (!savedTrackId) return
        const song = item ?? readTrackItem(id)
        if (song?.kind !== 'song') return
        void queryClient
          .fetchQuery(releaseOptions(song, searchReleases))
          .then(({ appearances }) => {
            if (useTrackLibrary.getState().addedAtById[savedTrackId] === savedAt)
              rememberTrackReleases(savedTrackId, appearances)
          })
          .catch((error) => {
            diagnosticFailure('catalog', 'saved_track_releases_failed', error, {}, 'warn')
          })
      },
      toggleFavorite: (id, item) => {
        if (item) getMusicRepository().rememberCatalogItem(item)
        set((state) => {
          const group = currentRecordingIndex(state).find(id, item ?? readTrackItem(id)) ?? []
          const ids = new Set([
            id,
            ...group.map((entry) => entry.id),
          ])
          return {
            favoriteIds: state.favoriteIds.some((favoriteId) => ids.has(favoriteId))
              ? state.favoriteIds.filter((favoriteId) => !ids.has(favoriteId))
              : [
                  ...state.favoriteIds,
                  group[0]?.id ?? id,
                ],
          }
        })
      },
    }),
    {
      read: () => getMusicRepository().readTrackLibrary(),
      select: ({ membershipById, addedAtById, favoriteIds }) => ({
        membershipById,
        addedAtById,
        favoriteIds,
      }),
      write: (next) => getMusicRepository().writeTrackLibrary(next),
    },
  ),
)

export function rememberTrackReleases(id: string, appearances: readonly CatalogItem[]) {
  if (!appearances.length || useTrackLibrary.getState().membershipById[id] !== true) return
  const track = readTrackItem(id)
  if (!track) return
  const repository = getMusicRepository()
  const version = repository.getCatalogVersion()
  repository.rememberCatalogItems([
    ...appearances,
    {
      ...track,
      albumAppearances: appearances.map((album) => ({
        id: album.id,
        title: album.title,
      })),
    },
  ])
  if (repository.getCatalogVersion() !== version) refreshLibraryArtwork()
}

export function useCatalogVersion(visible = true) {
  const repository = getMusicRepository()
  return useVisibleSnapshot(visible, repository.subscribeCatalog, repository.getCatalogVersion)
}

function useRecordingIndex(downloadedIds: ReadonlySet<string>, visible = true) {
  useCatalogVersion(visible)
  const membershipById = useVisibleStore(visible, useTrackLibrary, (state) => state.membershipById)
  const addedAtById = useVisibleStore(visible, useTrackLibrary, (state) => state.addedAtById)
  const favoriteIds = useVisibleStore(visible, useTrackLibrary, (state) => state.favoriteIds)
  const albums = useVisibleStore(visible, useAlbumLibrary, (state) => state.addedAtById)
  const playlists = useVisibleStore(visible, usePlaylistStore, selectLibraryPlaylists)
  return {
    index: getLibraryRecordingIndex(
      albums,
      {
        membershipById,
        addedAtById,
        favoriteIds,
      },
      playlists,
      downloadedIds,
    ),
    albums,
    playlists,
  }
}

function trackStatus(
  track: PlayerTrack | undefined,
  index: ReturnType<typeof getLibraryRecordingIndex>,
  albums: Record<string, number>,
) {
  const group = track
    ? (index.find(track.id, track.catalogItem ?? readTrackItem(track.id)) ?? [])
    : []
  const status = recordingStatus(group)
  return {
    ...status,
    inLibrary:
      status.inLibrary ||
      (!status.excluded && !!track?.albumId && albums[track.albumId] !== undefined),
  }
}

export function useTrackLibraryStatus(
  track?: PlayerTrack,
  downloadedIds: ReadonlySet<string> = emptyDownloadedIds,
) {
  const { index, albums } = useRecordingIndex(downloadedIds)
  return trackStatus(track, index, albums)
}

export function useTrackLibraryStatusReader(downloadedIds: ReadonlySet<string>, visible: boolean) {
  const { index, albums } = useRecordingIndex(downloadedIds, visible)
  return useMemo(() => {
    const statuses = new WeakMap<PlayerTrack, ReturnType<typeof trackStatus>>()
    return (track: PlayerTrack) => {
      const cached = statuses.get(track)
      if (cached) return cached
      const status = trackStatus(track, index, albums)
      statuses.set(track, status)
      return status
    }
  }, [
    index,
    albums,
  ])
}

export function useTracksOutsideLibrary(
  tracks: readonly PlayerTrack[],
  downloadedIds: ReadonlySet<string>,
) {
  const { index, albums } = useRecordingIndex(downloadedIds)
  return useMemo(
    () => tracks.filter((track) => !trackStatus(track, index, albums).inLibrary),
    [
      tracks,
      index,
      albums,
    ],
  )
}

export function useLibraryAlbums(downloadedIds: ReadonlySet<string>, visible = true) {
  const { index, albums, playlists } = useRecordingIndex(downloadedIds, visible)
  return {
    index,
    libraryAlbums: libraryAlbumsFromIndex(albums, index, playlists, downloadedIds),
  }
}

export function isAlbumCatalogInLibrary(
  catalogTracks: readonly PlayerTrack[] | undefined,
  index: ReturnType<typeof getLibraryRecordingIndex>,
  albums: Record<string, number>,
) {
  return (
    !!catalogTracks?.length &&
    catalogTracks.every((track) => trackStatus(track, index, albums).inLibrary)
  )
}

export function useLibraryAlbumContents(
  albumId: string | undefined,
  catalogTracks: readonly PlayerTrack[] | undefined,
  downloadedIds: ReadonlySet<string>,
  libraryView: boolean,
  visible = true,
) {
  const { index, albums } = useRecordingIndex(downloadedIds, visible)
  return useMemo(
    () => ({
      tracks:
        libraryView && albumId
          ? libraryAlbumTracksFromIndex(albumId, albums, index, catalogTracks)
          : undefined,
      coversCatalog: !!albumId && isAlbumCatalogInLibrary(catalogTracks, index, albums),
    }),
    [
      albumId,
      albums,
      index,
      catalogTracks,
      libraryView,
    ],
  )
}
