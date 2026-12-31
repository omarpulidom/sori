import { Ionicons } from '@expo/vector-icons'
import { useQueryClient } from '@tanstack/react-query'
import { router, useIsFocused, useLocalSearchParams, useNavigation } from 'expo-router'
import {
  type ComponentRef,
  memo,
  type ReactElement,
  useCallback,
  useDeferredValue,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import { Keyboard, Pressable, ScrollView, Text, TextInput, View } from 'react-native'
import Animated, {
  Easing,
  ReduceMotion,
  useAnimatedStyle,
  useDerivedValue,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated'
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context'
import { CatalogHooks, searchPagesKey } from '@/api/Catalog/Catalog.Hooks'
import type { CatalogSearchKind } from '@/api/Catalog/Catalog.Schemas'
import { appendSearchResults } from '@/api/Catalog/Catalog.VideoFallback'
import { Colors } from '@/components/colors'
import { catalogLabels } from '@/components/Elements/Catalog/CatalogRow'
import { CatalogStatus } from '@/components/Elements/Catalog/CatalogStatus'
import { VideoSearchToggle } from '@/components/Elements/Catalog/VideoSearchToggle'
import { ScrollEdgeBackdrop } from '@/components/Elements/ScrollEdgeBackdrop'
import { type MusicItem, MusicList } from '@/components/Elements/TabDock/MusicList'
import { FilterStyles, GlossyStyles, useAppAccent } from '@/components/glossyStyles'
import { diagnostic } from '@/lib/diagnostics'
import { useTranslation } from '@/lib/i18n'
import { catalogMusicItem } from '@/lib/musicData'
import { useSearchHistory } from '@/store/searchHistory'

const filters: CatalogSearchKind[] = [
  'all',
  'song',
  'album',
  'artist',
  'playlist',
]
const HEADER_TOP_PADDING = 16
const BACKDROP_EXTENSION_WITHOUT_FILTERS = 32

export default function SearchScreen() {
  const t = useTranslation()
  const accent = useAppAccent()

  const { query: initialQuery } = useLocalSearchParams<{
    query?: string
  }>()
  const [query, setQuery] = useState(initialQuery ?? '')
  const [kind, setKind] = useState<CatalogSearchKind>('all')
  const [videoSearchEnabled, setVideoSearchEnabled] = useState(false)
  const [searching, setSearching] = useState(!!initialQuery)
  const searchActive = useRef(!!initialQuery)
  const inputRef = useRef<ComponentRef<typeof TextInput>>(null)
  const { top } = useSafeAreaInsets()
  const focusProgress = useSharedValue(initialQuery ? 1 : 0)
  const measuredTitleHeight = useSharedValue(54)
  const measuredBarHeight = useSharedValue(initialQuery ? 108 : 54)

  useEffect(() => {
    focusProgress.value = withTiming(searching ? 1 : 0, {
      duration: 220,
      easing: Easing.inOut(Easing.cubic),
      reduceMotion: ReduceMotion.System,
    })
  }, [
    focusProgress,
    searching,
  ])

  const titleHeight = useDerivedValue(() => measuredTitleHeight.value * (1 - focusProgress.value))
  const headerHeight = useDerivedValue(
    () => top + HEADER_TOP_PADDING + titleHeight.value + measuredBarHeight.value,
  )
  const titleStyle = useAnimatedStyle(() => ({
    height: titleHeight.value,
    opacity: 1 - focusProgress.value,
  }))
  const spacerStyle = useAnimatedStyle(() => ({
    height: headerHeight.value,
  }))
  const inputRowStyle = useAnimatedStyle(() => ({
    paddingRight: 54 * focusProgress.value,
  }))
  const closeStyle = useAnimatedStyle(() => ({
    opacity: focusProgress.value,
    transform: [
      {
        translateX: 8 * (1 - focusProgress.value),
      },
    ],
  }))
  useEffect(() => {
    if (!initialQuery) return
    searchActive.current = true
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
  const showFilters = term.length > 0
  const [debounced, setDebounced] = useState(term)
  useEffect(() => {
    const timer = setTimeout(() => {
      if (searchActive.current) setDebounced(term)
    }, 300)
    return () => clearTimeout(timer)
  }, [
    term,
  ])
  const supportsVideoSearch = kind === 'all' || kind === 'song'
  const videoToggleActive = supportsVideoSearch && videoSearchEnabled
  const deferredVideoSearch = useDeferredValue(videoToggleActive)

  function submitSearch(filter = kind) {
    if (!searchActive.current) return
    if (term)
      diagnostic('search', 'submitted', {
        searchText: term,
        kind: filter,
        includeVideos: videoSearchEnabled && (filter === 'all' || filter === 'song'),
      })
    setDebounced(term)
    Keyboard.dismiss()
  }

  function closeSearch() {
    // Ignore input events already queued while the keyboard finishes editing.
    searchActive.current = false
    setQuery('')
    setDebounced('')
    setSearching(false)
    setKind('all')
    inputRef.current?.blur()
  }

  return (
    <SafeAreaView
      edges={[
        'left',
        'right',
      ]}
      className='flex-1 bg-background'
    >
      <View className='flex-1 relative'>
        <SearchResults
          term={term}
          debounced={debounced}
          kind={kind}
          videoSearchEnabled={videoToggleActive && deferredVideoSearch}
          header={<Animated.View style={spacerStyle} />}
        />
        <View
          className='absolute inset-x-0 top-0 z-30 px-[22px]'
          style={{
            paddingTop: top + HEADER_TOP_PADDING,
          }}
          pointerEvents='box-none'
        >
          <View
            className='absolute inset-x-0 top-0'
            style={{
              bottom: showFilters ? 0 : -BACKDROP_EXTENSION_WITHOUT_FILTERS,
            }}
            pointerEvents='none'
          >
            <ScrollEdgeBackdrop edge='top' height='100%' trackScroll={false} />
          </View>
          <Animated.View
            className='overflow-hidden'
            style={titleStyle}
            pointerEvents='none'
            accessibilityElementsHidden={searching}
            importantForAccessibility={searching ? 'no-hide-descendants' : 'auto'}
          >
            <View
              className='absolute inset-x-0 top-0 pb-[18px]'
              onLayout={(event) => {
                measuredTitleHeight.value = event.nativeEvent.layout.height
              }}
            >
              <Text
                className='font-inter-extrabold text-3xl tracking-[-0.8px] text-primary'
                accessibilityRole='header'
              >
                {t('buscar')}
              </Text>
            </View>
          </Animated.View>
          <View
            className={term ? undefined : 'pb-[4px]'}
            pointerEvents='box-none'
            onLayout={(event) => {
              measuredBarHeight.value = event.nativeEvent.layout.height
            }}
          >
            <Animated.View className='flex-row items-center' style={inputRowStyle}>
              <View
                className='flex-1 flex-row items-center gap-[10px] pl-[14px] pr-[3px] py-[3px] rounded-full'
                style={GlossyStyles.button}
              >
                <Ionicons name='search-outline' size={23} color={Colors.muted} />
                <TextInput
                  ref={inputRef}
                  accessibilityLabel={t('Buscar música')}
                  autoCorrect={false}
                  placeholder={t('Canciones, artistas y álbumes')}
                  placeholderTextColor={Colors.muted}
                  value={query}
                  onChangeText={(text) => {
                    if (searchActive.current) setQuery(text)
                  }}
                  onFocus={() => {
                    searchActive.current = true
                    setSearching(true)
                  }}
                  onSubmitEditing={() => submitSearch()}
                  returnKeyType='search'
                  submitBehavior='submit'
                  className='flex-1 min-h-[30px] font-inter-regular text-[15px] text-primary'
                />
                <VideoSearchToggle
                  enabled={videoToggleActive}
                  disabled={!supportsVideoSearch}
                  onPress={() => setVideoSearchEnabled((enabled) => !enabled)}
                />
              </View>
              <Animated.View
                className='absolute right-0'
                style={closeStyle}
                pointerEvents={searching ? 'auto' : 'none'}
                accessibilityElementsHidden={!searching}
                importantForAccessibility={searching ? 'auto' : 'no-hide-descendants'}
              >
                <Pressable
                  className='w-[44px] h-[44px] rounded-full items-center justify-center'
                  style={GlossyStyles.translucentButton}
                  accessibilityRole='button'
                  accessibilityLabel={t('Cerrar búsqueda')}
                  onPress={closeSearch}
                >
                  <Ionicons name='close' size={24} color={Colors.primary} />
                </Pressable>
              </Animated.View>
            </Animated.View>
            {videoToggleActive && (
              <Text
                accessibilityLiveRegion='polite'
                className='mt-2 text-muted font-inter-regular text-[12px]'
              >
                {t('Incluir canciones disponibles solo en video')}
              </Text>
            )}
            {showFilters && (
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                keyboardShouldPersistTaps='handled'
                className='grow-0 mt-[7px] mx-[-22px]'
                contentContainerClassName='px-[22px] gap-[8px] pt-[2px] pb-[10px]'
              >
                {filters.map((filter) => (
                  <Pressable
                    key={filter}
                    className='rounded-full px-[15px] py-[9px] items-center justify-center'
                    style={kind === filter ? accent.styles.selectedFilter : FilterStyles.button}
                    accessibilityRole='button'
                    accessibilityState={{
                      selected: kind === filter,
                    }}
                    onPress={() => {
                      setKind(filter)
                      submitSearch(filter)
                    }}
                  >
                    <Text
                      className={
                        kind === filter
                          ? 'font-inter-semibold text-[14px] text-white'
                          : 'font-inter-medium text-[14px] text-primary'
                      }
                    >
                      {filter === 'all' ? t('Todo') : t(catalogLabels[filter])}
                    </Text>
                  </Pressable>
                ))}
              </ScrollView>
            )}
          </View>
        </View>
      </View>
    </SafeAreaView>
  )
}

const SearchResults = memo(function SearchResults({
  term,
  debounced,
  kind,
  videoSearchEnabled,
  header,
}: {
  term: string
  debounced: string
  kind: CatalogSearchKind
  videoSearchEnabled: boolean
  header: ReactElement
}) {
  const t = useTranslation()

  const clearRecent = useSearchHistory((state) => state.clear)
  const catalogRecent = useSearchHistory((state) => state.catalogRecent)
  const rememberCatalog = useSearchHistory((state) => state.rememberCatalog)
  const removeRecent = useSearchHistory((state) => state.removeCatalog)
  const waiting = term !== debounced
  const focused = useIsFocused()
  const navigation = useNavigation()
  const queryClient = useQueryClient()
  // Show existing pages while the input settles, without starting fresh queries.
  const cached =
    waiting && !!term && queryClient.getQueryData(searchPagesKey(term, kind)) !== undefined
  const searchTerm = !waiting || cached ? term : ''
  const {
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
  } = CatalogHooks.useSearchWithVideos(searchTerm, kind, videoSearchEnabled, focused && !waiting)
  const recentItems = useMemo(
    () => catalogRecent.map(catalogMusicItem),
    [
      catalogRecent,
    ],
  )
  const searchKey = term ? `results:${searchTerm || debounced}:${kind}` : 'recent'
  const canShowResults = !waiting || !!results.data
  const [ordered, setOrdered] = useState(() => {
    const items = appendSearchResults([], incoming)
    return {
      videoSearchEnabled,
      key: searchKey,
      incoming,
      items,
      rows: items.map(catalogMusicItem),
    }
  })
  const retaining =
    !!term &&
    !waiting &&
    ordered.key === searchKey &&
    ordered.videoSearchEnabled === videoSearchEnabled &&
    ordered.rows.length > 0 &&
    !results.data
  if (
    focused &&
    canShowResults &&
    !retaining &&
    (ordered.key !== searchKey ||
      ordered.incoming !== incoming ||
      ordered.videoSearchEnabled !== videoSearchEnabled)
  ) {
    const previous = ordered.key === searchKey ? ordered : undefined
    const items = appendSearchResults(previous?.items ?? [], incoming)
    const previousRows = new Map(
      previous?.rows.map((row) => [
        row.catalogItem,
        row,
      ]),
    )
    setOrdered({
      videoSearchEnabled,
      key: searchKey,
      incoming,
      items,
      rows: items.map((item) => previousRows.get(item) ?? catalogMusicItem(item)),
    })
  }
  const items = useMemo(() => {
    if (!term) return recentItems
    if (!canShowResults || ordered.key !== searchKey) return []
    return ordered.rows
  }, [
    term,
    canShowResults,
    ordered.key,
    searchKey,
    ordered.rows,
    recentItems,
  ])
  const rememberItem = useCallback(
    (item: MusicItem) => {
      Keyboard.dismiss()
      if (item.catalogItem) {
        diagnostic('search', 'result_selected', {
          searchText: term,
          kind,
          mediaTitle: item.catalogItem.title,
          providerId: item.catalogItem.id,
          itemType: item.catalogItem.kind,
        })
        rememberCatalog(item.catalogItem)
      }
    },
    [
      term,
      kind,
      rememberCatalog,
    ],
  )
  const searchReleases = useMemo(
    () => ordered.items.filter((item) => item.kind === 'album'),
    [
      ordered.items,
    ],
  )

  return (
    <MusicList
      key={searchKey}
      items={items}
      searchReleases={term ? searchReleases : undefined}
      recycleItems={!!term}
      keyboardDismissMode='on-drag'
      header={header}
      emptyContent={
        term && !waiting && !results.isPending && !videosPending && searchFailed ? (
          <CatalogStatus message={'No se pudieron cargar los resultados'} onRetry={retrySearch} />
        ) : undefined
      }
      emptyMessage={
        term
          ? waiting || results.isPending || videosPending
            ? t('Buscando…')
            : searchFailed
              ? t('No se pudieron cargar los resultados')
              : t('Sin resultados')
          : t('Sin búsquedas recientes')
      }
      onEndReached={
        focused && term && !waiting && (canLoadMore || canLoadMoreVideos)
          ? () => {
              if (navigation.isFocused()) loadMore()
            }
          : undefined
      }
      onItemSelect={term ? rememberItem : undefined}
      onRemoveRecentSearch={term ? undefined : removeRecent}
      footer={
        !term && recentItems.length > 0 ? (
          <Pressable
            className='self-center rounded-full border border-muted px-[14px] py-[8px] mt-[20px] mb-[4px]'
            accessibilityRole='button'
            onPress={clearRecent}
          >
            <Text className='font-inter-medium text-[12px] text-muted'>
              {t('Eliminar búsquedas recientes')}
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
        ) : term && !waiting && items.length > 0 && (videosPending || retaining) ? (
          <CatalogStatus
            message={
              retaining
                ? 'Actualizando resultados…'
                : 'Buscando canciones disponibles solo en video…'
            }
          />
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
              {t('Cargar más resultados')}
            </Text>
          </Pressable>
        ) : undefined
      }
    />
  )
})
