import { Ionicons } from '@expo/vector-icons'
import { type Href, router } from 'expo-router'
import { useMemo } from 'react'
import { Pressable, Text, View } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import { Colors } from '@/components/colors'
import {
  HomeAlbumPreload,
  useHomeAlbumVisibility,
} from '@/components/Elements/HomeAlbumPreload/HomeAlbumPreload'
import { LastRelease } from '@/components/Elements/LastRelease/LastRelease'
import { RecentlyPlayed } from '@/components/Elements/RecentlyPlayed/RecentlyPlayed'
import { RecentPlaylists } from '@/components/Elements/RecentPlaylists/RecentPlaylists'
import { RecentVinyls } from '@/components/Elements/RecentVinyls/RecentVinyls'
import { TabScrollView } from '@/components/Elements/TabDock/DockContext'
import { GlossyStyles } from '@/components/glossyStyles'
import { recentLibraryAlbums } from '@/lib/musicData'
import { useTrackDownloads } from '@/store/trackDownloads'
import { useLibraryAlbums } from '@/store/trackLibrary'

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
  const downloadedIds = useTrackDownloads((state) => state.trackIds)
  const libraryAlbums = useLibraryAlbums(downloadedIds)
  const albums = useMemo(
    () => recentLibraryAlbums(libraryAlbums),
    [
      libraryAlbums,
    ],
  )
  const { refresh } = useHomeAlbumVisibility()
  return (
    <TabScrollView onScrollActivity={refresh}>
      <View className='flex-row items-center justify-between px-[22px] pt-[14px] pb-[30px]'>
        <Text className='font-inter-semibold text-[24px] tracking-[-1.3px] text-primary'>Sori</Text>
        <Pressable
          accessibilityRole='button'
          accessibilityLabel='Diagnósticos'
          onPress={() => router.push('/observability' as Href)}
          style={GlossyStyles.button}
          className='w-[44px] h-[44px] items-center justify-center rounded-full'
        >
          <Ionicons name='pulse-outline' color={Colors.muted} size={20} />
        </Pressable>
      </View>
      {albums.length > 0 && <RecentVinyls albums={albums} />}
      <RecentlyPlayed />
      <LastRelease />
      <RecentPlaylists />
    </TabScrollView>
  )
}
