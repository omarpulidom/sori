import { router } from 'expo-router'
import { type ReactNode, useEffect, useRef, useState } from 'react'
import { Platform, ScrollView, Text, useWindowDimensions, View } from 'react-native'
import { openCatalogItem } from '@/components/Elements/Catalog/CatalogRow'
import type { Collection } from '@/components/Elements/CollectionTransition/CollectionTransition'
import { usePlaylistCreation } from '@/components/Elements/PlaylistCreation/PlaylistCreationSheet'
import { getPlaylistTracks, type PlayerTrack } from '@/lib/musicData'
import { getMusicRepository } from '@/lib/musicDb/database'
import { usePlaylistStore } from '@/store/playlists'
import { useTrackDownloads } from '@/store/trackDownloads'
import { useTrackLibrary, useTrackLibraryStatus } from '@/store/trackLibrary'
import {
  AddToPlaylistOptions,
  CollectionQueueActions,
  RemoveDownloadAction,
} from './CollectionMenuActions'
import { MenuAction, MenuDivider, OptionsMenu } from './OptionsMenu'

export type TrackMenuSource = {
  kind: 'album' | 'artist' | 'playlist'
  id: string
}

function TrackOptions({
  track,
  source,
  showFavorite,
  showAddToLibrary,
  onChoosePlaylist,
  onClose,
  onNavigate,
}: {
  track: PlayerTrack
  source?: TrackMenuSource
  showFavorite: boolean
  showAddToLibrary: boolean
  onChoosePlaylist: () => void
  onClose: () => void
  onNavigate?: (collection: Collection) => void
}) {
  const downloadedIds = useTrackDownloads((state) => state.trackIds)
  const requestDownload = useTrackDownloads((state) => state.request)
  const {
    inLibrary,
    favorite,
    inPlaylist: inSavedPlaylist,
    downloaded,
  } = useTrackLibraryStatus(track, downloadedIds)
  const canAddToLibrary = showAddToLibrary && !inLibrary
  const canRemoveFromLibrary = inLibrary && !favorite && !inSavedPlaylist && !downloaded
  const toggleFavorite = useTrackLibrary((state) => state.toggleFavorite)
  const setMembership = useTrackLibrary((state) => state.setMembership)
  const playlistId = source?.kind === 'playlist' ? source.id : undefined
  const inSourcePlaylist = usePlaylistStore(
    (state) =>
      playlistId !== undefined &&
      getPlaylistTracks(state.playlists.find((playlist) => playlist.id === playlistId)).some(
        (item) => item.id === track.id,
      ),
  )
  const removeTrack = usePlaylistStore((state) => state.removeTrack)
  const album = track.catalogItem?.album
  const artist = track.catalogItem?.artists?.[0]
  const albumId =
    album && (source?.kind !== 'album' || source.id !== album.id) ? album.id : undefined
  const artistId =
    artist && (source?.kind !== 'artist' || source.id !== artist.id) ? artist.id : undefined

  function goToCollection(kind: 'album' | 'artist', id: string) {
    onClose()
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
    const collection = {
      kind,
      id,
      catalogItem: item ? JSON.stringify(item) : undefined,
    }
    if (onNavigate) onNavigate(collection)
    else
      router.push({
        pathname: '/collection',
        params: collection,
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
              label={favorite ? 'Quitar de favoritos' : 'Agregar a favoritos'}
              onPress={() => toggleFavorite(track.id, track.catalogItem)}
            />
          )}
          {canAddToLibrary && (
            <MenuAction
              compact
              icon='add-circle-outline'
              label='Agregar a biblioteca'
              onPress={() => setMembership(track.id, true, track.catalogItem)}
            />
          )}
        </View>
      )}
      <MenuDivider />
      {track.catalogItem && (
        <MenuAction
          icon='information-circle-outline'
          label='Ir a la canción'
          onPress={() => {
            onClose()
            if (track.catalogItem) openCatalogItem(track.catalogItem)
          }}
        />
      )}
      <MenuAction icon='list-outline' label='Agregar a playlist' onPress={onChoosePlaylist} />
      <MenuDivider />
      <CollectionQueueActions
        tracks={[
          track,
        ]}
        onClose={onClose}
      />
      {(albumId || artistId) && (
        <>
          <MenuDivider />
          {albumId && (
            <MenuAction
              icon='albums-outline'
              label='Ir al álbum'
              onPress={() => goToCollection('album', albumId)}
            />
          )}
          {artistId && (
            <MenuAction
              icon='person-outline'
              label='Ir al artista'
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
          label='Eliminar de la playlist'
          onPress={() => {
            onClose()
            removeTrack(playlistId, track.id)
          }}
        />
      )}
      {!downloaded && inLibrary && (
        <MenuAction
          icon='arrow-down'
          label='Descargar'
          onPress={() => {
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
          label='Eliminar de la biblioteca'
          onPress={() => {
            onClose()
            setMembership(track.id, false, track.catalogItem)
          }}
        />
      )}
    </>
  )
}

export function TrackOptionsMenu({
  track,
  source,
  showFavorite = true,
  showAddToLibrary = true,
  onClose,
  onNavigate,
  additionalActions,
}: {
  track?: PlayerTrack
  source?: TrackMenuSource
  showFavorite?: boolean
  showAddToLibrary?: boolean
  onClose: () => void
  onNavigate?: (collection: Collection) => void
  additionalActions?: ReactNode
}) {
  const [choosingPlaylist, setChoosingPlaylist] = useState(false)
  const { height } = useWindowDimensions()
  const trackId = track?.id
  const openPlaylistCreation = usePlaylistCreation()
  const pendingCreation = useRef<PlayerTrack[] | undefined>(undefined)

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

  // biome-ignore lint/correctness/useExhaustiveDependencies: Clear the nested playlist picker whenever the selected track changes.
  useEffect(() => {
    setChoosingPlaylist(false)
  }, [
    trackId,
  ])

  return (
    <OptionsMenu visible={track !== undefined} onClose={onClose} onDismiss={handleDismiss}>
      {track &&
        (choosingPlaylist ? (
          <AddToPlaylistOptions
            tracks={[
              track,
            ]}
            sourcePlaylistId={source?.kind === 'playlist' ? source.id : undefined}
            onBack={() => setChoosingPlaylist(false)}
            onCreatePlaylist={createPlaylist}
            onClose={onClose}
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
            <Text className='font-inter-regular text-[12px] text-muted px-[12px]' numberOfLines={1}>
              {track.artist}
            </Text>
            <TrackOptions
              track={track}
              source={source}
              showFavorite={showFavorite}
              showAddToLibrary={showAddToLibrary}
              onChoosePlaylist={() => setChoosingPlaylist(true)}
              onClose={onClose}
              onNavigate={onNavigate}
            />
            {additionalActions}
          </ScrollView>
        ))}
    </OptionsMenu>
  )
}
