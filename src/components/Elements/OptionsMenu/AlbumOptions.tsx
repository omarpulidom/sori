import { View } from 'react-native'
import type { CatalogItem } from '@/api/Catalog/Catalog.Schemas'
import type { PlayerTrack } from '@/lib/musicData'
import { getMusicRepository } from '@/lib/musicDb/database'
import { useAlbumLibrary } from '@/store/albumLibrary'
import { CollectionQueueActions, RemoveDownloadAction } from './CollectionMenuActions'
import { MenuAction, MenuDivider } from './OptionsMenu'

export function AlbumOptions({
  albumId,
  catalogItem,
  tracks,
  showFavorite = true,
  onChoosePlaylist,
  onClose,
}: {
  albumId: string
  catalogItem?: CatalogItem
  tracks: PlayerTrack[]
  showFavorite?: boolean
  onChoosePlaylist: () => void
  onClose: () => void
}) {
  const inLibrary = useAlbumLibrary((state) => state.addedAtById[albumId] !== undefined)
  const favorite = useAlbumLibrary((state) => state.favoriteIds.includes(albumId))
  const addAlbum = useAlbumLibrary((state) => state.addAlbum)
  const removeAlbum = useAlbumLibrary((state) => state.removeAlbum)
  const toggleFavorite = useAlbumLibrary((state) => state.toggleFavorite)

  return (
    <>
      <MenuDivider />
      {(showFavorite || !inLibrary) && (
        <View className='flex-row'>
          {showFavorite && (
            <MenuAction
              compact
              icon={favorite ? 'heart' : 'heart-outline'}
              label={favorite ? 'Quitar de favoritos' : 'Agregar a favoritos'}
              onPress={() => toggleFavorite(albumId, catalogItem)}
            />
          )}
          {!inLibrary && (
            <MenuAction
              compact
              icon='add-circle-outline'
              label='Agregar a biblioteca'
              disabled={!!catalogItem && !tracks.length}
              onPress={() => {
                if (catalogItem && tracks.length)
                  getMusicRepository().rememberAlbum(
                    catalogItem,
                    tracks.flatMap((track) =>
                      track.catalogItem
                        ? [
                            track.catalogItem,
                          ]
                        : [],
                    ),
                  )
                addAlbum(albumId, catalogItem)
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
      {inLibrary && (
        <>
          <MenuDivider />
          <RemoveDownloadAction kind='album' id={albumId} onClose={onClose} />
          <MenuAction
            destructive
            icon='trash-outline'
            label='Eliminar de la biblioteca'
            onPress={() => {
              removeAlbum(albumId)
              onClose()
            }}
          />
        </>
      )}
    </>
  )
}
