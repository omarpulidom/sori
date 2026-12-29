import { albumTrackTitle } from '@/api/Catalog/Catalog.AlbumTracks'
import type { CatalogItem } from '@/api/Catalog/Catalog.Schemas'
import { isMusicVideo } from '@/api/Catalog/Catalog.VideoFallback'
import type { PlayerTrack } from '@/lib/musicData'
import { musicTrackId } from '@/lib/musicDb/models'
import { artistNameKey } from '@/lib/musicReleaseAudience'
import { confirmedRecording, sameRecording } from '@/lib/recordingIdentity'
import { type Translator, translators } from '@/lib/translations/messages'
import type { MusicRepository } from './musicDb/repository'

export function trackMenuReleases(repository: MusicRepository, song: CatalogItem) {
  const storedSong = repository.getCatalogItem('song', song.id)
  const equivalents = repository.readCatalogByIds(
    'song',
    new Set(
      [
        ...(song.equivalentSongIds ?? []),
        ...(storedSong?.equivalentSongIds ?? []),
      ].map(musicTrackId),
    ),
  )
  const recordings = [
    ...equivalents.values(),
    ...(storedSong
      ? [
          storedSong,
        ]
      : []),
  ]
  const ids = new Set<string>()
  for (const item of [
    song,
    ...recordings,
  ]) {
    if (item.album) ids.add(item.album.id)
    for (const ref of item.albumAppearances ?? []) ids.add(ref.id)
  }
  return {
    storedSong,
    recordings,
    releases: Array.from(repository.readCatalogByIds('album', ids).values()),
  }
}

function imageKey(uri: string) {
  return /^https:\/\/(?:lh\d+\.googleusercontent\.com|yt3\.(?:googleusercontent\.com|ggpht\.com))\//i.test(
    uri,
  )
    ? uri.replace(/=(?:w\d+-h\d+|s\d+)(?:-[^?]*)?(?=\?|$)/, '')
    : uri
}

function songArtworkUri(source: PlayerTrack['artwork']) {
  return typeof source === 'object' && 'uri' in source ? source.uri : undefined
}

function matchingSingle(song: CatalogItem, release: CatalogItem) {
  if (release.releaseType !== 'single' || albumTrackTitle(song) !== albumTrackTitle(release))
    return false
  const artists = song.artists ?? []
  if (
    !artists.length ||
    release.artists?.some((credit) => !artists.some((artist) => artist.id === credit.id))
  )
    return false

  const creditKey = (names: readonly string[]) =>
    Array.from(new Set(names.map(artistNameKey).filter(Boolean)))
      .sort()
      .join('|')
  const expected = creditKey(artists.map((artist) => artist.title))
  return (
    expected === creditKey(release.artists?.map((artist) => artist.title) ?? []) ||
    expected === creditKey(release.subtitle?.split(/\s*(?:,|·|•|&|\s+y\s+|\s+and\s+)\s*/i) ?? [])
  )
}

export function songArtworkChoices(
  track: PlayerTrack,
  items: readonly CatalogItem[],
  selectedUri?: string,
  confirmedReleases: readonly CatalogItem[] = [],
  t: Translator = translators.es,
) {
  const song = track.catalogItem
  const recordings = song
    ? items.filter((item) => item.kind === 'song' && sameRecording(song, item))
    : []
  const albumIds = new Set([
    track.albumId,
    song?.album?.id,
    ...(song?.albumAppearances?.map((album) => album.id) ?? []),
    ...confirmedReleases.map((album) => album.id),
    ...recordings.map((item) => item.album?.id),
  ])
  const releases = items.filter(
    (item) =>
      item.kind === 'album' && (albumIds.has(item.id) || (song && matchingSingle(song, item))),
  )
  const byImage = new Map<
    string,
    {
      uri: string
      label: string
    }
  >()
  function add(uri: string | undefined, label: string) {
    if (uri?.startsWith('https://') && !byImage.has(imageKey(uri)))
      byImage.set(imageKey(uri), {
        uri,
        label,
      })
  }

  const videoImages = new Set(
    [
      ...recordings,
      ...(song
        ? [
            song,
          ]
        : []),
    ].flatMap((item) =>
      isMusicVideo(item) && item.artworkUri
        ? [
            imageKey(item.artworkUri),
          ]
        : [],
    ),
  )
  const defaultUri = songArtworkUri(track.artwork)
  const defaultRelease = releases.find((item) => item.id === track.albumId)
  if (defaultUri && !videoImages.has(imageKey(defaultUri)))
    add(defaultUri, defaultRelease?.title ?? t('Portada predeterminada'))
  for (const release of releases)
    add(
      release.artworkUri,
      t(release.releaseType === 'single' ? 'Sencillo · {title}' : 'Lanzamiento · {title}', {
        title: release.title,
      }),
    )
  for (const item of [
    ...recordings,
    ...(song
      ? [
          song,
        ]
      : []),
  ]) {
    if (!isMusicVideo(item) && item.artworkUri && !videoImages.has(imageKey(item.artworkUri)))
      add(
        item.artworkUri,
        t('Canción · {title}', {
          title: item.album?.title ?? item.title,
        }),
      )
  }

  const confirmedIds = recordings.flatMap((item) =>
    song && confirmedRecording(song, item)
      ? [
          item.id,
          ...(item.equivalentSongIds ?? []),
        ].map(musicTrackId)
      : [],
  )
  const selectedKey = selectedUri ? imageKey(selectedUri) : undefined
  const choices = Array.from(byImage.values())
  return {
    choices,
    confirmedIds,
    selectedUri: selectedKey && byImage.get(selectedKey)?.uri,
    hasVideoOverride: !!selectedKey && videoImages.has(selectedKey) && !byImage.has(selectedKey),
    defaultUri: defaultUri && byImage.get(imageKey(defaultUri))?.uri,
  }
}
