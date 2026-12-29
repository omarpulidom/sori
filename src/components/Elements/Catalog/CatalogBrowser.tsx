import { Ionicons } from '@expo/vector-icons'
import { type ReactElement, useEffect, useMemo, useState } from 'react'
import { Keyboard, Pressable, TextInput, View } from 'react-native'
import Animated, { FadeIn, FadeOut, LinearTransition } from 'react-native-reanimated'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { CatalogHooks, mergeCatalogItems } from '@/api/Catalog/Catalog.Hooks'
import type { CatalogItem } from '@/api/Catalog/Catalog.Schemas'
import { Colors } from '@/components/colors'
import {
  MUSIC_LIST_HEADER_FADE_HEIGHT,
  ScrollEdgeBackdrop,
} from '@/components/Elements/ScrollEdgeBackdrop'
import { MusicList } from '@/components/Elements/TabDock/MusicList'
import { GlossyStyles } from '@/components/glossyStyles'
import { useTranslation } from '@/lib/i18n'
import { catalogTrack } from '@/lib/musicData'
import { useSearchHistory } from '@/store/searchHistory'
import { CatalogStatus } from './CatalogStatus'

const searchTransition = LinearTransition.duration(180)

export function CatalogBrowser({
  header,
  onChooseSong,
  addedIds,
}: {
  header: ReactElement
  onChooseSong: (item: CatalogItem) => void
  addedIds: ReadonlySet<string>
}) {
  const t = useTranslation()
  const { top } = useSafeAreaInsets()
  const [headerContentHeight, setHeaderContentHeight] = useState(128)
  const headerHeight = top + headerContentHeight

  const [query, setQuery] = useState('')
  const [searching, setSearching] = useState(false)
  const [debounced, setDebounced] = useState('')
  const recent = useSearchHistory((state) => state.catalogRecent)
  const term = query.trim()
  const waiting = term !== debounced
  const results = CatalogHooks.useSearchPages(waiting ? '' : debounced, 'song')
  function submitSearch() {
    setDebounced(term)
    Keyboard.dismiss()
  }
  useEffect(() => {
    const timer = setTimeout(() => setDebounced(term), 300)
    return () => clearTimeout(timer)
  }, [
    term,
  ])
  const items = useMemo(() => {
    if (!term) return recent.filter((item) => item.kind === 'song').map(catalogTrack)
    if (waiting) return []
    return mergeCatalogItems(results.data?.pages.flatMap((page) => page.items) ?? []).map(
      catalogTrack,
    )
  }, [
    term,
    waiting,
    recent,
    results.data,
  ])
  return (
    <View className='flex-1'>
      <MusicList
        key={term ? `results:${debounced}` : 'recent'}
        header={
          <View
            style={{
              height: headerHeight,
            }}
          />
        }
        items={items}
        recycleItems={!!term}
        emptyContent={
          term && !waiting && results.isError ? (
            <CatalogStatus
              message={'No se pudieron cargar los resultados'}
              onRetry={() => void results.refetch()}
            />
          ) : undefined
        }
        footer={
          term && !waiting && results.isFetchNextPageError ? (
            <CatalogStatus
              message='No se pudieron cargar más resultados'
              onRetry={() =>
                void results.fetchNextPage({
                  cancelRefetch: false,
                })
              }
            />
          ) : term && !waiting && results.isRefetchError && items.length > 0 ? (
            <CatalogStatus
              message='No se pudo actualizar la búsqueda'
              onRetry={() => void results.refetch()}
            />
          ) : term && !waiting && results.isFetchingNextPage ? (
            <CatalogStatus message='Cargando más resultados…' />
          ) : undefined
        }
        onChooseCatalogSong={onChooseSong}
        addedCatalogIds={addedIds}
        emptyMessage={
          term
            ? waiting || results.isPending
              ? t('Buscando…')
              : results.isError
                ? t('No se pudieron cargar los resultados')
                : t('Sin resultados')
            : t('Busca una canción para agregarla')
        }
        onEndReached={
          term && !waiting && results.hasNextPage && !results.isFetchNextPageError
            ? () => {
                if (!results.isFetching)
                  void results.fetchNextPage({
                    cancelRefetch: false,
                  })
              }
            : undefined
        }
      />
      <ScrollEdgeBackdrop edge='top' height={headerHeight + MUSIC_LIST_HEADER_FADE_HEIGHT} />
      <View
        className='absolute inset-x-0 z-30'
        style={{
          top,
        }}
        pointerEvents='box-none'
        onLayout={(event) => setHeaderContentHeight(event.nativeEvent.layout.height)}
      >
        {header}
        <View className='px-[22px] pt-[16px] pb-[8px]'>
          <Animated.View className='flex-row items-center' layout={searchTransition}>
            <Animated.View
              layout={searchTransition}
              className='flex-1 flex-row items-center gap-[10px] px-[14px] py-[10px] rounded-full'
              style={GlossyStyles.button}
            >
              <Ionicons name='search-outline' size={23} color={Colors.muted} />
              <TextInput
                accessibilityLabel={t('Buscar música')}
                autoCorrect={false}
                placeholder={t('Buscar canciones')}
                placeholderTextColor={Colors.muted}
                value={query}
                onChangeText={setQuery}
                onFocus={() => setSearching(true)}
                onSubmitEditing={submitSearch}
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
                  accessibilityLabel={t('Cerrar búsqueda')}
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
      </View>
    </View>
  )
}
