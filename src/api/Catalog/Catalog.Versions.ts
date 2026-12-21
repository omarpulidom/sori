import { artistCreditNames, artistNameKey } from '@/lib/musicReleaseAudience'
import type { CatalogItem } from './Catalog.Schemas'

export function musicalTitle(title: string) {
  return title
    .replace(
      /\s*[([]\s*(?:official\s+)?(?:music\s+)?(?:video|visualizer|audio|lyrics?)\s*[)\]]/gi,
      '',
    )
    .replace(/\s*[-–|]\s*(?:official\s+(?:music\s+)?(?:video|audio)|lyric[s]?\s+video)\s*$/i, '')
    .trim()
}

function sameAlbum(original: CatalogItem, candidate: CatalogItem) {
  return (
    !!original.album &&
    !!candidate.album &&
    (original.album.id === candidate.album.id ||
      artistNameKey(original.album.title) === artistNameKey(candidate.album.title))
  )
}

function sameArtist(original: CatalogItem, candidate: CatalogItem) {
  const first = original.artists?.[0]
  const other = candidate.artists?.[0]
  if (first && other)
    return first.id === other.id || artistNameKey(first.title) === artistNameKey(other.title)
  const names = artistCreditNames(first?.title ?? original.subtitle)
  const candidateName = other
    ? artistNameKey(other.title)
    : artistCreditNames(candidate.subtitle)[0]
  return !!candidateName && names.includes(candidateName)
}

export function preferredAlbumCandidates(original: CatalogItem, candidates: CatalogItem[]) {
  // The song filter returning the original ID confirms it is already a musical track.
  if (
    candidates.some(
      (entry) => entry.id === original.id && entry.musicVideoType === 'MUSIC_VIDEO_TYPE_ATV',
    )
  )
    return []
  const duration = original.durationMs ?? 0
  const title = artistNameKey(musicalTitle(original.title))
  const difference = (entry: CatalogItem) =>
    entry.durationMs && duration ? Math.abs(entry.durationMs - duration) : Infinity
  return candidates
    .filter((entry) => {
      if (
        entry.kind !== 'song' ||
        entry.musicVideoType !== 'MUSIC_VIDEO_TYPE_ATV' ||
        entry.id === original.id ||
        artistNameKey(musicalTitle(entry.title)) !== title ||
        !sameArtist(original, entry)
      )
        return false
      const albumMatches = sameAlbum(original, entry)
      const delta = difference(entry)
      // A videoclip can contain a substantial intro or outro. Preserve version labels in titles.
      if (delta === Infinity) return albumMatches
      const tolerance = Math.min(60_000, Math.max(15_000, duration * 0.25))
      return (
        delta <= tolerance &&
        (albumMatches ||
          original.musicVideoType === 'MUSIC_VIDEO_TYPE_OMV' ||
          original.musicVideoType === 'MUSIC_VIDEO_TYPE_UGC')
      )
    })
    .sort(
      (a, b) =>
        Number(sameAlbum(original, b)) - Number(sameAlbum(original, a)) ||
        difference(a) - difference(b),
    )
}
