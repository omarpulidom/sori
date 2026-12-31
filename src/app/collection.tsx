import { Ionicons } from '@expo/vector-icons'
import {
  type Href,
  router,
  useFocusEffect,
  useIsFocused,
  useLocalSearchParams,
  useNavigation,
  usePreventRemove,
} from 'expo-router'
import { type ReactElement, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  Alert,
  Keyboard,
  Platform,
  Pressable,
  ScrollView,
  Text,
  useWindowDimensions,
  View,
} from 'react-native'
import Animated, {
  useAnimatedReaction,
  useAnimatedStyle,
  useDerivedValue,
  useSharedValue,
} from 'react-native-reanimated'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { scheduleOnRN } from 'react-native-worklets'
import { preferAlbumTrackAudio } from '@/api/Catalog/Catalog.AlbumTracks'
import { CatalogHooks, mergeCatalogItems } from '@/api/Catalog/Catalog.Hooks'
import {
  type CatalogDetail,
  type CatalogItem,
  CatalogItemSchema,
} from '@/api/Catalog/Catalog.Schemas'
import { Colors } from '@/components/colors'
import { ArtistCredit } from '@/components/Elements/ArtistCredit'
import { ArtistReleases } from '@/components/Elements/ArtistReleases/ArtistReleases'
import { CatalogCollection } from '@/components/Elements/Catalog/CatalogCollection'
import { CatalogLoading } from '@/components/Elements/Catalog/CatalogLoading'
import { CatalogStatus } from '@/components/Elements/Catalog/CatalogStatus'
import { PlaylistAddMusic } from '@/components/Elements/Catalog/PlaylistAddMusic'
import {
  COLLECTION_ACTION_SIZE,
  CollectionActions,
  SongActions,
  SongListActions,
} from '@/components/Elements/CollectionHero/CollectionActions'
import { CollectionBackButton } from '@/components/Elements/CollectionHero/CollectionBackButton'
import {
  CollectionHero,
  CollectionHeroEditableTitle,
  CollectionHeroTitle,
  CollectionHeroToolbar,
  useCollectionHeroMotion,
} from '@/components/Elements/CollectionHero/CollectionHero'
import { CollectionCover } from '@/components/Elements/CollectionTransition/CollectionCover'
import { useDownloadSummary } from '@/components/Elements/Downloads/DownloadControls'
import { LocalBackGesture } from '@/components/Elements/LocalBackGesture'
import { AlbumOptions } from '@/components/Elements/OptionsMenu/AlbumOptions'
import { AddToPlaylistOptions } from '@/components/Elements/OptionsMenu/CollectionMenuActions'
import { MenuDivider, OptionsMenu } from '@/components/Elements/OptionsMenu/OptionsMenu'
import { PlaylistOptions } from '@/components/Elements/OptionsMenu/PlaylistOptions'
import { SortOptions } from '@/components/Elements/OptionsMenu/SortOptions'
import type { TrackMenuSource } from '@/components/Elements/OptionsMenu/TrackOptionsMenu'
import { PlaylistCoverEditButton } from '@/components/Elements/RecentPlaylists/PlaylistCover'
import {
  type ReorderableTrackEntry,
  ReorderableTrackList,
} from '@/components/Elements/ReorderableTrackList'
import {
  LIST_EDGE_BACKDROP_HEIGHT,
  MUSIC_LIST_HEADER_CONTENT_HEIGHT,
  MUSIC_LIST_HEADER_FADE_HEIGHT,
  ScrollEdgeBackdrop,
} from '@/components/Elements/ScrollEdgeBackdrop'
import {
  DOCK_HEIGHT,
  DockProvider,
  getDockBottomOffset,
  TAB_HEIGHT,
  useTabDock,
} from '@/components/Elements/TabDock/DockContext'
import { CollectionDock } from '@/components/Elements/TabDock/FloatingTabBar'
import { MusicList } from '@/components/Elements/TabDock/MusicList'
import { CollectionSummary } from '@/components/Elements/TrackWheel/CollectionSummary'
import { CurveArtworkBackdrop } from '@/components/Elements/TrackWheel/CurveArtworkBackdrop'
import { SongLayoutOptions } from '@/components/Elements/TrackWheel/SongLayoutOptions'
import { TrackWheel } from '@/components/Elements/TrackWheel/TrackWheel'
import { GlossyStyles } from '@/components/glossyStyles'
import { refreshLibraryArtwork } from '@/lib/artworkCache'
import { backFromCollection, useBackWhenUnavailable } from '@/lib/collectionNavigation'
import { diagnostic } from '@/lib/diagnostics'
import { catalogCredit, knownMessage, useTranslation } from '@/lib/i18n'
import { preferKnownAlbumAudio } from '@/lib/knownAlbumAudio'
import {
  catalogAlbum,
  catalogAlbumTrack,
  catalogTrack,
  getAlbumTracks,
  getPlaylistEditRows,
  getPlaylistTracks,
  readAlbumItem,
  readArtistItem,
} from '@/lib/musicData'
import { getMusicRepository } from '@/lib/musicDb/database'
import { sortSongs } from '@/lib/musicSorting'
import {
  pickPlaylistArtwork,
  playlistArtwork,
  removePlaylistArtwork,
  savePlaylistArtwork,
} from '@/lib/playlistArtwork'
import { confirmedRecording } from '@/lib/recordingIdentity'
import { useVisibleStore } from '@/lib/useVisibleStore'
import { useAlbumLibrary } from '@/store/albumLibrary'
import { useArtistLibrary } from '@/store/artistLibrary'
import { usePlayerStore } from '@/store/player'
import { usePlaylistStore } from '@/store/playlists'
import { useTrackDownloads } from '@/store/trackDownloads'
import { useCatalogVersion, useLibraryAlbumContents } from '@/store/trackLibrary'
import { type CollectionLayout, useViewPreferences } from '@/store/viewPreferences'

const ACTION_GAP = 12
const CURVE_HEADER_TITLE_INSET = 64
const CURVE_HEADER_TRAILING_INSET = 24
const CURVE_HEADER_TITLE_TOP = 12
const CURVE_HEADER_TEXT_SLOT_HEIGHT = 56
const CURVE_METADATA_GAP = 5

type CollectionParams = {
  kind: string
  id: string
  view?: string
  catalogItem?: string
  cacheDetail?: string
}

export default function CollectionScreen() {
  return (
    <DockProvider>
      <CollectionScreenContent />
    </DockProvider>
  )
}

function CollectionScreenContent() {
  const params = useLocalSearchParams<CollectionParams>()
  if (params.catalogItem) {
    const parsed = (() => {
      try {
        return CatalogItemSchema.safeParse(JSON.parse(params.catalogItem))
      } catch {
        return undefined
      }
    })()
    if (parsed?.success) {
      const item = parsed.data
      if (item.kind === 'song') return <CatalogCollection key={item.id} item={item} />
      return (
        <RemoteCollectionContent
          key={`${item.kind}:${item.id}:${params.view ?? ''}`}
          item={item}
          view={params.view}
          cacheDetail={params.cacheDetail === '1'}
        />
      )
    }
  }
  if (params.kind === 'playlist' && params.view === 'add')
    return <PlaylistAddMusic id={params.id} />
  const savedItem =
    params.kind === 'album'
      ? readAlbumItem(params.id)
      : params.kind === 'artist'
        ? readArtistItem(params.id)
        : undefined
  if (savedItem)
    return (
      <RemoteCollectionContent
        key={`${savedItem.kind}:${savedItem.id}:${params.view ?? ''}`}
        item={savedItem}
        view={params.view}
        cacheDetail={params.cacheDetail === '1'}
      />
    )
  return <CollectionContent key={`${params.kind}:${params.id}:${params.view ?? ''}`} {...params} />
}

