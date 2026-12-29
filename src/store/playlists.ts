import { create } from 'zustand'
import type { CatalogItem } from '@/api/Catalog/Catalog.Schemas'
import { catalogTrackId, readTrackItem } from '@/lib/musicData'
import { getMusicRepository } from '@/lib/musicDb/database'
import type { PlaylistData, PlaylistDetails } from '@/lib/musicDb/models'
import { withMusicPersistence } from '@/lib/musicDb/persistence'

type PlaylistState = PlaylistData & {
  markPlayed: (id: string) => void
  finishImport: (id: string, details: PlaylistDetails, songs: CatalogItem[]) => string
  createPlaylist: (details: PlaylistDetails, songs?: readonly CatalogItem[]) => string
  updatePlaylist: (id: string, details: PlaylistDetails) => void
  moveTrack: (id: string, from: number, to: number) => void
  addTracks: (id: string, trackIds: readonly string[], songs?: readonly CatalogItem[]) => void
  addCatalogSongs: (id: string, songs: readonly CatalogItem[]) => void
  saveCatalogPlaylist: (item: CatalogItem, songs: readonly CatalogItem[]) => string
  removeTrack: (id: string, trackId: string) => void
  removeTrackAt: (id: string, index: number) => void
  toggleFavorite: (id: string) => void
  rename: (id: string, title: string) => void
  removeFromLibrary: (id: string) => void
  restoreToLibrary: (id: string) => void
}

