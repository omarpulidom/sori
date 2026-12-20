import { useInfiniteQuery, useQuery } from '@tanstack/react-query'
import type {
  CatalogBrowseReference,
  CatalogItem,
  CatalogKind,
  CatalogPage,
  CatalogSearchKind,
} from './Catalog.Schemas'
import type { MusicReleaseAudience } from '@/lib/musicReleaseAudience'
import { CatalogService } from './Catalog.Service'

const catalogCache = {
  staleTime: 5 * 60 * 1000,
  gcTime: 24 * 60 * 60 * 1000,
  retry: 1,
}

function nextCursor(
  page: CatalogPage,
  _pages: CatalogPage[],
  _cursor: string | undefined,
  cursors: (string | undefined)[],
) {
  return page.cursor && !cursors.includes(page.cursor) ? page.cursor : undefined
}

export function mergeCatalogItems(items: readonly CatalogItem[]) {
  const unique = new Map<string, CatalogItem>()
  for (const item of items) {
    const key = `${item.kind}:${item.id}`
    if (!unique.has(key)) unique.set(key, item)
  }
  return Array.from(unique.values())
}

export class CatalogHooks {
  static KEYS = {
    search: (query: string, kind: CatalogKind) =>
      [
        'catalog',
        'youtube-music',
        'search',
        kind,
        query,
      ] as const,
    detail: (item: CatalogItem | null) =>
      [
        'catalog',
        'youtube-music',
        'detail-v4',
        item?.kind,
        item?.id,
      ] as const,
  }

  static useSearch(query: string, kind: CatalogKind) {
    const term = query.trim()
    return useQuery({
      queryKey: CatalogHooks.KEYS.search(term, kind),
      queryFn: ({ signal }) => CatalogService.search(term, kind, signal),
      enabled: term.length > 0,
      ...catalogCache,
    })
  }

  static useSearchPages(query: string, kind: CatalogSearchKind) {
    const term = query.trim()
    return useInfiniteQuery({
      queryKey: [
        'catalog',
        'youtube-music',
        'search-pages-v4',
        kind,
        term,
      ],
      queryFn: ({ pageParam, signal }) => CatalogService.searchPage(term, kind, pageParam, signal),
      initialPageParam: undefined as string | undefined,
      getNextPageParam: nextCursor,
      enabled: !!term,
      ...catalogCache,
    })
  }

  static useSuggestions(query: string) {
    const term = query.trim()
    return useQuery({
      queryKey: [
        'catalog',
        'youtube-music',
        'suggestions-v2',
        term,
      ],
      queryFn: ({ signal }) => CatalogService.suggestions(term, signal),
      enabled: term.length > 1,
      ...catalogCache,
    })
  }

  static useArtistSongs(item: CatalogItem | null) {
    return useInfiniteQuery({
      queryKey: [
        'catalog',
        'youtube-music',
        'artist-song-pages',
        item?.id,
      ],
      queryFn: ({ pageParam, signal }) => {
        if (!item) throw new Error('Selecciona un artista')
        return CatalogService.artistSongsPage(item, pageParam, signal)
      },
      initialPageParam: undefined as string | undefined,
      getNextPageParam: nextCursor,
      enabled: item !== null,
      ...catalogCache,
    })
  }

  static useArtistReleases(
    item: CatalogItem | undefined,
    source: CatalogBrowseReference | undefined,
    group: 'albums' | 'singles',
  ) {
    return useInfiniteQuery({
      queryKey: [
        'catalog',
        'youtube-music',
        'artist-releases',
        item?.id,
        group,
        source,
      ],
      queryFn: ({ pageParam, signal }) => {
        if (!item || !source) throw new Error('No hay más lanzamientos disponibles')
        return CatalogService.artistReleasePage(item, source, group, pageParam, signal)
      },
      initialPageParam: undefined as string | undefined,
      getNextPageParam: nextCursor,
      enabled: false,
      ...catalogCache,
    })
  }

  static useNewReleases(audience: MusicReleaseAudience) {
    return useQuery({
      queryKey: [
        'catalog',
        'youtube-music',
        'personalized-new-releases',
        audience,
      ],
      queryFn: ({ signal }) => CatalogService.newReleases(audience, signal),
      enabled: !!(
        audience.artistIds.length ||
        audience.artistNames.length ||
        audience.albumIds.length
      ),
      ...catalogCache,
      staleTime: 30 * 60 * 1000,
    })
  }

  static useDetail(item: CatalogItem | null) {
    return useQuery({
      queryKey: CatalogHooks.KEYS.detail(item),
      queryFn: ({ signal }) => {
        if (!item) throw new Error('Selecciona una colección o canción')
        return CatalogService.detail(item, signal)
      },
      enabled: item !== null,
      ...catalogCache,
    })
  }
}
