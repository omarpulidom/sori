import { Alert } from 'react-native'
import { useTranslation } from '@/lib/i18n'
import type { PlayerTrack } from '@/lib/musicData'
import type { MusicPlaylist as RecentPlaylist } from '@/lib/musicDb/models'
import type { SortCriterion, SortPreference } from '@/lib/musicSorting'
import { usePlaylistStore } from '@/store/playlists'
import { useTrackDownloads } from '@/store/trackDownloads'
import {
  CollectionDownloadAction,
  CollectionQueueActions,
  RemoveDownloadAction,
} from './CollectionMenuActions'
import { MenuAction, MenuDivider } from './OptionsMenu'
import { SortOptions } from './SortOptions'

export function PlaylistOptions({
  playlist,
  tracks,
  sortPreference,
  onSelectSort,
  onChoosePlaylist,
  onEdit,
  onAddMusic,
  onRemoved,
  onClose,
}: {
  playlist: RecentPlaylist
  tracks: PlayerTrack[]
  sortPreference?: SortPreference
  onSelectSort: (criterion: SortCriterion) => void
  onChoosePlaylist: () => void
  onEdit: () => void
  onAddMusic: () => void
  onRemoved?: () => void
  onClose: () => void
}) {
  const t = useTranslation()

  const removeFromLibrary = usePlaylistStore((state) => state.removeFromLibrary)
  const inLibrary = usePlaylistStore((state) =>
    state.playlists.some((item) => item.id === playlist.id && !item.removedFromLibrary),
  )

  return (
    <>
      <MenuDivider />
      <MenuAction
        icon='list-outline'
        label={t('Agregar a playlist')}
        disabled={!tracks.length}
        onPress={onChoosePlaylist}
      />
      {inLibrary && (
        <>
          <MenuDivider />
          <MenuAction
            icon='musical-notes-outline'
            label={t('Agregar música')}
            onPress={onAddMusic}
          />
          <MenuAction icon='create-outline' label={t('Editar')} onPress={onEdit} />
        </>
      )}
      <MenuDivider />
      <SortOptions section='songs' preference={sortPreference} onSelect={onSelectSort} />
      <MenuDivider />
      <CollectionQueueActions tracks={tracks} onClose={onClose} />
      {inLibrary && (
        <>
          <MenuDivider />
          <CollectionDownloadAction
            kind='playlist'
            id={playlist.id}
            tracks={tracks}
            onClose={onClose}
          />
          <RemoveDownloadAction kind='playlist' id={playlist.id} onClose={onClose} />
          <MenuAction
            destructive
            icon='trash-outline'
            label={t('Eliminar de la biblioteca')}
            onPress={() => {
              Alert.alert(t('Eliminar de la biblioteca'), playlist.title, [
                {
                  text: t('Cancelar'),
                  style: 'cancel',
                },
                {
                  text: t('Eliminar'),
                  style: 'destructive',
                  onPress: () => {
                    try {
                      removeFromLibrary(playlist.id)
                      useTrackDownloads.getState().remove('playlist', playlist.id)
                    } catch {
                      Alert.alert(t('No se pudo guardar la playlist.'))
                      return
                    }
                    onClose()
                    onRemoved?.()
                  },
                },
              ])
            }}
          />
        </>
      )}
    </>
  )
}
