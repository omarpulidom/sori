import type { CatalogItem } from '@/api/Catalog/Catalog.Schemas'
import { artistCreditNames, artistNameKey } from '@/lib/musicReleaseAudience'
import { recordingTitle } from '@/lib/recordingIdentity'
import type { ImportedTrack } from './PlaylistImport.Schemas'

function titleKey(title: string) {
  return recordingTitle({
    provider: 'youtube-music',
    kind: 'song',
    id: 'import',
    title,
  })
}

export function chooseMatch(track: ImportedTrack, candidates: CatalogItem[]): ImportedTrack {
  const direct = track.youtubeId && candidates.find((candidate) => candidate.id === track.youtubeId)
  if (direct)
    return {
      ...track,
      state: 'matched',
      match: direct,
    }
  const expectedArtists = artistCreditNames(track.artist)
  const primaryArtist = expectedArtists[1] ?? expectedArtists[0]
  const matching = candidates.filter((candidate) => {
    if (candidate.kind !== 'song' || titleKey(candidate.title) !== titleKey(track.title))
      return false
    const artists =
      candidate.artists?.map((credit) => artistNameKey(credit.title)) ??
      artistCreditNames(candidate.subtitle)
    const sameArtist =
      !!primaryArtist && (artists.includes(primaryArtist) || artists.includes(expectedArtists[0]))
    const sameDuration =
      !track.durationMs ||
      !candidate.durationMs ||
      Math.abs(track.durationMs - candidate.durationMs) <=
        Math.max(3000, Math.min(8000, track.durationMs * 0.03))
    return sameArtist && sameDuration
  })
  const ranked = matching.sort((a, b) => {
    const score = (song: CatalogItem) =>
      Number(
        !!track.album &&
          !!song.album &&
          artistNameKey(track.album) === artistNameKey(song.album.title),
      ) *
        4 +
      Number(song.musicVideoType === 'MUSIC_VIDEO_TYPE_ATV') * 2 +
      Number(
        !!track.durationMs &&
          !!song.durationMs &&
          Math.abs(track.durationMs - song.durationMs) <= 3000,
      )
    return score(b) - score(a)
  })
  const first = ranked[0]
  if (first) {
    const albumMatches =
      !!track.album &&
      !!first.album &&
      artistNameKey(track.album) === artistNameKey(first.album.title)
    const durationMatches =
      !!track.durationMs &&
      !!first.durationMs &&
      Math.abs(track.durationMs - first.durationMs) <= 3000
    const ambiguous = ranked
      .slice(1)
      .some(
        (song) =>
          song.musicVideoType === first.musicVideoType &&
          (!track.album || song.album?.title === first.album?.title) &&
          (!song.durationMs ||
            !first.durationMs ||
            Math.abs(song.durationMs - first.durationMs) > 3000),
      )
    if (
      !ambiguous &&
      (albumMatches || durationMatches) &&
      (first.musicVideoType === 'MUSIC_VIDEO_TYPE_ATV' || ranked.length === 1)
    )
      return {
        ...track,
        state: 'matched',
        match: first,
      }
  }
  return {
    ...track,
    state: candidates.length ? 'review' : 'missing',
    match: undefined,
    candidates: [
      ...ranked,
      ...candidates.filter((item) => !ranked.includes(item)),
    ].slice(0, 8),
  }
}
