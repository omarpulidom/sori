import { Text, View } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import { recentVinyls } from '@/assets/mock/recentVinyls'
import { AlbumRow } from '@/components/Elements/TabDock/AlbumRow'
import { TabScrollView } from '@/components/Elements/TabDock/DockContext'

export default function LibraryScreen() {
  return (
    <SafeAreaView
      edges={[
        'top',
        'left',
        'right',
      ]}
      className='flex-1 bg-background'
    >
      <TabScrollView contentContainerClassName='px-[22px] pt-[16px] gap-[20px]'>
        <Text
          className='font-inter-semibold text-[28px] tracking-[-1px] text-primary'
          accessibilityRole='header'
        >
          Biblioteca
        </Text>
        <Text className='font-inter-medium text-[14px] text-muted'>Álbumes guardados</Text>
        <View>
          {recentVinyls.map((album) => (
            <AlbumRow key={album.id} album={album} />
          ))}
        </View>
      </TabScrollView>
    </SafeAreaView>
  )
}
