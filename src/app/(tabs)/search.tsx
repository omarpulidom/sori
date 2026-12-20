import { Ionicons } from '@expo/vector-icons'
import { router, useLocalSearchParams } from 'expo-router'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { Keyboard, Pressable, ScrollView, Text, TextInput, View } from 'react-native'
import Animated, { FadeIn, FadeOut, LinearTransition } from 'react-native-reanimated'
import { SafeAreaView } from 'react-native-safe-area-context'
import { CatalogHooks } from '@/api/Catalog/Catalog.Hooks'
import type { CatalogItem, CatalogSearchKind } from '@/api/Catalog/Catalog.Schemas'
import { catalogAlbums } from '@/assets/mock/homeMusic'
import { catalogMusicItem, catalogTracks } from '@/assets/mock/playerTracks'
import { Colors } from '@/components/colors'
import { catalogLabels } from '@/components/Elements/Catalog/CatalogRow'
import { type MusicItem, MusicList } from '@/components/Elements/TabDock/MusicList'
import { GlossyStyles } from '@/components/glossyStyles'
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
  const recent = useSearchHistory((state) => state.recent)
  const remember = useSearchHistory((state) => state.remember)
  const clearRecent = useSearchHistory((state) => state.clear)
  const catalogRecent = useSearchHistory((state) => state.catalogRecent)
  const rememberCatalog = useSearchHistory((state) => state.rememberCatalog)
  const term = query.trim()
  const [debounced, setDebounced] = useState(term)
  useEffect(() => {
    const timer = setTimeout(() => setDebounced(term), 300)
    return () => clearTimeout(timer)
  }, [
    term,
  ])
  const waiting = term !== debounced
  const results = CatalogHooks.useSearchPages(waiting ? '' : debounced, kind)
  const recentItems = useMemo(
    () =>
      catalogRecent.map(catalogMusicItem).concat(
        recent.flatMap<MusicItem>((entry) => {
          const item =
            entry.kind === 'album'
              ? catalogAlbums.find((album) => album.id === entry.id)
              : catalogTracks.find((track) => track.id === entry.id)
          return item
            ? [
                item,
              ]
            : []
        }),
      ),
    [
      catalogRecent,
      recent,
    ],
  )
  const items = useMemo(() => {
    if (!term) return recentItems
    if (waiting) return []
    const unique = new Map<string, CatalogItem>()
    for (const page of results.data?.pages ?? []) {
      for (const item of page.items) unique.set(`${item.kind}:${item.id}`, item)
    }
    return Array.from(unique.values()).map(catalogMusicItem)
  }, [
    term,
    waiting,
    results.data,
    recentItems,
  ])
  const rememberItem = useCallback(
    (item: MusicItem) => {
      if (item.catalogItem) {
        rememberCatalog(item.catalogItem)
        return
      }
      remember({
        kind: 'albumId' in item ? 'track' : 'album',
        id: item.id,
      })
    },
    [
      remember,
      rememberCatalog,
    ],
  )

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
            className='flex-1 flex-row items-center gap-[10px] px-[14px] py-[10px] rounded-full'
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
              returnKeyType='search'
              className='flex-1 min-h-[30px] font-inter-regular text-[15px] text-primary'
            />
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
                onPress={() => setKind(filter)}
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
      <MusicList
        items={items}
        topFadeHeight={6}
        emptyMessage={
          term
            ? waiting || results.isPending
              ? 'Buscando…'
              : results.isError
                ? 'No se pudieron cargar los resultados'
                : 'Sin resultados'
            : 'Sin búsquedas recientes'
        }
        onEndReached={
          term && !waiting && results.hasNextPage
            ? () => {
                if (!results.isFetching) void results.fetchNextPage()
              }
            : undefined
        }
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
          ) : undefined
        }
      />
    </SafeAreaView>
  )
}
