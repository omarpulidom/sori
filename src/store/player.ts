import { create } from 'zustand'
import { createJSONStorage, persist } from 'zustand/middleware'
import type { CatalogItem } from '@/api/Catalog/Catalog.Schemas'
import { diagnostic, diagnosticsAvailable } from '@/lib/diagnostics'
import { measureWork } from '@/lib/diagnostics/performance'
import { startupOnce } from '@/lib/diagnostics/startup'
import { zustandMMKVStorage } from '@/lib/mmkv'
import {
  catalogTrack,
  type PlayerTrack,
  type RecentMusicEntry,
  readTrackItem,
} from '@/lib/musicData'
import { getMusicRepository } from '@/lib/musicDb/database'
import { albumFromSong, rememberRecent } from '@/lib/recentMusic'

type PlayerState = {
  queue: PlayerTrack[]
  queueOccurrenceIds: string[]
  trackIndex: number
  positionMs: number
  isPlaying: boolean
  playRequested: boolean
  playbackId: number
  playbackProviderId?: string
  seekRevision: number
  durationMs: number
  recentEntry?: RecentMusicEntry
  finishTrack: () => void
  reportPlayback: (
    playing: boolean,
    positionMs: number,
    durationMs: number,
    resolvedAlbum?: CatalogItem,
  ) => void
  rememberPlayedOccurrence: (
    occurrenceId: string,
    resolvedAlbum?: CatalogItem,
    trackOverride?: PlayerTrack,
    recentEntry?: RecentMusicEntry,
  ) => void
  rememberPlayedAlbum: (playbackId: number, album: CatalogItem) => void
  shuffleOrder: number[] | null
  repeatMode: 'off' | 'all' | 'one'
  recentlyPlayed: RecentMusicEntry[]
  togglePlaying: () => void
  next: (origin?: TransportOrigin) => void
  previous: (origin?: TransportOrigin) => void
  previousOrRestart: (origin?: TransportOrigin) => void
  seek: (trackId: string, positionMs: number, playbackId?: number) => void | Promise<void>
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
type TransportOrigin = 'player_sheet' | 'mini_player' | 'mini_player_gesture'
type QueueCommand = 'toggle' | 'next' | 'previous' | 'previousOrRestart' | 'seek'
let commandSink:
  | ((
      command: QueueCommand,
      occurrenceId?: string,
      positionMs?: number,
      origin?: TransportOrigin,
    ) => void | Promise<void>)
  | undefined
let occurrenceSequence = 0
const occurrencePrefix = Date.now().toString(36) + Math.random().toString(36).slice(2, 8)
function newOccurrenceIds(count: number) {
  return Array.from(
    {
      length: count,
    },
    () => `queue-${occurrencePrefix}-${++occurrenceSequence}`,
  )
}
export function setNativeQueueCommandSink(sink?: typeof commandSink) {
  commandSink = sink
}

export function getQueueOccurrenceIds(state: Pick<PlayerState, 'queue' | 'queueOccurrenceIds'>) {
  return state.queueOccurrenceIds.length === state.queue.length &&
    new Set(state.queueOccurrenceIds).size === state.queue.length
    ? state.queueOccurrenceIds
    : newOccurrenceIds(state.queue.length)
}

export function queueOrder(state: QueueState) {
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

function removeQueueEntries(
  state: QueueState & Pick<PlayerState, 'queueOccurrenceIds'>,
  indices: number[],
) {
  const removed = new Set(indices)
  const newIndices = new Map<number, number>()
  const queue = state.queue.filter((_, index) => {
    if (removed.has(index)) return false
    newIndices.set(index, newIndices.size)
    return true
  })
  return {
    queue,
    queueOccurrenceIds: getQueueOccurrenceIds(state).filter((_, index) => !removed.has(index)),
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

function recentAlbumEntry(
  track?: PlayerTrack,
  resolvedAlbum?: CatalogItem,
): RecentMusicEntry | undefined {
  if (!track) return undefined
  const repository = getMusicRepository()
  const known = albumFromSong(track.catalogItem) ?? albumFromSong(readTrackItem(track.id))
  const album = known ?? resolvedAlbum
  const id = track.albumId || album?.id
  if (!id) return undefined
  const existing = repository.getCatalogItem('album', id)
  if (!existing) {
    if (album?.id === id) repository.rememberCatalogItem(album)
    else if (track.albumTitle) {
      repository.rememberCatalogItem({
        provider: 'youtube-music',
        kind: 'album',
        id,
        title: track.albumTitle,
        artworkUri: track.catalogItem?.artworkUri,
      })
    } else return undefined
  } else if (
    album?.id === id &&
    (!existing.artworkUri || !existing.subtitle || !existing.artists?.length)
  ) {
    repository.rememberCatalogItem({
      ...existing,
      artworkUri: existing.artworkUri ?? album.artworkUri,
      subtitle: existing.subtitle ?? album.subtitle,
      artists: existing.artists?.length ? existing.artists : album.artists,
    })
  }
  const storedTrack = readTrackItem(track.id)
  if (storedTrack && !storedTrack.album && album?.id === id) {
    repository.rememberCatalogItem({
      ...storedTrack,
      album: {
        id: album.id,
        title: album.title,
      },
    })
  }
  return {
    kind: 'album',
    id,
  }
}

function playerStorage() {
  const storage = createJSONStorage<
    {
      queueIds: string[]
    } & Partial<PlayerState>
  >(() => zustandMMKVStorage)
  if (!storage) return
  storage.setItem = (name, value) =>
    measureWork(
      'queue_save',
      (fields) => {
        fields.count = value.state.queueIds.length
        const json = JSON.stringify(value)
        fields.chars = json.length
        fields.cacheHit = zustandMMKVStorage.getItem(name) === json
        if (!fields.cacheHit) zustandMMKVStorage.setItem(name, json)
      },
      'progress',
    )
  return storage
}

export const usePlayerStore = create<PlayerState>()(
  persist(
    (set, get) => {
      function selectTrack(state: PlayerState, trackIndex: number) {
        return {
          trackIndex,
          positionMs: 0,
          durationMs: state.queue[trackIndex]?.durationMs ?? 0,
          playbackId: state.playbackId + 1,
          playbackProviderId: undefined,
          isPlaying: false,
          recentEntry: undefined,
        }
      }

      function moveTrack(direction: number, finished = false) {
        set((state) => {
          const order = queueOrder(state)
          const position = order.indexOf(state.trackIndex)
          if (position < 0) return state
          if (finished && state.repeatMode === 'one') return selectTrack(state, state.trackIndex)
          const nextPosition = position + direction
          if (state.repeatMode !== 'all' && (nextPosition < 0 || nextPosition >= order.length))
            return finished
              ? {
                  isPlaying: false,
                  playRequested: false,
                  positionMs: state.durationMs,
                }
              : state
          return selectTrack(state, order[(nextPosition + order.length) % order.length])
        })
      }

      function rememberTracks(tracks: PlayerTrack[]) {
        getMusicRepository().rememberCatalogItems(
          tracks.flatMap((track) =>
            track.catalogItem
              ? [
                  track.catalogItem,
                ]
              : [],
          ),
        )
      }

      let firstSelection = true
      function startQueue(
        tracks: PlayerTrack[],
        index: number,
        recentEntry?: RecentMusicEntry,
        shuffleOrder: number[] | null = null,
      ) {
        if (!tracks[index]) return
        return measureWork(
          'queue_select',
          (fields) => {
            fields.count = tracks.length
            fields.cacheHit = tracks === get().queue
            const startedAt = performance.now()
            startupOnce('selection_begin')
            if (tracks !== get().queue) rememberTracks(tracks)
            if (firstSelection && diagnosticsAvailable) {
              firstSelection = false
              const playbackId = get().playbackId + 1
              const seekRevision = get().seekRevision
              const rememberMs = performance.now() - startedAt
              diagnostic('playback', 'first_selection', {
                playbackId,
                rememberMs,
              })
              const unsubscribe = usePlayerStore.subscribe((state) => {
                const cancelled =
                  state.playbackId !== playbackId ||
                  !state.playRequested ||
                  state.seekRevision !== seekRevision
                if (!cancelled && (!state.isPlaying || state.positionMs <= 0)) return
                unsubscribe()
                startupOnce('selection_finished', {
                  cancelled,
                })
                diagnostic('playback', 'first_selection_finished', {
                  playbackId,
                  outcome: cancelled ? 'interrupted' : 'advanced',
                  elapsedMs: performance.now() - startedAt,
                  positionMs: cancelled ? undefined : state.positionMs,
                })
              })
            }
            set((state) => ({
              ...selectTrack(state, index),
              durationMs: tracks[index].durationMs,
              queue: tracks,
              queueOccurrenceIds:
                tracks === state.queue
                  ? getQueueOccurrenceIds(state)
                  : newOccurrenceIds(tracks.length),
              playRequested: true,
              shuffleOrder,
              recentEntry,
            }))
            fields.playbackId = get().playbackId
            return index
          },
          'selection',
        )
      }

      return {
        queue: [],
        queueOccurrenceIds: [],
        trackIndex: 0,
        positionMs: 0,
        durationMs: 0,
        isPlaying: false,
        playRequested: false,
        playbackId: 0,
        seekRevision: 0,
        shuffleOrder: null,
        repeatMode: 'off',
        recentlyPlayed: [],
        togglePlaying: () => {
          if (commandSink) return commandSink('toggle')
          return set((state) => {
            if (!state.queue[state.trackIndex]) return state
            if (
              !state.playRequested &&
              state.durationMs > 0 &&
              state.positionMs >= state.durationMs
            )
              return {
                ...selectTrack(state, state.trackIndex),
                playRequested: true,
              }
            return {
              playRequested: !state.playRequested,
            }
          })
        },
        next: (origin) =>
          commandSink ? commandSink('next', undefined, undefined, origin) : moveTrack(1),
        previous: (origin) =>
          commandSink ? commandSink('previous', undefined, undefined, origin) : moveTrack(-1),
        previousOrRestart: (origin) => {
          if (commandSink) return commandSink('previousOrRestart', undefined, undefined, origin)
          const state = get()
          const track = state.queue[state.trackIndex]
          if (!track) return
          if (state.positionMs > 3000) {
            state.seek(track.id, 0, state.playbackId)
          } else {
            state.previous()
          }
        },
        finishTrack: () => moveTrack(1, true),
        reportPlayback: (playing, positionMs, durationMs, resolvedAlbum) =>
          set((state) => {
            let recentlyPlayed = state.recentlyPlayed
            if (playing && !state.isPlaying) {
              const album = recentAlbumEntry(state.queue[state.trackIndex], resolvedAlbum)
              const entries = [
                album,
                state.recentEntry,
              ].filter((entry): entry is RecentMusicEntry => entry !== undefined)
              if (entries.length) recentlyPlayed = rememberRecent(recentlyPlayed, ...entries)
            }
            return {
              isPlaying: playing,
              positionMs,
              durationMs,
              recentlyPlayed,
            }
          }),
        rememberPlayedOccurrence: (occurrenceId, resolvedAlbum, trackOverride, recentEntry) =>
          set((state) => {
            const index = state.queueOccurrenceIds.indexOf(occurrenceId)
            const track = state.queue[index] ?? trackOverride
            if (!track) return state
            const album = recentAlbumEntry(track, resolvedAlbum)
            const entries = [
              album,
              recentEntry ?? (index === state.trackIndex ? state.recentEntry : undefined),
            ].filter((entry): entry is RecentMusicEntry => entry !== undefined)
            return entries.length
              ? {
                  recentlyPlayed: rememberRecent(state.recentlyPlayed, ...entries),
                }
              : state
          }),
        rememberPlayedAlbum: (playbackId, resolvedAlbum) =>
          set((state) => {
            if (state.playbackId !== playbackId) return state
            const album = recentAlbumEntry(state.queue[state.trackIndex], resolvedAlbum)
            return album
              ? {
                  recentlyPlayed: rememberRecent(state.recentlyPlayed, album),
                }
              : state
          }),
        seek: (trackId, positionMs, playbackId) => {
          const current = get()
          if (commandSink) {
            if (
              current.queue[current.trackIndex]?.id === trackId &&
              Number.isFinite(positionMs) &&
              (playbackId === undefined || playbackId === current.playbackId)
            )
              return commandSink('seek', current.queueOccurrenceIds[current.trackIndex], positionMs)
            return
          }
          return set((state) => {
            const track = state.queue[state.trackIndex]
            if (
              track?.id !== trackId ||
              !Number.isFinite(positionMs) ||
              (playbackId !== undefined && state.playbackId !== playbackId)
            )
              return state
            return {
              positionMs: Math.round(Math.max(0, Math.min(state.durationMs, positionMs))),
              seekRevision: state.seekRevision + 1,
            }
          })
        },
        playQueue: (tracks, index = 0, recentEntry) => {
          startQueue(tracks, index, recentEntry)
        },
        playQueueTrack: (index, recentEntry) => {
          const { queue, shuffleOrder } = get()
          startQueue(queue, index, recentEntry, shuffleOrder)
        },
        playNext: (tracks) => {
          if (!tracks.length) return
          rememberTracks(tracks)
          set((state) => {
            if (!state.queue.length)
              return {
                queue: tracks,
                queueOccurrenceIds: newOccurrenceIds(tracks.length),
                ...selectTrack(state, 0),
                durationMs: tracks[0].durationMs,
                shuffleOrder: null,
              }

            const insertAt = state.trackIndex + 1
            const queue = [
              ...state.queue.slice(0, insertAt),
              ...tracks,
              ...state.queue.slice(insertAt),
            ]
            const ids = getQueueOccurrenceIds(state)
            const queueOccurrenceIds = [
              ...ids.slice(0, insertAt),
              ...newOccurrenceIds(tracks.length),
              ...ids.slice(insertAt),
            ]
            if (!state.shuffleOrder)
              return {
                queue,
                queueOccurrenceIds,
              }

            const nextPosition = state.shuffleOrder.indexOf(state.trackIndex) + 1
            const shuffleOrder = state.shuffleOrder.map((index) =>
              index >= insertAt ? index + tracks.length : index,
            )
            shuffleOrder.splice(nextPosition, 0, ...tracks.map((_, index) => insertAt + index))
            return {
              queue,
              queueOccurrenceIds,
              shuffleOrder,
            }
          })
        },
        addToQueue: (tracks) => {
          if (!tracks.length || !get().queue.length) return
          rememberTracks(tracks)
          set((state) => {
            return {
              queue: [
                ...state.queue,
                ...tracks,
              ],
              queueOccurrenceIds: [
                ...getQueueOccurrenceIds(state),
                ...newOccurrenceIds(tracks.length),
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
            const ids = getQueueOccurrenceIds(state)
            return state.shuffleOrder
              ? {
                  shuffleOrder: nextOrder,
                }
              : {
                  queue: nextOrder.map((index) => state.queue[index]),
                  queueOccurrenceIds: nextOrder.map((index) => ids[index]),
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
            const ids = getQueueOccurrenceIds(state)
            return {
              queue: [
                ...played,
                ...upcoming.sort((a, b) => a - b),
              ].map((index) => state.queue[index]),
              queueOccurrenceIds: [
                ...played,
                ...upcoming,
              ].map((index) => ids[index]),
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
          const order = shuffleIndices(tracks.map((_, index) => index))
          return startQueue(tracks, order[0], recentEntry, order)
        },
        clearShuffle: () => {
          if (get().shuffleOrder) get().toggleShuffle()
        },
      }
    },
    {
      name: 'sori-recently-played',
      storage: playerStorage(),
      merge: (persisted, current) => {
        return measureWork(
          'queue_restore',
          (fields) => {
            const state = persisted as
              | Partial<{
                  recentlyPlayed: RecentMusicEntry[]
                  repeatMode: PlayerState['repeatMode']
                  queueIds: string[]
                  queueOccurrenceIds: string[]
                  trackIndex: number
                  positionMs: number
                  durationMs: number
                  shuffleOrder: number[] | null
                  recentEntry: RecentMusicEntry
                }>
              | undefined
            const queueIds = Array.isArray(state?.queueIds) ? state.queueIds : []
            fields.count = queueIds.length
            const savedIndex = state?.trackIndex ?? 0
            const indices = new Map<number, number>()
            const restoredIds = state?.queueOccurrenceIds
            const occurrenceIds = newOccurrenceIds(queueIds.length)
            if (
              Array.isArray(restoredIds) &&
              restoredIds.length === queueIds.length &&
              restoredIds.every((id) => typeof id === 'string' && id.length > 0) &&
              new Set(restoredIds).size === queueIds.length
            )
              occurrenceIds.splice(0, occurrenceIds.length, ...restoredIds)
            const queue = queueIds.flatMap((id, index) => {
              const item = typeof id === 'string' ? readTrackItem(id) : undefined
              if (!item) return []
              indices.set(index, indices.size)
              return [
                catalogTrack(item),
              ]
            })
            const trackIndex = indices.get(savedIndex) ?? 0
            const order = Array.isArray(state?.shuffleOrder) ? state.shuffleOrder : null
            const shuffleOrder = order?.flatMap((index) => {
              const mapped = indices.get(index)
              return mapped === undefined
                ? []
                : [
                    mapped,
                  ]
            })
            const positionMs = state?.positionMs ?? 0
            const durationMs =
              indices.has(savedIndex) &&
              typeof state?.durationMs === 'number' &&
              Number.isFinite(state.durationMs) &&
              state.durationMs > 0
                ? state.durationMs
                : (queue[trackIndex]?.durationMs ?? 0)
            return {
              ...current,
              queue,
              queueOccurrenceIds: Array.from(indices.keys(), (index) => occurrenceIds[index]),
              trackIndex,
              durationMs,
              positionMs:
                indices.has(savedIndex) && Number.isFinite(positionMs)
                  ? Math.max(0, Math.min(durationMs || Infinity, positionMs))
                  : 0,
              shuffleOrder:
                shuffleOrder?.length === queue.length && new Set(shuffleOrder).size === queue.length
                  ? shuffleOrder
                  : null,
              recentEntry: state?.recentEntry,
              repeatMode:
                state?.repeatMode === 'all' || state?.repeatMode === 'one'
                  ? state.repeatMode
                  : 'off',
              recentlyPlayed: (Array.isArray(state?.recentlyPlayed)
                ? state.recentlyPlayed
                : []
              ).filter((entry) => getMusicRepository().getCatalogItem(entry.kind, entry.id)),
            }
          },
          'init',
        )
      },
      partialize: (state) => ({
        recentlyPlayed: state.recentlyPlayed,
        repeatMode: state.repeatMode,
        queueIds: state.queue.map((track) => track.id),
        queueOccurrenceIds: state.queueOccurrenceIds,
        trackIndex: state.trackIndex,
        durationMs: state.durationMs,
        positionMs: state.isPlaying ? Math.floor(state.positionMs / 1000) * 1000 : state.positionMs,
        shuffleOrder: state.shuffleOrder,
        recentEntry: state.recentEntry,
      }),
    },
  ),
)
