import { create } from 'zustand'
import { createJSONStorage, persist } from 'zustand/middleware'
import { zustandMMKVStorage } from '@/lib/mmkv'
import type { PlayerTrack, RecentMusicEntry } from '@/lib/musicData'
import { getMusicRepository } from '@/lib/musicDb/database'

type PlayerState = {
  queue: PlayerTrack[]
  trackIndex: number
  positionMs: number
  isPlaying: boolean
  playRequested?: boolean
  shuffleOrder: number[] | null
  repeatMode: 'off' | 'all' | 'one'
  recentlyPlayed: RecentMusicEntry[]
  togglePlaying: () => void
  next: () => void
  previous: () => void
  seek: (trackId: string, positionMs: number) => void
  playQueue: (tracks: PlayerTrack[], index?: number, recentEntry?: RecentMusicEntry) => void
  playQueueTrack: (index: number, recentEntry?: RecentMusicEntry) => void
  playNext: (tracks: PlayerTrack[]) => void
  addToQueue: (tracks: PlayerTrack[]) => void
  removeFromQueue: (index: number) => void
  clearUpcomingQueue: () => void
  moveUpcomingTrack: (from: number, to: number) => void
  toggleShuffle: () => void
  cycleRepeat: () => void
  playShuffled: (tracks: PlayerTrack[], recentEntry?: RecentMusicEntry) => number | undefined
  clearShuffle: () => void
}

type QueueState = Pick<PlayerState, 'queue' | 'trackIndex' | 'shuffleOrder'>

function queueOrder(state: QueueState) {
  return state.shuffleOrder ?? state.queue.map((_, index) => index)
}

export function getUpcomingQueueIndices(state: QueueState) {
  const order = queueOrder(state)
  const currentPosition = order.indexOf(state.trackIndex)
  return currentPosition < 0 ? [] : order.slice(currentPosition + 1)
}

function shuffleIndices(indices: number[]) {
  const order = [
    ...indices,
  ]
  for (let index = order.length - 1; index > 0; index--) {
    const randomIndex = Math.floor(Math.random() * (index + 1))
    const value = order[index]
    order[index] = order[randomIndex]
    order[randomIndex] = value
  }
  return order
}

