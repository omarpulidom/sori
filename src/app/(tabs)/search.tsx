import { Ionicons } from '@expo/vector-icons'
import { useState } from 'react'
import { Text, TextInput, View } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import { recentVinyls } from '@/assets/mock/recentVinyls'
import { Colors } from '@/components/colors'
import { AlbumRow } from '@/components/Elements/TabDock/AlbumRow'
import { TabScrollView } from '@/components/Elements/TabDock/DockContext'

export default function SearchScreen() {
  const [query, setQuery] = useState('')
  const term = query.trim().toLocaleLowerCase()
  const results = recentVinyls.filter((album) =>
    `${album.title} ${album.artist}`.toLocaleLowerCase().includes(term),
  )

  return (
    <SafeAreaView
      edges={[
        'top',
        'left',
        'right',
      ]}
      className='flex-1 bg-background'
    >
      <TabScrollView contentContainerClassName='px-[22px] pt-[16px] gap-[18px]'>
        <Text
          className='font-inter-extrabold text-3xl tracking-[-0.8px] text-primary flex-1'
          accessibilityRole='header'
        >
          buscar
        </Text>
        <View className='flex-row items-center gap-[10px] px-[14px] py-[10px] bg-surface rounded-[12px] border border-border'>
          <Ionicons name='search-outline' size={23} color={Colors.muted} />
          <TextInput
            accessibilityLabel='Buscar música'
            autoCorrect={false}
            placeholder='Artistas y álbumes'
            placeholderTextColor={Colors.muted}
            value={query}
            onChangeText={setQuery}
            className='flex-1 min-h-[30px] font-inter-regular text-[15px] text-primary'
          />
        </View>
        <View>
          {results.map((album) => (
            <AlbumRow key={album.id} album={album} />
          ))}
          {results.length === 0 && (
            <Text className='font-inter-regular text-muted text-center p-[20px]'>
              Sin resultados
            </Text>
          )}
        </View>
      </TabScrollView>
    </SafeAreaView>
  )
}
