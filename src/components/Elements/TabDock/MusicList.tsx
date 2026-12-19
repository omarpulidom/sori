import { Ionicons } from '@expo/vector-icons'
import {
  LegendList,
  type LegendListProps,
  type LegendListRenderItemProps,
} from '@legendapp/list/react-native'
import { memo, type ReactElement, useCallback, useEffect, useMemo, useState } from 'react'
import { Pressable, type ScrollView, Text, View } from 'react-native'
import {
  scrollTo,
  type SharedValue,
  useAnimatedReaction,
  useAnimatedRef,
  useScrollOffset,
} from 'react-native-reanimated'
import { getAlbumTracks, type PlayerTrack } from '@/assets/mock/playerTracks'
import { Colors } from '@/components/colors'
import { Artwork } from '@/components/Elements/Artwork/Artwork'
import { useCollectionArtwork } from '@/components/Elements/CollectionTransition/CollectionTransition'
import { DownloadUnavailable } from '@/components/Elements/OptionsMenu/CollectionMenuActions'
import { OptionsMenu } from '@/components/Elements/OptionsMenu/OptionsMenu'
import {
  type TrackMenuSource,
  TrackOptionsMenu,
} from '@/components/Elements/OptionsMenu/TrackOptionsMenu'
import type { VinylAlbum } from '@/components/Elements/RecentVinyls/RecentVinyls'
import {
  TRACK_ACTION_HEIGHT,
  TRACK_ACTION_WIDTH,
} from '@/components/Elements/TrackWheel/TrackWheel'
import { GlossyStyles } from '@/components/glossyStyles'
import { usePlayerStore } from '@/store/player'
import { useTrackLibrary } from '@/store/trackLibrary'
import { TabLegendList } from './DockContext'
import { MusicItemMenu } from './MusicItemMenu'

export type MusicItem = VinylAlbum | PlayerTrack

const COLLECTION_LIST_INSET = 22

const trackActionColor = '#858d9a'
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

