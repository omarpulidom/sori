import { create } from 'zustand'
import { createJSONStorage, persist } from 'zustand/middleware'
import { zustandMMKVStorage } from '@/lib/mmkv'
import type { PlayerTrack } from '@/lib/musicData'
import { musicTrackId } from '@/lib/musicDb/models'

type ArtworkOverride = {
  uri: string
  ids: string[]
}

type SongArtworkState = {
  overrides: Record<string, ArtworkOverride>
  setArtwork: (ids: readonly string[], uri?: string) => void
}

const useSongArtwork = create<SongArtworkState>()(
  persist(
    (set) => ({
      overrides: {},
      setArtwork: (ids, uri) =>
        set((state) => {
          const linkedIds = new Set(ids)
          for (const id of linkedIds) {
            for (const linkedId of state.overrides[id]?.ids ?? []) linkedIds.add(linkedId)
          }
          const overrides = {
            ...state.overrides,
          }
          const selection = uri
            ? {
                uri,
                ids: Array.from(linkedIds),
              }
            : undefined
          for (const id of linkedIds) {
            if (selection) overrides[id] = selection
            else delete overrides[id]
          }
          return {
            overrides,
          }
        }),
    }),
    {
      name: 'sori-song-artwork',
      storage: createJSONStorage(() => zustandMMKVStorage),
      partialize: ({ overrides }) => ({
        overrides,
      }),
    },
  ),
)

export function trackArtworkIds(track: PlayerTrack) {
  return [
    track.id,
    ...(track.catalogItem?.equivalentSongIds ?? []).map(musicTrackId),
  ]
}

export function useSongArtworkUri(track?: PlayerTrack) {
  return useSongArtwork((state) => {
    if (!track) return undefined
    for (const id of trackArtworkIds(track)) {
      if (state.overrides[id]) return state.overrides[id].uri
    }
    return undefined
  })
}

export function setSongArtwork(ids: readonly string[], uri?: string) {
  useSongArtwork.getState().setArtwork(ids, uri)
}

export function readSongArtworkUris() {
  return Array.from(
    new Set(Object.values(useSongArtwork.getState().overrides).map(({ uri }) => uri)),
  )
}
