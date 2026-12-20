import { Ionicons } from '@expo/vector-icons'
import { useMemo } from 'react'
import { Pressable, ScrollView, Text, useWindowDimensions, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { CatalogHooks } from '@/api/Catalog/Catalog.Hooks'
import type { CatalogItem } from '@/api/Catalog/Catalog.Schemas'
import { catalogAlbums, musicArtists } from '@/assets/mock/homeMusic'
import {
  catalogAlbum,
  catalogTrackId,
  catalogTracks,
  getPlaylistTracks,
} from '@/assets/mock/playerTracks'
import { Colors } from '@/components/colors'
import { Artwork } from '@/components/Elements/Artwork/Artwork'
import { CatalogStatus } from '@/components/Elements/Catalog/CatalogStatus'
import {
  useHomeAlbumArtwork,
  useHomeAlbumVisibility,
} from '@/components/Elements/HomeAlbumPreload/HomeAlbumPreload'
import { GlossyStyles } from '@/components/glossyStyles'
import { artistCreditNames, artistNameKey } from '@/lib/musicReleaseAudience'
import { useAlbumLibrary } from '@/store/albumLibrary'
import { useArtistLibrary } from '@/store/artistLibrary'
import { usePlayerStore } from '@/store/player'
import { usePlaylistStore } from '@/store/playlists'
import { useSearchHistory } from '@/store/searchHistory'
import { useTrackLibrary } from '@/store/trackLibrary'

function useReleaseAudience() {
  const playlists = usePlaylistStore((state) => state.playlists)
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
      const local = musicArtists.find((artist) => artist.id === id)
      if (local) artistNames.add(artistNameKey(local.name))
      else {
        artistIds.add(id)
        const item = catalogRecent.find((entry) => entry.kind === 'artist' && entry.id === id)
        if (item) addItem(item)
      }
    }
    function addAlbum(id: string) {
      const local = catalogAlbums.find((album) => album.id === id)
      if (local) {
        addCredits(local.artist)
        for (const artist of musicArtists) {
          if (artist.albumIds.includes(id)) artistNames.add(artistNameKey(artist.name))
        }
      } else {
        const item = catalogRecent.find((entry) => entry.kind === 'album' && entry.id === id)
        if (item) addItem(item)
        if (!item?.artists?.length) albumIds.add(id)
      }
    }

    favoriteArtists.forEach(addArtist)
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
    for (const track of catalogTracks) {
      if (trackIds.has(track.id)) addCredits(track.artist)
    }
    for (const item of catalogRecent) {
      if (item.kind === 'song' && trackIds.has(catalogTrackId(item))) addItem(item)
    }

    return {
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
    addedAlbums,
    favoriteAlbums,
    membership,
    favoriteTracks,
    history,
    catalogRecent,
  ])
}