function reconcileAlbumTracks(albumId: string, remoteTracks?: readonly CatalogItem[]) {
  const savedTracks = getMusicRepository().readAlbumCatalogTracks(albumId)
  const tracks = remoteTracks?.some((track) => track.kind === 'song') ? remoteTracks : savedTracks
  const items = tracks.map((track) =>
    preferKnownAlbumAudio(preferAlbumTrackAudio(track, savedTracks)),
  )
  return {
    items,
    updated: items.some((track, index) => track !== tracks[index]),
  }
}

function RemoteCollectionContent({
  item,
  view,
  cacheDetail,
}: {
  item: CatalogItem
  view?: string
  cacheDetail: boolean
}) {
  const albumSaved = useAlbumLibrary(
    (state) =>
      item.kind === 'album' &&
      (view === 'library' ||
        state.addedAtById[item.id] !== undefined ||
        state.favoriteIds.includes(item.id)),
  )
  const artistSaved = useArtistLibrary(
    (state) =>
      item.kind === 'artist' &&
      (state.addedAtById[item.id] !== undefined || state.favoriteIds.includes(item.id)),
  )
  const recentlyPlayed = usePlayerStore((state) =>
    state.recentlyPlayed.some((entry) => entry.kind === item.kind && entry.id === item.id),
  )
  const {
    detail,
    data: resolvedDetail,
    isPersistedData,
    isPreview,
  } = CatalogHooks.useCollectionDetail(
    item,
    cacheDetail || albumSaved || artistSaved || recentlyPlayed,
  )
  const [openedAt] = useState(() => performance.now())
  const measured = useRef(false)
  useEffect(() => {
    if (!resolvedDetail || measured.current) return
    measured.current = true
    diagnostic('catalog', 'collection_content_ready', {
      operation: item.kind,
      elapsedMs: performance.now() - openedAt,
      itemCount: resolvedDetail.items.length,
      stage: isPreview ? 'preview' : 'detail',
    })
  }, [
    resolvedDetail,
    item.kind,
    openedAt,
    isPreview,
  ])
  const freshDetail = isPersistedData || isPreview ? undefined : resolvedDetail
  const remoteItems = resolvedDetail?.items
  const focused = useIsFocused()
  const navigation = useNavigation()
  const catalogVersion = useCatalogVersion(focused)
  // biome-ignore lint/correctness/useExhaustiveDependencies: A newly cached album recording can replace a video in an open detail.
  const albumTrackList = useMemo(
    () => (item.kind === 'album' ? reconcileAlbumTracks(item.id, remoteItems) : undefined),
    [
      item.id,
      item.kind,
      remoteItems,
      catalogVersion,
    ],
  )
  useEffect(() => {
    if (isPreview) return
    if (item.kind === 'album' && albumSaved) {
      const { items, updated } = reconcileAlbumTracks(item.id, freshDetail?.items)
      const repository = getMusicRepository()
      if (items.length && (freshDetail || updated)) {
        if (repository.rememberAlbum(freshDetail?.item ?? item, items)) refreshLibraryArtwork()
      } else if (freshDetail) {
        repository.rememberCatalogItem(freshDetail.item)
        refreshLibraryArtwork()
      }
    } else if (freshDetail && artistSaved) {
      getMusicRepository().rememberCatalogItem(freshDetail.item)
      refreshLibraryArtwork()
    }
  }, [
    freshDetail,
    isPreview,
    albumSaved,
    artistSaved,
    item,
  ])
  const songs = CatalogHooks.useArtistSongs(
    item.kind === 'artist' && view === 'songs' ? item : null,
  )
  const remote = useMemo(
    () => ({
      ...resolvedDetail,
      item: resolvedDetail?.item ?? item,
      items: songs.data
        ? mergeCatalogItems(songs.data.pages.flatMap((page) => page.items))
        : (albumTrackList?.items ?? resolvedDetail?.items ?? []),
    }),
    [
      resolvedDetail,
      item,
      songs.data,
      albumTrackList,
    ],
  )
  const viewingSongs = item.kind === 'artist' && view === 'songs'
  const loading = viewingSongs
    ? !songs.data && (songs.isPending || songs.isFetching)
    : (!resolvedDetail || isPreview) && detail.isFetching
  const error = detail.isError || (viewingSongs && songs.isError && !songs.isFetchNextPageError)
  const { hasNextPage, isFetching, isFetchNextPageError, fetchNextPage } = songs
  const loadMore = useCallback(() => {
    if (navigation.isFocused() && hasNextPage && !isFetching && !isFetchNextPageError)
      void fetchNextPage({
        cancelRefetch: false,
      })
  }, [
    navigation,
    hasNextPage,
    isFetching,
    isFetchNextPageError,
    fetchNextPage,
  ])
  function retry() {
    if (detail.isError) void detail.refetch()
    if (viewingSongs && songs.isError) void songs.refetch()
  }
  const summaryComplete = viewingSongs
    ? songs.isSuccess && !songs.hasNextPage && !songs.isFetchingNextPage
    : !!resolvedDetail && !isPreview
  const pageStatus = songs.isFetchNextPageError ? (
    <CatalogStatus
      message='No se pudieron cargar más canciones'
      onRetry={() =>
        void songs.fetchNextPage({
          cancelRefetch: false,
        })
      }
    />
  ) : undefined
  return (
    <CollectionContent
      kind={item.kind}
      id={item.id}
      view={view}
      remote={remote}
      remoteReady={resolvedDetail !== undefined}
      remoteLoading={loading}
      remoteError={error}
      remoteRetry={retry}
      remoteLoadMore={
        focused && viewingSongs && songs.hasNextPage && !songs.isFetchNextPageError
          ? loadMore
          : undefined
      }
      remotePageError={pageStatus}
      remoteLoadingPage={viewingSongs && songs.isFetchingNextPage}
      summaryComplete={summaryComplete}
    />
  )
}

