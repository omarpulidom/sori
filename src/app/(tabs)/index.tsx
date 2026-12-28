import { Ionicons } from '@expo/vector-icons'
import { router } from 'expo-router'
import { useEffect, useMemo, useState } from 'react'
import { Pressable, Text, View } from 'react-native'
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context'
import { Colors } from '@/components/colors'
import {
  HomeAlbumPreload,
  useHomeAlbumVisibility,
} from '@/components/Elements/HomeAlbumPreload/HomeAlbumPreload'
import { LastRelease } from '@/components/Elements/LastRelease/LastRelease'
import { RecentlyPlayed } from '@/components/Elements/RecentlyPlayed/RecentlyPlayed'
import { RecentPlaylists } from '@/components/Elements/RecentPlaylists/RecentPlaylists'
import { RecentVinyls } from '@/components/Elements/RecentVinyls/RecentVinyls'
import { HEADER_BACKDROP_EXTENSION } from '@/components/Elements/ScrollEdgeBackdrop'
import { TabScrollView } from '@/components/Elements/TabDock/DockContext'
import { GlossyStyles } from '@/components/glossyStyles'
import { startupOnce } from '@/lib/diagnostics/startup'
import { useTranslation } from '@/lib/i18n'
import { recentLibraryAlbums } from '@/lib/musicData'
import { useTrackDownloads } from '@/store/trackDownloads'
import { useLibraryAlbums } from '@/store/trackLibrary'
import { useViewPreferences } from '@/store/viewPreferences'

export default function HomeScreen() {
  useEffect(() => startupOnce('home_mounted'), [])
  return (
    <SafeAreaView
      edges={[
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
  const t = useTranslation()

  const { top } = useSafeAreaInsets()
  const [headerContentHeight, setHeaderContentHeight] = useState(88)
  const headerHeight = top + headerContentHeight
  const downloadedIds = useTrackDownloads((state) => state.trackIds)
  const libraryAlbums = useLibraryAlbums(downloadedIds)
  const albums = useMemo(
    () => recentLibraryAlbums(libraryAlbums),
    [
      libraryAlbums,
    ],
  )
  const sectionOrder = useViewPreferences((state) => state.homeSectionOrder)
  const sections = {
    'recently-added': <RecentVinyls key='recently-added' albums={albums} />,
    'recently-played': <RecentlyPlayed key='recently-played' />,
    'last-releases': <LastRelease key='last-releases' />,
    playlists: <RecentPlaylists key='playlists' />,
  }
  const { refresh } = useHomeAlbumVisibility()
  return (
    <>
      <TabScrollView
        contentContainerClassName='gap-[24px]'
        fadeEdges='backdrop'
        topInset={headerHeight}
        topFadeHeight={headerHeight + HEADER_BACKDROP_EXTENSION}
        onScrollActivity={refresh}
      >
        {sectionOrder.map((id) => sections[id])}
      </TabScrollView>
      <View
        className='absolute inset-x-0 z-30'
        pointerEvents='box-none'
        style={{
          top,
        }}
      >
        <View
          className='flex-row items-center justify-between px-[22px] pt-[14px] pb-[30px]'
          pointerEvents='box-none'
          onLayout={(event) => setHeaderContentHeight(event.nativeEvent.layout.height)}
        >
          <Text
            accessibilityRole='header'
            pointerEvents='none'
            className='font-inter-semibold text-[24px] tracking-[-1.3px] text-primary'
          >
            Sori
          </Text>
          <View className='flex-row items-center gap-2'>
            <Pressable
              accessibilityRole='button'
              accessibilityLabel={t('Diagnósticos')}
              onPress={() => router.push('/observability')}
              style={GlossyStyles.translucentButton}
              className='w-[44px] h-[44px] items-center justify-center rounded-full'
            >
              <Ionicons name='pulse-outline' color={Colors.primary} size={20} />
            </Pressable>
            <Pressable
              accessibilityRole='button'
              accessibilityLabel={t('Preferencias')}
              onPress={() => router.push('/preferences')}
              style={GlossyStyles.translucentButton}
              className='w-[44px] h-[44px] items-center justify-center rounded-full'
            >
              <Ionicons name='settings-outline' color={Colors.primary} size={20} />
            </Pressable>
          </View>
        </View>
      </View>
    </>
  )
}