function ReleaseCard({ item, cardWidth }: { item: CatalogItem; cardWidth: number }) {
  const { artworkRef, openCollection, isArtworkHidden } = useHomeAlbumArtwork('releases')
  const albumQuery = CatalogHooks.useDetail(item)
  const album = albumQuery.data?.item ?? item
  const artistRef = item.artists?.[0] ?? album.artists?.[0]
  const artistItem = useMemo<CatalogItem | null>(
    () =>
      artistRef
        ? {
            provider: 'youtube-music',
            kind: 'artist',
            id: artistRef.id,
            title: artistRef.title,
          }
        : null,
    [
      artistRef,
    ],
  )
  const artistQuery = CatalogHooks.useDetail(artistItem)
  const artist = artistQuery.data?.item ?? artistItem
  const albumArt = useMemo(
    () => catalogAlbum(album).artwork,
    [
      album,
    ],
  )
  const artistArt = useMemo(
    () => (artist?.artworkUri ? catalogAlbum(artist).artwork : undefined),
    [
      artist,
    ],
  )
  const artistCollection = artist
    ? {
        kind: 'artist' as const,
        id: artist.id,
        catalogItem: JSON.stringify(artist),
      }
    : undefined
  const albumCollection = {
    kind: 'album' as const,
    id: album.id,
    catalogItem: JSON.stringify(album),
  }
  const track = albumQuery.data?.items.find((entry) => entry.kind === 'song')
  const seconds = track?.durationMs === undefined ? undefined : Math.floor(track.durationMs / 1000)
  const duration =
    seconds === undefined
      ? undefined
      : `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`

  return (
    <View
      className='gap-[8px]'
      style={{
        width: cardWidth,
      }}
    >
      <Pressable
        className='flex-row items-center gap-[10px]'
        accessibilityRole='button'
        accessibilityLabel={`Ir al artista ${artist?.title ?? album.subtitle ?? ''}`}
        disabled={!artistCollection}
        onPress={() => {
          if (artistCollection) openCollection(artistCollection, artistArt, 22)
        }}
      >
        {artistCollection && artistArt ? (
          <Artwork
            ref={artworkRef(artistCollection, artistArt)}
            source={artistArt}
            size={44}
            className='w-[44px] h-[44px] rounded-full bg-surface'
            style={{
              opacity: isArtworkHidden(artistCollection) ? 0 : 1,
            }}
          />
        ) : (
          <View className='w-[44px] h-[44px] rounded-full bg-surface items-center justify-center'>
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
      <View className='flex-row items-center rounded-[14px] bg-surface p-[12px] gap-[8px] min-h-[96px]'>
        <Pressable
          className='flex-1 flex-row items-center gap-[12px] min-w-0'
          accessibilityRole='button'
          accessibilityLabel={`Ir al álbum ${album.title}`}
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
            <Text className='font-inter-regular text-[12px] text-muted'>
              {album.releaseType === 'single'
                ? 'Single'
                : album.releaseType === 'ep'
                  ? 'EP'
                  : 'Álbum'}
            </Text>
            <Text
              className='font-inter-bold text-[15px] tracking-[-0.3px] text-primary'
              numberOfLines={2}
            >
              {track?.title ?? album.title}
            </Text>
            {duration && (
              <Text className='font-inter-regular text-[12px] text-muted'>{duration}</Text>
            )}
          </View>
        </Pressable>
        <Pressable
          className='w-[42px] h-[44px] items-center justify-center rounded-full opacity-40'
          style={GlossyStyles.translucentButton}
          accessibilityRole='button'
          accessibilityLabel={`Reproducir ${track?.title ?? album.title}`}
          disabled
        >
          <Ionicons name='play' size={24} color={Colors.primary} />
        </Pressable>
      </View>
    </View>
  )
}

export function LastRelease() {
  const audience = useReleaseAudience()
  const releases = CatalogHooks.useNewReleases(audience)
  const { railRef, refresh } = useHomeAlbumVisibility('releases')
  const { width } = useWindowDimensions()
  const insets = useSafeAreaInsets()
  const cardWidth = Math.round(Math.min(370, Math.max(250, width * 0.83)))
  const trailingInset = Math.max(16, width - insets.left - insets.right - cardWidth - 16)

  return (
    <View className='mt-[24px] gap-[12px]'>
      <Text
        accessibilityRole='header'
        className='font-inter-extrabold text-3xl tracking-[-0.8px] text-primary mx-[16px]'
      >
        last releases
      </Text>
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
            paddingBottom: 4,
            gap: 12,
          }}
        >
          {releases.data.map((release) => (
            <ReleaseCard key={release.id} item={release} cardWidth={cardWidth} />
          ))}
        </ScrollView>
      ) : (
        <CatalogStatus
          message={
            releases.isFetching
              ? 'Cargando novedades…'
              : releases.isError
                ? 'No se pudieron cargar las novedades'
                : 'Sin novedades de tus artistas'
          }
          onRetry={releases.isError ? () => void releases.refetch() : undefined}
        />
      )}
    </View>
  )
}
