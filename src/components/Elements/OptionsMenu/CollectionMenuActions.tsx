import { LegendList } from '@legendapp/list/react-native'
import { Text } from 'react-native'
import { usePlaylistCreation } from '@/components/Elements/PlaylistCreation/PlaylistCreationSheet'
import { useTranslation } from '@/lib/i18n'
import type { PlayerTrack } from '@/lib/musicData'
import { usePlayerStore } from '@/store/player'
import { usePlaylistStore } from '@/store/playlists'
import { findDownload, useTrackDownloads } from '@/store/trackDownloads'
import { MenuAction, MenuDivider } from './OptionsMenu'

export function CollectionQueueActions({
  tracks,
  onClose,
}: {
  tracks: PlayerTrack[]
  onClose: () => void
}) {
  const t = useTranslation()

  const hasQueue = usePlayerStore((state) => state.queue.length > 0)
  const playNext = usePlayerStore((state) => state.playNext)
  const addToQueue = usePlayerStore((state) => state.addToQueue)

  return (
    <>
      <MenuAction
        icon='play-forward-outline'
        label={t('Poner a continuación')}
        disabled={!tracks.length}
        onPress={() => {
          playNext(tracks)
          onClose()
        }}
      />
      {hasQueue && tracks.length > 0 && (
        <MenuAction
          icon='add-outline'
          label={t('Agregar a la fila')}
          onPress={() => {
            addToQueue(tracks)
            onClose()
          }}
        />
      )}
    </>
  )
}

export function CollectionDownloadAction({
  kind,
  id,
  tracks,
  onClose,
}: {
  kind: 'album' | 'playlist'
  id: string
  tracks: PlayerTrack[]
  onClose: () => void
}) {
  const t = useTranslation()

  const scope = `${kind}:${id}`
  const records = useTrackDownloads((state) => state.records)
  const request = useTrackDownloads((state) => state.request)
  const preparing = useTrackDownloads((state) => state.preparing.some((job) => job.scope === scope))
  const requested =
    tracks.length > 0 &&
    tracks.every((track) => {
      const record = findDownload(records, track.id, track.catalogItem)
      return (
        record?.scopes.includes(scope) && record.status !== 'failed' && record.status !== 'waiting'
      )
    })
  if (preparing || requested || !tracks.length) return null
  return (
    <MenuAction
      icon='arrow-down'
      label={kind === 'album' ? t('Descargar álbum') : t('Descargar playlist')}
      onPress={() => {
        request(tracks, scope)
        onClose()
      }}
    />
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
  const t = useTranslation()

  const record = useTrackDownloads((state) =>
    kind === 'track'
      ? findDownload(state.records, id)
      : state.records.find((entry) => entry.scopes.includes(`${kind}:${id}`)),
  )
  const remove = useTrackDownloads((state) => state.remove)
  const preparing = useTrackDownloads((state) =>
    state.preparing.some((job) => job.scope === `${kind}:${id}`),
  )
  if (!record && !preparing) return null

  return (
    <>
      {dividerBefore && <MenuDivider />}
      <MenuAction
        destructive
        icon='cloud-download-outline'
        label={
          !preparing && record?.status === 'ready' ? t('Eliminar descarga') : t('Cancelar descarga')
        }
        onPress={() => {
          remove(kind, id)
          onClose()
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
  const t = useTranslation()

  const playlists = usePlaylistStore((state) => state.playlists)
  const destinations = playlists.filter(
    (playlist) => playlist.id !== sourcePlaylistId && !playlist.removedFromLibrary,
  )
  const addTracks = usePlaylistStore((state) => state.addTracks)
  const openPlaylistCreation = usePlaylistCreation()

  return (
    <>
      <MenuAction icon='chevron-back' label={t('Agregar a playlist')} onPress={onBack} />
      <MenuDivider />
      <MenuAction
        icon='add-circle-outline'
        label={t('Nueva playlist')}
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
      <LegendList
        style={{
          maxHeight: 250,
        }}
        data={destinations}
        keyExtractor={(playlist) => playlist.id}
        estimatedItemSize={42}
        renderItem={({ item: playlist }) => (
          <MenuAction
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
        )}
        ListEmptyComponent={
          <Text className='font-inter-regular text-[13px] text-muted px-[12px] py-[10px]'>
            {sourcePlaylistId ? t('No hay otras playlists.') : t('Aún no tienes playlists.')}
          </Text>
        }
      />
    </>
  )
}