export const usePlaylistStore = create<PlaylistState>()(
  withMusicPersistence<PlaylistState, PlaylistData>(
    (set, get) => ({
      playlists: [],
      finishImport: (id, details, songs) => {
        const repository = getMusicRepository()
        const playlistId = repository.finishPlaylistImport(id, details, songs)
        set(repository.readPlaylists())
        return playlistId
      },
      createPlaylist: (details, songs = []) => {
        const title = details.title.trim()
        if (!title) throw new Error('Escribe un nombre para la playlist.')
        const now = Date.now()
        const tracks = songs.filter((song) => song.kind === 'song')
        getMusicRepository().rememberCatalogItems(tracks)
        let id = `local:playlist:${now.toString(36)}:${Math.random().toString(36).slice(2)}`
        while (get().playlists.some((playlist) => playlist.id === id)) id += '0'
        set((state) => ({
          playlists: [
            ...state.playlists,
            {
              title,
              artworkUri: details.artworkUri,
              id,
              trackIds: [
                ...new Set(tracks.map(catalogTrackId)),
              ],
              addedAt: now,
              updatedAt: now,
              lastPlayedAt: 0,
            },
          ],
        }))
        return id
      },
      updatePlaylist: (id, details) => {
        const title = details.title.trim()
        if (!title) throw new Error('Escribe un nombre para la playlist.')
        if (!get().playlists.some((playlist) => playlist.id === id && !playlist.removedFromLibrary))
          throw new Error('Playlist no disponible.')
        set((state) => ({
          playlists: state.playlists.map((playlist) =>
            playlist.id === id &&
            (playlist.title !== title || playlist.artworkUri !== details.artworkUri)
              ? {
                  ...playlist,
                  title,
                  artworkUri: details.artworkUri,
                  updatedAt: Date.now(),
                }
              : playlist,
          ),
        }))
      },
      moveTrack: (id, from, to) =>
        set((state) => ({
          playlists: state.playlists.map((playlist) => {
            if (
              playlist.id !== id ||
              playlist.removedFromLibrary ||
              from === to ||
              !Number.isInteger(from) ||
              !Number.isInteger(to) ||
              from < 0 ||
              to < 0 ||
              from >= playlist.trackIds.length ||
              to >= playlist.trackIds.length
            )
              return playlist
            const trackIds = [
              ...playlist.trackIds,
            ]
            const [trackId] = trackIds.splice(from, 1)
            trackIds.splice(to, 0, trackId)
            return {
              ...playlist,
              trackIds,
              updatedAt: Date.now(),
            }
          }),
        })),
      addCatalogSongs: (id, songs) =>
        get().addTracks(
          id,
          songs.filter((song) => song.kind === 'song').map(catalogTrackId),
          songs,
        ),
      saveCatalogPlaylist: (item, songs) => {
        getMusicRepository().rememberCatalogItem(item)
        const id = `youtube-music:playlist:${item.id}`
        const tracks = [
          ...new Map(
            songs
              .filter((song) => song.kind === 'song')
              .map((song) => [
                song.id,
                song,
              ]),
          ).values(),
        ]
        getMusicRepository().rememberCatalogItems(tracks)
        set((state) => {
          const existing = state.playlists.find((playlist) => playlist.id === id)
          if (existing)
            return {
              playlists: state.playlists.map((playlist) =>
                playlist.id === id && playlist.removedFromLibrary
                  ? {
                      ...playlist,
                      addedAt: Date.now(),
                      removedFromLibrary: false,
                    }
                  : playlist,
              ),
            }
          const now = Date.now()
          return {
            playlists: [
              ...state.playlists,
              {
                id,
                title: item.title,
                trackIds: tracks.map(catalogTrackId),
                artworkUri: item.artworkUri,
                addedAt: now,
                updatedAt: now,
                lastPlayedAt: 0,
              },
            ],
          }
        })
        return id
      },
      toggleFavorite: (id) =>
        set((state) => ({
          playlists: state.playlists.map((playlist) =>
            playlist.id === id
              ? {
                  ...playlist,
                  isFavorite: !playlist.isFavorite,
                }
              : playlist,
          ),
        })),
      rename: (id, title) => {
        const name = title.trim()
        if (!name) return
        set((state) => ({
          playlists: state.playlists.map((playlist) =>
            playlist.id === id && playlist.title !== name
              ? {
                  ...playlist,
                  title: name,
                  updatedAt: Date.now(),
                }
              : playlist,
          ),
        }))
      },
      removeFromLibrary: (id) =>
        set((state) => ({
          playlists: state.playlists.map((playlist) =>
            playlist.id === id
              ? {
                  ...playlist,
                  removedFromLibrary: true,
                }
              : playlist,
          ),
        })),
      restoreToLibrary: (id) =>
        set((state) => ({
          playlists: state.playlists.map((playlist) =>
            playlist.id === id && playlist.removedFromLibrary
              ? {
                  ...playlist,
                  addedAt: Date.now(),
                  removedFromLibrary: false,
                }
              : playlist,
          ),
        })),
      addTracks: (id, trackIds, songs = []) => {
        getMusicRepository().rememberCatalogItems(songs.filter((song) => song.kind === 'song'))
        set((state) => ({
          playlists: state.playlists.map((playlist) => {
            if (playlist.id !== id || playlist.removedFromLibrary) return playlist
            const additions = [
              ...new Set(trackIds),
            ].filter((trackId) => !playlist.trackIds.includes(trackId) && readTrackItem(trackId))
            if (!additions.length) return playlist
            return {
              ...playlist,
              trackIds: [
                ...playlist.trackIds,
                ...additions,
              ],
              updatedAt: Date.now(),
            }
          }),
        }))
      },
      removeTrackAt: (id, index) =>
        set((state) => ({
          playlists: state.playlists.map((playlist) =>
            playlist.id === id &&
            !playlist.removedFromLibrary &&
            Number.isInteger(index) &&
            index >= 0 &&
            index < playlist.trackIds.length
              ? {
                  ...playlist,
                  trackIds: playlist.trackIds.filter((_, position) => position !== index),
                  updatedAt: Date.now(),
                }
              : playlist,
          ),
        })),
      removeTrack: (id, trackId) =>
        set((state) => ({
          playlists: state.playlists.map((playlist) =>
            playlist.id === id && playlist.trackIds.includes(trackId)
              ? {
                  ...playlist,
                  trackIds: playlist.trackIds.filter((item) => item !== trackId),
                  updatedAt: Date.now(),
                }
              : playlist,
          ),
        })),
      markPlayed: (id) =>
        set((state) => ({
          playlists: state.playlists.map((playlist) =>
            playlist.id === id
              ? {
                  ...playlist,
                  lastPlayedAt: Date.now(),
                }
              : playlist,
          ),
        })),
    }),
    {
      read: () => getMusicRepository().readPlaylists(),
      select: ({ playlists }) => ({
        playlists,
      }),
      write: (next, previous) => getMusicRepository().writePlaylists(next, previous),
    },
  ),
)

export function useTrackInSavedPlaylist(trackId?: string) {
  return usePlaylistStore(
    (state) =>
      !!trackId &&
      state.playlists.some(
        (playlist) => !playlist.removedFromLibrary && playlist.trackIds.includes(trackId),
      ),
  )
}
