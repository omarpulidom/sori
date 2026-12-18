import { create } from 'zustand'
import { createJSONStorage, persist } from 'zustand/middleware'
import { getPlaylistAlbumTrack, getPlaylistTracks } from '@/assets/mock/playerTracks'
import { mockPlaylists, type RecentPlaylist } from '@/assets/mock/playlists'
import { zustandMMKVStorage } from '@/lib/mmkv'

type PlaylistState = {
  playlists: RecentPlaylist[]
  markPlayed: (id: string) => void
  addTracks: (id: string, trackIds: readonly string[]) => void
  removeTrack: (id: string, trackId: string) => void
  toggleFavorite: (id: string) => void
  rename: (id: string, title: string) => void
  removeFromLibrary: (id: string) => void
}

export const usePlaylistStore = create<PlaylistState>()(
  persist(
    (set) => ({
      playlists: mockPlaylists,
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
      addTracks: (id, trackIds) =>
        set((state) => ({
          playlists: state.playlists.map((playlist) => {
            if (playlist.id !== id || playlist.removedFromLibrary) return playlist
            const existing = new Set(getPlaylistTracks(playlist).map((track) => track.id))
            const additions = [
              ...new Set(trackIds),
            ].filter((trackId) => !existing.has(trackId))
            if (!additions.length) return playlist
            return {
              ...playlist,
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
      version: 3,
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
