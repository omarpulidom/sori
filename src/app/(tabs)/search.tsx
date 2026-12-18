import { Ionicons } from '@expo/vector-icons'
import { useState } from 'react'
import { Keyboard, Pressable, Text, TextInput, View } from 'react-native'
import Animated, {
  useAnimatedStyle,
  useDerivedValue,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated'
import { SafeAreaView } from 'react-native-safe-area-context'
import { catalogAlbums } from '@/assets/mock/homeMusic'
import { catalogTracks } from '@/assets/mock/playerTracks'
import { recentVinyls } from '@/assets/mock/recentVinyls'
import { Colors } from '@/components/colors'
import { MusicList } from '@/components/Elements/TabDock/MusicList'
import { GlossyStyles } from '@/components/glossyStyles'

export default function SearchScreen() {
  const [query, setQuery] = useState('')
  const [searching, setSearching] = useState(false)
  const titleHeight = useSharedValue(36)
  const progress = useDerivedValue(() =>
    withTiming(searching ? 1 : 0, {
      duration: 180,
    }),
  )
  const titleStyle = useAnimatedStyle(() => ({
    height: titleHeight.value * (1 - progress.value),
    marginBottom: 18 * (1 - progress.value),
    opacity: 1 - progress.value,
  }))
  const closeStyle = useAnimatedStyle(() => ({
    width: 44 * progress.value,
    marginLeft: 10 * progress.value,
    opacity: progress.value,
  }))
  const term = query.trim().toLocaleLowerCase()
  const items = term
    ? [
        ...catalogAlbums,
        ...catalogTracks,
      ].filter((item) => `${item.title} ${item.artist}`.toLocaleLowerCase().includes(term))
    : recentVinyls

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
      <View className='px-[22px] pt-[16px] pb-[18px]'>
        <Animated.View
          className='overflow-hidden'
          style={titleStyle}
          accessibilityElementsHidden={searching}
          importantForAccessibility={searching ? 'no-hide-descendants' : 'auto'}
        >
          <Text
            className='absolute inset-x-0 top-0 font-inter-extrabold text-3xl tracking-[-0.8px] text-primary'
            accessibilityRole='header'
            onLayout={(event) => {
              titleHeight.value = event.nativeEvent.layout.height
            }}
          >
            buscar
          </Text>
        </Animated.View>
        <View className='flex-row items-center'>
          <View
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
          </View>
          <Animated.View
            style={closeStyle}
            pointerEvents={searching ? 'auto' : 'none'}
            accessibilityElementsHidden={!searching}
            importantForAccessibility={searching ? 'auto' : 'no-hide-descendants'}
          >
            <Pressable
              className='w-[44px] h-[44px] rounded-full items-center justify-center'
              style={GlossyStyles.button}
              accessibilityRole='button'
              accessibilityLabel='Cerrar búsqueda'
              onPress={closeSearch}
            >
              <Ionicons name='close' size={24} color={Colors.primary} />
            </Pressable>
          </Animated.View>
        </View>
      </View>
      <MusicList items={items} />
    </SafeAreaView>
  )
}
