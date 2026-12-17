import { create } from 'zustand'
import { createJSONStorage, persist } from 'zustand/middleware'
import { mockPlaylists, type RecentPlaylist } from '@/assets/mock/playlists'
import { zustandMMKVStorage } from '@/lib/mmkv'

type PlaylistState = {
  playlists: RecentPlaylist[]
  markPlayed: (id: string) => void
}

export const usePlaylistStore = create<PlaylistState>()(
  persist(
    (set) => ({
      playlists: mockPlaylists,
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
      version: 2,
      migrate: (persistedState) => {
        const state = persistedState as Pick<PlaylistState, 'playlists'> | undefined
        if (!state || !Array.isArray(state.playlists))
          return {
            playlists: mockPlaylists,
          }

        return {
          playlists: state.playlists.map(({ id, title, trackAlbumIds, lastPlayedAt }) => ({
            id,
            title,
            trackAlbumIds,
            lastPlayedAt,
          })),
        }
      },
      storage: createJSONStorage(() => zustandMMKVStorage),
      partialize: (state) => ({
        playlists: state.playlists,
      }),
    },
  ),
)