function removeQueueEntries(state: QueueState, indices: number[]) {
  const removed = new Set(indices)
  const newIndices = new Map<number, number>()
  const queue = state.queue.filter((_, index) => {
    if (removed.has(index)) return false
    newIndices.set(index, newIndices.size)
    return true
  })
  return {
    queue,
    trackIndex: newIndices.get(state.trackIndex) ?? 0,
    shuffleOrder:
      state.shuffleOrder?.flatMap((index) => {
        const nextIndex = newIndices.get(index)
        return nextIndex === undefined
          ? []
          : [
              nextIndex,
            ]
      }) ?? null,
  }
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
          const order = queueOrder(state)
          const position = order.indexOf(state.trackIndex)
          if (position < 0) return state
          const nextPosition = position + direction
          if (state.repeatMode !== 'all' && (nextPosition < 0 || nextPosition >= order.length))
            return state
          const trackIndex = order[(nextPosition + order.length) % order.length]
          const track = state.queue[trackIndex]
          return {
            trackIndex,
            positionMs: 0,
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
          positionMs: 0,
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
        queue: [],
        trackIndex: 0,
        positionMs: 0,
        isPlaying: false,
        shuffleOrder: null,
        repeatMode: 'off',
        recentlyPlayed: [],
        togglePlaying: () =>
          set((state) =>
            !state.queue[state.trackIndex]
              ? state
              : {
                  isPlaying: !state.isPlaying,
                  recentlyPlayed: state.isPlaying
                    ? state.recentlyPlayed
                    : rememberRecent(state.recentlyPlayed, {
                        kind: 'album',
                        id: state.queue[state.trackIndex].albumId,
                      }),
                },
          ),
        next: () => moveTrack(1),
        previous: () => moveTrack(-1),
        seek: (trackId, positionMs) =>
          set((state) => {
            const track = state.queue[state.trackIndex]
            if (track?.id !== trackId || !Number.isFinite(positionMs)) return state
            return {
              positionMs: Math.round(Math.max(0, Math.min(track.durationMs, positionMs))),
            }
          }),
        playQueue: (tracks, index = 0, recentEntry) => {
          const selected = tracks[index]
          if (!selected || selected.catalogItem) return
          const playable = tracks.filter((track) => !track.catalogItem)
          startQueue(playable, playable.indexOf(selected), recentEntry)
        },
        playQueueTrack: (index, recentEntry) => {
          const { queue, shuffleOrder } = get()
          startQueue(queue, index, recentEntry, shuffleOrder)
        },
        playNext: (tracks) => {
          tracks = tracks.filter((track) => !track.catalogItem)
          if (!tracks.length) return
          set((state) => {
            if (!state.queue.length)
              return {
                queue: tracks,
                trackIndex: 0,
                positionMs: 0,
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
        addToQueue: (tracks) => {
          tracks = tracks.filter((track) => !track.catalogItem)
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
          })
        },
        removeFromQueue: (index) =>
          set((state) =>
            getUpcomingQueueIndices(state).includes(index)
              ? removeQueueEntries(state, [
                  index,
                ])
              : state,
          ),
        clearUpcomingQueue: () =>
          set((state) => {
            const upcoming = getUpcomingQueueIndices(state)
            return upcoming.length ? removeQueueEntries(state, upcoming) : state
          }),
        moveUpcomingTrack: (from, to) =>
          set((state) => {
            const upcoming = getUpcomingQueueIndices(state)
            if (from === to || upcoming[from] === undefined || upcoming[to] === undefined)
              return state
            const order = queueOrder(state)
            const currentPosition = order.indexOf(state.trackIndex)
            const [moved] = upcoming.splice(from, 1)
            upcoming.splice(to, 0, moved)
            const nextOrder = [
              ...order.slice(0, currentPosition + 1),
              ...upcoming,
            ]
            return state.shuffleOrder
              ? {
                  shuffleOrder: nextOrder,
                }
              : {
                  queue: nextOrder.map((index) => state.queue[index]),
                }
          }),
        toggleShuffle: () =>
          set((state) => {
            const order = queueOrder(state)
            const currentPosition = order.indexOf(state.trackIndex)
            if (currentPosition < 0) return state
            const played = order.slice(0, currentPosition + 1)
            const upcoming = order.slice(currentPosition + 1)
            if (!state.shuffleOrder)
              return {
                shuffleOrder: [
                  ...played,
                  ...shuffleIndices(upcoming),
                ],
              }
            return {
              queue: [
                ...played,
                ...upcoming.sort((a, b) => a - b),
              ].map((index) => state.queue[index]),
              trackIndex: currentPosition,
              shuffleOrder: null,
            }
          }),
        cycleRepeat: () =>
          set((state) => ({
            repeatMode:
              state.repeatMode === 'off' ? 'all' : state.repeatMode === 'all' ? 'one' : 'off',
          })),
        playShuffled: (tracks, recentEntry) => {
          const playable = tracks.filter((track) => !track.catalogItem)
          const order = shuffleIndices(playable.map((_, index) => index))
          const index = startQueue(playable, order[0], recentEntry, order)
          return index === undefined ? undefined : tracks.indexOf(playable[index])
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
      merge: (persisted, current) => {
        const state = persisted as
          | Partial<Pick<PlayerState, 'recentlyPlayed' | 'repeatMode'>>
          | undefined
        return {
          ...current,
          repeatMode: state?.repeatMode ?? current.repeatMode,
          recentlyPlayed: (state?.recentlyPlayed ?? []).filter((entry) =>
            getMusicRepository().getCatalogItem(entry.kind, entry.id),
          ),
        }
      },
      partialize: (state) => ({
        recentlyPlayed: state.recentlyPlayed,
        repeatMode: state.repeatMode,
      }),
    },
  ),
)
