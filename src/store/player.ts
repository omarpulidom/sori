import { create } from 'zustand'
import { createJSONStorage, persist } from 'zustand/middleware'
import { initialRecentlyPlayed, type RecentMusicEntry } from '@/assets/mock/homeMusic'
import { mockPlayerTracks, type PlayerTrack } from '@/assets/mock/playerTracks'
import { zustandMMKVStorage } from '@/lib/mmkv'

type PlayerState = {
  queue: PlayerTrack[]
  trackIndex: number
  isPlaying: boolean
  shuffleOrder: number[] | null
  recentlyPlayed: RecentMusicEntry[]
  togglePlaying: () => void
  next: () => void
  previous: () => void
  playQueue: (tracks: PlayerTrack[], index?: number, recentEntry?: RecentMusicEntry) => void
  playQueueTrack: (index: number, recentEntry?: RecentMusicEntry) => void
  playNext: (tracks: PlayerTrack[]) => void
  addToQueue: (tracks: PlayerTrack[]) => void
  playShuffled: (tracks: PlayerTrack[], recentEntry?: RecentMusicEntry) => number | undefined
  clearShuffle: () => void
}

function rememberRecent(history: RecentMusicEntry[], entry: RecentMusicEntry) {
  return [
    entry,
    ...history.filter((item) => item.kind !== entry.kind || item.id !== entry.id),
  ].slice(0, 12)
}

export const usePlayerStore = create<PlayerState>()(
  persist(
    (set, get) => {
      function moveTrack(direction: number) {
        set((state) => {
          const order = state.shuffleOrder
          const position = order ? order.indexOf(state.trackIndex) : state.trackIndex
          const nextPosition = (position + direction + state.queue.length) % state.queue.length
          const trackIndex = order ? order[nextPosition] : nextPosition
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

      function startQueue(
        tracks: PlayerTrack[],
        index: number,
        recentEntry?: RecentMusicEntry,
        shuffleOrder: number[] | null = null,
      ) {
        if (!tracks[index]) return
        set((state) => ({
          queue: tracks,
          trackIndex: index,
          isPlaying: true,
          shuffleOrder,
          recentlyPlayed: rememberRecent(
            state.recentlyPlayed,
            recentEntry ?? {
              kind: 'album',
              id: tracks[index].albumId,
            },
          ),
        }))
        return index
      }

      return {
        queue: mockPlayerTracks,
        trackIndex: 1,
        isPlaying: false,
        shuffleOrder: null,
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
        playQueue: (tracks, index = 0, recentEntry) => startQueue(tracks, index, recentEntry),
        playQueueTrack: (index, recentEntry) => {
          const { queue, shuffleOrder } = get()
          startQueue(queue, index, recentEntry, shuffleOrder)
        },
        playNext: (tracks) => {
          if (!tracks.length) return
          set((state) => {
            if (!state.queue.length)
              return {
                queue: tracks,
                trackIndex: 0,
                shuffleOrder: null,
              }

            const insertAt = state.trackIndex + 1
            const queue = [
              ...state.queue.slice(0, insertAt),
              ...tracks,
              ...state.queue.slice(insertAt),
            ]
            if (!state.shuffleOrder)
              return {
                queue,
              }

            const nextPosition = state.shuffleOrder.indexOf(state.trackIndex) + 1
            const shuffleOrder = state.shuffleOrder.map((index) =>
              index >= insertAt ? index + tracks.length : index,
            )
            shuffleOrder.splice(nextPosition, 0, ...tracks.map((_, index) => insertAt + index))
            return {
              queue,
              shuffleOrder,
            }
          })
        },
        addToQueue: (tracks) =>
          set((state) => {
            if (!state.queue.length || !tracks.length) return state
            return {
              queue: [
                ...state.queue,
                ...tracks,
              ],
              shuffleOrder: state.shuffleOrder
                ? [
                    ...state.shuffleOrder,
                    ...tracks.map((_, index) => state.queue.length + index),
                  ]
                : null,
            }
          }),
        playShuffled: (tracks, recentEntry) => {
          const order = tracks.map((_, index) => index)
          for (let index = order.length - 1; index > 0; index--) {
            const randomIndex = Math.floor(Math.random() * (index + 1))
            const trackIndex = order[index]
            order[index] = order[randomIndex]
            order[randomIndex] = trackIndex
          }
          return startQueue(tracks, order[0], recentEntry, order)
        },
        clearShuffle: () =>
          set({
            shuffleOrder: null,
          }),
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
