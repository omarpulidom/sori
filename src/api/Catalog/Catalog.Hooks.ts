import {
  hashKey,
  queryOptions,
  skipToken,
  type UseQueryResult,
  useInfiniteQuery,
  useQueries,
  useQuery,
} from '@tanstack/react-query'
import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  type MusicReleaseAudience,
  NEW_RELEASE_LIMIT,
  orderRecentReleases,
} from '@/lib/musicReleaseAudience'
import {
  collectionCacheFreshMs,
  readCollectionSnapshot,
  writeCollectionSnapshot,
} from './Catalog.CollectionCache'
import { readNewReleasesCache, writeNewReleasesCache } from './Catalog.NewReleasesCache'
import {
  type CatalogBrowseReference,
  type CatalogDetail,
  CatalogDetailSchema,
  type CatalogItem,
  type CatalogKind,
  type CatalogPage,
  type CatalogSearchKind,
} from './Catalog.Schemas'
import { albumMetadataKey, CatalogService, catalogDetailKey } from './Catalog.Service'
import { hasAudioVersion, isMusicVideo, isSearchVideoCandidate } from './Catalog.VideoFallback'

function nextCursor(
  page: CatalogPage,
  _pages: CatalogPage[],
  _cursor: string | undefined,
  cursors: (string | undefined)[],
) {
  return page.cursor && !cursors.includes(page.cursor) ? page.cursor : undefined
}

export function detailOptions(item: CatalogItem | null, enabled = true, freshMs = Infinity) {
  return queryOptions({
    queryKey: catalogDetailKey(item),
    queryFn: ({ signal }) => {
      if (!item) throw new Error('Selecciona una colección o canción')
      return CatalogService.detail(item, signal)
    },
    enabled: enabled && item !== null,
    staleTime: (query) =>
      item?.kind === 'album' && query.state.data?.items.some(isMusicVideo) ? 5 * 60_000 : freshMs,
  })
}

export function mergeCatalogItems(items: readonly CatalogItem[]) {
  const unique = new Map<string, CatalogItem>()
  for (const item of items) {
    const key = `${item.kind}:${item.id}`
    if (!unique.has(key)) unique.set(key, item)
  }
  return Array.from(unique.values())
}

