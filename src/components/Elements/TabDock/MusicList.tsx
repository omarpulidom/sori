import { Ionicons } from '@expo/vector-icons'
import {
  LegendList,
  type LegendListRef,
  type LegendListRenderItemProps,
} from '@legendapp/list/react-native'
import type { AnimatedLegendListProps } from '@legendapp/list/reanimated'
import { useIsFocused } from 'expo-router'
import { memo, type ReactElement, useCallback, useEffect, useMemo, useState } from 'react'
import {
  Pressable,
  type ScrollView,
  type ScrollViewProps,
  Text,
  useWindowDimensions,
  View,
} from 'react-native'
import {
  type SharedValue,
  scrollTo,
  useAnimatedReaction,
  useAnimatedRef,
  useSharedValue,
} from 'react-native-reanimated'
import { useReleasePrefetch } from '@/api/Catalog/Catalog.ReleasePrefetch'
import type { CatalogItem } from '@/api/Catalog/Catalog.Schemas'
import { Colors } from '@/components/colors'
import { Artwork } from '@/components/Elements/Artwork/Artwork'
import {
  type Collection,
  useCollectionArtwork,
} from '@/components/Elements/CollectionTransition/CollectionTransition'
import { DownloadTrackControl } from '@/components/Elements/Downloads/DownloadControls'
import { MenuAction, MenuDivider } from '@/components/Elements/OptionsMenu/OptionsMenu'
import {
  type TrackMenuSource,
  TrackOptionsMenu,
} from '@/components/Elements/OptionsMenu/TrackOptionsMenu'
import { useMenuTiming } from '@/components/Elements/OptionsMenu/useMenuTiming'
import {
  type PlaybackIndicatorState,
  playbackIndicatorLabel,
  playbackIndicatorState,
} from '@/components/Elements/PlaybackIndicator'
import type { VinylAlbum } from '@/components/Elements/RecentVinyls/RecentVinyls'
import {
  TRACK_ACTIONS_CLASS,
  TRACK_DETAILS_CLASS,
  TRACK_ROW_CLASS,
  TRACK_ROW_HEIGHT,
  TRACK_ROW_INSET,
  TrackFavoriteButton,
  TrackRowDetails,
} from '@/components/Elements/TrackRowDetails'
import { catalogCredit, useTranslation } from '@/lib/i18n'
import { getAlbumTracks, type PlayerTrack } from '@/lib/musicData'
import { usePlayerStore } from '@/store/player'
import { useTrackDownloads } from '@/store/trackDownloads'
import { useTrackLibrary, useTrackLibraryStatus } from '@/store/trackLibrary'
import { TabLegendList } from './DockContext'
import { MusicItemMenu } from './MusicItemMenu'

type MusicListCollection = VinylAlbum & {
  collectionKind: 'artist' | 'playlist'
}

export type MusicItem = VinylAlbum | PlayerTrack | MusicListCollection

const COLLECTION_LIST_INSET = TRACK_ROW_INSET
const COLLECTION_ROW_HEIGHT = 73

