import type { PlayerTrack } from '@/lib/musicData'
import type { MusicPlaylist as RecentPlaylist } from '@/lib/musicDb/models'
import type { SortCriterion, SortPreference } from '@/lib/musicSorting'
import { usePlaylistStore } from '@/store/playlists'
import { CollectionQueueActions, RemoveDownloadAction } from './CollectionMenuActions'
import { MenuAction, MenuDivider } from './OptionsMenu'
import { SortOptions } from './SortOptions'

export function PlaylistOptions({
  playlist,
  tracks,
  sortPreference,
  onSelectSort,
  onChoosePlaylist,
  onEdit,
  onClose,
}: {
  playlist: RecentPlaylist
  tracks: PlayerTrack[]
  sortPreference?: SortPreference
  onSelectSort: (criterion: SortCriterion) => void
  onChoosePlaylist: () => void
  onEdit: () => void
  onClose: () => void
}) {
  const removeFromLibrary = usePlaylistStore((state) => state.removeFromLibrary)

  return (
    <>
      <MenuDivider />
      <MenuAction
        icon='list-outline'
        label='Agregar a playlist'
        disabled={!tracks.length}
        onPress={onChoosePlaylist}
      />
      <MenuDivider />
      <MenuAction icon='create-outline' label='Editar' onPress={onEdit} />
      <MenuDivider />
      <SortOptions section='songs' preference={sortPreference} onSelect={onSelectSort} />
      <MenuDivider />
      <CollectionQueueActions tracks={tracks} onClose={onClose} />
      {!playlist.removedFromLibrary && (
        <>
          <MenuDivider />
          <RemoveDownloadAction kind='playlist' id={playlist.id} onClose={onClose} />
          <MenuAction
            destructive
            icon='trash-outline'
            label='Eliminar de la biblioteca'
            onPress={() => {
              removeFromLibrary(playlist.id)
              onClose()
            }}
          />
        </>
      )}
    </>
  )
}
