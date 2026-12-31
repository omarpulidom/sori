import { useEffect } from 'react'
import { AppState } from 'react-native'
import { type PlayerTrack, readTrackItem } from '@/lib/musicData'
import { getMusicRepository } from '@/lib/musicDb/database'
import { queryClient } from '@/lib/qc'
import { trackMenuReleases } from '@/lib/songArtworkChoices'
import { releaseOptions } from './Catalog.ReleaseCache'
import { preferredRelease } from './Catalog.TrackReleases'

type Job = {
  tracks: readonly PlayerTrack[]
  current: boolean
}
const jobs = new Set<Job>()
let busy = false

async function pump() {
  if (busy || AppState.currentState !== 'active') return
  busy = true
  try {
    while (jobs.size && AppState.currentState === 'active') {
      const job = Array.from(jobs).find((j) => j.current) ?? Array.from(jobs)[0]
      const [track, ...rest] = job.tracks
      job.tracks = rest
      if (!rest.length) jobs.delete(job)
      if (!track || (!job.current && track.albumId)) continue
      const song = track.catalogItem ?? readTrackItem(track.id)
      if (!song || song.kind !== 'song') continue
      const local = trackMenuReleases(getMusicRepository(), song)
      if (
        job.current
          ? preferredRelease(local.releases)?.releaseType === 'album'
          : !!(song.album || local.storedSong?.album || local.releases.length)
      )
        continue
      const options = releaseOptions(song)
      const state = queryClient.getQueryState(options.queryKey)
      if (state && Date.now() - Math.max(state.errorUpdatedAt, state.dataUpdatedAt) < 60000)
        continue
      await queryClient.prefetchQuery(options)
    }
  } finally {
    busy = false
  }
}

export function useReleasePrefetch(
  tracks: readonly PlayerTrack[] | PlayerTrack | undefined,
  current = false,
) {
  useEffect(() => {
    if (!tracks) return
    return scheduleReleasePrefetch(
      'id' in tracks
        ? [
            tracks,
          ]
        : tracks,
      current,
    )
  }, [
    tracks,
    current,
  ])
}

export function scheduleReleasePrefetch(tracks: readonly PlayerTrack[], current = false) {
  const job: Job = {
    tracks,
    current,
  }
  const timer = setTimeout(() => {
    jobs.add(job)
    void pump().catch(() => {})
  }, 400)
  return () => {
    clearTimeout(timer)
    jobs.delete(job)
  }
}
