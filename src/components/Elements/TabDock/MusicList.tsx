import { Ionicons } from '@expo/vector-icons'
import {
  LegendList,
  type LegendListProps,
  type LegendListRenderItemProps,
} from '@legendapp/list/react-native'
import { memo, type ReactElement, useCallback, useEffect, useMemo, useState } from 'react'
import { Pressable, type ScrollView, Text, useWindowDimensions, View } from 'react-native'
import {
  type SharedValue,
  scrollTo,
  useAnimatedReaction,
  useAnimatedRef,
  useScrollOffset,
} from 'react-native-reanimated'
import type { CatalogItem } from '@/api/Catalog/Catalog.Schemas'
import { Colors } from '@/components/colors'
import { Artwork } from '@/components/Elements/Artwork/Artwork'
import {
  type Collection,
  useCollectionArtwork,
} from '@/components/Elements/CollectionTransition/CollectionTransition'
import { DownloadUnavailable } from '@/components/Elements/OptionsMenu/CollectionMenuActions'
import { OptionsMenu } from '@/components/Elements/OptionsMenu/OptionsMenu'
import {
  type TrackMenuSource,
  TrackOptionsMenu,
} from '@/components/Elements/OptionsMenu/TrackOptionsMenu'
import type { VinylAlbum } from '@/components/Elements/RecentVinyls/RecentVinyls'
import {
  TRACK_ROW_CLASS,
  TRACK_ROW_HEIGHT,
  TRACK_ROW_INSET,
  TrackRowDetails,
} from '@/components/Elements/TrackRowDetails'
import { getAlbumTracks, type PlayerTrack } from '@/lib/musicData'
import { usePlayerStore } from '@/store/player'
import { useTrackDownloads } from '@/store/trackDownloads'
import { useTrackInLibrary, useTrackLibrary } from '@/store/trackLibrary'
import { TabLegendList } from './DockContext'
import { MusicItemMenu } from './MusicItemMenu'

type MusicListCollection = VinylAlbum & {
  collectionKind: 'artist' | 'playlist'
}

export type MusicItem = VinylAlbum | PlayerTrack | MusicListCollection

const COLLECTION_LIST_INSET = TRACK_ROW_INSET
const COLLECTION_ROW_HEIGHT = 73
const NUMBERED_TRACK_ROW_HEIGHT = 55

const trackActionColor = '#858d9a'
// The add glyph is narrower than the heart at the same font size.
const trackAddIconSize = 30
const heartOutlineStyle = {
  textShadowColor: trackActionColor,
  textShadowOffset: {
    width: 0,
    height: 0,
  },
  textShadowRadius: 0.55,
}

function isTrack(item: MusicItem): item is PlayerTrack {
  return 'albumId' in item
}

function itemCollection(item: MusicItem): Collection {
  const catalog = item.catalogItem
  return {
    kind:
      'collectionKind' in item
        ? item.collectionKind
        : catalog?.kind === 'artist' || catalog?.kind === 'playlist'
          ? catalog.kind
          : 'album',
    id: item.id,
    ...(catalog
      ? {
          catalogItem: JSON.stringify(catalog),
        }
      : {}),
  }
}

