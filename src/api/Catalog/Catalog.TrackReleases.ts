import {
  artistCreditNames,
  artistNameKey,
  releaseMatchesAudience,
} from '@/lib/musicReleaseAudience'
import { confirmedRecording, sameRecording } from '@/lib/recordingIdentity'
import { albumTrackTitle } from './Catalog.AlbumTracks'
import type { CatalogItem } from './Catalog.Schemas'
import { CatalogService } from './Catalog.Service'

const MAX_REFERENCED_RELEASES = 4
const MAX_DISCOVERED_RELEASES = 4

export function trackReleaseQuery(song?: CatalogItem, searchReleases: readonly CatalogItem[] = []) {
  return {
    queryKey: [
      'song-release-appearances',
      song?.id,
      song?.album?.id,
    ],
    staleTime: searchReleases.length ? 0 : 10 * 60_000,
    retry: false,
    queryFn: async ({ signal }: { signal: AbortSignal }) => {
      if (!song)
        return {
          items: [],
          appearances: [],
        }
      const artistIds = new Set(song.artists?.map((artist) => artist.id))
      const artistNames = new Set([
        ...(song.artists ?? []).map((artist) => artistNameKey(artist.title)),
        ...artistCreditNames(song.subtitle),
      ])
      const hasSearchAlbum = searchReleases.some(
        (release) =>
          release.releaseType !== 'single' &&
          releaseMatchesAudience(release, artistIds, artistNames),
      )
      const query = `${albumTrackTitle(song)} ${song.artists?.map((artist) => artist.title).join(' ') || song.subtitle || ''}`
      const [songSearch, releaseSearch, mixedSearch, linked] = await Promise.allSettled([
        hasSearchAlbum ? Promise.resolve([]) : CatalogService.search(query, 'song', signal),
        hasSearchAlbum ? Promise.resolve([]) : CatalogService.search(query, 'album', signal),
        hasSearchAlbum
          ? Promise.resolve({
              items: [],
            })
          : CatalogService.searchPage(query, 'all', undefined, signal),
        CatalogService.trackArtworkVariants(song, signal),
      ])
      signal.throwIfAborted()
      if (
        [
          songSearch,
          releaseSearch,
          mixedSearch,
          linked,
        ].every((result) => result.status === 'rejected')
      )
        throw new Error('No se pudieron buscar los lanzamientos de la canción')

      let partial = [
        songSearch,
        releaseSearch,
        mixedSearch,
        linked,
      ].some((result) => result.status === 'rejected')
      const songs = songSearch.status === 'fulfilled' ? songSearch.value : []
      const mixed = mixedSearch.status === 'fulfilled' ? mixedSearch.value.items : []
      const releases = new Map(
        searchReleases.map((item) => [
          item.id,
          item,
        ]),
      )
      for (const item of mixed)
        if (item.kind === 'album' && !releases.has(item.id)) releases.set(item.id, item)
      if (releaseSearch.status === 'fulfilled') {
        for (const item of releaseSearch.value)
          if (!releases.has(item.id)) releases.set(item.id, item)
      }
      const variants = linked.status === 'fulfilled' ? linked.value : []
      const recordings = [
        ...variants,
        song,
        ...mixed.filter((item) => sameRecording(song, item)),
        ...songs.filter((item) => sameRecording(song, item)),
      ]
      const references = new Map<string, CatalogItem>()
      for (const recording of recordings) {
        const album = recording.album
        if (!album || references.has(album.id)) continue
        references.set(
          album.id,
          releases.get(album.id) ?? {
            provider: song.provider,
            kind: 'album',
            id: album.id,
            title: album.title,
          },
        )
      }

      const verifyReleases = async (candidates: CatalogItem[], discovered: boolean) => {
        const verified = await Promise.allSettled(
          candidates.map(async (album) => {
            const detail = await CatalogService.albumMetadata(album, signal)
            const tracks = detail.items.filter((item) => item.kind === 'song')
            const verifiedRecording =
              tracks.some((item) =>
                recordings.some((recording) => confirmedRecording(recording, item)),
              ) ||
              tracks.filter(
                (item) =>
                  (!discovered || (!!song.durationMs && !!item.durationMs)) &&
                  sameRecording(song, item),
              ).length === 1
            return verifiedRecording ? detail.item : undefined
          }),
        )
        signal.throwIfAborted()
        partial ||= verified.some((result) => result.status === 'rejected')
        return verified.flatMap((result) =>
          result.status === 'fulfilled' && result.value
            ? [
                result.value,
              ]
            : [],
        )
      }

      const appearances = await verifyReleases(
        [
          ...references.values(),
        ].slice(0, MAX_REFERENCED_RELEASES),
        false,
      )
      if (!appearances.some((release) => release.releaseType === 'album')) {
        // Mixed search can return an album even when every matching song names its single.
        const matchesArtist = (release: CatalogItem) =>
          Number(releaseMatchesAudience(release, artistIds, artistNames))
        const candidates = [
          ...releases.values(),
        ]
          .filter((release) => release.releaseType !== 'single' && !references.has(release.id))
          .sort((a, b) => matchesArtist(b) - matchesArtist(a))
          .slice(0, MAX_DISCOVERED_RELEASES)
        appearances.push(...(await verifyReleases(candidates, true)))
      }
      return {
        partial,
        items: [
          ...appearances,
          ...releases.values(),
          ...variants,
          ...songs,
        ],
        appearances,
      }
    },
  }
}
