import { router } from 'expo-router'
import { useEffect, useState } from 'react'
import { ScrollView, Text, useWindowDimensions, View } from 'react-native'
import { catalogAlbums, musicArtists } from '@/assets/mock/homeMusic'
import { getPlaylistTracks, type PlayerTrack } from '@/assets/mock/playerTracks'
import { openCatalogItem } from '@/components/Elements/Catalog/CatalogRow'
import type { Collection } from '@/components/Elements/CollectionTransition/CollectionTransition'
import { useAlbumLibrary } from '@/store/albumLibrary'
import { usePlaylistStore } from '@/store/playlists'
import { useTrackLibrary } from '@/store/trackLibrary'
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
  onChoosePlaylist,
  onClose,
  onNavigate,
}: {
  track: PlayerTrack
  source?: TrackMenuSource
  showFavorite: boolean
  onChoosePlaylist: () => void
  onClose: () => void
  onNavigate?: (collection: Collection) => void
}) {
  const albumInLibrary = useAlbumLibrary((state) => state.addedAtById[track.albumId] !== undefined)
  const inLibrary = useTrackLibrary((state) => state.membershipById[track.id] ?? albumInLibrary)
  const favorite = useTrackLibrary((state) => state.favoriteIds.includes(track.id))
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
  const album = catalogAlbums.find((item) => item.id === track.albumId)
  const artist =
    musicArtists.find((item) => item.name === track.artist) ??
    musicArtists.find((item) => item.albumIds.includes(track.albumId))
  const albumId =
    album && (source?.kind !== 'album' || source.id !== album.id) ? album.id : undefined
  const artistId =
    artist && (source?.kind !== 'artist' || source.id !== artist.id) ? artist.id : undefined

  function goToCollection(kind: 'album' | 'artist', id: string) {
    onClose()
    const collection = {
      kind,
      id,
    }
    if (onNavigate) onNavigate(collection)
    else
      router.push({
        pathname: '/collection',
        params: collection,
      })
  }

  if (track.catalogItem) {
    const item = track.catalogItem
    return (
      <>
        <MenuAction
          icon='information-circle-outline'
          label='Ir a la canción'
          onPress={() => {
            onClose()
            openCatalogItem(item)
          }}
        />
        <MenuAction icon='list-outline' label='Agregar a playlist' onPress={onChoosePlaylist} />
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
      </>
    )
  }

  return (
    <>
      {(showFavorite || !inLibrary) && (
        <View className='flex-row'>
          {showFavorite && (
            <MenuAction
              compact
              icon={favorite ? 'heart' : 'heart-outline'}
              label={favorite ? 'Quitar de favoritos' : 'Agregar a favoritos'}
              onPress={() => toggleFavorite(track.id)}
            />
          )}
          {!inLibrary && (
            <MenuAction
              compact
              icon='add-circle-outline'
              label='Agregar a biblioteca'
              onPress={() => setMembership(track.id, true)}
            />
          )}
        </View>
      )}
      <MenuDivider />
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
      {(inSourcePlaylist || inLibrary) && <MenuDivider />}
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
      <RemoveDownloadAction
        kind='track'
        id={track.id}
        dividerBefore={!inSourcePlaylist && !inLibrary}
        onClose={onClose}
      />
      {inLibrary && (
        <MenuAction
          destructive
          icon='trash-outline'
          label='Eliminar de la biblioteca'
          onPress={() => {
            onClose()
            setMembership(track.id, false)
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
  onClose,
  onNavigate,
}: {
  track?: PlayerTrack
  source?: TrackMenuSource
  showFavorite?: boolean
  onClose: () => void
  onNavigate?: (collection: Collection) => void
}) {
  const [choosingPlaylist, setChoosingPlaylist] = useState(false)
  const { height } = useWindowDimensions()
  const trackId = track?.id

  useEffect(() => {
    setChoosingPlaylist(false)
  }, [
    trackId,
  ])

  return (
    <OptionsMenu visible={track !== undefined} onClose={onClose}>
      {track &&
        (choosingPlaylist ? (
          <AddToPlaylistOptions
            tracks={[
              track,
            ]}
            sourcePlaylistId={source?.kind === 'playlist' ? source.id : undefined}
            onBack={() => setChoosingPlaylist(false)}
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
              onChoosePlaylist={() => setChoosingPlaylist(true)}
              onClose={onClose}
              onNavigate={onNavigate}
            />
          </ScrollView>
        ))}
    </OptionsMenu>
  )
}