const MusicRow = memo(function MusicRow({
  item,
  index,
  trackNumber,
  height,
  playing,
  onSelect,
  onOptions,
  onDownload,
  artworkRef,
  isArtworkHidden,
  added,
}: {
  item: MusicItem
  added?: boolean
  index: number
  trackNumber?: number
  height?: number
  playing: boolean
  onSelect: (item: MusicItem, index: number) => void
  artworkRef: ReturnType<typeof useCollectionArtwork>['artworkRef']
  isArtworkHidden: ReturnType<typeof useCollectionArtwork>['isArtworkHidden']
  onOptions: (selection: { item: MusicItem; index: number }) => void
  onDownload: () => void
}) {
  const albumCollection = itemCollection(item)
  const isAlbum = !isTrack(item)
  const downloaded = useTrackDownloads((state) => !isAlbum && state.trackIds.has(item.id))
  const inLibrary = useTrackInLibrary(
    !isAlbum && added === undefined ? item.id : undefined,
    !isAlbum && added === undefined ? item.albumId : undefined,
    downloaded,
  )
  const setMembership = useTrackLibrary((state) => state.setMembership)
  const favorite = useTrackLibrary((state) => !isAlbum && state.favoriteIds.includes(item.id))
  const toggleFavorite = useTrackLibrary((state) => state.toggleFavorite)
  return (
    <View
      className={
        isAlbum
          ? 'flex-row items-center gap-[12px] py-[10px] border-b-hairline border-border'
          : trackNumber !== undefined
            ? 'flex-row items-center gap-[8px] min-h-[54px] py-[5px] border-b-hairline border-border'
            : TRACK_ROW_CLASS
      }
      style={
        height === undefined
          ? undefined
          : {
              height,
            }
      }
    >
      <Pressable
        className={
          isAlbum
            ? 'flex-1 min-w-0 flex-row items-center gap-[12px]'
            : 'flex-1 min-w-0 flex-row items-center gap-[10px]'
        }
        accessibilityRole='button'
        accessibilityLabel={`${isAlbum ? (albumCollection.kind === 'artist' ? 'Ir al artista' : albumCollection.kind === 'playlist' ? 'Ir a la playlist' : 'Ir al álbum') : added !== undefined ? (added ? 'Agregada a la playlist' : 'Agregar a playlist') : playing ? 'Pausar' : 'Reproducir'} ${item.title}, ${item.artist}`}
        onPress={() => onSelect(item, index)}
      >
        {!isAlbum && trackNumber === undefined ? (
          <TrackRowDetails track={item} />
        ) : (
          <>
            {trackNumber !== undefined ? (
              <Text className='w-[20px] text-center font-inter-regular text-[12px] text-muted'>
                {trackNumber}
              </Text>
            ) : (
              <Artwork
                ref={artworkRef(albumCollection)}
                source={item.artwork}
                size={52}
                className={
                  albumCollection.kind === 'artist'
                    ? 'w-[52px] h-[52px] rounded-full'
                    : 'w-[52px] h-[52px] rounded-[5px]'
                }
                style={{
                  opacity: isArtworkHidden(albumCollection) ? 0 : 1,
                }}
              />
            )}
            <View className='flex-1 min-w-0 gap-[4px]'>
              <Text
                className={
                  isAlbum
                    ? 'font-inter-semibold text-[15px] text-primary'
                    : 'font-inter-medium text-[14px] text-primary'
                }
                numberOfLines={1}
              >
                {item.title}
              </Text>
              {trackNumber === undefined && (
                <Text className='font-inter-regular text-[12px] text-muted' numberOfLines={1}>
                  {item.artist}
                </Text>
              )}
            </View>
          </>
        )}
      </Pressable>
      {added !== undefined ? (
        <Pressable
          className='w-[36px] h-[44px] items-center justify-center'
          accessibilityRole='button'
          accessibilityLabel={added ? 'Agregada a la playlist' : 'Agregar a la playlist'}
          disabled={added}
          onPress={() => onSelect(item, index)}
        >
          <Ionicons
            name={added ? 'checkmark-circle' : 'add-circle-outline'}
            size={24}
            color={Colors.muted}
          />
        </Pressable>
      ) : (
        <View className='flex-row items-center gap-[2px]'>
          {!isAlbum && (
            <>
              {!downloaded && (
                <Pressable
                  className='w-[36px] h-[44px] items-center justify-center'
                  accessibilityRole='button'
                  accessibilityLabel={`${inLibrary ? 'Descargar' : 'Agregar a biblioteca'} ${item.title}`}
                  onPress={() => {
                    if (inLibrary) onDownload()
                    else setMembership(item.id, true, item.catalogItem)
                  }}
                >
                  <Ionicons
                    name={inLibrary ? 'arrow-down' : 'add'}
                    size={inLibrary ? 23 : trackAddIconSize}
                    color={trackActionColor}
                  />
                </Pressable>
              )}
              <Pressable
                className='w-[36px] h-[44px] items-center justify-center'
                accessibilityRole='button'
                accessibilityLabel={`${favorite ? 'Quitar de favoritos' : 'Agregar a favoritos'} ${item.title}`}
                accessibilityState={{
                  selected: favorite,
                }}
                onPress={() => toggleFavorite(item.id, item.catalogItem)}
              >
                <Ionicons
                  name={favorite ? 'heart' : 'heart-outline'}
                  size={24}
                  color={favorite ? Colors.muted : trackActionColor}
                  style={favorite ? undefined : heartOutlineStyle}
                />
              </Pressable>
            </>
          )}
          <Pressable
            className='w-[36px] h-[44px] items-center justify-center'
            accessibilityRole='button'
            accessibilityLabel={`Opciones de ${item.title}`}
            onPress={() =>
              onOptions({
                item,
                index,
              })
            }
          >
            <Ionicons name='ellipsis-horizontal' size={23} color={trackActionColor} />
          </Pressable>
        </View>
      )}
    </View>
  )
})

