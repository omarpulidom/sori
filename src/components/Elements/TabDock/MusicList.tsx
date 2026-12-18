import { Ionicons } from '@expo/vector-icons'
import { type ReactElement, useState } from 'react'
import { FlatList, Image, Pressable, Text, View } from 'react-native'
import type { PlayerTrack } from '@/assets/mock/playerTracks'
import { Colors } from '@/components/colors'
import { useCollectionArtwork } from '@/components/Elements/CollectionTransition/CollectionTransition'
import type { VinylAlbum } from '@/components/Elements/RecentVinyls/RecentVinyls'
import {
  TRACK_ACTION_HEIGHT,
  TRACK_ACTION_WIDTH,
} from '@/components/Elements/TrackWheel/TrackWheel'
import { GlossyStyles } from '@/components/glossyStyles'
import { usePlayerStore } from '@/store/player'
import { TabFlatList } from './DockContext'
import { MusicItemMenu } from './MusicItemMenu'

export type MusicItem = VinylAlbum | PlayerTrack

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
  }
}) {
  const [menuSelection, setMenuSelection] = useState<{
    item: MusicItem
    index: number
  } | null>(null)
  const menuItem = menuSelection?.item
  const currentTrack = usePlayerStore((state) => state.queue[state.trackIndex])
  const isPlaying = usePlayerStore((state) => state.isPlaying)
  const togglePlaying = usePlayerStore((state) => state.togglePlaying)
  const playQueue = usePlayerStore((state) => state.playQueue)
  const { artworkRef, openCollection, isArtworkHidden } = useCollectionArtwork()
  const playingTrackId = collection
    ? collection.playingTrackId
    : isPlaying
      ? currentTrack.id
      : undefined
  const List = collection ? FlatList<MusicItem> : TabFlatList<MusicItem>
  const tracks = items.filter((item): item is PlayerTrack => 'albumId' in item)

  function actionLabel(item: MusicItem) {
    if (!('albumId' in item)) return 'Abrir álbum'
    return playingTrackId === item.id ? 'Pausar' : 'Reproducir'
  }

  function selectItem(item: MusicItem, index: number) {
    if (items[index] !== item) return
    if ('albumId' in item) {
      const trackIndex = collection ? index : tracks.indexOf(item)
      if (trackIndex < 0) return
      if (collection) collection.onPlay(trackIndex)
      else if (currentTrack.id === item.id) togglePlaying()
      else playQueue(tracks, trackIndex)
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
  }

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
        keyExtractor={(item, index) =>
          collection ? `${item.id}:${index}` : `${'albumId' in item ? 'track' : 'album'}:${item.id}`
        }
        ListEmptyComponent={
          <Text className='font-inter-regular text-muted text-center p-[20px]'>
            {emptyMessage ?? (collection ? 'Sin canciones' : 'Sin resultados')}
          </Text>
        }
        renderItem={({ item, index }) => {
          const albumCollection = {
            kind: 'album' as const,
            id: item.id,
          }
          const isAlbum = !('albumId' in item)
          return (
            <View className='flex-row items-center gap-[12px] py-[10px] border-b-hairline border-border'>
              <Pressable
                className='flex-1 flex-row items-center gap-[12px]'
                accessibilityRole='button'
                accessibilityLabel={`${actionLabel(item)} ${item.title}, ${item.artist}`}
                onPress={() => selectItem(item, index)}
              >
                <Image
                  ref={isAlbum ? artworkRef(albumCollection) : undefined}
                  source={item.artwork}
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
                  GlossyStyles.button,
                  {
                    width: collection ? TRACK_ACTION_WIDTH : 34,
                    height: collection ? TRACK_ACTION_HEIGHT : 34,
                  },
                ]}
                accessibilityRole='button'
                accessibilityLabel={`Opciones de ${item.title}`}
                onPress={() =>
                  setMenuSelection({
                    item,
                    index,
                  })
                }
              >
                <Ionicons
                  name='ellipsis-horizontal'
                  size={collection ? 21 : 19}
                  color={Colors.primary}
                />
              </Pressable>
            </View>
          )
        }}
      />
      <MusicItemMenu
        item={menuItem}
        actionLabel={menuItem ? actionLabel(menuItem) : ''}
        icon={
          menuItem && 'albumId' in menuItem
            ? playingTrackId === menuItem.id
              ? 'pause-outline'
              : 'play-outline'
            : 'albums-outline'
        }
        onClose={() => setMenuSelection(null)}
        onSelect={() => {
          setMenuSelection(null)
          if (menuSelection) selectItem(menuSelection.item, menuSelection.index)
        }}
      />
    </>
  )
}
