import { LegendList } from '@legendapp/list/react-native'
import { useQuery } from '@tanstack/react-query'
import { router } from 'expo-router'
import { type ReactNode, useEffect, useMemo, useRef, useState } from 'react'
import {
  ActivityIndicator,
  Alert,
  Platform,
  ScrollView,
  Text,
  useWindowDimensions,
  View,
} from 'react-native'
import type { CatalogItem } from '@/api/Catalog/Catalog.Schemas'
import { trackReleaseQuery } from '@/api/Catalog/Catalog.TrackReleases'
import { Colors } from '@/components/colors'
import { Artwork } from '@/components/Elements/Artwork/Artwork'
import type { Collection } from '@/components/Elements/CollectionTransition/CollectionTransition'
import { usePlaylistCreation } from '@/components/Elements/PlaylistCreation/PlaylistCreationSheet'
import { refreshLibraryArtwork } from '@/lib/artworkCache'
import { measureWork } from '@/lib/diagnostics/performance'
import { useTranslation } from '@/lib/i18n'
import type { PlayerTrack } from '@/lib/musicData'
import { getMusicRepository } from '@/lib/musicDb/database'
import { songArtworkChoices, trackMenuReleases } from '@/lib/songArtworkChoices'
import { usePlaylistStore } from '@/store/playlists'
import { setSongArtwork, trackArtworkIds, useSongArtworkUri } from '@/store/songArtwork'
import { findDownload, useTrackDownloads } from '@/store/trackDownloads'
import {
  rememberTrackReleases,
  useCatalogVersion,
  useTrackLibrary,
  useTrackLibraryStatus,
} from '@/store/trackLibrary'
import {
  AddToPlaylistOptions,
  CollectionQueueActions,
  RemoveDownloadAction,
} from './CollectionMenuActions'
import { MenuAction, MenuDivider, OptionsMenu } from './OptionsMenu'

export type TrackDestination =
  | Collection
  | {
      kind: 'song'
      id: string
      catalogItem: string
    }

export type TrackMenuSource = {
  kind: 'album' | 'artist' | 'playlist'
  id: string
}

