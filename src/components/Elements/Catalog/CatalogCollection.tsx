import { Ionicons } from '@expo/vector-icons'
import type { AnimatedLegendListProps } from '@legendapp/list/reanimated'
import { router, useIsFocused } from 'expo-router'
import { useEffect, useMemo } from 'react'
import {
  ActivityIndicator,
  Pressable,
  type ScrollView,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from 'react-native'
import {
  scrollTo,
  useAnimatedReaction,
  useAnimatedRef,
  useSharedValue,
} from 'react-native-reanimated'
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context'
import { CatalogHooks } from '@/api/Catalog/Catalog.Hooks'
import type { CatalogItem, CatalogKind } from '@/api/Catalog/Catalog.Schemas'
import { isMusicVideo } from '@/api/Catalog/Catalog.VideoFallback'
import { Colors } from '@/components/colors'
import {
  ArtworkBackdrop,
  FocusedCover,
  useTrackArtwork,
} from '@/components/Elements/Artwork/Artwork'
import {
  CollectionHero,
  CollectionHeroTitle,
  CollectionHeroToolbar,
  useCollectionHeroMotion,
} from '@/components/Elements/CollectionHero/CollectionHero'
import { CollectionCover } from '@/components/Elements/CollectionTransition/CollectionCover'
import { COLLECTION_ARTWORK_FADE } from '@/components/Elements/CollectionTransition/CollectionTransition'
import {
  DOCK_HEIGHT,
  getDockBottomOffset,
  TabLegendList,
} from '@/components/Elements/TabDock/DockContext'
import { CollectionDock } from '@/components/Elements/TabDock/FloatingTabBar'
import { GlossyStyles } from '@/components/glossyStyles'
import { useTranslation } from '@/lib/i18n'
import { catalogTrack } from '@/lib/musicData'
import { getMusicRepository } from '@/lib/musicDb/database'
import { songDetail } from '@/lib/songDetail'
import { usePlaylistStore } from '@/store/playlists'
import { CatalogRow, catalogLabels, openCatalogItem } from './CatalogRow'

const kinds: CatalogKind[] = [
  'song',
  'album',
  'playlist',
  'artist',
]

function SongReferenceRow({ item, fallback }: { item: CatalogItem; fallback?: string }) {
  const focused = useIsFocused()
  const detail = CatalogHooks.useSongReference(item, focused)
  useEffect(() => {
    if (!detail || detail.id !== item.id || detail.kind !== item.kind) return
    const repository = getMusicRepository()
    if (detail.kind === 'album' && !detail.artists?.length) return
    if (detail.kind === 'artist' && !detail.artworkUri) return
    if (repository.getCatalogItem(detail.kind, detail.id)) repository.rememberCatalogItem(detail)
  }, [
    detail,
    item.kind,
    item.id,
  ])
  const resolved = {
    ...item,
    ...detail,
    artworkUri: detail?.artworkUri ?? item.artworkUri ?? fallback,
    subtitle:
      detail?.subtitle ??
      (item.kind === 'album' && !item.releaseType && (item.artists?.length ?? 0) > 1
        ? undefined
        : item.subtitle),
  }
  return <CatalogRow item={resolved} onPress={() => openCatalogItem(resolved)} />
}

function SongHeader({
  song,
  size,
  top,
  compact,
}: {
  song: CatalogItem
  size: number
  top: number
  compact: boolean
}) {
  const t = useTranslation()
  const track = useMemo(
    () => catalogTrack(song),
    [
      song,
    ],
  )
  const source = useTrackArtwork(track)
  return (
    <View className='bg-background'>
      <View
        className='items-center overflow-hidden'
        style={{
          paddingTop: top,
          paddingBottom: 22,
        }}
      >
        <ArtworkBackdrop source={source} blurRadius={65} />
        <View
          pointerEvents='none'
          style={[
            StyleSheet.absoluteFill,
            {
              backgroundImage: COLLECTION_ARTWORK_FADE,
            },
          ]}
        />
        <FocusedCover source={source} size={size} />
      </View>
      <View className='self-center w-full max-w-[480px] items-center gap-[5px] px-[20px] pb-[14px]'>
        <CollectionHeroTitle title={song.title} compact={compact} />
        <Text className='font-inter-regular text-[13px] text-muted text-center' numberOfLines={2}>
          {song.subtitle || t('Canción')}
        </Text>
      </View>
    </View>
  )
}

export function CatalogCollection({ item }: { item: CatalogItem }) {
  const t = useTranslation()

  const detail = CatalogHooks.useDetail(item.kind === 'song' ? null : item)
  const focused = useIsFocused()
  const song = useMemo(
    () => (item.kind === 'song' ? songDetail(item) : undefined),
    [
      item,
    ],
  )
  const display = song?.song ?? detail.data?.item ?? item
  const { width, height } = useWindowDimensions()
  const insets = useSafeAreaInsets()
  const artwork = useMemo(
    () =>
      display.artworkUri
        ? {
            uri: display.artworkUri,
          }
        : undefined,
    [
      display.artworkUri,
    ],
  )
  const availableWidth = width - insets.left - insets.right
  const backButtonBottom = insets.top + 8 + 44
  const coverTop = backButtonBottom + 27
  const size = Math.max(
    0,
    Math.min(availableWidth - 2 * 21, height - coverTop - insets.bottom, 390),
  )
  const motion = useCollectionHeroMotion({
    active: focused,
    coverHeight: song ? coverTop + size + 22 : undefined,
    hasArtwork: !!song || !!artwork,
    compactArtwork: !song && !artwork,
    width: availableWidth,
    height,
    topInset: insets.top,
  })
  const scrollOffset = motion.scrollOffset
  const scrollRef = useAnimatedRef<ScrollView>()
  const nativeScrollOffset = useSharedValue(0)
  useAnimatedReaction(
    () => nativeScrollOffset.value,
    (offset) => {
      if (!focused) return
      scrollOffset.value = Math.max(0, offset)
      if (offset < 0) scrollTo(scrollRef, 0, 0, false)
    },
  )
  const saveCatalogPlaylist = usePlaylistStore((state) => state.saveCatalogPlaylist)
  const localId = `youtube-music:playlist:${item.id}`
  const saved = usePlaylistStore((state) =>
    state.playlists.some((playlist) => playlist.id === localId && !playlist.removedFromLibrary),
  )
  const items = useMemo(() => {
    const result = detail.data?.items ?? []
    if (item.kind === 'artist')
      return kinds.flatMap((kind) => result.filter((entry) => entry.kind === kind))
    if (song) return song.references
    return result
  }, [
    detail.data,
    item,
    song,
  ])

  function openLocalPlaylist() {
    const id = saveCatalogPlaylist(display, items)
    router.push({
      pathname: '/collection',
      params: {
        kind: 'playlist',
        id,
      },
    })
  }

  return (
    <SafeAreaView
      className='flex-1 bg-background'
      edges={[
        'left',
        'right',
      ]}
    >
      <View className='flex-1 relative'>
        <TabLegendList
          data={items}
          estimatedItemSize={72}
          recycleItems
          experimental_hideItemsUntilMeasured
          getItemType={(entry, index) =>
            (item.kind === 'artist' || item.kind === 'song') &&
            (index === 0 || items[index - 1]?.kind !== entry.kind)
              ? 'section-start'
              : 'item'
          }
          keyExtractor={(entry, index) => `${entry.kind}:${entry.id}:${index}`}
          contentInsetAdjustmentBehavior='never'
          maintainVisibleContentPosition={false}
          refScrollView={
            scrollRef as unknown as AnimatedLegendListProps<CatalogItem>['refScrollView']
          }
          scrollOffset={nativeScrollOffset}
          ListHeaderComponent={
            song ? (
              <SongHeader song={song.song} size={size} top={coverTop} compact={motion.compact} />
            ) : (
              <CollectionHero
                title={display.title}
                artwork={artwork}
                motion={motion}
                cover={
                  artwork ? (
                    <CollectionCover
                      collectionKey={`youtube-music:${item.kind}:${item.id}`}
                      size={motion.width}
                      bannerHeight={motion.coverHeight}
                      artwork={artwork}
                    />
                  ) : null
                }
              >
                <Text className='font-inter-regular text-[13px] text-muted'>
                  {display.subtitle ||
                    {
                      song: t('Canción'),
                      album: t('Álbum'),
                      artist: t('Artista'),
                      playlist: 'Playlist',
                    }[item.kind]}
                </Text>
                {item.kind === 'playlist' && (saved || detail.isSuccess) && (
                  <Pressable
                    onPress={openLocalPlaylist}
                    style={GlossyStyles.button}
                    className='flex-row items-center gap-[8px] px-[18px] h-[44px] rounded-full mt-[7px]'
                    accessibilityRole='button'
                  >
                    <Ionicons name={saved ? 'checkmark' : 'add'} color={Colors.primary} size={22} />
                    <Text className='font-inter-medium text-primary'>
                      {saved ? t('Abrir en biblioteca') : t('Guardar playlist')}
                    </Text>
                  </Pressable>
                )}
              </CollectionHero>
            )
          }
          renderItem={({ item: entry, index }) => (
            <View className='px-[22px]'>
              {(item.kind === 'artist' || item.kind === 'song') &&
                (index === 0 || items[index - 1]?.kind !== entry.kind) && (
                  <Text
                    className='font-inter-bold text-[20px] text-primary mt-[18px] mb-[5px]'
                    accessibilityRole='header'
                  >
                    {entry.kind === 'song' ? t('Canciones') : t(catalogLabels[entry.kind])}
                  </Text>
                )}
              {song ? (
                <SongReferenceRow
                  item={entry}
                  fallback={
                    entry.kind === 'album' && song.directAlbum && !isMusicVideo(song.song)
                      ? song.song.artworkUri
                      : undefined
                  }
                />
              ) : (
                <CatalogRow item={entry} onPress={() => openCatalogItem(entry)} />
              )}
            </View>
          )}
          ListEmptyComponent={
            item.kind === 'song' ? undefined : detail.isPending ? (
              <ActivityIndicator
                color={Colors.primary}
                style={{
                  marginTop: 25,
                }}
              />
            ) : detail.isError ? (
              <View className='items-center p-[22px] gap-[12px]'>
                <Text className='font-inter-regular text-muted text-center'>
                  {t('No se pudo cargar la colección.')}
                </Text>
                <Pressable
                  onPress={() => void detail.refetch()}
                  style={GlossyStyles.button}
                  className='px-[16px] py-[12px] rounded-full'
                >
                  <Text className='font-inter-medium text-primary'>{t('Reintentar')}</Text>
                </Pressable>
              </View>
            ) : (
              <Text className='font-inter-regular text-muted text-center p-[22px]'>
                {t('Sin contenido disponible')}
              </Text>
            )
          }
          contentContainerStyle={{
            paddingBottom: 20 + DOCK_HEIGHT + getDockBottomOffset(insets.bottom),
          }}
        />
        <CollectionHeroToolbar
          motion={motion}
          onBack={() => (router.canGoBack() ? router.back() : router.replace('/search'))}
        />
      </View>
      <CollectionDock />
    </SafeAreaView>
  )
}