const MusicRow = memo(function MusicRow({
  item,
  index,
  trackNumber,
  collectionRow,
  playing,
  onSelect,
  onOptions,
  onDownload,
  artworkRef,
  isArtworkHidden,
}: {
  item: MusicItem
  index: number
  trackNumber?: number
  collectionRow: boolean
  playing: boolean
  onSelect: (item: MusicItem, index: number) => void
  artworkRef: ReturnType<typeof useCollectionArtwork>['artworkRef']
  isArtworkHidden: ReturnType<typeof useCollectionArtwork>['isArtworkHidden']
  onOptions: (selection: { item: MusicItem; index: number }) => void
  onDownload: () => void
}) {
  const albumCollection = {
    kind: 'album' as const,
    id: item.id,
  }
  const isAlbum = !isTrack(item)
  const favorite = useTrackLibrary((state) => !isAlbum && state.favoriteIds.includes(item.id))
  const toggleFavorite = useTrackLibrary((state) => state.toggleFavorite)
  return (
    <View
      className={
        isAlbum
          ? 'flex-row items-center gap-[12px] py-[10px] border-b-hairline border-border'
          : trackNumber !== undefined
            ? 'flex-row items-center gap-[8px] min-h-[54px] py-[5px] border-b-hairline border-border'
            : 'flex-row items-center gap-[8px] min-h-[62px] py-[8px] border-b-hairline border-border'
      }
    >
      <Pressable
        className={
          isAlbum
            ? 'flex-1 min-w-0 flex-row items-center gap-[12px]'
            : 'flex-1 min-w-0 flex-row items-center gap-[10px]'
        }
        accessibilityRole='button'
        accessibilityLabel={`${isAlbum ? 'Abrir álbum' : playing ? 'Pausar' : 'Reproducir'} ${item.title}, ${item.artist}`}
        onPress={() => onSelect(item, index)}
      >
        {trackNumber !== undefined ? (
          <Text className='w-[20px] text-center font-inter-regular text-[12px] text-muted'>
            {trackNumber}
          </Text>
        ) : (
          <Artwork
            ref={isAlbum ? artworkRef(albumCollection) : undefined}
            source={item.artwork}
            size={isAlbum ? 52 : 36}
            className={
              isAlbum ? 'w-[52px] h-[52px] rounded-[5px]' : 'w-[36px] h-[36px] rounded-[6px]'
            }
            style={{
              opacity: isAlbum && isArtworkHidden(albumCollection) ? 0 : 1,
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
      </Pressable>
      <View className='flex-row items-center gap-[2px]'>
        {!isAlbum && (
          <>
            <Pressable
              className='w-[36px] h-[44px] items-center justify-center'
              accessibilityRole='button'
              accessibilityLabel={`Descargar ${item.title}`}
              onPress={onDownload}
            >
              <Ionicons name='arrow-down' size={23} color={trackActionColor} />
            </Pressable>
            <Pressable
              className='w-[36px] h-[44px] items-center justify-center'
              accessibilityRole='button'
              accessibilityLabel={`${favorite ? 'Quitar de favoritos' : 'Agregar a favoritos'} ${item.title}`}
              accessibilityState={{
                selected: favorite,
              }}
              onPress={() => toggleFavorite(item.id)}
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
          className={
            isAlbum
              ? 'rounded-full items-center justify-center'
              : 'w-[36px] h-[44px] items-center justify-center'
          }
          style={
            isAlbum
              ? [
                  collectionRow ? GlossyStyles.button : GlossyStyles.translucentButton,
                  {
                    width: collectionRow ? TRACK_ACTION_WIDTH : 34,
                    height: collectionRow ? TRACK_ACTION_HEIGHT : 34,
                  },
                ]
              : undefined
          }
          accessibilityRole='button'
          accessibilityLabel={`Opciones de ${item.title}`}
          onPress={() =>
            onOptions({
              item,
              index,
            })
          }
        >
          <Ionicons
            name='ellipsis-horizontal'
            size={isAlbum ? (collectionRow ? 21 : 19) : 23}
            color={isAlbum ? Colors.primary : trackActionColor}
          />
        </Pressable>
      </View>
    </View>
  )
})

export function MusicList({
  items,
  collection,
  header,
  footer,
  emptyMessage,
  onItemSelect,
}: {
  items: MusicItem[]
  header?: ReactElement
  footer?: ReactElement
  emptyMessage?: string
  onItemSelect?: (item: MusicItem) => void
  collection?: {
    header: ReactElement
    footer: ReactElement
    fullWidthHeader?: boolean
    clampScrollStart?: boolean
    scrollOffset?: SharedValue<number>
    playingTrackId?: string
    onPlay: (index: number) => void
    trackMenuSource?: TrackMenuSource
  }
}) {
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
  const List = collection ? LegendList<MusicItem> : TabLegendList<MusicItem>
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
            getAlbumTracks(albumId).map((track, index) => [
              track.id,
              index + 1,
            ]),
          )
        : undefined,
    [
      albumId,
    ],
  )
  const collectionRow = collection !== undefined
  const collectionPlay = collection?.onPlay
  const keyExtractor = useCallback(
    (item: MusicItem, index: number) =>
      collectionRow ? `${item.id}:${index}` : `${isTrack(item) ? 'track' : 'album'}:${item.id}`,
    [
      collectionRow,
    ],
  )

  const selectItem = useCallback(
    (item: MusicItem, index: number) => {
      if (items[index] !== item) return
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
        openCollection(
          {
            kind: 'album',
            id: item.id,
          },
          item.artwork,
          5,
        )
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
    ],
  )

  const renderItem = useCallback(
    ({ item, index }: LegendListRenderItemProps<MusicItem>) => (
      <MusicRow
        item={item}
        index={index}
        trackNumber={albumTrackNumbers?.get(item.id)}
        collectionRow={collectionRow}
        playing={playingTrackId === item.id}
        onSelect={selectItem}
        onOptions={setMenuSelection}
        onDownload={openDownload}
        artworkRef={artworkRef}
        isArtworkHidden={isArtworkHidden}
      />
    ),
    [
      collectionRow,
      albumTrackNumbers,
      playingTrackId,
      selectItem,
      openDownload,
      artworkRef,
      isArtworkHidden,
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
                paddingBottom: 16,
              },
              style: {
                flex: 1,
              },
            }
          : {
              fadeEdges: true,
              ListHeaderComponent: header,
              ListFooterComponent: footer,
              contentContainerStyle: {
                paddingHorizontal: 22,
              },
            })}
        data={items}
        keyExtractor={keyExtractor}
        ListEmptyComponent={
          <Text className='font-inter-regular text-muted text-center p-[20px]'>
            {emptyMessage ?? (collection ? 'Sin canciones' : 'Sin resultados')}
          </Text>
        }
        renderItem={renderItem}
        extraData={renderItem}
        estimatedItemSize={albumTrackNumbers ? 55 : tracks.length === items.length ? 62 : 73}
        drawDistance={300}
        recycleItems
        maintainVisibleContentPosition={false}
      />
      <MusicItemMenu
        item={menuItem && !isTrack(menuItem) ? menuItem : undefined}
        actionLabel='Abrir álbum'
        icon='albums-outline'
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
        onClose={() => setMenuSelection(null)}
      />
      <OptionsMenu visible={downloadVisible} onClose={() => setDownloadVisible(false)}>
        <DownloadUnavailable onClose={() => setDownloadVisible(false)} />
      </OptionsMenu>
    </>
  )
}
