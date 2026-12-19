import { Ionicons } from '@expo/vector-icons'
import { router, useLocalSearchParams } from 'expo-router'
import { useCallback, useDeferredValue, useEffect, useMemo, useState } from 'react'
import { Keyboard, Pressable, Text, TextInput, View } from 'react-native'
import Animated, { FadeIn, FadeOut, LinearTransition } from 'react-native-reanimated'
import { SafeAreaView } from 'react-native-safe-area-context'
import { catalogAlbums } from '@/assets/mock/homeMusic'
import { catalogTracks } from '@/assets/mock/playerTracks'
import { Colors } from '@/components/colors'
import { type MusicItem, MusicList } from '@/components/Elements/TabDock/MusicList'
import { GlossyStyles } from '@/components/glossyStyles'
import { useSearchHistory } from '@/store/searchHistory'

const searchableItems = [
  ...catalogAlbums,
  ...catalogTracks,
].map((item) => ({
  item,
  text: `${item.title} ${item.artist}`.toLocaleLowerCase(),
}))
const searchTransition = LinearTransition.duration(180)

export default function SearchScreen() {
  const { query: initialQuery } = useLocalSearchParams<{
    query?: string
  }>()
  const [query, setQuery] = useState(initialQuery ?? '')
  const [searching, setSearching] = useState(!!initialQuery)
  useEffect(() => {
    if (!initialQuery) return
    setQuery(initialQuery)
    setSearching(true)
    router.setParams({
      query: undefined,
    })
  }, [
    initialQuery,
  ])
  const recent = useSearchHistory((state) => state.recent)
  const remember = useSearchHistory((state) => state.remember)
  const clearRecent = useSearchHistory((state) => state.clear)
  const queryTerm = query.trim().toLocaleLowerCase()
  const deferredTerm = useDeferredValue(queryTerm)
  const term = queryTerm ? deferredTerm : ''
  const recentItems = useMemo(
    () =>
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
    [
      recent,
    ],
  )
  const items = useMemo(
    () =>
      term
        ? searchableItems.filter(({ text }) => text.includes(term)).map(({ item }) => item)
        : recentItems,
    [
      term,
      recentItems,
    ],
  )
  const rememberItem = useCallback(
    (item: MusicItem) => {
      remember({
        kind: 'albumId' in item ? 'track' : 'album',
        id: item.id,
      })
    },
    [
      remember,
    ],
  )

  function closeSearch() {
    Keyboard.dismiss()
    setQuery('')
    setSearching(false)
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
      <View className='px-[22px] pt-[16px] pb-[8px]'>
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
      </View>
      <MusicList
        items={items}
        emptyMessage={term ? 'Sin resultados' : 'Sin búsquedas recientes'}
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