function TrackOptions({
  track,
  album,
  albumPending,
  source,
  showFavorite,
  showAddToLibrary,
  onChoosePlaylist,
  onChooseArtwork,
  onClose,
  onNavigate,
}: {
  track: PlayerTrack
  album?: Pick<CatalogItem, 'id' | 'title'>
  albumPending: boolean
  source?: TrackMenuSource
  showFavorite: boolean
  showAddToLibrary: boolean
  onChoosePlaylist: () => void
  onChooseArtwork?: () => void
  onClose: () => void
  onNavigate?: (collection: TrackDestination) => void
}) {
  const t = useTranslation()

  const downloadedIds = useTrackDownloads((state) => state.trackIds)
  const transfer = useTrackDownloads((s) => findDownload(s.records, track.id, track.catalogItem))
  const preparing = useTrackDownloads((s) =>
    s.preparing.some((batch) => batch.tracks.some((item) => item.id === track.id)),
  )
  const retry = useTrackDownloads((s) => s.retry)
  const requestDownload = useTrackDownloads((state) => state.request)
  const {
    inLibrary,
    favorite,
    inPlaylist: inSavedPlaylist,
    downloaded,
  } = useTrackLibraryStatus(track, downloadedIds)
  const canAddToLibrary = showAddToLibrary && !inLibrary
  const canRemoveFromLibrary = inLibrary && !favorite && !inSavedPlaylist
  const toggleFavorite = useTrackLibrary((state) => state.toggleFavorite)
  const setMembership = useTrackLibrary((state) => state.setMembership)
  const playlistId = source?.kind === 'playlist' ? source.id : undefined
  const originalIds = usePlaylistStore((s) =>
    playlistId
      ? s.playlists.find((p) => p.id === playlistId && !p.removedFromLibrary)?.trackIds
      : undefined,
  )
  const position = track.playlistPosition
  const inSourcePlaylist = position !== undefined && originalIds?.[position] === track.id
  function removeCopy() {
    if (!playlistId || position === undefined || !originalIds) return
    Alert.alert(
      t('Eliminar de la playlist'),
      t('Se quitará solo esta aparición de «{title}».', {
        title: track.title,
      }),
      [
        {
          text: t('Cancelar'),
          style: 'cancel',
        },
        {
          text: t('Eliminar'),
          style: 'destructive',
          onPress: () => {
            const store = usePlaylistStore.getState()
            const current = store.playlists.find(
              (p) => p.id === playlistId && !p.removedFromLibrary,
            )
            onClose()
            if (current?.trackIds !== originalIds || current.trackIds[position] !== track.id) {
              Alert.alert(t('La lista cambió. Vuelve a seleccionar la canción.'))
              return
            }
            store.removeTrackAt(playlistId, position)
          },
        },
      ],
    )
  }
  const artist = track.catalogItem?.artists?.[0]
  const albumId =
    album && (source?.kind !== 'album' || source.id !== album.id) ? album.id : undefined
  const artistId =
    artist && (source?.kind !== 'artist' || source.id !== artist.id) ? artist.id : undefined

  function navigate(collection: TrackDestination) {
    onClose()
    if (onNavigate) onNavigate(collection)
    else
      router.push({
        pathname: '/collection',
        params: collection,
      })
  }

  function goToCollection(kind: 'album' | 'artist', id: string) {
    const ref = kind === 'album' ? album : artist
    const item =
      getMusicRepository().getCatalogItem(kind, id) ??
      (ref
        ? {
            provider: 'youtube-music' as const,
            kind,
            id,
            title: ref.title,
          }
        : undefined)
    navigate({
      kind,
      id,
      catalogItem: item ? JSON.stringify(item) : undefined,
    })
  }

  return (
    <>
      {(showFavorite || canAddToLibrary) && (
        <View className='flex-row'>
          {showFavorite && (
            <MenuAction
              compact
              icon={favorite ? 'heart' : 'heart-outline'}
              label={favorite ? t('Quitar de favoritos') : t('Agregar a favoritos')}
              onPress={() => toggleFavorite(track.id, track.catalogItem)}
            />
          )}
          {canAddToLibrary && (
            <MenuAction
              compact
              icon='add-circle-outline'
              label={t('Agregar a biblioteca')}
              onPress={() => setMembership(track.id, true, track.catalogItem)}
            />
          )}
        </View>
      )}
      <MenuDivider />
      {track.catalogItem && (
        <MenuAction
          icon='information-circle-outline'
          label={t('Ir a la canción')}
          onPress={() => {
            const song = track.catalogItem
            if (song)
              navigate({
                kind: 'song',
                id: song.id,
                catalogItem: JSON.stringify(song),
              })
          }}
        />
      )}
      <MenuAction icon='list-outline' label={t('Agregar a playlist')} onPress={onChoosePlaylist} />
      {onChooseArtwork && (
        <MenuAction icon='image-outline' label={t('Cambiar portada')} onPress={onChooseArtwork} />
      )}
      <MenuDivider />
      <CollectionQueueActions
        tracks={[
          track,
        ]}
        onClose={onClose}
      />
      {(albumId || albumPending || artistId) && (
        <>
          <MenuDivider />
          {(albumId || albumPending) && (
            <MenuAction
              icon='albums-outline'
              label={t('Ir al álbum')}
              disabled={albumPending}
              onPress={() => {
                if (!albumPending && albumId) goToCollection('album', albumId)
              }}
            />
          )}
          {artistId && (
            <MenuAction
              icon='person-outline'
              label={t('Ir al artista')}
              onPress={() => goToCollection('artist', artistId)}
            />
          )}
        </>
      )}
      {(inSourcePlaylist || canRemoveFromLibrary) && <MenuDivider />}
      {playlistId && inSourcePlaylist && (
        <MenuAction
          destructive
          icon='remove-circle-outline'
          label={t('Eliminar de la playlist')}
          onPress={removeCopy}
        />
      )}
      {!downloaded && inLibrary && !preparing && (!transfer || transfer.status === 'failed') && (
        <MenuAction
          icon='arrow-down'
          label={transfer ? t('Reintentar') : t('Descargar')}
          onPress={() => {
            if (transfer) retry(transfer.trackId)
            else
              requestDownload([
                track,
              ])
            onClose()
          }}
        />
      )}
      <RemoveDownloadAction
        kind='track'
        id={track.id}
        dividerBefore={!inSourcePlaylist && !canRemoveFromLibrary}
        onClose={onClose}
      />
      {canRemoveFromLibrary && (
        <MenuAction
          destructive
          icon='trash-outline'
          label={t('Eliminar de la biblioteca')}
          onPress={() => {
            onClose()
            setMembership(track.id, false, track.catalogItem)
            useTrackDownloads.getState().remove('track', track.id)
          }}
        />
      )}
    </>
  )
}

