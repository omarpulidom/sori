import type { CatalogItem } from '@/api/Catalog/Catalog.Schemas'
import { musicalTitle } from '@/api/Catalog/Catalog.Versions'
import { artistNameKey } from '@/lib/musicReleaseAudience'

export function recordingTitle(item: CatalogItem) {
  return artistNameKey(
    musicalTitle(item.title)
      .replace(/\s*[([]\s*(?:(?:video|audio)\s+oficial|letra)\s*[)\]]/gi, '')
      .trim(),
  )
}

export function confirmedRecording(first: CatalogItem, second: CatalogItem) {
  return (
    first.provider === second.provider &&
    (first.id === second.id ||
      first.equivalentSongIds?.includes(second.id) === true ||
      second.equivalentSongIds?.includes(first.id) === true)
  )
}

export function artistKey(item: CatalogItem) {
  if (item.artists?.length)
    return item.artists
      .map((artist) => artistNameKey(artist.title))
      .sort()
      .join(',')
  return item.subtitle
    ?.split(/\s*(?:,|·|•|&|\bfeat\.?\s+|\bft\.?\s+)\s*/i)
    .map(artistNameKey)
    .filter(Boolean)
    .sort()
    .join(',')
}

export function sameRecording(first: CatalogItem, second: CatalogItem) {
  if (first.kind !== 'song' || second.kind !== 'song') return false
  if (confirmedRecording(first, second)) return true
  const firstArtists = first.artists
    ?.map((artist) => artist.id)
    .sort()
    .join(',')
  const secondArtists = second.artists
    ?.map((artist) => artist.id)
    .sort()
    .join(',')
  const credit = artistKey(first)
  const sameArtists =
    firstArtists && secondArtists
      ? firstArtists === secondArtists
      : !!credit && credit === artistKey(second)
  if (recordingTitle(first) !== recordingTitle(second) || !sameArtists) return false
  if (first.durationMs && second.durationMs)
    return Math.abs(first.durationMs - second.durationMs) <= 3000
  // Some search results have no album or duration. Require the full provider
  // artist IDs and an album recording with a known duration in that case.
  return (
    !!firstArtists &&
    firstArtists === secondArtists &&
    ((!!first.durationMs && !!first.album && !second.durationMs) ||
      (!!second.durationMs && !!second.album && !first.durationMs))
  )
}