// The add glyph is narrower than the heart at the same font size.
const trackAddIconSize = 30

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
    view: item.collectionView,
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
  loading,
  playing,
  playback,
  animatePlayback,
  onSelect,
  onOptions,
  artworkRef,
  isArtworkHidden,
  added,
  searchReleases,
}: {
  item: MusicItem
  added?: boolean
  searchReleases?: readonly CatalogItem[]
  index: number
  trackNumber?: number
  height?: number
  loading: boolean
  playing: boolean
  playback?: PlaybackIndicatorState
  animatePlayback: boolean
  onSelect: (item: MusicItem, index: number) => void
  artworkRef: ReturnType<typeof useCollectionArtwork>['artworkRef']
  isArtworkHidden: ReturnType<typeof useCollectionArtwork>['isArtworkHidden']
  onOptions: (selection: { item: MusicItem; index: number }) => void
}) {
  const t = useTranslation()

  const albumCollection = itemCollection(item)
  const isAlbum = !isTrack(item)
  const linkArtists = !isAlbum && added === undefined && !!item.catalogItem?.artists?.length
  const playbackLabel = playback ? `, ${t(playbackIndicatorLabel(playback))}` : ''
  const selection = {
    accessibilityRole: 'button' as const,
    accessibilityLabel: `${isAlbum ? (albumCollection.kind === 'artist' ? t('Ir al artista') : albumCollection.kind === 'playlist' ? t('Ir a la playlist') : t('Ir al álbum')) : added !== undefined ? (added ? t('Agregada a la playlist') : t('Agregar a playlist')) : loading ? t('Cargando audio') : playing ? t('Pausar') : t('Reproducir')} ${item.title}, ${catalogCredit(t, item)}${playbackLabel}`,
    onPress: () => onSelect(item, index),
  }
  const downloadedIds = useTrackDownloads((state) => state.trackIds)
  const { inLibrary, favorite, downloaded } = useTrackLibraryStatus(
    !isAlbum ? item : undefined,
    downloadedIds,
  )
  const setMembership = useTrackLibrary((state) => state.setMembership)
  const toggleFavorite = useTrackLibrary((state) => state.toggleFavorite)
  return (
    <View
      className={
        isAlbum
          ? 'flex-row items-center gap-[12px] py-[10px] border-b-hairline border-border'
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
      {linkArtists ? (
        <View className={TRACK_DETAILS_CLASS}>
          <Pressable {...selection} className='absolute inset-0' />
          <TrackRowDetails
            track={item}
            trackNumber={trackNumber}
            playback={playback}
            animatePlayback={animatePlayback}
            linkArtists
          />
        </View>
      ) : (
        <Pressable
          {...selection}
          className={
            isAlbum ? 'flex-1 min-w-0 flex-row items-center gap-[12px]' : TRACK_DETAILS_CLASS
          }
        >
          {!isAlbum ? (
            <TrackRowDetails
              track={item}
              trackNumber={trackNumber}
              playback={playback}
              animatePlayback={animatePlayback}
            />
          ) : (
            <>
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
              <View className='flex-1 min-w-0 gap-[4px]'>
                <Text className='font-inter-semibold text-[15px] text-primary' numberOfLines={1}>
                  {item.title}
                </Text>
                <Text className='font-inter-regular text-[12px] text-muted' numberOfLines={1}>
                  {catalogCredit(t, item)}
                </Text>
              </View>
            </>
          )}
        </Pressable>
      )}
      {added !== undefined ? (
        <Pressable
          className='w-[36px] h-[44px] items-center justify-center'
          accessibilityRole='button'
          accessibilityLabel={added ? t('Agregada a la playlist') : t('Agregar a la playlist')}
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
        <View className={TRACK_ACTIONS_CLASS}>
          {!isAlbum && (
            <>
              {!downloaded &&
                (inLibrary ? (
                  <DownloadTrackControl track={item} color={Colors.trackAction} />
                ) : (
                  <Pressable
                    className='w-[36px] h-[44px] items-center justify-center'
                    accessibilityRole='button'
                    accessibilityLabel={t('Agregar a biblioteca {title}', {
                      title: item.title,
                    })}
                    onPress={() => setMembership(item.id, true, item.catalogItem, searchReleases)}
                  >
                    <Ionicons name='add' size={trackAddIconSize} color={Colors.trackAction} />
                  </Pressable>
                ))}
              <TrackFavoriteButton
                title={item.title}
                favorite={favorite}
                onPress={() => toggleFavorite(item.id, item.catalogItem)}
              />
            </>
          )}
          <Pressable
            className='w-[36px] h-[44px] items-center justify-center'
            accessibilityRole='button'
            accessibilityLabel={t('Opciones de {title}', {
              title: item.title,
            })}
            onPress={() =>
              onOptions({
                item,
                index,
              })
            }
          >
            <Ionicons name='ellipsis-horizontal' size={23} color={Colors.trackAction} />
          </Pressable>
        </View>
      )}
    </View>
  )
})