export function TrackOptionsMenu({
  onShow,
  track,
  source,
  showFavorite = true,
  showAddToLibrary = true,
  onClose,
  onNavigate,
  additionalActions,
}: {
  onShow?: () => void
  track?: PlayerTrack
  source?: TrackMenuSource
  showFavorite?: boolean
  showAddToLibrary?: boolean
  onClose: () => void
  onNavigate?: (collection: TrackDestination) => void
  additionalActions?: ReactNode
}) {
  const t = useTranslation()

  const [panel, setPanel] = useState<'playlist' | 'artwork'>()
  const artworkOverride = useSongArtworkUri(track)
  const song = track?.catalogItem
  const trackId = track?.id
  const catalogVersion = useCatalogVersion()
  const choosing = panel === 'artwork'
  const {
    data: remoteArtwork,
    isFetching: loadingArtwork,
    isError: artworkFailed,
    isPaused: artworkPaused,
    refetch: retryArtwork,
  } = useQuery({
    ...trackReleaseQuery(song),
    enabled: !!song,
  })
  // biome-ignore lint/correctness/useExhaustiveDependencies: Re-read releases when SQLite changes.
  const local = useMemo(
    () =>
      song &&
      measureWork('menu_catalog', (fields) => {
        const result = trackMenuReleases(getMusicRepository(), song)
        fields.count = result.releases.length
        return result
      }),
    [
      song,
      catalogVersion,
    ],
  )
  const prepareArtwork = choosing || !loadingArtwork || remoteArtwork !== undefined
  // biome-ignore lint/correctness/useExhaustiveDependencies: Include newly stored artwork.
  const localArtworkItems = useMemo(() => {
    if (!track || !prepareArtwork) return []
    const repository = getMusicRepository()
    return [
      ...repository.readCatalogItems('album'),
      ...repository.readCatalogItems('song'),
    ]
  }, [
    track,
    prepareArtwork,
    catalogVersion,
  ])
  useEffect(() => {
    if (trackId && remoteArtwork) rememberTrackReleases(trackId, remoteArtwork.appearances)
  }, [
    trackId,
    remoteArtwork,
  ])
  const confirmedReleases = useMemo(
    () => [
      ...(local?.releases ?? []),
      ...(remoteArtwork?.appearances ?? []),
    ],
    [
      local,
      remoteArtwork,
    ],
  )
  const destinationAlbum =
    confirmedReleases.find((item) => item.releaseType === 'album') ??
    confirmedReleases.find((item) => item.releaseType === 'ep') ??
    local?.storedSong?.album ??
    song?.album ??
    (track?.albumId && track.albumTitle
      ? {
          id: track.albumId,
          title: track.albumTitle,
        }
      : undefined)
  const artwork = useMemo(
    () =>
      prepareArtwork && track
        ? songArtworkChoices(
            track,
            [
              ...localArtworkItems,
              ...(remoteArtwork?.items ?? []),
            ],
            artworkOverride,
            confirmedReleases,
            t,
          )
        : undefined,
    [
      prepareArtwork,
      track,
      localArtworkItems,
      remoteArtwork,
      artworkOverride,
      confirmedReleases,
      t,
    ],
  )
  const canChangeArtwork =
    !!artworkOverride ||
    !!artwork?.choices.some((choice) => choice.uri !== artwork.defaultUri) ||
    (!!song && (artworkFailed || artworkPaused || !!remoteArtwork?.partial))
  const { height } = useWindowDimensions()
  const openPlaylistCreation = usePlaylistCreation()
  const pendingCreation = useRef<PlayerTrack[] | undefined>(undefined)

  useEffect(() => {
    if (!choosing || !track || !artwork?.hasVideoOverride) return
    setSongArtwork([
      ...trackArtworkIds(track),
      ...artwork.confirmedIds,
    ])
    refreshLibraryArtwork()
  }, [
    track,
    artwork,
    choosing,
  ])

  function chooseArtwork(uri?: string) {
    if (!track || !artwork) return
    setSongArtwork(
      [
        ...trackArtworkIds(track),
        ...artwork.confirmedIds,
      ],
      uri,
    )
    refreshLibraryArtwork()
    onClose()
  }

  function createPlaylist(tracks: PlayerTrack[]) {
    if (Platform.OS === 'ios') {
      pendingCreation.current = tracks
      onClose()
    } else {
      onClose()
      openPlaylistCreation({
        tracks,
      })
    }
  }

  function handleDismiss() {
    const tracks = pendingCreation.current
    pendingCreation.current = undefined
    if (tracks)
      openPlaylistCreation({
        tracks,
      })
  }

  // biome-ignore lint/correctness/useExhaustiveDependencies: Clear the nested picker whenever the selected track changes.
  useEffect(() => {
    setPanel(undefined)
  }, [
    trackId,
  ])

  return (
    <OptionsMenu
      onShow={onShow}
      visible={track !== undefined}
      onClose={onClose}
      onDismiss={handleDismiss}
    >
      {track &&
        (panel === 'playlist' ? (
          <AddToPlaylistOptions
            tracks={[
              track,
            ]}
            sourcePlaylistId={source?.kind === 'playlist' ? source.id : undefined}
            onBack={() => setPanel(undefined)}
            onCreatePlaylist={createPlaylist}
            onClose={onClose}
          />
        ) : panel === 'artwork' && artwork ? (
          <LegendList
            style={{
              maxHeight: height * 0.8,
            }}
            data={artwork.choices.filter(
              (choice) => choice.uri !== artwork.defaultUri || choice.uri === artwork.selectedUri,
            )}
            keyExtractor={(choice) => choice.uri}
            estimatedItemSize={60}
            extraData={artwork.selectedUri}
            ListHeaderComponent={
              <>
                <MenuAction
                  icon='chevron-back'
                  label={t('Portada de la canción')}
                  onPress={() => setPanel(undefined)}
                />
                <MenuDivider />
                <MenuAction
                  icon='albums-outline'
                  label={t('Portada predeterminada')}
                  selected={!artworkOverride}
                  trailing={
                    artwork.defaultUri ? (
                      <Artwork
                        source={{
                          uri: artwork.defaultUri,
                        }}
                        size={40}
                        className='w-[40px] h-[40px] rounded-[6px]'
                      />
                    ) : undefined
                  }
                  onPress={() => chooseArtwork()}
                />
                {song &&
                !loadingArtwork &&
                (artworkPaused || artworkFailed || remoteArtwork?.partial) ? (
                  <MenuAction
                    icon='refresh-outline'
                    label={t(
                      artworkFailed || artworkPaused
                        ? 'No se pudieron consultar más portadas. Reintentar'
                        : 'Resultados parciales. Reintentar',
                    )}
                    onPress={() => void retryArtwork()}
                  />
                ) : song &&
                  !loadingArtwork &&
                  remoteArtwork &&
                  !artwork.choices.some((c) => c.uri !== artwork.defaultUri) ? (
                  <Text
                    accessibilityLiveRegion='polite'
                    className='px-3 py-2 text-muted font-inter-regular text-[13px]'
                  >
                    {t('No encontramos otras portadas.')}
                  </Text>
                ) : null}
                {loadingArtwork && (
                  <View
                    accessible
                    accessibilityRole='progressbar'
                    accessibilityLabel={t('Buscando portadas…')}
                    accessibilityLiveRegion='polite'
                    className='flex-row items-center gap-2 px-[12px] py-2'
                  >
                    <ActivityIndicator size='small' color={Colors.muted} />
                    <Text className='flex-1 font-inter-regular text-[12px] text-muted'>
                      {t('Buscando portadas…')}
                    </Text>
                  </View>
                )}
              </>
            }
            renderItem={({ item: choice }) => (
              <MenuAction
                icon={choice.uri === artwork.selectedUri ? 'checkmark' : undefined}
                label={choice.label}
                selected={choice.uri === artwork.selectedUri}
                trailing={
                  <Artwork
                    source={{
                      uri: choice.uri,
                    }}
                    size={40}
                    className='w-[40px] h-[40px] rounded-[6px]'
                  />
                }
                onPress={() => chooseArtwork(choice.uri)}
              />
            )}
          />
        ) : (
          <ScrollView
            style={{
              maxHeight: height * 0.8,
            }}
            contentContainerClassName='gap-[4px]'
          >
            <Text
              className='font-inter-semibold text-[15px] text-primary px-[12px] pt-[10px]'
              numberOfLines={1}
            >
              {track.title}
            </Text>
            <Text
              className='font-inter-regular text-[12px] text-muted px-[12px] pb-[10px]'
              numberOfLines={1}
            >
              {track.artist}
            </Text>
            <TrackOptions
              track={track}
              album={destinationAlbum}
              albumPending={loadingArtwork}
              source={source}
              showFavorite={showFavorite}
              showAddToLibrary={showAddToLibrary}
              onChoosePlaylist={() => setPanel('playlist')}
              onChooseArtwork={canChangeArtwork ? () => setPanel('artwork') : undefined}
              onClose={onClose}
              onNavigate={onNavigate}
            />
            {additionalActions}
          </ScrollView>
        ))}
    </OptionsMenu>
  )
}
