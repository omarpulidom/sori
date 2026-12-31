import { Ionicons } from '@expo/vector-icons'
import { Image, useImage } from 'expo-image'
import { router, useIsFocused } from 'expo-router'
import { useEffect, useMemo, useState } from 'react'
import { Pressable, View } from 'react-native'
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
import { useVisibleStore } from '@/lib/useVisibleStore'
import { baseAppIconName, useAppIcon } from '@/store/appIcon'
import { useTrackDownloads } from '@/store/trackDownloads'
import { useLibraryAlbums } from '@/store/trackLibrary'
import { useViewPreferences } from '@/store/viewPreferences'

const defaultHomeIcon = require('../../assets/appIcons/adaptive-icon-gray.png')
const alternateHomeIcons = new Map<string, number>([
  [
    'Blue',
    require('../../assets/appIcons/adaptive-icon-blue.png'),
  ],
  [
    'Lavender',
    require('../../assets/appIcons/adaptive-icon-lavender.png'),
  ],
  [
    'Pink',
    require('../../assets/appIcons/adaptive-icon-pink.png'),
  ],
])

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
  const focused = useIsFocused()
  const t = useTranslation()
  const homeIcon = useAppIcon(
    ({ name }) => alternateHomeIcons.get(baseAppIconName(name)) ?? defaultHomeIcon,
  )
  const decodedHomeIcon = useImage(homeIcon, {
    maxWidth: 256,
    maxHeight: 256,
  })

  const { top } = useSafeAreaInsets()
  const [headerContentHeight, setHeaderContentHeight] = useState(88)
  const headerHeight = top + headerContentHeight
  const downloadedIds = useVisibleStore(focused, useTrackDownloads, (state) => state.trackIds)
  const { libraryAlbums, index } = useLibraryAlbums(downloadedIds, focused)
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
    'last-releases': <LastRelease index={index} key='last-releases' />,
    playlists: <RecentPlaylists index={index} key='playlists' />,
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
          <View
            accessible
            accessibilityLabel='Sori'
            accessibilityRole='header'
            pointerEvents='none'
            className='relative h-[44px] w-[44px]'
          >
            <Image
              source={decodedHomeIcon ?? homeIcon}
              accessible={false}
              cachePolicy='memory'
              contentFit='contain'
              // The adaptive artwork has transparent margins for the system icon mask.
              style={{
                position: 'absolute',
                width: 76,
                height: 76,
                left: -19,
                top: -17,
              }}
            />
          </View>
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
