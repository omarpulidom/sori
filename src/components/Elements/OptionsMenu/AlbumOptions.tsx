import { View } from 'react-native'
import type { CatalogItem } from '@/api/Catalog/Catalog.Schemas'
import type { PlayerTrack } from '@/lib/musicData'
import { useAlbumLibrary } from '@/store/albumLibrary'
import {
  CollectionDownloadAction,
  CollectionQueueActions,
  RemoveDownloadAction,
} from './CollectionMenuActions'
import { MenuAction, MenuDivider } from './OptionsMenu'

export function AlbumOptions({
  albumId,
  catalogItem,
  tracks,
  showFavorite = true,
  showAddToLibrary = true,
  libraryView = false,
  onChoosePlaylist,
  onClose,
}: {
  albumId: string
  catalogItem?: CatalogItem
  tracks: PlayerTrack[]
  showFavorite?: boolean
  showAddToLibrary?: boolean
  libraryView?: boolean
  onChoosePlaylist: () => void
  onClose: () => void
}) {
  const inLibrary = useAlbumLibrary((state) => state.addedAtById[albumId] !== undefined)
  const canAddToLibrary = showAddToLibrary && !inLibrary
  const favorite = useAlbumLibrary((state) => state.favoriteIds.includes(albumId))
  const addAlbum = useAlbumLibrary((state) => state.addAlbum)
  const removeAlbum = useAlbumLibrary((state) => state.removeAlbum)
  const toggleFavorite = useAlbumLibrary((state) => state.toggleFavorite)

  return (
    <>
      <MenuDivider />
      {(showFavorite || canAddToLibrary) && (
        <View className='flex-row'>
          {showFavorite && (
            <MenuAction
              compact
              icon={favorite ? 'heart' : 'heart-outline'}
              label={favorite ? 'Quitar de favoritos' : 'Agregar a favoritos'}
              onPress={() => toggleFavorite(albumId, catalogItem)}
            />
          )}
          {canAddToLibrary && (
            <MenuAction
              compact
              icon='add-circle-outline'
              label='Agregar a biblioteca'
              disabled={!!catalogItem && !tracks.length}
              onPress={() => {
                addAlbum(
                  albumId,
                  catalogItem,
                  tracks.flatMap((track) =>
                    track.catalogItem
                      ? [
                          track.catalogItem,
                        ]
                      : [],
                  ),
                )
              }}
            />
          )}
        </View>
      )}
      <MenuAction
        icon='list-outline'
        label='Agregar a playlist'
        disabled={!tracks.length}
        onPress={onChoosePlaylist}
      />
      <MenuDivider />
      <CollectionQueueActions tracks={tracks} onClose={onClose} />
      {(inLibrary || libraryView) && (
        <>
          <MenuDivider />
          <CollectionDownloadAction kind='album' id={albumId} tracks={tracks} onClose={onClose} />
          <RemoveDownloadAction kind='album' id={albumId} onClose={onClose} />
          {inLibrary && (
            <MenuAction
              destructive
              icon='trash-outline'
              label='Eliminar de la biblioteca'
              onPress={() => {
                removeAlbum(albumId)
                onClose()
              }}
            />
          )}
        </>
      )}
    </>
  )
}
