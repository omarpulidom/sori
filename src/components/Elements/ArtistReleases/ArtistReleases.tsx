import { LegendList } from '@legendapp/list/react-native'
import { useMemo } from 'react'
import { Text, useWindowDimensions, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { CatalogHooks } from '@/api/Catalog/Catalog.Hooks'
import type { CatalogArtistReleaseSources, CatalogItem } from '@/api/Catalog/Catalog.Schemas'
import { CatalogStatus } from '@/components/Elements/Catalog/CatalogStatus'
import type { VinylAlbum } from '@/components/Elements/RecentVinyls/RecentVinyls'
import { AlbumRow } from '@/components/Elements/TabDock/AlbumRow'
import { useTranslation } from '@/lib/i18n'
import { catalogAlbum } from '@/lib/musicData'

type Release = VinylAlbum & {
  releaseType?: CatalogItem['releaseType']
}

function ReleaseShelf({
  title,
  albums,
  onLoadMore,
  loading,
  onRetry,
}: {
  title: string
  albums: VinylAlbum[]
  onLoadMore?: () => void
  loading?: boolean
  onRetry?: () => void
}) {
  const { width, fontScale } = useWindowDimensions()
  const insets = useSafeAreaInsets()
  const availableWidth = width - insets.left - insets.right
  const cardSize = Math.round(Math.min(156, Math.max(116, availableWidth * 0.35)))

  return (
    <View className='gap-[12px]'>
      <Text
        accessibilityRole='header'
        className='font-inter-bold text-[20px] tracking-[-0.5px] text-primary'
      >
        {title}
      </Text>
      <LegendList
        horizontal
        nestedScrollEnabled
        showsHorizontalScrollIndicator={false}
        style={{
          flexGrow: 0,
          marginHorizontal: -22,
          minHeight: cardSize + 12 + Math.ceil(36 * fontScale),
        }}
        data={albums}
        keyExtractor={(album) => album.id}
        getFixedItemSize={() => cardSize}
        extraData={cardSize}
        recycleItems
        maintainVisibleContentPosition={false}
        renderItem={({ item }) => <AlbumRow album={item} gridSize={cardSize} />}
        snapToInterval={cardSize + 12}
        snapToAlignment='start'
        decelerationRate='fast'
        onScroll={
          onLoadMore
            ? ({ nativeEvent }) => {
                if (
                  nativeEvent.contentSize.width -
                    nativeEvent.contentOffset.x -
                    nativeEvent.layoutMeasurement.width <
                  cardSize * 2
                )
                  onLoadMore()
              }
            : undefined
        }
        onContentSizeChange={
          onLoadMore
            ? (contentWidth) => {
                if (contentWidth <= availableWidth) onLoadMore()
              }
            : undefined
        }
        scrollEventThrottle={64}
        contentContainerStyle={{
          paddingHorizontal: 22,
          gap: 12,
          paddingBottom: 4,
        }}
        ListFooterComponentStyle={{
          marginLeft: 12,
        }}
        ListFooterComponent={
          loading || onRetry ? (
            <View
              className='justify-center'
              style={{
                width: cardSize,
              }}
            >
              <CatalogStatus
                message={loading ? 'Cargando…' : 'No se pudieron cargar más lanzamientos'}
                onRetry={onRetry}
              />
            </View>
          ) : undefined
        }
      />
    </View>
  )
}

export function ArtistReleases({
  remoteReleases,
  remoteArtist,
  releaseSources,
}: {
  remoteReleases?: Release[]
  remoteArtist?: CatalogItem
  releaseSources?: CatalogArtistReleaseSources
}) {
  const t = useTranslation()

  const albumsQuery = CatalogHooks.useArtistReleases(remoteArtist, releaseSources?.albums, 'albums')
  const singlesQuery = CatalogHooks.useArtistReleases(
    remoteArtist,
    releaseSources?.singles,
    'singles',
  )
  const releases = useMemo(() => {
    const preview = remoteReleases ?? []
    const entries = new Map(
      preview.map((release) => [
        release.id,
        release,
      ]),
    )
    for (const query of [
      albumsQuery.data,
      singlesQuery.data,
    ]) {
      for (const page of query?.pages ?? []) {
        for (const item of page.items) {
          if (!entries.has(item.id))
            entries.set(item.id, {
              ...catalogAlbum(item),
              releaseType: item.releaseType,
            })
        }
      }
    }
    return Array.from(entries.values())
  }, [
    remoteReleases,
    albumsQuery.data,
    singlesQuery.data,
  ])

  const albums = releases.filter(
    (release) => !release.releaseType || release.releaseType === 'album',
  )
  const singles = releases.filter(
    (release) => release.releaseType === 'single' || release.releaseType === 'ep',
  )
  function loadAlbums() {
    if (albumsQuery.isFetching) return
    if (albumsQuery.hasNextPage)
      void albumsQuery.fetchNextPage({
        cancelRefetch: false,
      })
    else if (!albumsQuery.data) void albumsQuery.refetch()
  }
  function loadSingles() {
    if (singlesQuery.isFetching) return
    if (singlesQuery.hasNextPage)
      void singlesQuery.fetchNextPage({
        cancelRefetch: false,
      })
    else if (!singlesQuery.data) void singlesQuery.refetch()
  }

  return (
    <View className='gap-[28px] pt-[24px] pb-[12px]'>
      {albums.length > 0 && (
        <ReleaseShelf
          title={t('Álbumes')}
          albums={albums}
          onLoadMore={
            releaseSources?.albums &&
            !albumsQuery.isError &&
            (!albumsQuery.data || albumsQuery.hasNextPage)
              ? loadAlbums
              : undefined
          }
          loading={albumsQuery.isFetching}
          onRetry={albumsQuery.isError ? loadAlbums : undefined}
        />
      )}
      {singles.length > 0 && (
        <ReleaseShelf
          title={
            singles.some((release) => release.releaseType === 'ep')
              ? t('Sencillos y EP')
              : t('Sencillos')
          }
          albums={singles}
          onLoadMore={
            releaseSources?.singles &&
            !singlesQuery.isError &&
            (!singlesQuery.data || singlesQuery.hasNextPage)
              ? loadSingles
              : undefined
          }
          loading={singlesQuery.isFetching}
          onRetry={singlesQuery.isError ? loadSingles : undefined}
        />
      )}
    </View>
  )
}
