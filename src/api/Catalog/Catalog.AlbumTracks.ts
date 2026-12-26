import { artistCreditNames, artistNameKey } from '@/lib/musicReleaseAudience'
import { confirmedRecording, recordingTitle, sameRecording } from '@/lib/recordingIdentity'
import type { CatalogItem } from './Catalog.Schemas'
import { preferredAlbumCandidates } from './Catalog.Versions'
import { isMusicVideo } from './Catalog.VideoFallback'

export function albumTrackTitle(track: CatalogItem) {
  const creditedArtists = track.artists?.length
    ? track.artists.map((artist) => artistNameKey(artist.title))
    : artistCreditNames(track.subtitle)
  const title = track.title
    .replace(
      /\s*[([]\s*(?:(?:audio|video)\s+offici?al|official\s+(?:lyric[s]?\s+)?video)\s*[)\]]\s*$/i,
      '',
    )
    .replace(/\s*(?:<3|[💙💜💚💛🖤🤍🤎🩵🩷❤♡♥]\uFE0F?)\s*$/u, '')
    .replace(/\(remix\s+(?:with|con|feat\.?|ft\.?)\s+([^)]+)\)\s*$/i, (match, credit: string) =>
      creditedArtists.includes(artistNameKey(credit)) ? '(Remix)' : match,
    )
  return (
    recordingTitle({
      ...track,
      title,
    }) || recordingTitle(track)
  )
}

export function preferAlbumTrackAudio(track: CatalogItem, candidates: readonly CatalogItem[]) {
  if (!isMusicVideo(track)) return track

  const audio = candidates.filter(
    (candidate) => candidate.kind === 'song' && candidate.musicVideoType === 'MUSIC_VIDEO_TYPE_ATV',
  )
  const linked = audio.find((candidate) => confirmedRecording(track, candidate))
  const matches = audio.filter((candidate) => sameRecording(track, candidate))
  let preferred: CatalogItem | undefined =
    linked ??
    matches.find((candidate) => !!track.album && candidate.album?.id === track.album.id) ??
    matches[0]
  if (!preferred) {
    const [match] = preferredAlbumCandidates(
      {
        ...track,
        title: albumTrackTitle(track),
      },
      audio.map((candidate) => ({
        ...candidate,
        title: albumTrackTitle(candidate),
      })),
    )
    preferred = match && audio.find((candidate) => candidate.id === match.id)
  }
  if (!preferred) return track

  const equivalentSongIds = [
    ...new Set([
      ...(track.equivalentSongIds ?? []),
      ...(preferred.equivalentSongIds ?? []),
      track.id,
    ]),
  ].filter((id) => id !== preferred.id)
  return {
    ...track,
    ...preferred,
    album: track.album ?? preferred.album,
    artworkUri: preferred.artworkUri ?? track.artworkUri,
    subtitle: preferred.subtitle ?? track.subtitle,
    artists: preferred.artists?.length ? preferred.artists : track.artists,
    durationMs: preferred.durationMs ?? track.durationMs,
    equivalentSongIds,
  }
}
