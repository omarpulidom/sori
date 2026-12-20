import { create } from 'zustand'
import { createJSONStorage, persist } from 'zustand/middleware'
import type { CatalogItem } from '@/api/Catalog/Catalog.Schemas'
import {
  catalogTrackId,
  getPlaylistAlbumTrack,
  getPlaylistTracks,
} from '@/assets/mock/playerTracks'
import { mockPlaylists, type RecentPlaylist } from '@/assets/mock/playlists'
import { zustandMMKVStorage } from '@/lib/mmkv'

type PlaylistState = {
  playlists: RecentPlaylist[]
  markPlayed: (id: string) => void
  addTracks: (id: string, trackIds: readonly string[], songs?: readonly CatalogItem[]) => void
  addCatalogSongs: (id: string, songs: readonly CatalogItem[]) => void
  saveCatalogPlaylist: (item: CatalogItem, songs: readonly CatalogItem[]) => string
  removeTrack: (id: string, trackId: string) => void
  toggleFavorite: (id: string) => void
  rename: (id: string, title: string) => void
  removeFromLibrary: (id: string) => void
}

export const usePlaylistStore = create<PlaylistState>()(
  persist(
    (set) => ({
      playlists: mockPlaylists,
      addCatalogSongs: (id, songs) =>
        set((state) => ({
          playlists: state.playlists.map((playlist) => {
            if (playlist.id !== id || playlist.removedFromLibrary) return playlist
            const existing = new Set(getPlaylistTracks(playlist).map((track) => track.id))
            const additions = [
              ...new Map(
                songs
                  .filter((song) => song.kind === 'song' && !existing.has(catalogTrackId(song)))
                  .map((song) => [
                    song.id,
                    song,
                  ]),
              ).values(),
            ]
            if (!additions.length) return playlist
            return {
              ...playlist,
              catalogSongs: [
                ...(playlist.catalogSongs ?? []),
                ...additions,
              ],
              trackIds: [
                ...(playlist.trackIds ?? []),
                ...additions.map(catalogTrackId),
              ],
              updatedAt: Date.now(),
            }
          }),
        })),
      saveCatalogPlaylist: (item, songs) => {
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
        set((state) => {
          const existing = state.playlists.find((playlist) => playlist.id === id)
          if (existing)
            return {
              playlists: state.playlists.map((playlist) =>
                playlist.id === id
                  ? {
                      ...playlist,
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
                trackAlbumIds: [],
                trackIds: tracks.map(catalogTrackId),
                catalogSongs: tracks,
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
      addTracks: (id, trackIds, songs = []) =>
        set((state) => ({
          playlists: state.playlists.map((playlist) => {
            if (playlist.id !== id || playlist.removedFromLibrary) return playlist
            const existing = new Set(getPlaylistTracks(playlist).map((track) => track.id))
            const additions = [
              ...new Set(trackIds),
            ].filter((trackId) => !existing.has(trackId))
            if (!additions.length) return playlist
            const catalogSongs = [
              ...state.playlists.flatMap((item) => item.catalogSongs ?? []),
              ...songs,
            ]
            const remoteAdditions = [
              ...new Map(
                catalogSongs
                  .filter((song) => additions.includes(catalogTrackId(song)))
                  .map((song) => [
                    song.id,
                    song,
                  ]),
              ).values(),
            ]
            return {
              ...playlist,
              catalogSongs: [
                ...(playlist.catalogSongs ?? []),
                ...remoteAdditions,
              ],
              trackIds: [
                ...(playlist.trackIds ?? []),
                ...additions,
              ],
              updatedAt: Date.now(),
            }
          }),
        })),
      removeTrack: (id, trackId) =>
        set((state) => ({
          playlists: state.playlists.map((playlist) => {
            if (playlist.id !== id) return playlist
            const trackAlbumIds = playlist.trackAlbumIds.filter(
              (albumId) => getPlaylistAlbumTrack(albumId)?.id !== trackId,
            )
            const trackIds = playlist.trackIds?.filter((item) => item !== trackId)
            if (
              trackAlbumIds.length === playlist.trackAlbumIds.length &&
              trackIds?.length === playlist.trackIds?.length
            )
              return playlist

            return {
              ...playlist,
              trackAlbumIds,
              trackIds,
              catalogSongs: playlist.catalogSongs?.filter(
                (item) => catalogTrackId(item) !== trackId,
              ),
              updatedAt: Date.now(),
            }
          }),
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
      name: 'sori-playlists',
      version: 4,
      migrate: (persistedState) => {
        const state = persistedState as
          | {
              playlists: (Omit<RecentPlaylist, 'addedAt' | 'updatedAt'> &
                Partial<Pick<RecentPlaylist, 'addedAt' | 'updatedAt'>>)[]
            }
          | undefined
        if (!state || !Array.isArray(state.playlists))
          return {
            playlists: mockPlaylists,
          }

        return {
          playlists: state.playlists.map((playlist, index) => {
            const seed = mockPlaylists.find((item) => item.id === playlist.id)
            const addedAt = playlist.addedAt ?? seed?.addedAt ?? playlist.lastPlayedAt ?? -index
            return {
              id: playlist.id,
              title: playlist.title,
              trackAlbumIds: playlist.trackAlbumIds,
              trackIds: playlist.trackIds,
              catalogSongs: playlist.catalogSongs,
              isFavorite: playlist.isFavorite,
              removedFromLibrary: playlist.removedFromLibrary,
              lastPlayedAt: playlist.lastPlayedAt,
              addedAt,
              updatedAt: playlist.updatedAt ?? seed?.updatedAt ?? addedAt,
            }
          }),
        }
      },
      storage: createJSONStorage(() => zustandMMKVStorage),
      partialize: (state) => ({
        playlists: state.playlists,
      }),
    },
  ),
)