export function searchPagesKey(term: string, kind: CatalogSearchKind) {
  return [
    'catalog',
    'youtube-music',
    'search-pages-v4',
    kind,
    term.trim(),
  ] as const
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
    detail: catalogDetailKey,
  }

  static useSearch(query: string, kind: CatalogKind) {
    const term = query.trim()
    return useQuery({
      queryKey: CatalogHooks.KEYS.search(term, kind),
      queryFn: ({ signal }) => CatalogService.search(term, kind, signal),
      enabled: term.length > 0,
    })
  }

  static useSearchPages(query: string, kind: CatalogSearchKind, active = true) {
    const term = query.trim()
    return useInfiniteQuery({
      queryKey: searchPagesKey(term, kind),
      queryFn: ({ pageParam, signal }) => CatalogService.searchPage(term, kind, pageParam, signal),
      initialPageParam: undefined as string | undefined,
      getNextPageParam: nextCursor,
      enabled: active && !!term,
    })
  }

  static useMusicVideoPages(query: string, active = true) {
    const term = query.trim()
    return useInfiniteQuery({
      queryKey: [
        'catalog',
        'youtube-music',
        'music-video-pages',
        term,
      ],
      queryFn: ({ pageParam, signal }) =>
        CatalogService.searchPage(term, 'video', pageParam, signal),
      initialPageParam: undefined as string | undefined,
      getNextPageParam: nextCursor,
      enabled: active && !!term,
    })
  }

  static useVerifiedMusicVideos(
    candidates: readonly CatalogItem[],
    audioItems: readonly CatalogItem[],
    enabled: boolean,
    active = true,
  ) {
    const queries = useMemo(() => {
      if (!enabled) return []
      const videos = mergeCatalogItems(
        candidates.filter(
          (item) => isSearchVideoCandidate(item) && !hasAudioVersion(item, audioItems),
        ),
      )
      return videos.map((video) =>
        queryOptions({
          queryKey: [
            'catalog',
            'youtube-music',
            'verified-video-only-v2',
            video.id,
          ],
          queryFn: ({ signal }) => CatalogService.verifyVideoOnly(video, signal),
          retry: false,
          enabled: active,
        }),
      )
    }, [
      candidates,
      audioItems,
      enabled,
      active,
    ])
    const combine = useCallback(
      (checks: UseQueryResult<CatalogItem | null>[]) => ({
        items: checks
          .flatMap((check) =>
            check.data
              ? [
                  check.data,
                ]
              : [],
          )
          .filter((item) => !hasAudioVersion(item, audioItems)),
        isPending: checks.some((check) => check.isPending || check.isFetching),
        failed: checks.filter((check) => check.isError).map((check) => check.refetch),
      }),
      [
        audioItems,
      ],
    )
    const combined = useQueries({
      queries,
      combine,
    })
    return {
      items: combined.items,
      isPending: combined.isPending,
      isError: combined.failed.length > 0,
      retry: () => {
        for (const refetch of combined.failed) void refetch()
      },
    }
  }

  static useSearchWithVideos(
    query: string,
    kind: CatalogSearchKind,
    videoSearchEnabled: boolean,
    active = true,
  ) {
    const includeVideos =
      !!query.trim() && videoSearchEnabled && (kind === 'all' || kind === 'song')
    const results = CatalogHooks.useSearchPages(query, kind, active)
    const videoResults = CatalogHooks.useMusicVideoPages(includeVideos ? query : '', active)
    const mainItems = useMemo(
      () => mergeCatalogItems(results.data?.pages.flatMap((page) => page.items) ?? []),
      [
        results.data,
      ],
    )
    const audioItems = useMemo(
      () => mainItems.filter((item) => !isMusicVideo(item)),
      [
        mainItems,
      ],
    )
    const videoCandidates = useMemo(
      () =>
        includeVideos
          ? [
              ...mainItems.filter(isMusicVideo),
              ...(videoResults.data?.pages.flatMap((page) => page.items) ?? []),
            ]
          : [],
      [
        includeVideos,
        mainItems,
        videoResults.data,
      ],
    )
    const verifiedVideos = CatalogHooks.useVerifiedMusicVideos(
      videoCandidates,
      audioItems,
      includeVideos && !results.isPending,
      active,
    )
    const videosPending = includeVideos && (videoResults.isPending || verifiedVideos.isPending)
    const searchFailed =
      results.isError || (includeVideos && (videoResults.isError || verifiedVideos.isError))
    const canLoadMore = results.hasNextPage && !results.isFetchNextPageError
    const canLoadMoreVideos =
      includeVideos && videoResults.hasNextPage && !videoResults.isFetchNextPageError
    const fetchingMore =
      results.isFetchingNextPage || (includeVideos && videoResults.isFetchingNextPage)

    function retrySearch() {
      if (!active) return
      if (results.isError) void results.refetch()
      if (includeVideos && videoResults.isError) void videoResults.refetch()
      verifiedVideos.retry()
    }

    function loadMore() {
      if (!active) return
      if (canLoadMore && !results.isFetching)
        void results.fetchNextPage({
          cancelRefetch: false,
        })
      if (canLoadMoreVideos && !videoResults.isFetching)
        void videoResults.fetchNextPage({
          cancelRefetch: false,
        })
    }

    const incoming = useMemo(
      () =>
        includeVideos && verifiedVideos.items.length
          ? [
              ...audioItems,
              ...verifiedVideos.items,
            ]
          : audioItems,
      [
        includeVideos,
        audioItems,
        verifiedVideos.items,
      ],
    )
    return {
      results,
      videoResults,
      includeVideos,
      incoming,
      videosPending,
      searchFailed,
      canLoadMore,
      canLoadMoreVideos,
      fetchingMore,
      retrySearch,
      loadMore,
    }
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
    })
  }

  static useNewReleases(audience: MusicReleaseAudience, enabled: boolean) {
    // Listening order affects presentation only, never the remote query.
    const { recentArtistIds: _recent, ...selection } = audience
    const queryKey = [
      'catalog',
      'youtube-music',
      'personalized-new-releases-v2',
      NEW_RELEASE_LIMIT,
      selection,
    ] as const
    const audienceKey = hashKey(queryKey)
    const [cached] = useState(readNewReleasesCache)
    const releases = useQuery({
      queryKey,
      queryFn: async ({ signal }) => {
        const result = await CatalogService.newReleases(selection, signal)
        signal.throwIfAborted()
        return result
      },
      initialData: cached?.audienceKey === audienceKey ? cached.items : undefined,
      // Keep the last displayed cards during the idle delay, without loading
      // their details or persisting them under the incoming selection.
      placeholderData: enabled ? undefined : (previous) => previous,
      enabled:
        enabled &&
        !!(audience.artistIds.length || audience.artistNames.length || audience.albumIds.length),
    })
    const { data, isPlaceholderData } = releases
    useEffect(() => {
      if (enabled && data && !isPlaceholderData) writeNewReleasesCache(audienceKey, data)
    }, [
      audienceKey,
      data,
      enabled,
      isPlaceholderData,
    ])

    const ordered = useMemo(
      () => data && orderRecentReleases(data, audience),
      [
        data,
        audience,
      ],
    )
    return {
      isSuccess: releases.isSuccess,
      isError: releases.isError,
      refetch: releases.refetch,
      data: ordered,
    }
  }

  static useSongReference(item: CatalogItem, enabled: boolean) {
    const artist = useQuery({
      ...detailOptions(item.kind === 'artist' ? item : null, enabled && !item.artworkUri),
      select: (detail) => detail.item,
      retry: false,
    })
    // Old album rows can contain the first track's guest credits. Resolve the
    // release header even when that track already supplied a usable cover.
    const album = useQuery({
      queryKey: [
        'catalog',
        'youtube-music',
        'album-header',
        item.id,
      ],
      queryFn: async ({ signal }) => {
        const result = await CatalogService.albumMetadata(
          {
            provider: item.provider,
            kind: 'album',
            id: item.id,
            title: item.title,
          },
          signal,
        )
        return result.item
      },
      enabled: enabled && item.kind === 'album',
      staleTime: collectionCacheFreshMs,
      retry: false,
    })
    return item.kind === 'artist' ? artist.data : album.data
  }

  static useDetail(item: CatalogItem | null) {
    return useQuery(detailOptions(item))
  }

  static useCollectionDetail(item: CatalogItem | null, persist: boolean, enabled = true) {
    const cacheKey =
      persist && (item?.kind === 'album' || item?.kind === 'artist')
        ? hashKey(catalogDetailKey(item))
        : undefined
    const cached = useMemo(
      () =>
        enabled && cacheKey ? readCollectionSnapshot(cacheKey, CatalogDetailSchema) : undefined,
      [
        cacheKey,
        enabled,
      ],
    )
    const detail = useQuery({
      ...detailOptions(item, enabled, cacheKey ? collectionCacheFreshMs : Infinity),
      initialData: cached?.data,
      initialDataUpdatedAt: cached?.updatedAt,
      placeholderData: cached?.data,
    })
    const metadata = useQuery<CatalogDetail>({
      queryFn: skipToken,
      queryKey: albumMetadataKey(item?.kind === 'album' ? item.id : undefined),
      enabled: false,
    })
    const preview =
      enabled && item?.kind === 'album' && !detail.data && !cached ? metadata.data : undefined
    const data = detail.isPlaceholderData ? undefined : detail.data
    const updatedAt = detail.dataUpdatedAt
    const cachedAt = cached?.updatedAt ?? 0
    useEffect(() => {
      if (enabled && cacheKey && data && updatedAt > cachedAt)
        writeCollectionSnapshot(cacheKey, data, updatedAt)
    }, [
      cacheKey,
      cachedAt,
      data,
      enabled,
      updatedAt,
    ])
    return {
      detail,
      data: detail.data ?? cached?.data ?? preview,
      isPreview: !!preview,
      isPersistedData:
        cached !== undefined && (!data || (data === cached.data && updatedAt === cachedAt)),
    }
  }
}
