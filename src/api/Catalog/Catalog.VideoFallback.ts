import { artistCreditNames, artistNameKey } from '@/lib/musicReleaseAudience'
import { confirmedRecording, recordingTitle, sameRecording } from '@/lib/recordingIdentity'
import type { CatalogItem } from './Catalog.Schemas'
import { preferredAlbumCandidates } from './Catalog.Versions'

export function isMusicVideo(item: CatalogItem) {
  return (
    item.kind === 'song' &&
    (item.musicVideoType === 'MUSIC_VIDEO_TYPE_OMV' ||
      item.musicVideoType === 'MUSIC_VIDEO_TYPE_UGC')
  )
}

// These labels describe backing tracks, combined recordings or altered uploads.
// The provider can classify even a mashup as an official music video.
const nonSongVideo =
  /\b(?:instrumental(?:es|s)?|karaoke|mash[\s-]*ups?|megamix|medley|popurri|backing tracks?|type beats?|free beats?|sin voz|sin voces|no vocals|without vocals|acapella|a cappella)\b/
const unofficialEdit =
  /\b(?:slowed|s l o w e d|sped[\s-]*up|speed up|nightcore|reverb|bass boosted|epicenter|8d|clean version|version limpia|dj edit|fan edit|fan made|fanmade|reaction|reaccion|tutorial|full album|album completo|compilation|compilacion|lo mejor de|greatest hits|\d+\s*(?:hours?|horas?))\b/
const unofficialCover =
  /\b(?:piano|guitar|guitarra|acoustic|acustico|vocal|drum|dance|bass|violin) cover\b|\bcover\s+(?:by|de)\b|[([]\s*cover\s*[)\]]|\bcover\s*$/
const syntheticEdit =
  /\b(?:ai|ia)\s+(?:cover|remix|version)\b|\b(?:cover|remix|version)\s*[([]\s*(?:ai|ia)\s*[)\]]/

export function isSearchVideoCandidate(item: CatalogItem) {
  if (!isMusicVideo(item)) return false
  const title = artistNameKey(item.title)
  if (nonSongVideo.test(title) || syntheticEdit.test(title)) return false
  if (item.musicVideoType === 'MUSIC_VIDEO_TYPE_OMV') return true
  const compilation = /\b(?:mix|mixes)\b/.test(title.replace(/\b(?:original|extended) mix\b/g, ''))
  return !compilation && !unofficialEdit.test(title) && !unofficialCover.test(title)
}

function artistNames(item: CatalogItem) {
  return item.artists?.length
    ? item.artists.map((artist) => artistNameKey(artist.title))
    : artistCreditNames(item.subtitle)
}

function titleCredit(item: CatalogItem) {
  const title = item.title.replace(/^(?:letra|lyrics?)\s*[:|-]?\s+/i, '')
  const match = title.match(/^(.+?)\s+[-–—]\s+(.+)$/) ?? title.match(/^(.+?)\s*[-–—]\s*(.+)$/)
  return match
    ? {
        artist: match[1].trim(),
        title: match[2].trim(),
      }
    : undefined
}

export function hasVideoSongCredits(item: CatalogItem, hasArtistChannel: boolean) {
  return (
    isSearchVideoCandidate(item) &&
    (item.musicVideoType === 'MUSIC_VIDEO_TYPE_OMV' ||
      hasArtistChannel ||
      !!titleCredit(item) ||
      /\b(?:audio oficial|official audio|video oficial|official (?:music )?video|lyrics?|letra|visualizer)\b/i.test(
        item.title,
      ))
  )
}

function hasSingleExtraCharacter(first: string, second: string) {
  const [longer, shorter] =
    first.length > second.length
      ? [
          first,
          second,
        ]
      : [
          second,
          first,
        ]
  if (shorter.length < 12 || longer.length - shorter.length !== 1) return false
  const index = Array.from(shorter).findIndex((character, offset) => character !== longer[offset])
  return index === -1 || longer.slice(index + 1) === shorter.slice(index)
}

function searchRecordingTitle(item: CatalogItem) {
  return recordingTitle(item)
    .replace(/\s*[([]\s*(?:letra\s*\/\s*lyrics?|lyrics?\s*\/\s*letra)\s*[)\]]/gi, '')
    .replace(/\s*[([]\s*(?:con|with|feat\.?|ft\.?|featuring)\s+[^)\]]+[)\]]\s*$/i, '')
    .trim()
}

