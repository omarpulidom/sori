import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import type { CatalogItem } from '@/api/Catalog/Catalog.Schemas'
import { diagnostic, diagnosticsAvailable } from '@/lib/diagnostics'
import { measureWork } from '@/lib/diagnostics/performance'
import { startupOnce } from '@/lib/diagnostics/startup'
import {
  catalogTrack,
  type PlayerTrack,
  type RecentMusicEntry,
  readTrackItem,
} from '@/lib/musicData'
import { getMusicRepository } from '@/lib/musicDb/database'
import { albumFromSong, rememberRecent } from '@/lib/recentMusic'
import { createPlayerSession, type SavedSession, sessionKey } from './playerSession'

export type PlayerState = {
  restoredReplacement?: boolean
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
  toggleTrackRow: () => void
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

// Queue arrays are immutable. A transport update changes only the cursor.
const occurrenceIndices = new WeakMap<string[], Map<string, number>>()
const naturalOrders = new WeakMap<PlayerTrack[], number[]>()

export function occurrenceIndex(ids: string[]): ReadonlyMap<string, number> {
  let index = occurrenceIndices.get(ids)
  if (!index) {
    index = new Map()
    for (const [i, id] of ids.entries()) index.set(id, i)
    occurrenceIndices.set(ids, index)
  }
  return index
}

export function getQueueOccurrenceIds(state: Pick<PlayerState, 'queue' | 'queueOccurrenceIds'>) {
  return state.queueOccurrenceIds.length === state.queue.length &&
    occurrenceIndex(state.queueOccurrenceIds).size === state.queue.length
    ? state.queueOccurrenceIds
    : newOccurrenceIds(state.queue.length)
}

export function queueOrder(state: QueueState) {
  if (state.shuffleOrder) return state.shuffleOrder
  let order = naturalOrders.get(state.queue)
  if (!order) {
    order = state.queue.map((_, index) => index)
    naturalOrders.set(state.queue, order)
  }
  return order
}

const shufflePositions = new WeakMap<number[], number[]>()
export function queuePosition(state: QueueState, index = state.trackIndex) {
  if (index < 0 || index >= state.queue.length) return -1
  const order = state.shuffleOrder
  if (!order) return index
  let positions = shufflePositions.get(order)
  if (!positions) {
    positions = new Array<number>(order.length)
    for (const [i, trackIndex] of order.entries()) positions[trackIndex] = i
    shufflePositions.set(order, positions)
  }
  return positions[index] ?? -1
}

export function getUpcomingQueueIndices(state: QueueState) {
  const order = queueOrder(state)
  const currentPosition = queuePosition(state)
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

const session = createPlayerSession()
export function flushPlayerProgress() {
  session.save(usePlayerStore.getState(), true)
}

function validRecent(entry: RecentMusicEntry | undefined): entry is RecentMusicEntry {
  return (
    (entry?.kind === 'album' || entry?.kind === 'artist') &&
    typeof entry.id === 'string' &&
    !!entry.id
  )
}

export const usePlayerStore = create<PlayerState>()(
  persist(
    (set, get) => {
      function selectTrack(state: PlayerState, trackIndex: number) {
        return {
          trackIndex,
          restoredReplacement: false,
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
          const position = queuePosition(state)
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
        const songs = new Set<CatalogItem>()
        for (const { catalogItem } of tracks) {
          if (catalogItem?.kind === 'song') songs.add(catalogItem)
        }
        getMusicRepository().rememberCatalogSongs([
          ...songs,
        ])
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
            const requestedId = get().playbackId + 1
            diagnostic('playback', 'selection_requested', {
              playbackId: requestedId,
              queueCount: tracks.length,
              queueIndex: index,
            })
            startupOnce('selection_begin')
            if (tracks !== get().queue) rememberTracks(tracks)
            if (diagnosticsAvailable) {
              const first = firstSelection
              firstSelection = false
              const playbackId = requestedId
              const seekRevision = get().seekRevision
              const rememberMs = performance.now() - startedAt
              if (first)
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
                if (first)
                  startupOnce('selection_finished', {
                    cancelled,
                  })
                diagnostic('playback', first ? 'first_selection_finished' : 'selection_finished', {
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
            diagnostic('playback', 'selection_published', {
              playbackId: requestedId,
              occurrenceId: get().queueOccurrenceIds[index],
              elapsedMs: performance.now() - startedAt,
            })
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
        toggleTrackRow: () => {
          const state = get()
          if (state.playRequested && !state.isPlaying) return
          state.togglePlaying()
        },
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
            const index = occurrenceIndex(state.queueOccurrenceIds).get(occurrenceId) ?? -1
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

            const nextPosition = queuePosition(state) + 1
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
            const currentPosition = queuePosition(state)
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
            const currentPosition = queuePosition(state)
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
      name: sessionKey,
      storage: session.storage,
      onRehydrateStorage: () => session.hydrated,
      merge: (persisted, current) => {
        return measureWork(
          'queue_restore',
          (fields) => {
            const state = persisted as SavedSession | undefined
            const queueIds = Array.isArray(state?.queueIds) ? state.queueIds : []
            fields.count = queueIds.length
            const savedIndex = state?.trackIndex ?? 0
            const indices = new Map<number, number>()
            const restoredIds = state?.queueOccurrenceIds
            const occurrenceIds =
              Array.isArray(restoredIds) &&
              restoredIds.length === queueIds.length &&
              restoredIds.every((id) => typeof id === 'string' && id.length > 0) &&
              new Set(restoredIds).size === queueIds.length
                ? restoredIds
                : newOccurrenceIds(queueIds.length)
            const items = queueIds.length
              ? getMusicRepository().readCatalogByIds(
                  'song',
                  queueIds.filter((id) => typeof id === 'string'),
                )
              : undefined
            const queue: PlayerTrack[] = []
            queueIds.forEach((id, index) => {
              const item = items?.get(id)
              if (!item) return
              indices.set(index, queue.length)
              queue.push(catalogTrack(item))
            })
            const order = state?.shuffleOrder
            const shuffled =
              Array.isArray(order) &&
              order.length === queueIds.length &&
              order.every((i) => Number.isInteger(i) && i >= 0 && i < queueIds.length) &&
              new Set(order).size === queueIds.length
                ? order
                : null
            const shuffleOrder =
              shuffled?.map((i) => indices.get(i)).filter((i) => i !== undefined) ?? null
            // Resume the next surviving occurrence in playback order, wrapping once.
            let trackIndex = indices.get(savedIndex)
            if (trackIndex === undefined && queue.length) {
              const start = shuffled
                ? shuffled.indexOf(savedIndex)
                : Number.isInteger(savedIndex) && savedIndex >= 0 && savedIndex < queueIds.length
                  ? savedIndex
                  : -1
              for (let offset = 1; offset <= queueIds.length; offset++) {
                const i = (start + offset) % queueIds.length
                trackIndex = indices.get(shuffled?.[i] ?? i)
                if (trackIndex !== undefined) break
              }
            }
            trackIndex ??= 0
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
              restoredReplacement: queue.length > 0 && !indices.has(savedIndex),
              queueOccurrenceIds: Array.from(indices.keys(), (index) => occurrenceIds[index]),
              trackIndex,
              durationMs,
              positionMs:
                indices.has(savedIndex) && Number.isFinite(positionMs)
                  ? Math.max(0, Math.min(durationMs || Infinity, positionMs))
                  : 0,
              isPlaying: false,
              playRequested: false,
              playbackProviderId: undefined,
              shuffleOrder,
              recentEntry:
                indices.has(savedIndex) && validRecent(state?.recentEntry)
                  ? state.recentEntry
                  : undefined,
              repeatMode:
                state?.repeatMode === 'all' || state?.repeatMode === 'one'
                  ? state.repeatMode
                  : 'off',
              recentlyPlayed: (Array.isArray(state?.recentlyPlayed) ? state.recentlyPlayed : [])
                .filter(validRecent)
                .slice(0, 12)
                .filter((entry) => getMusicRepository().getCatalogItem(entry.kind, entry.id)),
            }
          },
          'init',
        )
      },
    },
  ),
)