function CollectionContent({
  kind,
  id,
  view,
  remote,
  remoteReady,
  remoteLoading,
  remoteError,
  remoteRetry,
  remoteLoadMore,
  remotePageError,
  remoteLoadingPage,
  summaryComplete,
}: CollectionParams & {
  remote?: CatalogDetail
  remoteReady?: boolean
  remoteLoading?: boolean
  remoteError?: boolean
  remoteRetry?: () => void
  remoteLoadMore?: () => void
  remotePageError?: ReactElement
  remoteLoadingPage?: boolean
  summaryComplete?: boolean
}) {
  const t = useTranslation()

  const remoteItem = remote?.item
  const album = useMemo(
    () =>
      kind === 'album'
        ? remoteItem
          ? {
              ...catalogAlbum(remoteItem),
              year: remoteItem.year,
            }
          : undefined
        : undefined,
    [
      kind,
      remoteItem,
    ],
  )
  const artist = useMemo(
    () =>
      kind === 'artist'
        ? remoteItem
          ? {
              id: remoteItem.id,
              name: remoteItem.title,
              artwork: catalogAlbum(remoteItem).artwork,
            }
          : undefined
        : undefined,
    [
      kind,
      remoteItem,
    ],
  )
  const artistSongs = !!artist && view === 'songs'
  const artistDetail = !!artist && !artistSongs
  const localPlaylist = usePlaylistStore((state) =>
    kind === 'playlist'
      ? state.playlists.find(
          (item) => item.id === (remoteItem ? `youtube-music:playlist:${id}` : id),
        )
      : undefined,
  )
  const remoteTracks = useMemo(
    () =>
      remote?.items
        .filter((item) => item.kind === 'song')
        .map((track, index) =>
          remote.item.kind === 'album'
            ? {
                ...catalogAlbumTrack(track, remote.item),
                albumRowKey: `album:${remote.item.id}:${index}`,
                albumTrackNumber: index + 1,
              }
            : catalogTrack(track),
        ),
    [
      remote,
    ],
  )
  const playlist = useMemo(
    () =>
      localPlaylist ??
      (kind === 'playlist' && remoteItem
        ? {
            id: `youtube-music:playlist:${id}`,
            title: remoteItem.title,
            trackIds: [],
            addedAt: 0,
            updatedAt: 0,
            lastPlayedAt: 0,
          }
        : undefined),
    [
      kind,
      id,
      localPlaylist,
      remoteItem,
    ],
  )
  const saveCatalogPlaylist = usePlaylistStore((state) => state.saveCatalogPlaylist)
  const remoteReleases = useMemo(
    () =>
      remote?.items
        .filter((item) => item.kind === 'album')
        .map((item) => ({
          ...catalogAlbum(item),
          releaseType: item.releaseType,
        })),
    [
      remote,
    ],
  )
  function ensurePlaylist() {
    if (!playlist || (remoteItem && !localPlaylist && !remoteReady)) return undefined
    if (localPlaylist?.removedFromLibrary)
      usePlaylistStore.getState().restoreToLibrary(localPlaylist.id)
    else if (remoteItem && !localPlaylist)
      return saveCatalogPlaylist(remoteItem, remote?.items ?? [])
    return playlist.id
  }
  const trackMenuSource: TrackMenuSource | undefined = playlist
    ? {
        kind: 'playlist',
        id: playlist.id,
      }
    : album
      ? {
          kind: 'album',
          id: album.id,
        }
      : artistDetail && artist
        ? {
            kind: 'artist',
            id: artist.id,
          }
        : undefined
  const markPlayed = usePlaylistStore((state) => state.markPlayed)
  const queue = usePlayerStore((state) => state.queue)
  const trackIndex = usePlayerStore((state) => state.trackIndex)
  const isPlaying = usePlayerStore((state) => state.isPlaying)
  const toggleTrackRow = usePlayerStore((state) => state.toggleTrackRow)
  const playQueue = usePlayerStore((state) => state.playQueue)
  const playQueueTrack = usePlayerStore((state) => state.playQueueTrack)
  const playShuffled = usePlayerStore((state) => state.playShuffled)
  const clearShuffle = usePlayerStore((state) => state.clearShuffle)
  const shuffleOrder = usePlayerStore((state) => state.shuffleOrder)
  const insets = useSafeAreaInsets()
  const { width, height } = useWindowDimensions()
  const safeWidth = width - insets.left - insets.right
  const menuTop = insets.top + 58
  const [menu, setMenu] = useState<'options' | 'addToPlaylist' | null>(null)
  const [playlistEdit, setPlaylistEdit] = useState<
    | {
        id: string
        title: string
        draftUri?: string
        removeArtwork?: boolean
      }
    | undefined
  >(() =>
    view === 'edit' && localPlaylist && !localPlaylist.removedFromLibrary
      ? {
          id: localPlaylist.id,
          title: localPlaylist.title,
        }
      : undefined,
  )
  const [editAction, setEditAction] = useState<'cover' | 'save'>()
  const editBusy = !!editAction
  const editingPlaylist = playlistEdit !== undefined
  const albumInLibrary = useAlbumLibrary(
    (state) => !!album && state.addedAtById[album.id] !== undefined,
  )
  const addAlbum = useAlbumLibrary((state) => state.addAlbum)
  const playlistInLibrary = !!localPlaylist && !localPlaylist.removedFromLibrary
  const requestDownloads = useTrackDownloads((state) => state.request)
  const removeDownload = useTrackDownloads((state) => state.remove)
  const collectionFocused = useIsFocused()
  const downloadedIds = useVisibleStore(
    collectionFocused,
    useTrackDownloads,
    (state) => state.trackIds,
  )
  const libraryAlbumView = !!album && view === 'library'
  const { tracks: libraryTracks, coversCatalog } = useLibraryAlbumContents(
    album?.id,
    remoteTracks,
    downloadedIds,
    libraryAlbumView,
    collectionFocused,
  )
  const albumCatalogInLibrary = !!summaryComplete && coversCatalog
  const canViewFullAlbum =
    libraryAlbumView && summaryComplete && !!remoteTracks?.length && !coversCatalog
  const albumFavorite = useAlbumLibrary((state) => !!album && state.favoriteIds.includes(album.id))
  const toggleAlbumFavorite = useAlbumLibrary((state) => state.toggleFavorite)
  const artistFavorite = useArtistLibrary(
    (state) => !!artist && state.favoriteIds.includes(artist.id),
  )
  const toggleArtistFavorite = useArtistLibrary((state) => state.toggleFavorite)
  const albumArtists = album?.catalogItem?.artists
  const preferredLayout = useViewPreferences((state) => state.collectionLayout)
  const artistSongLayout = useViewPreferences((state) => state.artistSongLayout)
  const layout =
    artistDetail || editingPlaylist ? 'list' : artistSongs ? artistSongLayout : preferredLayout
  const { compact: dockCompact } = useTabDock()
  useFocusEffect(
    useCallback(() => {
      if (layout !== 'list' || editingPlaylist) dockCompact.value = 0
    }, [
      dockCompact,
      layout,
      editingPlaylist,
    ]),
  )
  const artistId = artist?.id

  useFocusEffect(
    useCallback(() => {
      if (remoteItem || !artistDetail || !artistId || artistSongLayout !== 'wheel') return
      // Prepare the likely next destination without blocking the profile's entry transition.
      let idle = 0
      const timer = setTimeout(() => {
        idle = requestIdleCallback(
          () => {
            router.prefetch({
              pathname: '/collection',
              params: {
                kind: 'artist',
                id: artistId,
                view: 'songs',
              },
            })
          },
          {
            timeout: 250,
          },
        )
      }, 160)
      return () => {
        clearTimeout(timer)
        if (idle) cancelIdleCallback(idle)
      }
    }, [
      artistDetail,
      artistId,
      artistSongLayout,
      remoteItem,
    ]),
  )
  const setLayout = useViewPreferences((state) => state.setCollectionLayout)
  const setArtistSongLayout = useViewPreferences((state) => state.setArtistSongLayout)
  const [focusRequest, setFocusRequest] = useState<{
    index: number
  }>()
  const [actionsVisible, setActionsVisible] = useState(false)
  const currentTrack = queue[trackIndex]
  const dockBottom = getDockBottomOffset(insets.bottom)
  const dockHeight = dockBottom + DOCK_HEIGHT
  const visibleDockHeight = dockBottom + (currentTrack ? DOCK_HEIGHT : TAB_HEIGHT)
  const baseTracks = useMemo(
    () =>
      localPlaylist
        ? getPlaylistTracks(localPlaylist)
        : (libraryTracks ?? remoteTracks ?? (album ? getAlbumTracks(album.id) : [])),
    [
      localPlaylist,
      remoteTracks,
      libraryTracks,
      album,
    ],
  )
  const customPlaylistArtwork = useMemo(
    () =>
      playlistEdit?.draftUri
        ? {
            uri: playlistEdit.draftUri,
          }
        : playlistEdit?.removeArtwork
          ? undefined
          : playlistArtwork(playlist?.artworkUri),
    [
      playlist?.artworkUri,
      playlistEdit?.draftUri,
      playlistEdit?.removeArtwork,
    ],
  )
  const playlistArtworks = useMemo(
    () =>
      playlist && !customPlaylistArtwork
        ? baseTracks.slice(0, 3).map((track) => track.artwork)
        : undefined,
    [
      baseTracks,
      playlist,
      customPlaylistArtwork,
    ],
  )
  const artwork =
    album?.artwork ??
    artist?.artwork ??
    customPlaylistArtwork ??
    playlistArtworks?.[0] ??
    (remoteItem?.artworkUri
      ? {
          uri: remoteItem.artworkUri,
        }
      : undefined)
  const showListHero = layout === 'list' && !!(album || artistDetail || playlist)
  const heroMotion = useCollectionHeroMotion({
    active: showListHero,
    compactArtwork: !!playlist && !artwork && !editingPlaylist,
    hasArtwork: !!artwork,
    width: safeWidth,
    height,
    topInset: insets.top,
  })
  const title = album?.title ?? artist?.name ?? playlist?.title ?? t('Colección')
  const sortKey = `${kind}:${id}${artistSongs ? ':songs' : ''}`
  const sortPreference = useViewPreferences((state) => state.collectionSorts[sortKey])
  const setCollectionSort = useViewPreferences((state) => state.setCollectionSort)
  const clearCollectionSort = useViewPreferences((state) => state.clearCollectionSort)
  const tracks = useMemo(
    () => (album || artistDetail ? baseTracks : sortSongs(baseTracks, sortPreference)),
    [
      album,
      artistDetail,
      baseTracks,
      sortPreference,
    ],
  )
  const editRows = useMemo(() => {
    if (!editingPlaylist || !localPlaylist) return []
    return getPlaylistEditRows(localPlaylist.id, baseTracks)
  }, [
    editingPlaylist,
    localPlaylist,
    baseTracks,
  ])
  const editTracksCurrent = useCallback(() => {
    const current = usePlaylistStore
      .getState()
      .playlists.find((item) => item.id === localPlaylist?.id)
    return !!current && !current.removedFromLibrary && current.trackIds === localPlaylist?.trackIds
  }, [
    localPlaylist,
  ])
  const moveEditedTrack = useCallback(
    (from: number, to: number) => {
      if (localPlaylist && editTracksCurrent() && from !== to && to >= 0 && to < editRows.length) {
        usePlaylistStore.getState().moveTrack(localPlaylist.id, from, to)
        clearCollectionSort(sortKey)
        if (sortKey !== `playlist:${localPlaylist.id}`)
          clearCollectionSort(`playlist:${localPlaylist.id}`)
      }
    },
    [
      localPlaylist,
      editTracksCurrent,
      editRows.length,
      clearCollectionSort,
      sortKey,
    ],
  )
  const removeEditedTrack = useCallback(
    (entry: ReorderableTrackEntry) => {
      if (localPlaylist && editTracksCurrent())
        usePlaylistStore.getState().removeTrackAt(localPlaylist.id, entry.index)
    },
    [
      localPlaylist,
      editTracksCurrent,
    ],
  )

  const sameQueue =
    tracks.length === queue.length &&
    tracks.every((track, index) => {
      const other = queue[index]
      return (
        track.id === other.id ||
        !!(
          album &&
          track.catalogItem &&
          other.catalogItem &&
          track.albumId === other.albumId &&
          confirmedRecording(track.catalogItem, other.catalogItem)
        )
      )
    })
  const shuffleActive = sameQueue && shuffleOrder !== null
  const recentEntry = useMemo(
    () =>
      artist
        ? {
            kind: 'artist' as const,
            id: artist.id,
          }
        : undefined,
    [
      artist,
    ],
  )
  const currentTrackRow = sameQueue
    ? trackIndex
    : tracks.findIndex((track) => track.id === currentTrack?.id)
  const initialIndex = Math.max(0, currentTrackRow)
  const scrollPosition = useSharedValue(initialIndex)
  const leadingSpace = useSharedValue(-1)
  const headerHeight = useSharedValue(0)
  const artistSongList = artistSongs && layout === 'list'
  const [compactHeaderHeight, setCompactHeaderHeight] = useState(72)
  const compactHeaderInset = insets.top + compactHeaderHeight
  const compactBackdropHeight = compactHeaderInset + MUSIC_LIST_HEADER_FADE_HEIGHT
  const wheelBackdropHeight =
    insets.top +
    Math.max(compactHeaderHeight, MUSIC_LIST_HEADER_CONTENT_HEIGHT) +
    MUSIC_LIST_HEADER_FADE_HEIGHT
  const titleLayout = useSharedValue({
    width: 0,
    height: 0,
  })
  const [wheelHeaderExpanded, setWheelHeaderExpanded] = useState(false)
  const hasTracks = tracks.length > 0
  const localCollection = !!localPlaylist || libraryAlbumView
  const initialLoading = !localCollection && remoteLoading
  const completeSummary = localCollection || summaryComplete
  const pageLoading = remoteLoadingPage && (
    <View className='py-[8px]' pointerEvents='none'>
      <CatalogLoading moreSongs />
    </View>
  )
  const navigation = useNavigation()
  const returnAfterDismiss = useRef(false)
  function onCollectionRemoved() {
    if (Platform.OS === 'ios') returnAfterDismiss.current = true
    else if (navigation.isFocused()) backFromCollection()
  }

  // Albums inherited from individual tracks have no saved album to remove.
  // Leave only when the last library track disappears while viewing that album.
  useBackWhenUnavailable(
    libraryAlbumView && !albumInLibrary && collectionFocused ? album.id : undefined,
    !!libraryTracks?.length,
  )
  const canLoadWheelPage =
    collectionFocused && layout === 'wheel' && !!remoteLoadMore && tracks.length > 0
  const trackCount = tracks.length
  useAnimatedReaction(
    () =>
      canLoadWheelPage && scrollPosition.value >= Math.max(0, trackCount - 5) ? trackCount : 0,
    (nearEnd, previous) => {
      if (nearEnd && nearEnd !== previous && remoteLoadMore) scheduleOnRN(remoteLoadMore)
    },
  )
  const hasPlayableTracks = tracks.length > 0
  const wheelArtwork = layout === 'wheel' && hasTracks ? artwork : undefined
  const useHeroMetadataInCurve = layout === 'wheel' && !!(album || playlist)
  const expandedLayout = useDerivedValue(() => {
    const { width, height } = titleLayout.value
    const ready =
      layout === 'wheel' &&
      width > 0 &&
      height > 0 &&
      headerHeight.value > 0 &&
      leadingSpace.value >= 0
    const blockHeight = height + ACTION_GAP + COLLECTION_ACTION_SIZE
    const canExpand = ready && hasTracks && leadingSpace.value >= blockHeight + 16
    const atStart = 1 - Math.min(1, Math.max(0, scrollPosition.value))
    const expansion = canExpand ? atStart : 0
    const actionsExpansion =
      ready && hasTracks && leadingSpace.value >= COLLECTION_ACTION_SIZE + 8 ? atStart : 0
    const expandedTop = headerHeight.value + Math.max(0, (leadingSpace.value - blockHeight) / 2)
    return {
      ready,
      expansion,
      canExpand,
      actionsExpansion,
      expandedTop,
      height,
    }
  })

  const titleStyle = useAnimatedStyle(() => {
    const { ready, expansion, expandedTop } = expandedLayout.value
    return {
      opacity: layout === 'wheel' && hasTracks && scrollPosition.value === 0 && !ready ? 0 : 1,
      transform: [
        {
          translateX: (CURVE_HEADER_TRAILING_INSET - CURVE_HEADER_TITLE_INSET) * expansion,
        },
        {
          translateY: (expandedTop - CURVE_HEADER_TITLE_TOP) * expansion,
        },
      ],
    }
  })

  const wheelBackdropStyle = useAnimatedStyle(() => {
    const { expansion, ready } = expandedLayout.value
    const waitingForLayout = hasTracks && scrollPosition.value === 0 && !ready
    return {
      opacity: waitingForLayout ? 0 : 1 - expansion,
    }
  })

  const wheelArtworkStyle = useAnimatedStyle(() => ({
    opacity: 0.52 + 0.2 * expandedLayout.value.expansion,
  }))

  const yearStyle = useAnimatedStyle(() => ({
    opacity: expandedLayout.value.expansion,
  }))
  useAnimatedReaction(
    () => (collectionFocused ? expandedLayout.value.expansion > 0 : null),
    (visible, previous) => {
      if (visible !== null && visible !== previous) scheduleOnRN(setWheelHeaderExpanded, visible)
    },
  )

  const actionsStyle = useAnimatedStyle(() => {
    const { expansion, expandedTop, height, canExpand, actionsExpansion } = expandedLayout.value
    const titleTop = CURVE_HEADER_TITLE_TOP + (expandedTop - CURVE_HEADER_TITLE_TOP) * expansion
    return {
      transform: [
        {
          translateY: canExpand ? titleTop + height + ACTION_GAP : headerHeight.value + 8,
        },
      ],
      opacity: Math.max(0, (actionsExpansion - 0.2) / 0.8),
    }
  })

  useAnimatedReaction(
    () => (collectionFocused ? expandedLayout.value.actionsExpansion > 0.2 : null),
    (visible, previous) => {
      if (visible !== null && visible !== previous) scheduleOnRN(setActionsVisible, visible)
    },
  )

  const playTrack = useCallback(
    (index: number) => {
      if (sameQueue && trackIndex === index) {
        if (!isPlaying && recentEntry)
          usePlayerStore.setState({
            recentEntry,
          })
        toggleTrackRow()
        if (playlist && !isPlaying) markPlayed(playlist.id)
        return
      }
      if (remoteItem?.kind === 'album' || remoteItem?.kind === 'artist')
        getMusicRepository().rememberCatalogItem(remoteItem)
      if (sameQueue) playQueueTrack(index, recentEntry)
      else playQueue(tracks, index, recentEntry)
      if (playlist) markPlayed(playlist.id)
    },
    [
      sameQueue,
      trackIndex,
      toggleTrackRow,
      playlist,
      isPlaying,
      markPlayed,
      playQueueTrack,
      remoteItem,
      recentEntry,
      playQueue,
      tracks,
    ],
  )

  function playAll() {
    const index = 0
    if (!tracks.length) return
    if (remoteItem?.kind === 'album' || remoteItem?.kind === 'artist')
      getMusicRepository().rememberCatalogItem(remoteItem)
    playQueue(tracks, index, recentEntry)
    setFocusRequest({
      index,
    })
    if (playlist) markPlayed(playlist.id)
  }

  function toggleShuffle() {
    if (shuffleActive) {
      clearShuffle()
      return
    }
    if (remoteItem?.kind === 'album' || remoteItem?.kind === 'artist')
      getMusicRepository().rememberCatalogItem(remoteItem)
    const index = playShuffled(tracks, recentEntry)
    if (index === undefined) return
    setFocusRequest({
      index,
    })
    if (playlist) markPlayed(playlist.id)
  }

  function selectLayout(nextLayout: CollectionLayout) {
    if (layout !== nextLayout) {
      heroMotion.reset()
      scrollPosition.value = initialIndex
      leadingSpace.value = -1
      setFocusRequest(undefined)
      if (artistSongs) setArtistSongLayout(nextLayout)
      else setLayout(nextLayout)
    }
    setMenu(null)
  }

  function addPlaylistMusic() {
    const playlistId = ensurePlaylist()
    if (playlistId)
      router.push({
        pathname: '/collection',
        params: {
          kind: 'playlist',
          id: playlistId,
          view: 'add',
        },
      })
  }

  function beginPlaylistEdit() {
    const playlistId = ensurePlaylist()
    if (!playlistId) return
    const current = usePlaylistStore.getState().playlists.find((item) => item.id === playlistId)
    if (!current) return
    heroMotion.reset()
    setPlaylistEdit({
      id: playlistId,
      title: current.title,
    })
    setMenu(null)
  }

  async function changePlaylistCover() {
    if (!playlistEdit || editBusy) return
    setEditAction('cover')
    try {
      const uri = await pickPlaylistArtwork()
      if (uri)
        setPlaylistEdit(
          (draft) =>
            draft && {
              ...draft,
              draftUri: uri,
              removeArtwork: false,
            },
        )
    } catch {
      Alert.alert(t('No se pudo abrir la galería.'))
    } finally {
      setEditAction(undefined)
    }
  }

  function editPlaylistCover() {
    if (!playlistEdit || editBusy) return
    if (!customPlaylistArtwork) {
      void changePlaylistCover()
      return
    }
    Alert.alert(t('Portada de la playlist'), undefined, [
      {
        text: t('Elegir foto'),
        onPress: () => void changePlaylistCover(),
      },
      {
        text: t('Quitar portada'),
        onPress: () =>
          setPlaylistEdit(
            (draft) =>
              draft && {
                ...draft,
                draftUri: undefined,
                removeArtwork: true,
              },
          ),
      },
      {
        text: t('Cancelar'),
        style: 'cancel',
      },
    ])
  }

  async function finishPlaylistEdit() {
    if (!playlistEdit || editBusy) return false
    if (!playlistEdit.title.trim()) {
      Alert.alert(t('Escribe un nombre para la playlist.'))
      return false
    }
    Keyboard.dismiss()
    setEditAction('save')
    let newArtwork: string | undefined
    try {
      const current = usePlaylistStore
        .getState()
        .playlists.find((item) => item.id === playlistEdit.id)
      if (playlistEdit.draftUri) newArtwork = await savePlaylistArtwork(playlistEdit.draftUri)
      usePlaylistStore.getState().updatePlaylist(playlistEdit.id, {
        title: playlistEdit.title,
        artworkUri: playlistEdit.removeArtwork ? undefined : (newArtwork ?? current?.artworkUri),
      })
      if (newArtwork || playlistEdit.removeArtwork) {
        try {
          removePlaylistArtwork(current?.artworkUri)
        } catch {
          /* The new metadata is stored. */
        }
      }
      setPlaylistEdit(undefined)
      heroMotion.reset()
      return true
    } catch (cause) {
      if (newArtwork) {
        try {
          removePlaylistArtwork(newArtwork)
        } catch {
          /* Preserve the original error. */
        }
      }
      Alert.alert(
        t(knownMessage(cause, 'No se pudo guardar la playlist.')),
        t('Se conservan los cambios de canciones. Revisa el nombre y la portada.'),
      )
      return false
    } finally {
      setEditAction(undefined)
    }
  }

  const disableEditPrevention = usePreventRemove(editingPlaylist, () => void finishPlaylistEdit())

  async function navigateFromCollection(href: Href) {
    if (editingPlaylist) {
      if (!(await finishPlaylistEdit())) return
      disableEditPrevention()
    }
    router.dismissTo(href)
  }

  function goBack() {
    if (editingPlaylist) {
      void finishPlaylistEdit()
      return
    }
    backFromCollection()
  }

  const subtitleWithLoading = (subtitle: ReactElement | null) =>
    initialLoading && hasTracks ? (
      <View className='min-w-0 flex-row items-center gap-[8px]' pointerEvents='box-none'>
        {subtitle && (
          <View className='min-w-0 shrink' pointerEvents='box-none'>
            {subtitle}
          </View>
        )}
        <CatalogLoading />
      </View>
    ) : (
      subtitle
    )

  const metadata = (numberOfLines?: number) => (
    <>
      <Text
        accessibilityRole='header'
        className={
          artistSongList
            ? 'font-inter-extrabold text-3xl tracking-[-0.8px] text-primary'
            : 'font-inter-semibold text-[27px] tracking-[-1px] text-primary'
        }
        numberOfLines={numberOfLines}
        ellipsizeMode='tail'
      >
        {title}
      </Text>
      {subtitleWithLoading(
        <Text className='font-inter-regular text-[13px] text-muted'>
          {album
            ? catalogCredit(t, album)
            : artist
              ? t('Canciones')
              : playlist
                ? t('Playlist')
                : ''}
        </Text>,
      )}
    </>
  )
  const collectionSubtitle = album ? (
    <ArtistCredit
      credit={catalogCredit(t, album)}
      artists={albumArtists}
      className='font-inter-semibold text-[16px] text-muted'
      numberOfLines={(albumArtists?.length ?? 0) > 1 ? 0 : 1}
      singleAccessory={<Ionicons name='chevron-forward' size={16} color={Colors.muted} />}
    />
  ) : playlist ? (
    <Text className='font-inter-regular text-[13px] text-muted'>{t('Playlist')}</Text>
  ) : null
  const collectionExtra =
    album?.year !== undefined ? (
      <Text className='font-inter-regular text-[13px] text-muted'>{album.year}</Text>
    ) : null
  const wheelMetadata = (expanded: boolean) =>
    useHeroMetadataInCurve ? (
      <>
        <CollectionHeroTitle
          title={title}
          compact={heroMotion.compact}
          align='left'
          numberOfLines={expanded ? 2 : 1}
        />
        {subtitleWithLoading(collectionSubtitle)}
        {expanded && collectionExtra && (
          <Animated.View style={yearStyle}>{collectionExtra}</Animated.View>
        )}
      </>
    ) : (
      metadata(expanded ? 2 : 1)
    )
  const songActions = {
    tracks,
    disabled: !hasPlayableTracks,
    shuffleActive,
    onShuffle: toggleShuffle,
    downloadId: artist?.id ?? id,
    onPlay: playAll,
  }

  const addMusicAction = {
    icon: 'add' as const,
    label: t('Agregar música a la playlist'),
    disabled: editBusy || (!!remoteItem && !localPlaylist && !remoteReady),
    onPress: addPlaylistMusic,
  }
  const collectionInLibrary = album
    ? albumInLibrary || libraryAlbumView || albumCatalogInLibrary
    : playlistInLibrary
  const downloadKind = album ? 'album' : 'playlist'
  const downloadId = album?.id ?? playlist?.id
  const downloadScope = downloadId ? `${downloadKind}:${downloadId}` : undefined
  const downloadSummary = useDownloadSummary(baseTracks, downloadScope)
  const collectionDownloaded = downloadSummary.complete
  const canSaveCollection = album ? hasTracks : !!localPlaylist || !!remoteReady
  function saveCollection() {
    if (album) {
      addAlbum(
        album.id,
        album.catalogItem,
        (remoteTracks?.length ? remoteTracks : baseTracks).flatMap((track) =>
          track.catalogItem
            ? [
                track.catalogItem,
              ]
            : [],
        ),
      )
      return
    }
    ensurePlaylist()
  }
  const collectionActions = editingPlaylist ? (
    <CollectionActions
      center={[
        addMusicAction,
      ]}
    />
  ) : album || playlist ? (
    <CollectionActions
      leading={[
        {
          icon: 'shuffle',
          label: t('Reproducción aleatoria'),
          onPress: toggleShuffle,
          selected: shuffleActive,
          disabled: !hasPlayableTracks,
          translucent: true,
        },
      ]}
      center={[
        ...(album
          ? [
              {
                icon: 'heart-outline' as const,
                selectedIcon: 'heart' as const,
                label: albumFavorite ? t('Quitar de favoritos') : t('Agregar a favoritos'),
                selected: albumFavorite,
                onPress: () => toggleAlbumFavorite(album.id, album.catalogItem),
              },
            ]
          : playlist
            ? [
                {
                  icon: 'heart-outline' as const,
                  selectedIcon: 'heart' as const,
                  label: playlist.isFavorite ? t('Quitar de favoritos') : t('Agregar a favoritos'),
                  selected: !!playlist.isFavorite,
                  disabled: !!remoteItem && !localPlaylist && !remoteReady,
                  onPress: () => {
                    const playlistId = ensurePlaylist()
                    if (playlistId) usePlaylistStore.getState().toggleFavorite(playlistId)
                  },
                },
              ]
            : []),
        ...(!collectionDownloaded || !collectionInLibrary
          ? [
              {
                icon: collectionInLibrary ? ('arrow-down' as const) : ('add' as const),
                label: downloadSummary.pending
                  ? t('Cancelar pendientes')
                  : collectionInLibrary
                    ? album
                      ? t('Descargar álbum')
                      : t('Descargar playlist')
                    : album
                      ? t('Agregar álbum a biblioteca')
                      : t('Agregar playlist a biblioteca'),
                disabled:
                  !downloadSummary.pending &&
                  (collectionInLibrary ? !hasTracks : !canSaveCollection),
                downloading: downloadSummary.pending,
                progress: downloadSummary.progress,
                onCancelDownload: () => {
                  if (downloadId) removeDownload(downloadKind, downloadId, 'pending')
                },
                onPress: collectionInLibrary
                  ? () => requestDownloads(baseTracks, downloadScope)
                  : saveCollection,
              },
            ]
          : []),
      ]}
      trailing={{
        icon: 'play',
        label: album ? t('Reproducir álbum') : t('Reproducir playlist'),
        disabled: !hasPlayableTracks,
        onPress: playAll,
      }}
    />
  ) : (
    <SongActions {...songActions} />
  )

  const playlistCoverSize = Math.min(208, safeWidth * 0.6, heroMotion.coverHeight - insets.top - 56)
  const playlistCoverPosition = {
    paddingTop: insets.top + 38,
    paddingBottom: 18,
  }
  const listHeader = showListHero ? (
    <CollectionHero
      title={title}
      artwork={artwork}
      motion={heroMotion}
      titleInput={
        playlist ? (
          <CollectionHeroEditableTitle
            title={playlistEdit?.title ?? title}
            compact={heroMotion.compact}
            editing={editingPlaylist}
            disabled={editBusy}
            onChangeText={(title) =>
              setPlaylistEdit(
                (draft) =>
                  draft && {
                    ...draft,
                    title,
                  },
              )
            }
          />
        ) : undefined
      }
      coverAction={
        editingPlaylist ? (
          <View
            className='flex-1 items-center justify-center'
            pointerEvents='box-none'
            style={playlistCoverPosition}
          >
            <View
              pointerEvents='box-none'
              style={{
                width: playlistCoverSize,
                height: playlistCoverSize,
              }}
            >
              <PlaylistCoverEditButton onPress={editPlaylistCover} disabled={editBusy} />
            </View>
          </View>
        ) : undefined
      }
      cover={
        playlist ? (
          <View className='flex-1 items-center justify-center' style={playlistCoverPosition}>
            <CollectionCover
              collectionKey={`${kind}:${id}`}
              size={playlistCoverSize}
              artwork={customPlaylistArtwork}
              playlistArtworks={playlistArtworks}
            />
          </View>
        ) : (
          <CollectionCover
            collectionKey={`${kind}:${id}`}
            size={heroMotion.width}
            bannerHeight={heroMotion.coverHeight}
            artwork={artwork}
          />
        )
      }
      sectionHeader={
        artistDetail && artist ? (
          <Pressable
            className='mx-[22px] flex-row justify-between items-center mt-[6px] mb-[8px]'
            accessibilityRole='button'
            accessibilityLabel={t('Ver todas las canciones de {artist}', {
              artist: artist.name,
            })}
            onPress={() =>
              router.push({
                pathname: '/collection',
                params: {
                  kind: 'artist',
                  id: artist.id,
                  view: 'songs',
                  ...(remoteItem
                    ? {
                        catalogItem: JSON.stringify(remoteItem),
                      }
                    : {}),
                },
              })
            }
          >
            <Text className='font-inter-bold text-[20px] tracking-[-0.5px] text-primary'>
              {t('Top canciones')}
            </Text>
            <Ionicons name='chevron-forward' size={23} color={Colors.primary} />
          </Pressable>
        ) : undefined
      }
    >
      {subtitleWithLoading(collectionSubtitle)}
      {!editingPlaylist && collectionExtra}
      {artist ? (
        <CollectionActions
          className='mt-[7px]'
          center={[
            {
              icon: 'heart-outline',
              selectedIcon: 'heart',
              label: artistFavorite ? t('Quitar de favoritos') : t('Agregar a favoritos'),
              selected: artistFavorite,
              onPress: () => toggleArtistFavorite(artist.id, remoteItem),
            },
            {
              icon: 'search-outline',
              label: t('Buscar música de {artist}', {
                artist: artist.name,
              }),
              onPress: () =>
                router.push({
                  pathname: '/(tabs)/search',
                  params: {
                    query: artist.name,
                  },
                }),
            },
          ]}
          trailing={{
            icon: 'play',
            label: t('Reproducir Top canciones'),
            disabled: !hasPlayableTracks,
            onPress: playAll,
          }}
        />
      ) : (
        <View className='self-stretch mt-[7px]' pointerEvents='box-none'>
          {collectionActions}
        </View>
      )}
    </CollectionHero>
  ) : undefined

  const content = (
    <View
      className='flex-1 bg-background'
      style={{
        paddingTop: showListHero || artistSongList ? 0 : insets.top,
        paddingRight: insets.right,
        paddingLeft: insets.left,
      }}
    >
      <View className='flex-1 relative'>
        {wheelArtwork && (
          <CurveArtworkBackdrop
            artwork={wheelArtwork}
            width={safeWidth}
            topInset={insets.top}
            artworkStyle={wheelArtworkStyle}
          />
        )}
        {showListHero && (
          <CollectionHeroToolbar
            motion={heroMotion}
            onBack={goBack}
            options={
              editingPlaylist
                ? {
                    label: editAction === 'save' ? t('Guardando…') : t('Listo'),
                    icon: 'checkmark',
                    confirmation: true,
                    disabled: editBusy,
                    onPress: () => void finishPlaylistEdit(),
                  }
                : artistDetail
                  ? undefined
                  : {
                      label: album ? t('Opciones del álbum') : t('Opciones de la colección'),
                      onPress: () => setMenu('options'),
                    }
            }
          />
        )}
        {!showListHero && (
          <View
            className={
              artistSongList
                ? 'absolute inset-x-0 z-30 flex-row items-center gap-[12px] px-[22px] pt-[16px] pb-[14px]'
                : 'flex-row items-center gap-[8px] px-[16px] pt-[12px] pb-[10px] z-30'
            }
            pointerEvents='box-none'
            style={
              artistSongList
                ? {
                    top: insets.top,
                  }
                : undefined
            }
            onLayout={(event) => {
              const { height } = event.nativeEvent.layout
              setCompactHeaderHeight(height)
              headerHeight.value = height
            }}
          >
            <CollectionBackButton compact onPress={goBack} />
            {useHeroMetadataInCurve && (
              <View
                className='flex-1'
                style={{
                  height: CURVE_HEADER_TEXT_SLOT_HEIGHT,
                }}
              />
            )}
            {layout === 'wheel' || artistSongs ? (
              <Animated.View
                className={
                  useHeroMetadataInCurve
                    ? 'absolute items-start'
                    : 'flex-1 min-w-0 gap-[5px] pt-[2px]'
                }
                pointerEvents={useHeroMetadataInCurve ? 'box-none' : 'none'}
                onLayout={(event) => {
                  const { width, height } = event.nativeEvent.layout
                  titleLayout.value = {
                    width,
                    height,
                  }
                }}
                style={[
                  useHeroMetadataInCurve && {
                    top: CURVE_HEADER_TITLE_TOP,
                    left: CURVE_HEADER_TITLE_INSET,
                    right: CURVE_HEADER_TRAILING_INSET,
                    gap: CURVE_METADATA_GAP,
                  },
                  titleStyle,
                ]}
              >
                {layout === 'wheel' ? (
                  <>
                    {/* Keep the expanded measurement stable as the wheel moves. */}
                    <View
                      className='self-stretch items-start'
                      pointerEvents={wheelHeaderExpanded ? 'box-none' : 'none'}
                      accessibilityElementsHidden={!wheelHeaderExpanded}
                      importantForAccessibility={
                        wheelHeaderExpanded ? 'auto' : 'no-hide-descendants'
                      }
                      style={{
                        gap: useHeroMetadataInCurve ? CURVE_METADATA_GAP : 5,
                        opacity: wheelHeaderExpanded ? 1 : 0,
                      }}
                    >
                      {wheelMetadata(true)}
                    </View>
                    {!wheelHeaderExpanded && (
                      <View
                        className='absolute inset-x-0 top-0 items-start'
                        pointerEvents='box-none'
                        style={{
                          right: useHeroMetadataInCurve
                            ? CURVE_HEADER_TITLE_INSET - CURVE_HEADER_TRAILING_INSET
                            : 0,
                          gap: useHeroMetadataInCurve ? CURVE_METADATA_GAP : 5,
                          paddingTop: useHeroMetadataInCurve ? 0 : 2,
                        }}
                      >
                        {wheelMetadata(false)}
                      </View>
                    )}
                  </>
                ) : (
                  metadata()
                )}
              </Animated.View>
            ) : (
              <View className='flex-1' />
            )}
            {!artistDetail && (
              <Pressable
                className='w-[40px] h-[40px] rounded-full items-center justify-center'
                style={GlossyStyles.translucentButton}
                accessibilityRole='button'
                accessibilityLabel={t('Opciones de la colección')}
                onPress={() => setMenu('options')}
              >
                <Ionicons name='ellipsis-horizontal' size={23} color={Colors.primary} />
              </Pressable>
            )}
          </View>
        )}
        {editingPlaylist ? (
          <ReorderableTrackList
            rows={editRows}
            onMove={moveEditedTrack}
            onRemove={removeEditedTrack}
            isCurrent={editTracksCurrent}
            emptyMessage={t('Sin canciones')}
            header={
              <>
                {listHeader}
                {editAction === 'save' && (
                  <Text
                    accessibilityLiveRegion='polite'
                    className='text-center font-inter-medium text-muted py-2'
                  >
                    {t('Guardando…')}
                  </Text>
                )}
              </>
            }
            footer={
              <View className='px-[22px] pt-[18px] pb-[16px]'>
                <CollectionSummary tracks={baseTracks} />
              </View>
            }
            collectionScrollOffset={heroMotion.scrollOffset}
            bottomPadding={dockHeight}
            bottomObstruction={visibleDockHeight}
          />
        ) : layout === 'list' ? (
          <View className='flex-1 relative'>
            <MusicList
              topInset={artistSongList ? compactHeaderInset : undefined}
              items={tracks}
              onEndReached={remoteLoadMore}
              emptyContent={
                remoteError ? (
                  <CatalogStatus message={'No se pudo cargar la colección'} onRetry={remoteRetry} />
                ) : initialLoading ? (
                  <View className='min-h-[120px] items-center justify-center'>
                    <CatalogLoading />
                  </View>
                ) : undefined
              }
              collection={{
                currentIndex: sameQueue ? trackIndex : undefined,
                bottomPadding: dockHeight,
                trackMenuSource,
                onPlay: playTrack,
                fullWidthHeader: showListHero,
                clampScrollStart: showListHero,
                scrollOffset: showListHero ? heroMotion.scrollOffset : undefined,
                header:
                  listHeader ??
                  (artistSongs ? (
                    <SongListActions {...songActions} topPadding={10} />
                  ) : (
                    <View className='items-start gap-[18px] pt-[12px] pb-[12px]'>
                      <View className='self-stretch gap-[5px]'>{metadata()}</View>
                      {collectionActions}
                    </View>
                  )),
                footer:
                  artistDetail && artist ? (
                    <>
                      <ArtistReleases
                        remoteReleases={remoteReleases}
                        remoteArtist={remoteItem}
                        releaseSources={remote?.releaseSources}
                      />
                      {remoteError && hasTracks && (
                        <CatalogStatus
                          message='No se pudo actualizar la colección'
                          onRetry={remoteRetry}
                        />
                      )}
                    </>
                  ) : (
                    <View className='pt-[18px] pb-[8px]'>
                      {hasTracks && (
                        <CollectionSummary tracks={tracks} complete={completeSummary} />
                      )}
                      {remoteError && hasTracks && (
                        <CatalogStatus
                          message='No se pudo actualizar la colección'
                          onRetry={remoteRetry}
                        />
                      )}
                      {remotePageError}
                      {pageLoading}
                    </View>
                  ),
              }}
            />
            {/* Keep the backdrop mounted while the navigator animates the outgoing screen. */}
            {!showListHero && (
              <ScrollEdgeBackdrop
                edge='top'
                height={artistSongList ? compactBackdropHeight : LIST_EDGE_BACKDROP_HEIGHT}
              />
            )}
          </View>
        ) : hasTracks ? (
          <>
            <TrackWheel
              key={`${kind}-${id}`}
              collectionKey={`${kind}:${id}`}
              tracks={tracks}
              initialIndex={initialIndex}
              scrollPosition={scrollPosition}
              leadingSpace={leadingSpace}
              topOverlap={compactHeaderInset}
              focusRequest={focusRequest}
              currentTrackIndex={currentTrackRow}
              trackMenuSource={trackMenuSource}
              summaryComplete={completeSummary}
              onPlay={playTrack}
            />
            {(remoteError || remotePageError || pageLoading) && (
              <View
                className={
                  remoteError || remotePageError
                    ? 'absolute inset-x-0 bg-background'
                    : 'absolute inset-x-0'
                }
                style={{
                  bottom: visibleDockHeight + 8,
                }}
                pointerEvents='box-none'
              >
                {remoteError && (
                  <CatalogStatus
                    message='No se pudo actualizar la colección'
                    onRetry={remoteRetry}
                  />
                )}
                {remotePageError}
                {pageLoading}
              </View>
            )}
          </>
        ) : (
          <View className='flex-1 items-center justify-center'>
            {remoteError ? (
              <CatalogStatus message={'No se pudo cargar la colección'} onRetry={remoteRetry} />
            ) : initialLoading ? (
              <CatalogLoading />
            ) : (
              <Text className='font-inter-regular text-[15px] text-muted'>
                {t('Sin canciones')}
              </Text>
            )}
            {playlist && (
              <View className='self-stretch px-[24px] mt-[18px]'>{collectionActions}</View>
            )}
          </View>
        )}
        {layout === 'wheel' && (
          <>
            <Animated.View
              className='absolute inset-x-0'
              style={[
                {
                  top: -insets.top,
                  height: wheelBackdropHeight,
                },
                wheelBackdropStyle,
              ]}
              pointerEvents='none'
            >
              <ScrollEdgeBackdrop edge='top' height='100%' />
            </Animated.View>
            <Animated.View
              className='absolute z-40'
              style={[
                {
                  right: 24,
                },
                {
                  top: 0,
                  left: 24,
                },
                actionsStyle,
              ]}
              pointerEvents={actionsVisible ? 'box-none' : 'none'}
              accessibilityElementsHidden={!actionsVisible}
              importantForAccessibility={actionsVisible ? 'auto' : 'no-hide-descendants'}
            >
              {collectionActions}
            </Animated.View>
          </>
        )}
      </View>
      <CollectionDock onNavigate={(href) => void navigateFromCollection(href)} />
      <OptionsMenu
        visible={menu !== null}
        onDismiss={() => {
          if (!returnAfterDismiss.current) return
          returnAfterDismiss.current = false
          if (navigation.isFocused()) backFromCollection()
        }}
        onClose={() => setMenu(null)}
        anchor={{
          top: menuTop,
          right: 16,
          width: 246,
        }}
      >
        {menu === 'options' ? (
          <ScrollView
            style={{
              maxHeight: height - menuTop - insets.bottom - 16,
            }}
            contentContainerClassName='gap-[4px]'
          >
            <SongLayoutOptions layout={layout} onSelect={selectLayout} />
            {album ? (
              <AlbumOptions
                albumId={album.id}
                catalogItem={album.catalogItem}
                tracks={baseTracks}
                showFavorite={!showListHero && !actionsVisible}
                showAddToLibrary={!showListHero && !actionsVisible}
                inLibrary={collectionInLibrary}
                onViewFullAlbum={
                  canViewFullAlbum && remoteItem
                    ? () => {
                        setMenu(null)
                        router.push({
                          pathname: '/collection',
                          params: {
                            kind: 'album',
                            id: album.id,
                            catalogItem: JSON.stringify(remoteItem),
                          },
                        })
                      }
                    : undefined
                }
                onRemoved={libraryAlbumView ? onCollectionRemoved : undefined}
                onAddToLibrary={saveCollection}
                onChoosePlaylist={() => setMenu('addToPlaylist')}
                onClose={() => setMenu(null)}
              />
            ) : playlist ? (
              <PlaylistOptions
                playlist={playlist}
                tracks={tracks}
                sortPreference={sortPreference}
                onSelectSort={(criterion) => setCollectionSort(sortKey, criterion)}
                onChoosePlaylist={() => setMenu('addToPlaylist')}
                onRemoved={remoteItem ? undefined : onCollectionRemoved}
                onEdit={beginPlaylistEdit}
                onAddMusic={() => {
                  setMenu(null)
                  addPlaylistMusic()
                }}
                onClose={() => setMenu(null)}
              />
            ) : artistSongs ? null : (
              <>
                <MenuDivider />
                <SortOptions
                  section='songs'
                  preference={sortPreference}
                  onSelect={(criterion) => setCollectionSort(sortKey, criterion)}
                />
              </>
            )}
          </ScrollView>
        ) : menu === 'addToPlaylist' ? (
          <AddToPlaylistOptions
            tracks={tracks}
            sourcePlaylistId={playlist?.id}
            onBack={() => setMenu('options')}
            onClose={() => setMenu(null)}
          />
        ) : null}
      </OptionsMenu>
    </View>
  )
  return (
    <LocalBackGesture stackScreen onBack={editingPlaylist ? goBack : undefined}>
      {content}
    </LocalBackGesture>
  )
}
