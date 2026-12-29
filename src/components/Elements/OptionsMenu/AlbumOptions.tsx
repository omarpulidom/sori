import { View } from 'react-native'
import type { CatalogItem } from '@/api/Catalog/Catalog.Schemas'
import { useTranslation } from '@/lib/i18n'
import type { PlayerTrack } from '@/lib/musicData'
import { useAlbumLibrary } from '@/store/albumLibrary'
import { useTrackDownloads } from '@/store/trackDownloads'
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
  onViewFullAlbum,
  onAddToLibrary,
  onChoosePlaylist,
  onRemoved,
  onClose,
}: {
  albumId: string
  catalogItem?: CatalogItem
  tracks: PlayerTrack[]
  showFavorite?: boolean
  showAddToLibrary?: boolean
  libraryView?: boolean
  onViewFullAlbum?: () => void
  onAddToLibrary: () => void
  onChoosePlaylist: () => void
  onRemoved?: () => void
  onClose: () => void
}) {
  const t = useTranslation()

  const inLibrary = useAlbumLibrary((state) => state.addedAtById[albumId] !== undefined)
  const canAddToLibrary = showAddToLibrary && !inLibrary
  const favorite = useAlbumLibrary((state) => state.favoriteIds.includes(albumId))
  const removeAlbum = useAlbumLibrary((state) => state.removeAlbum)
  const toggleFavorite = useAlbumLibrary((state) => state.toggleFavorite)

  return (
    <>
      <MenuDivider />
      {onViewFullAlbum && (
        <MenuAction
          icon='albums-outline'
          label={t('Ver álbum completo')}
          onPress={onViewFullAlbum}
        />
      )}
      {(showFavorite || canAddToLibrary) && (
        <View className='flex-row'>
          {showFavorite && (
            <MenuAction
              compact
              icon={favorite ? 'heart' : 'heart-outline'}
              label={favorite ? t('Quitar de favoritos') : t('Agregar a favoritos')}
              onPress={() => toggleFavorite(albumId, catalogItem)}
            />
          )}
          {canAddToLibrary && (
            <MenuAction
              compact
              icon='add-circle-outline'
              label={t('Agregar a biblioteca')}
              disabled={!!catalogItem && !tracks.length}
              onPress={onAddToLibrary}
            />
          )}
        </View>
      )}
      <MenuAction
        icon='list-outline'
        label={t('Agregar a playlist')}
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
              label={t('Eliminar de la biblioteca')}
              onPress={() => {
                removeAlbum(albumId)
                useTrackDownloads.getState().remove('album', albumId)
                onClose()
                onRemoved?.()
              }}
            />
          )}
        </>
      )}
    </>
  )
}
