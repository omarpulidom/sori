import { useState } from 'react'
import { TextInput, View } from 'react-native'
import { Colors } from '@/components/colors'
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
  onFavorite,
  onClose,
}: {
  playlist: RecentPlaylist
  tracks: PlayerTrack[]
  sortPreference?: SortPreference
  onSelectSort: (criterion: SortCriterion) => void
  onChoosePlaylist: () => void
  onEdit: () => void
  onFavorite?: () => void
  onClose: () => void
}) {
  const toggleFavorite = usePlaylistStore((state) => state.toggleFavorite)
  const removeFromLibrary = usePlaylistStore((state) => state.removeFromLibrary)

  return (
    <>
      <MenuDivider />
      <View className='flex-row'>
        <MenuAction
          compact
          icon={playlist.isFavorite ? 'heart' : 'heart-outline'}
          label={playlist.isFavorite ? 'Quitar de favoritos' : 'Agregar a favoritos'}
          onPress={onFavorite ?? (() => toggleFavorite(playlist.id))}
        />
      </View>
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

export function EditPlaylistOptions({
  playlist,
  onBack,
  onClose,
}: {
  playlist: RecentPlaylist
  onBack: () => void
  onClose: () => void
}) {
  const [title, setTitle] = useState(playlist.title)
  const rename = usePlaylistStore((state) => state.rename)

  function save() {
    if (!title.trim()) return
    rename(playlist.id, title)
    onClose()
  }

  return (
    <>
      <MenuAction icon='chevron-back' label='Editar playlist' onPress={onBack} />
      <MenuDivider />
      <TextInput
        accessibilityLabel='Nombre de la playlist'
        className='mx-[12px] my-[6px] rounded-[10px] border border-border px-[10px] py-[8px] font-inter-regular text-[14px] text-primary'
        value={title}
        onChangeText={setTitle}
        placeholder='Nombre de la playlist'
        placeholderTextColor={Colors.muted}
        returnKeyType='done'
        onSubmitEditing={save}
      />
      <MenuAction icon='checkmark' label='Guardar' disabled={!title.trim()} onPress={save} />
    </>
  )
}
