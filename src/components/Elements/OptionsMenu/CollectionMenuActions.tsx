import { Directory, Paths } from 'expo-file-system'
import { Alert, ScrollView, Text, View } from 'react-native'
import { usePlaylistCreation } from '@/components/Elements/PlaylistCreation/PlaylistCreationSheet'
import type { PlayerTrack } from '@/lib/musicData'
import { usePlayerStore } from '@/store/player'
import { usePlaylistStore } from '@/store/playlists'
import { useTrackDownloads } from '@/store/trackDownloads'
import { MenuAction, MenuDivider } from './OptionsMenu'

export function DownloadUnavailable({ onClose }: { onClose: () => void }) {
  return (
    <View className='p-[12px] gap-[12px]'>
      <Text className='font-inter-semibold text-[16px] text-primary'>Descargas</Text>
      <Text className='font-inter-regular text-[13px] text-muted'>
        Las descargas para escuchar sin conexión estarán disponibles próximamente.
      </Text>
      <MenuAction icon='checkmark' label='Listo' onPress={onClose} />
    </View>
  )
}

export function CollectionQueueActions({
  tracks,
  onClose,
}: {
  tracks: PlayerTrack[]
  onClose: () => void
}) {
  const hasQueue = usePlayerStore((state) => state.queue.length > 0)
  const playNext = usePlayerStore((state) => state.playNext)
  const addToQueue = usePlayerStore((state) => state.addToQueue)

  return (
    <>
      <MenuAction
        icon='play-forward-outline'
        label='Poner a continuación'
        disabled={!tracks.length}
        onPress={() => {
          playNext(tracks)
          onClose()
        }}
      />
      {hasQueue && tracks.length > 0 && (
        <MenuAction
          icon='add-outline'
          label='Agregar a la fila'
          onPress={() => {
            addToQueue(tracks)
            onClose()
          }}
        />
      )}
    </>
  )
}

export function RemoveDownloadAction({
  kind,
  id,
  onClose,
  dividerBefore,
}: {
  kind: 'album' | 'playlist' | 'track'
  id: string
  onClose: () => void
  dividerBefore?: boolean
}) {
  const download = new Directory(Paths.document, `${kind}-downloads`, id)
  if (!download.exists || !download.list().length) return null

  return (
    <>
      {dividerBefore && <MenuDivider />}
      <MenuAction
        destructive
        icon='cloud-download-outline'
        label='Eliminar descarga'
        onPress={() => {
          try {
            if (download.exists) download.delete()
            if (kind === 'track') useTrackDownloads.getState().refresh()
            onClose()
          } catch {
            Alert.alert('No se pudo eliminar la descarga', 'Inténtalo de nuevo.')
          }
        }}
      />
    </>
  )
}

export function AddToPlaylistOptions({
  tracks,
  sourcePlaylistId,
  onBack,
  onClose,
  onCreatePlaylist,
}: {
  tracks: PlayerTrack[]
  sourcePlaylistId?: string
  onBack: () => void
  onClose: () => void
  onCreatePlaylist?: (tracks: PlayerTrack[]) => void
}) {
  const playlists = usePlaylistStore((state) => state.playlists)
  const destinations = playlists.filter(
    (playlist) => playlist.id !== sourcePlaylistId && !playlist.removedFromLibrary,
  )
  const addTracks = usePlaylistStore((state) => state.addTracks)
  const openPlaylistCreation = usePlaylistCreation()

  return (
    <>
      <MenuAction icon='chevron-back' label='Agregar a playlist' onPress={onBack} />
      <MenuDivider />
      <MenuAction
        icon='add-circle-outline'
        label='Nueva playlist'
        onPress={() => {
          if (onCreatePlaylist) onCreatePlaylist(tracks)
          else {
            onClose()
            openPlaylistCreation({
              tracks,
            })
          }
        }}
      />
      <ScrollView
        style={{
          maxHeight: 250,
        }}
      >
        {destinations.map((playlist) => (
          <MenuAction
            key={playlist.id}
            icon='musical-notes-outline'
            label={playlist.title}
            onPress={() => {
              addTracks(
                playlist.id,
                tracks.map((track) => track.id),
                tracks.flatMap((track) =>
                  track.catalogItem
                    ? [
                        track.catalogItem,
                      ]
                    : [],
                ),
              )
              onClose()
            }}
          />
        ))}
        {!destinations.length && (
          <Text className='font-inter-regular text-[13px] text-muted px-[12px] py-[10px]'>
            {sourcePlaylistId ? 'No hay otras playlists.' : 'Aún no tienes playlists.'}
          </Text>
        )}
      </ScrollView>
    </>
  )
}
