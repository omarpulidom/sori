import { Ionicons } from '@expo/vector-icons'
import { useEffect, useMemo, useState } from 'react'
import { Keyboard, Pressable, TextInput, View } from 'react-native'
import Animated, { FadeIn, FadeOut, LinearTransition } from 'react-native-reanimated'
import { CatalogHooks } from '@/api/Catalog/Catalog.Hooks'
import type { CatalogItem } from '@/api/Catalog/Catalog.Schemas'
import { catalogTrack } from '@/assets/mock/playerTracks'
import { Colors } from '@/components/colors'
import { MusicList } from '@/components/Elements/TabDock/MusicList'
import { GlossyStyles } from '@/components/glossyStyles'
import { useSearchHistory } from '@/store/searchHistory'

const searchTransition = LinearTransition.duration(180)

export function CatalogBrowser({
  onChooseSong,
  addedIds,
}: {
  onChooseSong: (item: CatalogItem) => void
  addedIds: ReadonlySet<string>
}) {
  const [query, setQuery] = useState('')
  const [searching, setSearching] = useState(false)
  const [debounced, setDebounced] = useState('')
  const recent = useSearchHistory((state) => state.catalogRecent)
  const term = query.trim()
  const waiting = term !== debounced
  const results = CatalogHooks.useSearchPages(waiting ? '' : debounced, 'song')
  useEffect(() => {
    const timer = setTimeout(() => setDebounced(term), 300)
    return () => clearTimeout(timer)
  }, [
    term,
  ])
  const items = useMemo(() => {
    if (!term) return recent.filter((item) => item.kind === 'song').map(catalogTrack)
    if (waiting) return []
    const unique = new Map<string, CatalogItem>()
    for (const page of results.data?.pages ?? []) {
      for (const item of page.items) unique.set(item.id, item)
    }
    return Array.from(unique.values()).map(catalogTrack)
  }, [
    term,
    waiting,
    recent,
    results.data,
  ])
  return (
    <View className='flex-1'>
      <View className='px-[22px] pt-[16px] pb-[8px]'>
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
              placeholder='Buscar canciones'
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
                onPress={() => {
                  Keyboard.dismiss()
                  setQuery('')
                  setSearching(false)
                }}
              >
                <Ionicons name='close' size={24} color={Colors.primary} />
              </Pressable>
            </Animated.View>
          )}
        </Animated.View>
      </View>
      <MusicList
        items={items}
        onChooseCatalogSong={onChooseSong}
        addedCatalogIds={addedIds}
        emptyMessage={
          term
            ? waiting || results.isPending
              ? 'Buscando…'
              : results.isError
                ? 'No se pudieron cargar los resultados'
                : 'Sin resultados'
            : 'Busca una canción para agregarla'
        }
        onEndReached={
          term && !waiting && results.hasNextPage
            ? () => {
                if (!results.isFetching) void results.fetchNextPage()
              }
            : undefined
        }
      />
    </View>
  )
}