export function MusicList({
  listRef,
  initialScrollOffset,
  items,
  collection,
  header,
  footer,
  emptyMessage,
  emptyContent,
  onItemSelect,
  onRemoveRecentSearch,
  onEndReached,
  topFadeHeight,
  topInset,
  onChooseCatalogSong,
  addedCatalogIds,
  recycleItems = true,
  keyboardDismissMode,
  searchReleases,
}: {
  listRef?: React.Ref<LegendListRef>
  initialScrollOffset?: number
  items: MusicItem[]
  header?: ReactElement
  footer?: ReactElement
  emptyMessage?: string
  emptyContent?: ReactElement
  onItemSelect?: (item: MusicItem) => void
  onRemoveRecentSearch?: (item: CatalogItem) => void
  onEndReached?: () => void
  topFadeHeight?: number
  topInset?: number
  onChooseCatalogSong?: (item: CatalogItem) => void
  addedCatalogIds?: ReadonlySet<string>
  recycleItems?: boolean
  keyboardDismissMode?: ScrollViewProps['keyboardDismissMode']
  searchReleases?: readonly CatalogItem[]
  collection?: {
    header: ReactElement
    footer: ReactElement
    fullWidthHeader?: boolean
    clampScrollStart?: boolean
    scrollOffset?: SharedValue<number>
    bottomPadding?: number
    currentIndex?: number
    onPlay: (index: number) => void
    trackMenuSource?: TrackMenuSource
  }
}) {
  const t = useTranslation()

  const { fontScale } = useWindowDimensions()
  const scrollRef = useAnimatedRef<ScrollView>()
  const clampScrollStart = collection?.clampScrollStart ?? false
  const collectionScrollOffset = collection?.scrollOffset
  const trackScrollOffset = clampScrollStart || collectionScrollOffset !== undefined
  const scrollOffset = useSharedValue(0)
  const nativeScrollRef =
    scrollRef as unknown as AnimatedLegendListProps<MusicItem>['refScrollView']
  useAnimatedReaction(
    () => scrollOffset.value,
    (offset) => {
      if (collectionScrollOffset) collectionScrollOffset.value = Math.max(0, offset)
      if (clampScrollStart && offset < 0) scrollTo(scrollRef, 0, 0, false)
    },
  )

  const collectionRow = collection !== undefined
  const collectionPlay = collection?.onPlay
  const keyExtractor = useCallback(
    (item: MusicItem, index: number) =>
      collectionRow
        ? (collection?.trackMenuSource?.kind === 'album' && isTrack(item) && item.albumRowKey) ||
          `${item.id}:${index}`
        : `${isTrack(item) ? 'track' : itemCollection(item).kind}:${item.id}`,
    [
      collectionRow,
      collection?.trackMenuSource?.kind,
    ],
  )
  const [menuSelection, setMenuSelection] = useState<{
    item: MusicItem
    index: number
  } | null>(null)
  const currentMenuItem = menuSelection ? items[menuSelection.index] : undefined
  const menuItem =
    menuSelection &&
    currentMenuItem &&
    keyExtractor(currentMenuItem, menuSelection.index) ===
      keyExtractor(menuSelection.item, menuSelection.index)
      ? currentMenuItem
      : undefined
  const menuTiming = useMenuTiming(!!(menuItem && isTrack(menuItem)))
  const openOptions = useCallback(
    (selection: { item: MusicItem; index: number }) => {
      if (isTrack(selection.item)) menuTiming.start()
      setMenuSelection(selection)
    },
    [
      menuTiming,
    ],
  )
  const recentSearchItem = menuItem?.catalogItem
  const recentSearchAction =
    onRemoveRecentSearch && recentSearchItem ? (
      <>
        <MenuDivider />
        <MenuAction
          destructive
          icon='trash-outline'
          label={t('Eliminar de búsquedas recientes')}
          onPress={() => {
            setMenuSelection(null)
            onRemoveRecentSearch(recentSearchItem)
          }}
        />
      </>
    ) : undefined
  useEffect(() => {
    if (menuSelection && !menuItem) setMenuSelection(null)
  }, [
    menuSelection,
    menuItem,
  ])
  const currentTrackId = usePlayerStore((state) => state.queue[state.trackIndex]?.id)
  const playbackState = usePlayerStore((state) =>
    playbackIndicatorState(state.isPlaying, state.playRequested),
  )
  const focused = useIsFocused()
  const { artworkRef, openCollection, isArtworkHidden } = useCollectionArtwork()
  const queueRowIndex = collection?.currentIndex
  const currentRowIndex = useMemo(
    () => queueRowIndex ?? items.findIndex((item) => isTrack(item) && item.id === currentTrackId),
    [
      queueRowIndex,
      items,
      currentTrackId,
    ],
  )
  const List = onChooseCatalogSong ? LegendList<MusicItem> : TabLegendList<MusicItem>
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
      return TRACK_ROW_HEIGHT
    },
    [
      fontScale,
      getItemType,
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
          if (player.queue[player.trackIndex]?.id === item.id) player.toggleTrackRow()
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
    ({ item, index }: LegendListRenderItemProps<MusicItem>) => {
      const playback = !onChooseCatalogSong && index === currentRowIndex ? playbackState : undefined
      const controlsCurrent = !collectionRow || queueRowIndex === index
      return (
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
          loading={controlsCurrent && playback === 'loading'}
          playing={controlsCurrent && playback === 'playing'}
          playback={playback}
          animatePlayback={focused && playback === 'playing'}
          onSelect={selectItem}
          onOptions={openOptions}
          artworkRef={artworkRef}
          isArtworkHidden={isArtworkHidden}
          searchReleases={searchReleases}
        />
      )
    },
    [
      openOptions,
      albumTrackNumbers,
      getFixedItemSize,
      collectionRow,
      queueRowIndex,
      currentRowIndex,
      playbackState,
      focused,
      selectItem,
      artworkRef,
      isArtworkHidden,
      onChooseCatalogSong,
      addedCatalogIds,
      searchReleases,
    ],
  )

  const [visibleTracks, setVisibleTracks] = useState<PlayerTrack[]>([])
  const onViewableItemsChanged = useCallback(
    ({
      viewableItems,
    }: {
      viewableItems: {
        item: MusicItem
      }[]
    }) => {
      const visible = viewableItems.map((row) => row.item).filter(isTrack)
      setVisibleTracks((old) =>
        old.length === visible.length && old.every((item, i) => item === visible[i])
          ? old
          : visible,
      )
    },
    [],
  )
  useReleasePrefetch(!focused || onChooseCatalogSong || albumId ? undefined : visibleTracks)
  const listProps = {
    onViewableItemsChanged,
    data: items,
    onEndReached,
    keyboardShouldPersistTaps: 'handled' as const,
    keyboardDismissMode,
    keyExtractor,
    getItemType,
    getFixedItemSize,
    experimental_hideItemsUntilMeasured: fontScale > 1,
    ListEmptyComponent: emptyContent ?? (
      <Text className='font-inter-regular text-muted text-center p-[20px]'>
        {emptyMessage ?? (collection ? t('Sin canciones') : t('Sin resultados'))}
      </Text>
    ),
    renderItem,
    extraData: renderItem,
    estimatedItemSize: tracks.length === items.length ? TRACK_ROW_HEIGHT : COLLECTION_ROW_HEIGHT,
    drawDistance: 300,
    recycleItems,
    maintainVisibleContentPosition: false,
  }

  return (
    <>
      {collection ? (
        <TabLegendList
          {...listProps}
          topInset={topInset}
          ListHeaderComponent={collection.header}
          ListHeaderComponentStyle={
            collection.fullWidthHeader
              ? {
                  marginHorizontal: -COLLECTION_LIST_INSET,
                }
              : undefined
          }
          ListFooterComponent={collection.footer}
          contentInsetAdjustmentBehavior={
            collection.fullWidthHeader || topInset ? 'never' : undefined
          }
          refScrollView={trackScrollOffset ? nativeScrollRef : undefined}
          scrollOffset={trackScrollOffset ? scrollOffset : undefined}
          contentContainerStyle={{
            paddingHorizontal: COLLECTION_LIST_INSET,
            paddingBottom: 16 + (collection.bottomPadding ?? 0),
          }}
        />
      ) : (
        <List
          ref={listRef}
          initialScrollOffset={initialScrollOffset}
          {...listProps}
          fadeEdges
          topFadeHeight={topFadeHeight}
          topInset={topInset}
          ListHeaderComponent={header}
          ListFooterComponent={footer}
          contentContainerStyle={{
            paddingHorizontal: 22,
          }}
        />
      )}
      <MusicItemMenu
        additionalActions={recentSearchAction}
        item={menuItem && !isTrack(menuItem) ? menuItem : undefined}
        kind={menuItem ? itemCollection(menuItem).kind : undefined}
        actionLabel={
          menuItem && itemCollection(menuItem).kind === 'artist'
            ? t('Ir al artista')
            : menuItem && itemCollection(menuItem).kind === 'playlist'
              ? t('Ir a la playlist')
              : t('Ir al álbum')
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
        onShow={menuTiming.shown}
        additionalActions={recentSearchAction}
        track={menuItem && isTrack(menuItem) ? menuItem : undefined}
        source={collection?.trackMenuSource}
        showFavorite={false}
        showAddToLibrary={false}
        onClose={() => setMenuSelection(null)}
      />
    </>
  )
}
