import { Ionicons } from '@expo/vector-icons'
import { router, useLocalSearchParams } from 'expo-router'
import { memo, useCallback, useDeferredValue, useEffect, useMemo, useState } from 'react'
import { Keyboard, Pressable, ScrollView, Text, TextInput, View } from 'react-native'
import Animated, { FadeIn, FadeOut, LinearTransition } from 'react-native-reanimated'
import { SafeAreaView } from 'react-native-safe-area-context'
import { CatalogHooks, mergeCatalogItems } from '@/api/Catalog/Catalog.Hooks'
import type { CatalogSearchKind } from '@/api/Catalog/Catalog.Schemas'
import { appendSearchResults, isMusicVideo } from '@/api/Catalog/Catalog.VideoFallback'
import { Colors } from '@/components/colors'
import { catalogLabels } from '@/components/Elements/Catalog/CatalogRow'
import { CatalogStatus } from '@/components/Elements/Catalog/CatalogStatus'
import { type MusicItem, MusicList } from '@/components/Elements/TabDock/MusicList'
import { GlossyStyles } from '@/components/glossyStyles'
import { catalogMusicItem } from '@/lib/musicData'
import { useSearchHistory } from '@/store/searchHistory'

const filters: CatalogSearchKind[] = [
  'all',
  'song',
  'album',
  'artist',
  'playlist',
]
const searchTransition = LinearTransition.duration(180)

export default function SearchScreen() {
  const { query: initialQuery } = useLocalSearchParams<{
    query?: string
  }>()
  const [query, setQuery] = useState(initialQuery ?? '')
  const [kind, setKind] = useState<CatalogSearchKind>('all')
  const [videoSearchEnabled, setVideoSearchEnabled] = useState(false)
  const [searching, setSearching] = useState(!!initialQuery)
  useEffect(() => {
    if (!initialQuery) return
    setQuery(initialQuery)
    setSearching(true)
    setKind('all')
    router.setParams({
      query: undefined,
    })
  }, [
    initialQuery,
  ])
  const term = query.trim()
  const [debounced, setDebounced] = useState(term)
  useEffect(() => {
    const timer = setTimeout(() => setDebounced(term), 300)
    return () => clearTimeout(timer)
  }, [
    term,
  ])
  const supportsVideoSearch = kind === 'all' || kind === 'song'
  const videoToggleActive = supportsVideoSearch && videoSearchEnabled
  const deferredVideoSearch = useDeferredValue(videoToggleActive)

  function submitSearch() {
    setDebounced(term)
    Keyboard.dismiss()
  }

  function closeSearch() {
    Keyboard.dismiss()
    setQuery('')
    setSearching(false)
    setKind('all')
  }

  return (
    <SafeAreaView
      edges={[
        'top',
        'left',
        'right',
      ]}
      className='flex-1 bg-background'
    >
      <View className={`px-[22px] pt-[16px] ${term ? 'pb-0' : 'pb-[4px]'}`}>
        {!searching && (
          <Animated.View
            className='mb-[18px]'
            entering={FadeIn.duration(180)}
            exiting={FadeOut.duration(180)}
          >
            <Text
              className='font-inter-extrabold text-3xl tracking-[-0.8px] text-primary'
              accessibilityRole='header'
            >
              buscar
            </Text>
          </Animated.View>
        )}
        <Animated.View className='flex-row items-center' layout={searchTransition}>
          <Animated.View
            layout={searchTransition}
            className='flex-1 flex-row items-center gap-[10px] pl-[14px] pr-[3px] py-[3px] rounded-full'
            style={GlossyStyles.button}
          >
            <Ionicons name='search-outline' size={23} color={Colors.muted} />
            <TextInput
              accessibilityLabel='Buscar música'
              autoCorrect={false}
              placeholder='Canciones, artistas y álbumes'
              placeholderTextColor={Colors.muted}
              value={query}
              onChangeText={setQuery}
              onFocus={() => setSearching(true)}
              onSubmitEditing={submitSearch}
              returnKeyType='search'
              className='flex-1 min-h-[30px] font-inter-regular text-[15px] text-primary'
            />
            <Pressable
              className={`ml-[10px] w-[44px] h-[44px] rounded-full items-center justify-center ${supportsVideoSearch ? '' : 'opacity-40'}`}
              accessibilityRole='switch'
              accessibilityLabel='Incluir canciones disponibles solo en video'
              accessibilityState={{
                checked: videoToggleActive,
                disabled: !supportsVideoSearch,
              }}
              disabled={!supportsVideoSearch}
              onPress={() => setVideoSearchEnabled((enabled) => !enabled)}
            >
              <Ionicons
                name='logo-youtube'
                size={23}
                color={videoToggleActive ? Colors.primary : Colors.muted}
              />
            </Pressable>
          </Animated.View>
          {searching && (
            <Animated.View
              className='ml-[10px]'
              entering={FadeIn.duration(180)}
              exiting={FadeOut.duration(120)}
            >
              <Pressable
                className='w-[44px] h-[44px] rounded-full items-center justify-center'
                style={GlossyStyles.translucentButton}
                accessibilityRole='button'
                accessibilityLabel='Cerrar búsqueda'
                onPress={closeSearch}
              >
                <Ionicons name='close' size={24} color={Colors.primary} />
              </Pressable>
            </Animated.View>
          )}
        </Animated.View>
        {!!term && (
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            keyboardShouldPersistTaps='handled'
            className='mt-[7px] mx-[-22px]'
            contentContainerStyle={{
              gap: 8,
              paddingHorizontal: 22,
              paddingTop: 5,
              paddingBottom: 8,
            }}
          >
            {filters.map((filter) => (
              <Pressable
                key={filter}
                className='h-[38px] px-[14px] rounded-full justify-center'
                style={kind === filter ? GlossyStyles.darkButton : GlossyStyles.button}
                accessibilityRole='button'
                accessibilityState={{
                  selected: kind === filter,
                }}
                onPress={() => {
                  setKind(filter)
                  submitSearch()
                }}
              >
                <Text
                  className={
                    kind === filter
                      ? 'font-inter-semibold text-[13px] text-onPrimary'
                      : 'font-inter-medium text-[13px] text-primary'
                  }
                >
                  {filter === 'all' ? 'Todo' : catalogLabels[filter]}
                </Text>
              </Pressable>
            ))}
          </ScrollView>
        )}
      </View>
      <SearchResults
        term={term}
        debounced={debounced}
        kind={kind}
        videoSearchEnabled={supportsVideoSearch && deferredVideoSearch}
      />
    </SafeAreaView>
  )
}

