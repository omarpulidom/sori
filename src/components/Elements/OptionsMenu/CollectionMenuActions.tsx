import { Directory, Paths } from 'expo-file-system'
import { useState } from 'react'
import { Alert, ScrollView, Text, View } from 'react-native'
import type { PlayerTrack } from '@/lib/musicData'
import { usePlayerStore } from '@/store/player'
import { usePlaylistStore } from '@/store/playlists'
import { MenuAction, MenuDivider } from './OptionsMenu'
import { PlaylistEditor } from './PlaylistEditor'

export function DownloadUnavailable({ onClose }: { onClose: () => void }) {
  return (
    <View className='p-[12px] gap-[12px]'>
      <Text className='font-inter-semibold text-[16px] text-primary'>Descargas</Text>
      <Text className='font-inter-regular text-[13px] text-muted'>
        Las descargas estarán disponibles cuando se conecte una fuente de audio.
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
  const playableTracks = tracks.filter((track) => !track.catalogItem)

  return (
    <>
      <MenuAction
        icon='play-forward-outline'
        label='Poner a continuación'
        disabled={!playableTracks.length}
        onPress={() => {
          playNext(playableTracks)
          onClose()
        }}
      />
      {hasQueue && playableTracks.length > 0 && (
        <MenuAction
          icon='add-outline'
          label='Agregar a la fila'
          onPress={() => {
            addToQueue(playableTracks)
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
}: {
  tracks: PlayerTrack[]
  sourcePlaylistId?: string
  onBack: () => void
  onClose: () => void
}) {
  const playlists = usePlaylistStore((state) => state.playlists)
  const destinations = playlists.filter(
    (playlist) => playlist.id !== sourcePlaylistId && !playlist.removedFromLibrary,
  )
  const addTracks = usePlaylistStore((state) => state.addTracks)
  const createPlaylist = usePlaylistStore((state) => state.createPlaylist)
  const [creating, setCreating] = useState(false)
  if (creating)
    return (
      <PlaylistEditor
        onBack={() => setCreating(false)}
        onSave={(details) => {
          createPlaylist(
            details,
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
    )

  return (
    <>
      <MenuAction icon='chevron-back' label='Agregar a playlist' onPress={onBack} />
      <MenuDivider />
      <MenuAction
        icon='add-circle-outline'
        label='Nueva playlist'
        onPress={() => setCreating(true)}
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
