import { useInfiniteQuery, useQuery } from '@tanstack/react-query'
import type { CatalogItem, CatalogKind, CatalogSearchKind } from './Catalog.Schemas'
import { CatalogService } from './Catalog.Service'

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
        'detail-v3',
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
      staleTime: 5 * 60 * 1000,
      retry: 0,
    })
  }

  static useSearchPages(query: string, kind: CatalogSearchKind) {
    const term = query.trim()
    return useInfiniteQuery({
      queryKey: [
        'catalog',
        'youtube-music',
        'search-pages-v2',
        kind,
        term,
      ],
      queryFn: ({ pageParam, signal }) => CatalogService.searchPage(term, kind, pageParam, signal),
      initialPageParam: undefined as string | undefined,
      getNextPageParam: (page) => page.cursor,
      enabled: !!term,
      staleTime: 5 * 60 * 1000,
      retry: 0,
    })
  }

  static useSuggestions(query: string) {
    const term = query.trim()
    return useQuery({
      queryKey: [
        'catalog',
        'youtube-music',
        'suggestions',
        term,
      ],
      queryFn: ({ signal }) => CatalogService.suggestions(term, signal),
      enabled: term.length > 1,
      staleTime: 5 * 60 * 1000,
      retry: 0,
    })
  }

  static useArtistSongs(item: CatalogItem | null) {
    return useQuery({
      queryKey: [
        'catalog',
        'youtube-music',
        'artist-songs',
        item?.id,
      ],
      queryFn: ({ signal }) => {
        if (!item) throw new Error('Selecciona un artista')
        return CatalogService.artistSongs(item, signal)
      },
      enabled: item !== null,
      staleTime: 5 * 60 * 1000,
      retry: 0,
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
      staleTime: 5 * 60 * 1000,
      retry: 0,
    })
  }
}
