import { LegendList } from '@legendapp/list/react-native'
import { Alert, Text } from 'react-native'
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
      return record?.scopes.includes(scope) && record.status !== 'failed'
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

  const scope = `${kind}:${id}`
  const records = useTrackDownloads((s) => s.records)
  const single = kind === 'track' ? findDownload(records, id) : undefined
  const relevant =
    kind === 'track'
      ? single
        ? [
            single,
          ]
        : []
      : records.filter((r) => r.scopes.includes(scope))
  const preparing = useTrackDownloads((s) =>
    s.preparing.some((job) =>
      kind === 'track' ? job.tracks.some((item) => item.id === id) : job.scope === scope,
    ),
  )
  const remove = useTrackDownloads((s) => s.remove)
  const ready = relevant.filter((r) => r.status === 'ready')
  const pending = preparing || relevant.length > ready.length
  if (!pending && !ready.length) return null
  function confirmRemoval() {
    const shared = kind === 'track' ? 0 : ready.filter((r) => r.scopes.length > 1).length
    Alert.alert(
      t('Eliminar descarga'),
      kind === 'track'
        ? t('Se quitará del dispositivo para todas las listas y álbumes.')
        : t('Se quitarán {count} descargas. Se conservarán {shared} compartidas.', {
            count: ready.length - shared,
            shared,
          }),
      [
        {
          text: t('Cancelar'),
          style: 'cancel',
        },
        {
          text: t('Eliminar'),
          style: 'destructive',
          onPress: () => {
            const current = useTrackDownloads.getState().records
            const latest =
              kind === 'track'
                ? [
                    findDownload(current, id),
                  ].filter((r) => r?.status === 'ready')
                : current.filter((r) => r.scopes.includes(scope) && r.status === 'ready')
            if (
              latest.length !== ready.length ||
              latest.some(
                (r, i) =>
                  r?.trackId !== ready[i].trackId || r?.scopes.length !== ready[i].scopes.length,
              )
            ) {
              Alert.alert(t('Las descargas cambiaron. Revisa la selección.'))
              return
            }
            remove(kind, id, 'ready')
            onClose()
          },
        },
      ],
    )
  }
  return (
    <>
      {dividerBefore && <MenuDivider />}
      {pending && (
        <MenuAction
          destructive
          icon='close-circle-outline'
          label={kind === 'track' ? t('Cancelar descarga') : t('Cancelar pendientes')}
          onPress={() => {
            remove(kind, id, 'pending')
            onClose()
          }}
        />
      )}
      {ready.length > 0 && (
        <MenuAction
          destructive
          icon='cloud-download-outline'
          label={t('Eliminar descarga')}
          onPress={confirmRemoval}
        />
      )}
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
  const ids = Array.from(new Set(tracks.map((track) => track.id)))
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
            label={
              ids.length === 1 && playlist.trackIds.includes(ids[0])
                ? t('{title} · Ya agregada', {
                    title: playlist.title,
                  })
                : playlist.title
            }
            disabled={ids.length === 1 && playlist.trackIds.includes(ids[0])}
            onPress={() => {
              const before = playlist.trackIds.length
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
              const added =
                (usePlaylistStore.getState().playlists.find((p) => p.id === playlist.id)?.trackIds
                  .length ?? before) - before
              onClose()
              if (tracks.length > 1)
                Alert.alert(
                  playlist.title,
                  t('Se agregaron {added} de {count} canciones.', {
                    added,
                    count: tracks.length,
                  }),
                )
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