const SearchResults = memo(function SearchResults({
  term,
  debounced,
  kind,
  videoSearchEnabled,
}: {
  term: string
  debounced: string
  kind: CatalogSearchKind
  videoSearchEnabled: boolean
}) {
  const clearRecent = useSearchHistory((state) => state.clear)
  const catalogRecent = useSearchHistory((state) => state.catalogRecent)
  const rememberCatalog = useSearchHistory((state) => state.rememberCatalog)
  const waiting = term !== debounced
  const searchTerm = waiting ? '' : debounced
  const includeVideos = !!searchTerm && videoSearchEnabled
  const results = CatalogHooks.useSearchPages(searchTerm, kind)
  const videoResults = CatalogHooks.useMusicVideoPages(includeVideos ? searchTerm : '')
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
  )
  const videosPending = includeVideos && (videoResults.isPending || verifiedVideos.isPending)
  const videosFailed = includeVideos && (videoResults.isError || verifiedVideos.isError)
  const searchFailed = results.isError || videosFailed
  const canLoadMore = results.hasNextPage && !results.isFetchNextPageError
  const canLoadMoreVideos =
    includeVideos && videoResults.hasNextPage && !videoResults.isFetchNextPageError
  const fetchingMore =
    results.isFetchingNextPage || (includeVideos && videoResults.isFetchingNextPage)

  function retrySearch() {
    if (results.isError) void results.refetch()
    if (includeVideos && videoResults.isError) void videoResults.refetch()
    verifiedVideos.retry()
  }

  function loadMore() {
    if (canLoadMore && !results.isFetching)
      void results.fetchNextPage({
        cancelRefetch: false,
      })
    if (canLoadMoreVideos && !videoResults.isFetching)
      void videoResults.fetchNextPage({
        cancelRefetch: false,
      })
  }
  const recentItems = useMemo(
    () => catalogRecent.map(catalogMusicItem),
    [
      catalogRecent,
    ],
  )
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
  const searchKey = term ? `results:${debounced}:${kind}` : 'recent'
  const [ordered, setOrdered] = useState(() => {
    const items = appendSearchResults([], incoming)
    return {
      key: searchKey,
      incoming,
      items,
      rows: items.map(catalogMusicItem),
    }
  })
  if (ordered.key !== searchKey || ordered.incoming !== incoming) {
    const previous = ordered.key === searchKey ? ordered : undefined
    const items = appendSearchResults(previous?.items ?? [], incoming)
    const previousRows = new Map(
      previous?.rows.map((row) => [
        row.catalogItem,
        row,
      ]),
    )
    setOrdered({
      key: searchKey,
      incoming,
      items,
      rows: items.map((item) => previousRows.get(item) ?? catalogMusicItem(item)),
    })
  }
  const items = useMemo(() => {
    if (!term) return recentItems
    if (waiting) return []
    return ordered.rows
  }, [
    term,
    waiting,
    ordered.rows,
    recentItems,
  ])
  const rememberItem = useCallback(
    (item: MusicItem) => {
      Keyboard.dismiss()
      if (item.catalogItem) rememberCatalog(item.catalogItem)
    },
    [
      rememberCatalog,
    ],
  )

  return (
    <MusicList
      key={searchKey}
      items={items}
      recycleItems={!!term}
      topFadeHeight={6}
      emptyContent={
        term && !waiting && !results.isPending && !videosPending && searchFailed ? (
          <CatalogStatus message='No se pudieron cargar los resultados' onRetry={retrySearch} />
        ) : undefined
      }
      emptyMessage={
        term
          ? waiting || results.isPending || videosPending
            ? 'Buscando…'
            : searchFailed
              ? 'No se pudieron cargar los resultados'
              : 'Sin resultados'
          : 'Sin búsquedas recientes'
      }
      onEndReached={term && !waiting && (canLoadMore || canLoadMoreVideos) ? loadMore : undefined}
      onItemSelect={term ? rememberItem : undefined}
      footer={
        !term && recentItems.length > 0 ? (
          <Pressable
            className='self-center rounded-full border border-muted px-[14px] py-[8px] mt-[20px] mb-[4px]'
            accessibilityRole='button'
            onPress={clearRecent}
          >
            <Text className='font-inter-medium text-[12px] text-muted'>
              Eliminar búsquedas recientes
            </Text>
          </Pressable>
        ) : term &&
          !waiting &&
          (results.isFetchNextPageError || (includeVideos && videoResults.isFetchNextPageError)) &&
          items.length > 0 ? (
          <CatalogStatus
            message='No se pudieron cargar más resultados'
            onRetry={() => {
              if (results.isFetchNextPageError)
                void results.fetchNextPage({
                  cancelRefetch: false,
                })
              if (includeVideos && videoResults.isFetchNextPageError)
                void videoResults.fetchNextPage({
                  cancelRefetch: false,
                })
            }}
          />
        ) : term && !waiting && searchFailed && items.length > 0 ? (
          <CatalogStatus message='No se pudieron cargar algunos resultados' onRetry={retrySearch} />
        ) : term && !waiting && fetchingMore ? (
          <CatalogStatus message='Cargando más resultados…' />
        ) : term && !waiting && !videosPending && canLoadMoreVideos ? (
          <Pressable
            className='self-center rounded-full px-[14px] py-[8px] my-[16px]'
            style={GlossyStyles.button}
            accessibilityRole='button'
            onPress={loadMore}
          >
            <Text className='font-inter-medium text-[13px] text-primary'>
              Cargar más resultados
            </Text>
          </Pressable>
        ) : undefined
      }
    />
  )
})
