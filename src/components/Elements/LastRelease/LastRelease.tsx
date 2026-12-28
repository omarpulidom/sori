import { Ionicons } from '@expo/vector-icons'
import { router, useIsFocused } from 'expo-router'
import { useEffect, useMemo, useState } from 'react'
import { Pressable, ScrollView, Text, useWindowDimensions, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { CatalogHooks } from '@/api/Catalog/Catalog.Hooks'
import {
  readNewReleaseArtistArtwork,
  rememberNewReleaseArtistArtwork,
} from '@/api/Catalog/Catalog.NewReleasesCache'
import type { CatalogItem } from '@/api/Catalog/Catalog.Schemas'
import { Colors } from '@/components/colors'
import { Artwork } from '@/components/Elements/Artwork/Artwork'
import { CatalogStatus } from '@/components/Elements/Catalog/CatalogStatus'
import {
  useHomeAlbumArtwork,
  useHomeAlbumVisibility,
} from '@/components/Elements/HomeAlbumPreload/HomeAlbumPreload'
import { HomeSectionEmptyState } from '@/components/Elements/HomeSectionEmptyState'
import { HomeSectionHeading } from '@/components/Elements/HomeSectionHeading'
import { useAppAccent } from '@/components/glossyStyles'
import { retainReleaseArtistArtwork } from '@/lib/artworkCache'
import { useTranslation } from '@/lib/i18n'
import {
  catalogAlbum,
  catalogTrack,
  catalogTrackId,
  getAlbumTracks,
  getPlaylistTracks,
  readAlbumItem,
  readArtistItem,
  readTrackItem,
} from '@/lib/musicData'
import { getMusicRepository } from '@/lib/musicDb/database'
import { artistCreditNames, artistNameKey } from '@/lib/musicReleaseAudience'
import { useAlbumLibrary } from '@/store/albumLibrary'
import { useArtistLibrary } from '@/store/artistLibrary'
import { usePlayerStore } from '@/store/player'
import { usePlaylistStore } from '@/store/playlists'
import { useSearchHistory } from '@/store/searchHistory'
import { useTrackLibrary } from '@/store/trackLibrary'

const ARTIST_ARTWORK_SIZE = 44
const RELEASE_CARD_MIN_HEIGHT = 96
const RELEASE_CARD_SPACING = 8
const RAIL_PADDING_BOTTOM = 4

function useReleaseAudience() {
  const playlists = usePlaylistStore((state) => state.playlists)
  const addedArtists = useArtistLibrary((state) => state.addedAtById)
  const favoriteArtists = useArtistLibrary((state) => state.favoriteIds)
  const addedAlbums = useAlbumLibrary((state) => state.addedAtById)
  const favoriteAlbums = useAlbumLibrary((state) => state.favoriteIds)
  const membership = useTrackLibrary((state) => state.membershipById)
  const favoriteTracks = useTrackLibrary((state) => state.favoriteIds)
  const history = usePlayerStore((state) => state.recentlyPlayed)
  const catalogRecent = useSearchHistory((state) => state.catalogRecent)

  return useMemo(() => {
    const artistIds = new Set<string>()
    const knownArtistIds = new Set<string>()
    const knownArtistNames = new Set<string>()
    const artistNames = new Set<string>()
    const albumIds = new Set<string>()
    const trackIds = new Set([
      ...Object.keys(membership).filter((id) => membership[id]),
      ...favoriteTracks,
    ])

    function addCredits(credit?: string) {
      for (const name of artistCreditNames(credit)) artistNames.add(name)
    }
    function addItem(item: CatalogItem) {
      if (item.kind === 'artist') {
        artistIds.add(item.id)
        knownArtistIds.add(item.id)
        artistNames.add(artistNameKey(item.title))
        knownArtistNames.add(artistNameKey(item.title))
      } else if (item.kind === 'album' || item.kind === 'song') {
        for (const artist of item.artists ?? []) {
          artistIds.add(artist.id)
          knownArtistIds.add(artist.id)
          artistNames.add(artistNameKey(artist.title))
          knownArtistNames.add(artistNameKey(artist.title))
        }
        if (!item.artists?.length) addCredits(item.subtitle)
      }
    }
    function addArtist(id: string) {
      const item = readArtistItem(id)
      artistIds.add(id)
      if (item) addItem(item)
      return item
    }
    function addAlbum(id: string) {
      const item = readAlbumItem(id)
      if (item) addItem(item)
      if (!item?.artists?.length) albumIds.add(id)
    }

    const priorityArtists = [
      ...new Set([
        ...Object.keys(addedArtists),
        ...favoriteArtists,
      ]),
    ]
      .sort()
      .map((id) => ({
        id,
        title: addArtist(id)?.title,
      }))
    Object.keys(addedAlbums).forEach(addAlbum)
    favoriteAlbums.forEach(addAlbum)
    for (const entry of history) {
      if (entry.kind === 'artist') addArtist(entry.id)
      else addAlbum(entry.id)
    }
    for (const playlist of playlists) {
      if (playlist.removedFromLibrary) continue
      for (const track of getPlaylistTracks(playlist)) {
        if (track.catalogItem) addItem(track.catalogItem)
        else addCredits(track.artist)
      }
    }
    for (const id of trackIds) {
      const item = readTrackItem(id)
      if (item) addItem(item)
    }
    for (const item of catalogRecent) {
      if (item.kind === 'song' && trackIds.has(catalogTrackId(item))) addItem(item)
    }

    return {
      priorityArtists,
      artistIds: [
        ...artistIds,
      ].sort(),
      artistNames: [
        ...artistNames,
      ]
        .filter(Boolean)
        .sort(),
      albumIds: [
        ...albumIds,
      ]
        .filter(Boolean)
        .sort(),
      unresolvedArtistIds: [
        ...artistIds,
      ]
        .filter((id) => !knownArtistIds.has(id))
        .sort(),
      unresolvedArtistNames: [
        ...artistNames,
      ]
        .filter((name) => !knownArtistNames.has(name))
        .sort(),
    }
  }, [
    playlists,
    favoriteArtists,
    addedArtists,
    addedAlbums,
    favoriteAlbums,
    membership,
    favoriteTracks,
    history,
    catalogRecent,
  ])
}

function releaseAlbumCollection(album: CatalogItem) {
  return {
    kind: 'album' as const,
    id: album.id,
    cacheDetail: '1' as const,
    catalogItem: JSON.stringify(album),
  }
}

function ReleaseCard({
  item,
  cardWidth,
  loadDetails,
}: {
  item: CatalogItem
  cardWidth: number
  loadDetails: boolean
}) {
  const t = useTranslation()
  const accent = useAppAccent()

  const { artworkRef, openCollection, isArtworkHidden } = useHomeAlbumArtwork('releases')
  const { data: albumDetail } = CatalogHooks.useCollectionDetail(item, true, loadDetails)
  const album = albumDetail?.item ?? item
  const [cachedArtist] = useState(() =>
    readNewReleaseArtistArtwork().find(({ releaseId }) => releaseId === item.id),
  )
  const artistRef = item.artists?.[0] ?? album.artists?.[0] ?? cachedArtist
  const artistItem = useMemo<CatalogItem | null>(
    () =>
      artistRef
        ? {
            provider: 'youtube-music',
            kind: 'artist',
            id: artistRef.id,
            title: artistRef.title,
            artworkUri: cachedArtist?.id === artistRef.id ? cachedArtist.artworkUri : undefined,
          }
        : null,
    [
      artistRef,
      cachedArtist,
    ],
  )
  const { data: artistDetail } = CatalogHooks.useCollectionDetail(artistItem, true, loadDetails)
  const resolvedArtist = artistDetail?.item
  const artist = resolvedArtist ?? artistItem
  useEffect(() => {
    if (!resolvedArtist?.artworkUri) return
    const retained = rememberNewReleaseArtistArtwork({
      releaseId: item.id,
      id: resolvedArtist.id,
      title: resolvedArtist.title,
      artworkUri: resolvedArtist.artworkUri,
    })
    retainReleaseArtistArtwork(
      resolvedArtist.artworkUri,
      retained.map(({ artworkUri }) => artworkUri),
    )
  }, [
    item.id,
    resolvedArtist,
  ])
  const albumArt = useMemo(
    () => catalogAlbum(album).artwork,
    [
      album,
    ],
  )
  const artistArtworkUri = artist?.artworkUri ?? artistItem?.artworkUri
  const artistArt = useMemo(
    () =>
      artistArtworkUri
        ? {
            uri: artistArtworkUri,
          }
        : undefined,
    [
      artistArtworkUri,
    ],
  )
  const artistCollection = artist
    ? {
        kind: 'artist' as const,
        id: artist.id,
        cacheDetail: '1' as const,
        catalogItem: JSON.stringify({
          ...artist,
          artworkUri: artistArtworkUri,
        }),
      }
    : undefined
  const albumCollection = releaseAlbumCollection(album)
  const tracks = useMemo(
    () =>
      albumDetail?.items.filter((entry) => entry.kind === 'song').map(catalogTrack) ??
      getAlbumTracks(album.id),
    [
      albumDetail?.items,
      album.id,
    ],
  )
  const trackCount = tracks.length

  return (
    <View
      style={{
        width: cardWidth,
        gap: RELEASE_CARD_SPACING,
      }}
    >
      <Pressable
        className='flex-row items-center gap-[10px]'
        accessibilityRole='button'
        accessibilityLabel={t('Ir al artista {artist}', {
          artist: artist?.title ?? album.subtitle ?? '',
        })}
        disabled={!artistCollection}
        onPress={() => {
          if (artistCollection) openCollection(artistCollection, artistArt, 22)
        }}
      >
        {artistCollection && artistArt ? (
          <Artwork
            ref={artworkRef(artistCollection, artistArt)}
            source={artistArt}
            size={ARTIST_ARTWORK_SIZE}
            className='rounded-full bg-surface'
            style={{
              width: ARTIST_ARTWORK_SIZE,
              height: ARTIST_ARTWORK_SIZE,
              opacity: isArtworkHidden(artistCollection) ? 0 : 1,
            }}
          />
        ) : (
          <View
            className='rounded-full bg-surface items-center justify-center'
            style={{
              width: ARTIST_ARTWORK_SIZE,
              height: ARTIST_ARTWORK_SIZE,
            }}
          >
            <Ionicons name='person-outline' size={22} color={Colors.muted} />
          </View>
        )}
        <View className='flex-1 min-w-0 gap-[3px]'>
          <Text className='font-inter-bold text-[15px] text-primary' numberOfLines={1}>
            {artist?.title ?? album.subtitle}
          </Text>
          {album.year !== undefined && (
            <Text className='font-inter-regular text-[11px] text-muted'>{album.year}</Text>
          )}
        </View>
      </Pressable>
      <View
        className='flex-row items-center rounded-[14px] bg-surface p-[12px] gap-[8px]'
        style={{
          minHeight: RELEASE_CARD_MIN_HEIGHT,
        }}
      >
        <Pressable
          className='flex-1 flex-row items-center gap-[12px] min-w-0'
          accessibilityRole='button'
          accessibilityLabel={t('Ir al álbum {album}', {
            album: album.title,
          })}
          onPress={() => openCollection(albumCollection, albumArt, 7)}
        >
          <Artwork
            ref={artworkRef(albumCollection, albumArt)}
            source={albumArt}
            size={66}
            className='w-[66px] h-[66px] rounded-[7px]'
            style={{
              opacity: isArtworkHidden(albumCollection) ? 0 : 1,
            }}
          />
          <View className='flex-1 min-w-0 gap-[4px]'>
            {album.releaseType && (
              <Text className='font-inter-regular text-[12px] text-muted'>
                {album.releaseType === 'single'
                  ? t('Sencillo')
                  : album.releaseType === 'ep'
                    ? 'EP'
                    : t('Álbum')}
              </Text>
            )}
            <Text
              className='font-inter-bold text-[15px] tracking-[-0.3px] text-primary'
              numberOfLines={2}
            >
              {album.title}
            </Text>
            {trackCount > 0 && (
              <Text className='font-inter-regular text-[12px] text-muted'>
                {trackCount} {trackCount === 1 ? t('canción') : t('canciones')}
              </Text>
            )}
          </View>
        </Pressable>
        <Pressable
          className='w-[42px] h-[44px] items-center justify-center rounded-full disabled:opacity-40'
          style={accent.styles.button}
          accessibilityRole='button'
          accessibilityLabel={t('Reproducir {title}', {
            title: album.title,
          })}
          accessibilityState={{
            disabled: !trackCount,
          }}
          disabled={!trackCount}
          onPress={() => {
            getMusicRepository().rememberCatalogItem(album)
            usePlayerStore.getState().playQueue(tracks)
          }}
        >
          <Ionicons name='play' size={24} color='#fff' />
        </Pressable>
      </View>
    </View>
  )
}

export function LastRelease() {
  const t = useTranslation()

  const audience = useReleaseAudience()
  const focused = useIsFocused()
  const [loadDetails, setLoadDetails] = useState(false)
  useEffect(() => {
    if (!focused || loadDetails) return
    // Cached cards are available for the first paint. Start optional catalog
    // requests once the interface has had a chance to handle input.
    let idle: number | undefined
    const frame = requestAnimationFrame(() => {
      idle = requestIdleCallback(() => setLoadDetails(true), {
        timeout: 1000,
      })
    })
    return () => {
      cancelAnimationFrame(frame)
      if (idle !== undefined) cancelIdleCallback(idle)
    }
  }, [
    focused,
    loadDetails,
  ])
  const [settledAudience, setSettledAudience] = useState(audience)
  useEffect(() => {
    if (!focused || audience === settledAudience) return
    const timer = setTimeout(() => setSettledAudience(audience), 800)
    return () => clearTimeout(timer)
  }, [
    audience,
    settledAudience,
    focused,
  ])
  const hasAudience = !!(
    audience.artistIds.length ||
    audience.artistNames.length ||
    audience.albumIds.length
  )
  const mayFetch = focused && loadDetails
  const releases = CatalogHooks.useNewReleases(settledAudience, mayFetch && hasAudience)
  const { railRef, refresh } = useHomeAlbumVisibility('releases')
  const { width } = useWindowDimensions()
  const insets = useSafeAreaInsets()
  const cardWidth = Math.round(Math.min(370, Math.max(250, width * 0.83)))
  const trailingInset = Math.max(16, width - insets.left - insets.right - cardWidth - 16)
  const railHeight =
    ARTIST_ARTWORK_SIZE + RELEASE_CARD_SPACING + RELEASE_CARD_MIN_HEIGHT + RAIL_PADDING_BOTTOM

  if (!hasAudience || (releases.isSuccess && !releases.data.length))
    return (
      <HomeSectionEmptyState
        title={t('Últimos lanzamientos')}
        icon='sparkles-outline'
        message={t(hasAudience ? 'Sin novedades de tus artistas' : 'Sin novedades todavía')}
        railHeight={railHeight}
      />
    )

  const firstRelease = releases.data?.[0]
  return (
    <View className='gap-[12px]'>
      <HomeSectionHeading
        title={t('Últimos lanzamientos')}
        onPress={
          firstRelease
            ? () =>
                router.push({
                  pathname: '/collection',
                  params: releaseAlbumCollection(firstRelease),
                })
            : undefined
        }
      />
      {releases.data?.length ? (
        <ScrollView
          ref={railRef}
          horizontal
          nestedScrollEnabled
          showsHorizontalScrollIndicator={false}
          className='grow-0'
          onLayout={refresh}
          onScroll={refresh}
          scrollEventThrottle={64}
          snapToInterval={cardWidth + 12}
          snapToAlignment='start'
          decelerationRate='fast'
          contentContainerStyle={{
            paddingLeft: 16,
            paddingRight: trailingInset,
            paddingBottom: RAIL_PADDING_BOTTOM,
            gap: 12,
          }}
        >
          {releases.data.map((release) => (
            <ReleaseCard
              key={release.id}
              item={release}
              cardWidth={cardWidth}
              loadDetails={mayFetch}
            />
          ))}
        </ScrollView>
      ) : (
        <CatalogStatus
          message={releases.isError ? 'No se pudieron cargar las novedades' : 'Cargando novedades…'}
          onRetry={releases.isError ? () => void releases.refetch() : undefined}
        />
      )}
    </View>
  )
}
