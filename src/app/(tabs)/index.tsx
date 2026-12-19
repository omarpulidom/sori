import { Text, View } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import { recentVinyls } from '@/assets/mock/recentVinyls'
import {
  HomeAlbumPreload,
  useHomeAlbumVisibility,
} from '@/components/Elements/HomeAlbumPreload/HomeAlbumPreload'
import { LastRelease } from '@/components/Elements/LastRelease/LastRelease'
import { RecentlyPlayed } from '@/components/Elements/RecentlyPlayed/RecentlyPlayed'
import { RecentPlaylists } from '@/components/Elements/RecentPlaylists/RecentPlaylists'
import { RecentVinyls } from '@/components/Elements/RecentVinyls/RecentVinyls'
import { TabScrollView } from '@/components/Elements/TabDock/DockContext'

export default function HomeScreen() {
  return (
    <SafeAreaView
      edges={[
        'top',
        'left',
        'right',
      ]}
      className='flex-1 bg-background'
    >
      <HomeAlbumPreload>
        <HomeContent />
      </HomeAlbumPreload>
    </SafeAreaView>
  )
}

function HomeContent() {
  const { refresh } = useHomeAlbumVisibility()
  return (
    <TabScrollView onScrollActivity={refresh}>
      <View className='px-[22px] pt-[14px] pb-[30px]'>
        <Text className='font-inter-semibold text-[24px] tracking-[-1.3px] text-primary'>Sori</Text>
      </View>
      <RecentVinyls albums={recentVinyls} />
      <RecentlyPlayed />
      <LastRelease />
      <RecentPlaylists />
    </TabScrollView>
  )
}
