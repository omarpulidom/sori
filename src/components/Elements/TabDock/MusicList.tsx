import { Artwork } from '@/components/Elements/Artwork/Artwork'
import { Ionicons } from '@expo/vector-icons'
import { LegendList, type LegendListRenderItemProps } from '@legendapp/list/react-native'
import { memo, type ReactElement, useCallback, useEffect, useMemo, useState } from 'react'
import { Pressable, Text, View } from 'react-native'
import type { PlayerTrack } from '@/assets/mock/playerTracks'
import { Colors } from '@/components/colors'
import { useCollectionArtwork } from '@/components/Elements/CollectionTransition/CollectionTransition'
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
import { TabLegendList } from './DockContext'
import { MusicItemMenu } from './MusicItemMenu'

export type MusicItem = VinylAlbum | PlayerTrack

function isTrack(item: MusicItem): item is PlayerTrack {
  return 'albumId' in item
}

const MusicRow = memo(function MusicRow({
  item,
  index,
  collectionRow,
  playing,
  onSelect,
  onOptions,
  artworkRef,
  isArtworkHidden,
}: {
  item: MusicItem
  index: number
  collectionRow: boolean
  playing: boolean
  onSelect: (item: MusicItem, index: number) => void
  artworkRef: ReturnType<typeof useCollectionArtwork>['artworkRef']
  isArtworkHidden: ReturnType<typeof useCollectionArtwork>['isArtworkHidden']
  onOptions: (selection: { item: MusicItem; index: number }) => void
}) {
  const albumCollection = {
    kind: 'album' as const,
    id: item.id,
  }
  const isAlbum = !isTrack(item)
  return (
    <View className='flex-row items-center gap-[12px] py-[10px] border-b-hairline border-border'>
      <Pressable
        className='flex-1 flex-row items-center gap-[12px]'
        accessibilityRole='button'
        accessibilityLabel={`${isAlbum ? 'Abrir álbum' : playing ? 'Pausar' : 'Reproducir'} ${item.title}, ${item.artist}`}
        onPress={() => onSelect(item, index)}
      >
        <Artwork
          ref={isAlbum ? artworkRef(albumCollection) : undefined}
          source={item.artwork}
          size={52}
          className='w-[52px] h-[52px] rounded-[5px]'
          style={{
            opacity: isAlbum && isArtworkHidden(albumCollection) ? 0 : 1,
          }}
        />
        <View className='flex-1 min-w-0 gap-[4px]'>
          <Text className='font-inter-semibold text-[15px] text-primary' numberOfLines={1}>
            {item.title}
          </Text>
          <Text className='font-inter-regular text-[12px] text-muted' numberOfLines={1}>
            {item.artist}
          </Text>
        </View>
      </Pressable>
      <Pressable
        className='rounded-full items-center justify-center'
        style={[
          collectionRow ? GlossyStyles.button : GlossyStyles.translucentButton,
          {
            width: collectionRow ? TRACK_ACTION_WIDTH : 34,
            height: collectionRow ? TRACK_ACTION_HEIGHT : 34,
          },
        ]}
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
          size={collectionRow ? 21 : 19}
          color={Colors.primary}
        />
      </Pressable>
    </View>
  )
})

export function MusicList({
  items,
  collection,
  footer,
  emptyMessage,
  onItemSelect,
}: {
  items: MusicItem[]
  footer?: ReactElement
  emptyMessage?: string
  onItemSelect?: (item: MusicItem) => void
  collection?: {
    header: ReactElement
    footer: ReactElement
    playingTrackId?: string
    onPlay: (index: number) => void
    trackMenuSource?: TrackMenuSource
  }
}) {
  const [menuSelection, setMenuSelection] = useState<{
    item: MusicItem
    index: number
  } | null>(null)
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
        collectionRow={collectionRow}
        playing={playingTrackId === item.id}
        onSelect={selectItem}
        onOptions={setMenuSelection}
        artworkRef={artworkRef}
        isArtworkHidden={isArtworkHidden}
      />
    ),
    [
      collectionRow,
      playingTrackId,
      selectItem,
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
              ListFooterComponent: collection.footer,
              showsVerticalScrollIndicator: false,
              contentContainerStyle: {
                paddingHorizontal: 22,
                paddingBottom: 16,
              },
              style: {
                flex: 1,
              },
            }
          : {
              fadeEdges: true,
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
        estimatedItemSize={73}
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
        onClose={() => setMenuSelection(null)}
      />
    </>
  )
}
