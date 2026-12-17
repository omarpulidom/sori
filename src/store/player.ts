import { create } from 'zustand'
import { createJSONStorage, persist } from 'zustand/middleware'
import { initialRecentlyPlayed, type RecentMusicEntry } from '@/assets/mock/homeMusic'
import { mockPlayerTracks, type PlayerTrack } from '@/assets/mock/playerTracks'
import { zustandMMKVStorage } from '@/lib/mmkv'

type PlayerState = {
  queue: PlayerTrack[]
  trackIndex: number
  isPlaying: boolean
  recentlyPlayed: RecentMusicEntry[]
  togglePlaying: () => void
  next: () => void
  previous: () => void
  playQueue: (tracks: PlayerTrack[], index?: number, recentEntry?: RecentMusicEntry) => void
}

function rememberRecent(history: RecentMusicEntry[], entry: RecentMusicEntry) {
  return [
    entry,
    ...history.filter((item) => item.kind !== entry.kind || item.id !== entry.id),
  ].slice(0, 12)
}

export const usePlayerStore = create<PlayerState>()(
  persist(
    (set) => {
      function moveTrack(direction: number) {
        set((state) => {
          const trackIndex =
            (state.trackIndex + direction + state.queue.length) % state.queue.length
          const track = state.queue[trackIndex]
          return {
            trackIndex,
            recentlyPlayed: state.isPlaying
              ? rememberRecent(state.recentlyPlayed, {
                  kind: 'album',
                  id: track.albumId,
                })
              : state.recentlyPlayed,
          }
        })
      }

      return {
        queue: mockPlayerTracks,
        trackIndex: 1,
        isPlaying: false,
        recentlyPlayed: initialRecentlyPlayed,
        togglePlaying: () =>
          set((state) => ({
            isPlaying: !state.isPlaying,
            recentlyPlayed: state.isPlaying
              ? state.recentlyPlayed
              : rememberRecent(state.recentlyPlayed, {
                  kind: 'album',
                  id: state.queue[state.trackIndex].albumId,
                }),
          })),
        next: () => moveTrack(1),
        previous: () => moveTrack(-1),
        playQueue: (tracks, index = 0, recentEntry) => {
          if (!tracks[index]) return
          set((state) => ({
            queue: tracks,
            trackIndex: index,
            isPlaying: true,
            recentlyPlayed: rememberRecent(
              state.recentlyPlayed,
              recentEntry ?? {
                kind: 'album',
                id: tracks[index].albumId,
              },
            ),
          }))
        },
      }
    },
    {
      name: 'sori-recently-played',
      storage: createJSONStorage(() => zustandMMKVStorage),
      partialize: (state) => ({
        recentlyPlayed: state.recentlyPlayed,
      }),
    },
  ),
)