export function MusicList({
  items,
  collection,
  header,
  footer,
  emptyMessage,
  emptyContent,
  onItemSelect,
  onEndReached,
  topFadeHeight,
  onChooseCatalogSong,
  addedCatalogIds,
  recycleItems = true,
}: {
  items: MusicItem[]
  header?: ReactElement
  footer?: ReactElement
  emptyMessage?: string
  emptyContent?: ReactElement
  onItemSelect?: (item: MusicItem) => void
  onEndReached?: () => void
  topFadeHeight?: number
  onChooseCatalogSong?: (item: CatalogItem) => void
  addedCatalogIds?: ReadonlySet<string>
  recycleItems?: boolean
  collection?: {
    header: ReactElement
    footer: ReactElement
    fullWidthHeader?: boolean
    clampScrollStart?: boolean
    scrollOffset?: SharedValue<number>
    bottomPadding?: number
    playingTrackId?: string
    onPlay: (index: number) => void
    trackMenuSource?: TrackMenuSource
  }
}) {
  const { fontScale } = useWindowDimensions()
  const scrollRef = useAnimatedRef<ScrollView>()
  const clampScrollStart = collection?.clampScrollStart ?? false
  const collectionScrollOffset = collection?.scrollOffset
  const trackScrollOffset = clampScrollStart || collectionScrollOffset !== undefined
  const scrollOffset = useScrollOffset(trackScrollOffset ? scrollRef : null)
  // Legend List forwards the mounted ScrollView, but its ref type names the component.
  const nativeScrollRef = scrollRef as unknown as LegendListProps<MusicItem>['refScrollView']
  useAnimatedReaction(
    () => scrollOffset.value,
    (offset) => {
      if (collectionScrollOffset) collectionScrollOffset.value = Math.max(0, offset)
      if (clampScrollStart && offset < 0) scrollTo(scrollRef, 0, 0, false)
    },
  )

  const [menuSelection, setMenuSelection] = useState<{
    item: MusicItem
    index: number
  } | null>(null)
  const [downloadVisible, setDownloadVisible] = useState(false)
  const openDownload = useCallback(() => setDownloadVisible(true), [])
  const menuItem =
    menuSelection && items[menuSelection.index] === menuSelection.item
      ? menuSelection.item
      : undefined
  useEffect(() => {
    if (menuSelection && !menuItem) setMenuSelection(null)
  }, [
    menuSelection,
    menuItem,
  ])
  const currentTrack = usePlayerStore((state) => state.queue[state.trackIndex])
  const isPlaying = usePlayerStore((state) => state.isPlaying)
  const { artworkRef, openCollection, isArtworkHidden } = useCollectionArtwork()
  const playingTrackId = collection
    ? collection.playingTrackId
    : isPlaying
      ? currentTrack?.id
      : undefined
  const List = collection || onChooseCatalogSong ? LegendList<MusicItem> : TabLegendList<MusicItem>
  const tracks = useMemo(
    () => items.filter(isTrack),
    [
      items,
    ],
  )
  const albumId =
    collection?.trackMenuSource?.kind === 'album' ? collection.trackMenuSource.id : undefined
  const albumTrackNumbers = useMemo(
    () =>
      albumId
        ? new Map(
            (items.some((item) => item.catalogItem) ? tracks : getAlbumTracks(albumId)).map(
              (track, index) => [
                track.id,
                index + 1,
              ],
            ),
          )
        : undefined,
    [
      albumId,
      items,
      tracks,
    ],
  )
  const getItemType = useCallback(
    (item: MusicItem) =>
      !isTrack(item) ? 'collection' : albumTrackNumbers?.has(item.id) ? 'numbered-track' : 'track',
    [
      albumTrackNumbers,
    ],
  )
  const getFixedItemSize = useCallback(
    (item: MusicItem) => {
      // Larger accessibility text can make the rows grow beyond their normal heights.
      if (fontScale > 1) return undefined
      const type = getItemType(item)
      if (type === 'collection') return COLLECTION_ROW_HEIGHT
      if (type === 'numbered-track') return NUMBERED_TRACK_ROW_HEIGHT
      return TRACK_ROW_HEIGHT
    },
    [
      fontScale,
      getItemType,
    ],
  )
  const collectionRow = collection !== undefined
  const collectionPlay = collection?.onPlay
  const keyExtractor = useCallback(
    (item: MusicItem, index: number) =>
      collectionRow
        ? `${item.id}:${index}`
        : `${isTrack(item) ? 'track' : itemCollection(item).kind}:${item.id}`,
    [
      collectionRow,
    ],
  )

  const selectItem = useCallback(
    (item: MusicItem, index: number) => {
      if (items[index] !== item) return
      if (onChooseCatalogSong && item.catalogItem?.kind === 'song') {
        if (!addedCatalogIds?.has(item.catalogItem.id)) onChooseCatalogSong(item.catalogItem)
        return
      }
      if (isTrack(item)) {
        const trackIndex = collectionRow ? index : tracks.indexOf(item)
        if (trackIndex < 0) return
        if (collectionPlay) collectionPlay(trackIndex)
        else {
          const player = usePlayerStore.getState()
          if (player.queue[player.trackIndex]?.id === item.id) player.togglePlaying()
          else player.playQueue(tracks, trackIndex)
        }
      } else {
        const collection = itemCollection(item)
        openCollection(collection, item.artwork, collection.kind === 'artist' ? 26 : 5)
      }
      onItemSelect?.(item)
    },
    [
      items,
      tracks,
      collectionRow,
      collectionPlay,
      openCollection,
      onItemSelect,
      onChooseCatalogSong,
      addedCatalogIds,
    ],
  )

  const renderItem = useCallback(
    ({ item, index }: LegendListRenderItemProps<MusicItem>) => (
      <MusicRow
        item={item}
        index={index}
        trackNumber={albumTrackNumbers?.get(item.id)}
        height={getFixedItemSize(item)}
        added={
          onChooseCatalogSong && item.catalogItem
            ? (addedCatalogIds?.has(item.catalogItem.id) ?? false)
            : undefined
        }
        playing={playingTrackId === item.id}
        onSelect={selectItem}
        onOptions={setMenuSelection}
        onDownload={openDownload}
        artworkRef={artworkRef}
        isArtworkHidden={isArtworkHidden}
      />
    ),
    [
      albumTrackNumbers,
      getFixedItemSize,
      playingTrackId,
      selectItem,
      openDownload,
      artworkRef,
      isArtworkHidden,
      onChooseCatalogSong,
      addedCatalogIds,
    ],
  )

  return (
    <>
      <List
        {...(collection
          ? {
              ListHeaderComponent: collection.header,
              ListHeaderComponentStyle: collection.fullWidthHeader
                ? {
                    marginHorizontal: -COLLECTION_LIST_INSET,
                  }
                : undefined,
              ListFooterComponent: collection.footer,
              contentInsetAdjustmentBehavior: collection.fullWidthHeader ? 'never' : undefined,
              refScrollView: trackScrollOffset ? nativeScrollRef : undefined,
              scrollEventThrottle: trackScrollOffset ? 16 : undefined,
              showsVerticalScrollIndicator: false,
              contentContainerStyle: {
                paddingHorizontal: COLLECTION_LIST_INSET,
                paddingBottom: 16 + (collection.bottomPadding ?? 0),
              },
              style: {
                flex: 1,
              },
            }
          : {
              fadeEdges: true,
              topFadeHeight,
              ListHeaderComponent: header,
              ListFooterComponent: footer,
              contentContainerStyle: {
                paddingHorizontal: 22,
              },
            })}
        data={items}
        onEndReached={onEndReached}
        keyboardShouldPersistTaps='handled'
        keyExtractor={keyExtractor}
        getItemType={getItemType}
        getFixedItemSize={getFixedItemSize}
        experimental_hideItemsUntilMeasured={fontScale > 1}
        ListEmptyComponent={
          emptyContent ?? (
            <Text className='font-inter-regular text-muted text-center p-[20px]'>
              {emptyMessage ?? (collection ? 'Sin canciones' : 'Sin resultados')}
            </Text>
          )
        }
        renderItem={renderItem}
        extraData={renderItem}
        estimatedItemSize={
          albumTrackNumbers
            ? NUMBERED_TRACK_ROW_HEIGHT
            : tracks.length === items.length
              ? TRACK_ROW_HEIGHT
              : COLLECTION_ROW_HEIGHT
        }
        drawDistance={300}
        recycleItems={recycleItems}
        maintainVisibleContentPosition={false}
      />
      <MusicItemMenu
        item={menuItem && !isTrack(menuItem) ? menuItem : undefined}
        kind={menuItem ? itemCollection(menuItem).kind : undefined}
        actionLabel={
          menuItem && itemCollection(menuItem).kind === 'artist'
            ? 'Ir al artista'
            : menuItem && itemCollection(menuItem).kind === 'playlist'
              ? 'Ir a la playlist'
              : 'Ir al álbum'
        }
        icon={
          menuItem && itemCollection(menuItem).kind === 'artist'
            ? 'person-outline'
            : menuItem && itemCollection(menuItem).kind === 'playlist'
              ? 'list-outline'
              : 'albums-outline'
        }
        onClose={() => setMenuSelection(null)}
        onSelect={() => {
          setMenuSelection(null)
          if (menuSelection && menuItem) selectItem(menuItem, menuSelection.index)
        }}
      />
      <TrackOptionsMenu
        track={menuItem && isTrack(menuItem) ? menuItem : undefined}
        source={collection?.trackMenuSource}
        showFavorite={false}
        showAddToLibrary={false}
        onClose={() => setMenuSelection(null)}
      />
      <OptionsMenu visible={downloadVisible} onClose={() => setDownloadVisible(false)}>
        <DownloadUnavailable onClose={() => setDownloadVisible(false)} />
      </OptionsMenu>
    </>
  )
}
