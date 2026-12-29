import type { CatalogItem } from '@/api/Catalog/Catalog.Schemas'
import type { ImportDraft, ImportedTrack } from './PlaylistImport.Schemas'

export function found(track: ImportedTrack) {
  return track.state === 'matched' && !!track.match
}

export function needsReview(track: ImportedTrack) {
  return !found(track) && track.state !== 'skipped'
}

export function importCounts(draft: ImportDraft) {
  let matched = 0
  let review = 0
  let pending = 0
  for (const track of draft.tracks) {
    if (found(track)) matched++
    else if (needsReview(track)) review++
    if (track.state === 'pending') pending++
  }
  return {
    matched,
    review,
    pending,
    total: draft.tracks.length,
  }
}

export function reviewCandidates(track: ImportedTrack) {
  const candidates = track.candidates ?? []
  const match = track.match
  return match
    ? [
        match,
        ...candidates.filter((item) => item.id !== match.id),
      ]
    : candidates
}

export function chooseTrack(draft: ImportDraft, index: number, match?: CatalogItem) {
  const tracks = [
    ...draft.tracks,
  ]
  tracks[index] = {
    ...tracks[index],
    state: match ? 'matched' : 'skipped',
    match,
  }
  const next = tracks.findIndex((track, i) => i > index && needsReview(track))
  return {
    draft: {
      ...draft,
      tracks,
    },
    next: next < 0 ? tracks.findIndex(needsReview) : next,
  }
}

export async function resolveImport(
  draft: ImportDraft,
  signal: AbortSignal,
  resolve: (track: ImportedTrack, signal: AbortSignal) => Promise<ImportedTrack>,
  persist: (
    draft: ImportDraft,
    processing: number[],
    processed: number,
    changes?: number[],
  ) => void,
  retry: boolean,
) {
  let current = draft
  const resolved = new Map<string, Promise<ImportedTrack>>()
  const positions = draft.tracks.flatMap((track, index) =>
    track.state === 'pending' || (retry && needsReview(track))
      ? [
          index,
        ]
      : [],
  )
  signal.throwIfAborted()
  persist(current, positions.slice(0, 2), draft.tracks.length - positions.length)
  for (let offset = 0; offset < positions.length; offset += 2) {
    signal.throwIfAborted()
    const batch = positions.slice(offset, offset + 2)
    const results = await Promise.allSettled(
      batch.map(async (index) => {
        const track = current.tracks[index]
        const key = JSON.stringify([
          track.sourceId,
          track.youtubeId,
          track.title,
          track.artist,
          track.album,
          track.durationMs,
        ])
        let result = resolved.get(key)
        if (!result) {
          result = resolve(track, signal)
          resolved.set(key, result)
        }
        return {
          index,
          track: await result,
        }
      }),
    )
    signal.throwIfAborted()
    const tracks = [
      ...current.tracks,
    ]
    for (const result of results)
      if (result.status === 'fulfilled') tracks[result.value.index] = result.value.track
    current = {
      ...current,
      tracks,
    }
    const failure = results.find((result) => result.status === 'rejected')
    persist(
      current,
      failure ? [] : positions.slice(offset + 2, offset + 4),
      draft.tracks.length -
        positions.length +
        offset +
        results.filter((r) => r.status === 'fulfilled').length,
      results.flatMap((result) =>
        result.status === 'fulfilled'
          ? [
              result.value.index,
            ]
          : [],
      ),
    )
    if (failure?.status === 'rejected') throw failure.reason
  }
  return current
}

// Immutable manual edits share the unchanged rows. Resolution already knows
// the positions it completed, including partial batches after a network error.
export function importCheckpoint(
  draft: ImportDraft,
  revision: number,
  previous?: ImportDraft,
  changes?: number[],
) {
  const { tracks, ...details } = draft
  const header = JSON.stringify({
    ...details,
    revision: revision + 1,
    trackCount: tracks.length,
  })
  const indices =
    revision && previous && changes
      ? changes
      : tracks.flatMap((track, i) =>
          !revision || track !== previous?.tracks[i]
            ? [
                i,
              ]
            : [],
        )
  const rows = JSON.stringify(
    indices.map((i) => [
      i,
      tracks[i],
    ]),
  )
  return {
    id: draft.id,
    revision,
    header,
    rows,
    count: tracks.length,
  }
}
