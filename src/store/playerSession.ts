import type { PersistStorage } from 'zustand/middleware'
import { measureWork } from '@/lib/diagnostics/performance'
import { zustandMMKVStorage as mmkv } from '@/lib/mmkv'
import type { PlayerState } from './player'

export const sessionKey = 'sori-recently-played'
const headKey = `${sessionKey}:head`
const progressKey = `${sessionKey}:progress`
const slotKey = (slot: number) => `${sessionKey}:queue:${slot}`

type Structure = {
  queueIds: string[]
  queueOccurrenceIds: string[]
  shuffleOrder: number[] | null
}
type Progress = Pick<
  PlayerState,
  'trackIndex' | 'positionMs' | 'durationMs' | 'recentEntry' | 'recentlyPlayed' | 'repeatMode'
>
export type SavedSession = Partial<Structure & Progress>

function read<T>(key: string): T | undefined {
  const raw = mmkv.getItem(key)
  if (typeof raw !== 'string') return
  try {
    return JSON.parse(raw)
  } catch {
    return
  }
}

export function createPlayerSession() {
  let slot = 0
  let revision = ''
  let previous: PlayerState | undefined
  let loaded: SavedSession | undefined

  function load(): SavedSession | undefined {
    previous = undefined
    revision = ''
    const head = read<{
      slot: number
      revision: string
      initial: Progress
    }>(headKey)
    if (
      head &&
      (head.slot === 0 || head.slot === 1) &&
      typeof head.revision === 'string' &&
      head.revision
    ) {
      const queue = read<
        Structure & {
          version: number
          revision: string
        }
      >(slotKey(head.slot))
      if (
        queue?.version === 1 &&
        queue.revision === head.revision &&
        Array.isArray(queue.queueIds)
      ) {
        slot = head.slot
        revision = head.revision
        const progress = read<
          Progress & {
            revision: string
          }
        >(progressKey)
        const cursor = progress?.revision === revision ? progress : head.initial
        return {
          ...cursor,
          ...queue,
        }
      }
    }
    return read<{
      state: SavedSession
    }>(sessionKey)?.state
  }

  function save(state: PlayerState, force = false) {
    const last = previous
    const structural =
      !last ||
      last.queue !== state.queue ||
      last.queueOccurrenceIds !== state.queueOccurrenceIds ||
      last.shuffleOrder !== state.shuffleOrder
    if (
      !structural &&
      last.trackIndex === state.trackIndex &&
      last.playbackId === state.playbackId &&
      last.seekRevision === state.seekRevision &&
      last.repeatMode === state.repeatMode &&
      last.recentEntry === state.recentEntry &&
      last.recentlyPlayed === state.recentlyPlayed &&
      last.isPlaying === state.isPlaying &&
      last.playRequested === state.playRequested &&
      ((last.durationMs === state.durationMs && last.positionMs === state.positionMs) ||
        (!force &&
          state.isPlaying &&
          state.positionMs >= last.positionMs &&
          state.positionMs - last.positionMs < 1000))
    )
      return

    measureWork(
      'queue_save',
      (fields) => {
        fields.count = state.queue.length
        const cursor: Progress = {
          trackIndex: state.trackIndex,
          positionMs: state.positionMs,
          durationMs: state.durationMs,
          recentEntry: state.recentEntry,
          recentlyPlayed: state.recentlyPlayed,
          repeatMode: state.repeatMode,
        }
        if (structural) {
          // Publish only after the inactive slot is complete. A failed write leaves
          // the previous head and its matching progress usable on the next launch.
          const next = 1 - slot
          const id = Date.now().toString(36) + Math.random().toString(36).slice(2, 10)
          const json = JSON.stringify({
            version: 1,
            revision: id,
            queueIds: state.queue.map((track) => track.id),
            queueOccurrenceIds: state.queueOccurrenceIds,
            shuffleOrder: state.shuffleOrder,
          })
          const head = JSON.stringify({
            slot: next,
            revision: id,
            initial: cursor,
          })
          fields.chars = json.length + head.length
          mmkv.setItem(slotKey(next), json)
          mmkv.setItem(headKey, head)
          revision = id
          slot = next
        } else {
          const json = JSON.stringify({
            ...cursor,
            revision,
          })
          fields.chars = json.length
          mmkv.setItem(progressKey, json)
        }
        previous = state
      },
      'progress',
    )
  }

  // Zustand passes the live state on writes. Only project the queue after
  // comparing references so a playback tick stays independent of its length.
  const storage: PersistStorage<SavedSession | PlayerState> = {
    getItem() {
      loaded = load()
      return loaded
        ? {
            state: loaded,
          }
        : null
    },
    setItem(_, { state }) {
      if ('queue' in state) save(state)
    },
    removeItem() {
      previous = undefined
      for (const key of [
        headKey,
        progressKey,
        slotKey(0),
        slotKey(1),
        sessionKey,
      ])
        mmkv.removeItem(key)
    },
  }

  function hydrated(state?: PlayerState) {
    const saved = loaded
    loaded = undefined
    if (!state || !Array.isArray(saved?.queueIds)) return
    if (
      revision &&
      saved.queueIds.length === state.queue.length &&
      Array.isArray(saved.queueOccurrenceIds) &&
      saved.queueOccurrenceIds.every((id, i) => id === state.queueOccurrenceIds[i]) &&
      saved.queueOccurrenceIds.length === state.queue.length
    ) {
      previous = state
      return
    }
    const legacy = !revision
    save(state)
    if (legacy) mmkv.removeItem(sessionKey)
  }
  return {
    storage,
    save,
    hydrated,
  }
}