export function videoSongQuery(video: CatalogItem) {
  const credit = titleCredit(video)
  // User uploads often put the real artist in the title and the uploader in the channel credit.
  if (credit && video.musicVideoType === 'MUSIC_VIDEO_TYPE_UGC')
    return `${artistNameKey(credit.artist)} - ${searchRecordingTitle({
      ...video,
      title: credit.title,
    })}`
  return [
    searchRecordingTitle(video),
    video.artists?.[0]?.title || video.subtitle,
  ]
    .filter(Boolean)
    .join(' ')
}

export function hasAudioVersion(video: CatalogItem, songs: readonly CatalogItem[]) {
  return songs.some((song) => {
    if (song.kind !== 'song' || isMusicVideo(song)) return false
    if (confirmedRecording(video, song)) return true
    const credit = titleCredit(video)
    const songArtists = artistNames(song)
    const titleArtists = artistCreditNames(credit?.artist)
    const matchingTitleCredit = credit && songArtists.some((name) => titleArtists.includes(name))
    const candidate = matchingTitleCredit
      ? {
          ...video,
          title: credit.title,
          subtitle: credit.artist,
          artists: undefined,
        }
      : video
    if (sameRecording(candidate, song)) return true
    const videoArtists = matchingTitleCredit ? titleArtists : artistNames(video)
    const videoTitle = searchRecordingTitle(candidate)
    const songTitle = searchRecordingTitle(song)
    const durationDifference =
      candidate.durationMs && song.durationMs
        ? Math.abs(candidate.durationMs - song.durationMs)
        : Infinity
    const lyricTypo =
      matchingTitleCredit &&
      video.musicVideoType === 'MUSIC_VIDEO_TYPE_UGC' &&
      /\b(?:letra|lyrics?)\b/i.test(video.title) &&
      durationDifference <= 5_000 &&
      hasSingleExtraCharacter(videoTitle, songTitle)
    // A release can put featured producers in its title while the video lists
    // them among its artist credits. Require a shared lead and matching track title.
    if (
      !songArtists[0] ||
      !videoArtists.includes(songArtists[0]) ||
      (videoTitle !== songTitle && !lyricTypo)
    )
      return false
    if (video.musicVideoType === 'MUSIC_VIDEO_TYPE_UGC' && matchingTitleCredit)
      return durationDifference <= 15_000
    // Official videos may have an intro and outro that change their duration.
    // Retain explicit live, remix and edition labels in the normalized title.
    return (
      video.musicVideoType === 'MUSIC_VIDEO_TYPE_OMV' &&
      preferredAlbumCandidates(
        {
          ...candidate,
          title: videoTitle,
          artists: song.artists,
          subtitle: song.subtitle,
        },
        [
          {
            ...song,
            title: songTitle,
            musicVideoType: 'MUSIC_VIDEO_TYPE_ATV',
          },
        ],
      ).length > 0
    )
  })
}

export function uniqueMusicVideos(videos: readonly CatalogItem[]) {
  const distinct: CatalogItem[] = []
  for (const video of videos) {
    if (isMusicVideo(video) && !distinct.some((item) => sameRecording(item, video)))
      distinct.push(video)
  }
  return distinct
}

export function appendSearchResults(
  previous: readonly CatalogItem[],
  incoming: readonly CatalogItem[],
) {
  const key = (item: CatalogItem) => `${item.kind}:${item.id}`
  const remaining = new Map<string, CatalogItem>()
  for (const item of incoming) {
    if (!remaining.has(key(item))) remaining.set(key(item), item)
  }
  const ordered: CatalogItem[] = []
  for (const item of previous) {
    const current = remaining.get(key(item))
    if (current) {
      ordered.push(current)
      remaining.delete(key(item))
    }
  }
  ordered.push(...remaining.values())

  // A previously displayed video takes precedence over equivalent videos
  // whose verification finishes later.
  const distinctVideos = new Set(uniqueMusicVideos(ordered))
  return ordered.filter((item) => !isMusicVideo(item) || distinctVideos.has(item))
}
