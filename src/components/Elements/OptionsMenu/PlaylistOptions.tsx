import type { PlayerTrack } from '@/lib/musicData'
import type { MusicPlaylist as RecentPlaylist } from '@/lib/musicDb/models'
import type { SortCriterion, SortPreference } from '@/lib/musicSorting'
import { usePlaylistStore } from '@/store/playlists'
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
  onClose,
}: {
  playlist: RecentPlaylist
  tracks: PlayerTrack[]
  sortPreference?: SortPreference
  onSelectSort: (criterion: SortCriterion) => void
  onChoosePlaylist: () => void
  onEdit: () => void
  onAddMusic: () => void
  onClose: () => void
}) {
  const removeFromLibrary = usePlaylistStore((state) => state.removeFromLibrary)
  const inLibrary = usePlaylistStore((state) =>
    state.playlists.some((item) => item.id === playlist.id && !item.removedFromLibrary),
  )

  return (
    <>
      <MenuDivider />
      <MenuAction
        icon='list-outline'
        label='Agregar a playlist'
        disabled={!tracks.length}
        onPress={onChoosePlaylist}
      />
      {inLibrary && (
        <>
          <MenuDivider />
          <MenuAction icon='musical-notes-outline' label='Agregar música' onPress={onAddMusic} />
          <MenuAction icon='create-outline' label='Editar' onPress={onEdit} />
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
