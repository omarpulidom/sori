import { useMemo } from 'react'
import { Text, View } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import {
  HomeAlbumPreload,
  useHomeAlbumVisibility,
} from '@/components/Elements/HomeAlbumPreload/HomeAlbumPreload'
import { LastRelease } from '@/components/Elements/LastRelease/LastRelease'
import { RecentlyPlayed } from '@/components/Elements/RecentlyPlayed/RecentlyPlayed'
import { RecentPlaylists } from '@/components/Elements/RecentPlaylists/RecentPlaylists'
import { RecentVinyls } from '@/components/Elements/RecentVinyls/RecentVinyls'
import { TabScrollView } from '@/components/Elements/TabDock/DockContext'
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
      <View className='px-[22px] pt-[14px] pb-[30px]'>
        <Text className='font-inter-semibold text-[24px] tracking-[-1.3px] text-primary'>Sori</Text>
      </View>
      {albums.length > 0 && <RecentVinyls albums={albums} />}
      <RecentlyPlayed />
      <LastRelease />
      <RecentPlaylists />
    </TabScrollView>
  )
}
