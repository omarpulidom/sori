import { Ionicons } from '@expo/vector-icons'
import { type ReactElement, useMemo, useState } from 'react'
import { ActivityIndicator, Pressable, Text, View } from 'react-native'
import { Colors } from '@/components/colors'
import { TrackOptionsMenu } from '@/components/Elements/OptionsMenu/TrackOptionsMenu'
import { TabLegendList } from '@/components/Elements/TabDock/DockContext'
import { TrackFavoriteButton, TrackRowDetails } from '@/components/Elements/TrackRowDetails'
import { CollectionSummary } from '@/components/Elements/TrackWheel/CollectionSummary'
import { catalogTrack, type PlayerTrack, readTrackItem } from '@/lib/musicData'
import type { DownloadRecord } from '@/lib/musicDb/models'
import { usePlayerStore } from '@/store/player'
import { findDownload, useTrackDownloads } from '@/store/trackDownloads'
import { useTrackLibrary, useTrackLibraryStatus } from '@/store/trackLibrary'

const PROGRESS_SIZE = 22
const PROGRESS_HALF = PROGRESS_SIZE / 2
const PROGRESS_STROKE = 2.5

function ProgressHalf({ right, angle, color }: { right: boolean; angle: number; color: string }) {
  return (
    <View
      style={{
        position: 'absolute',
        left: right ? PROGRESS_HALF : 0,
        width: PROGRESS_HALF,
        height: PROGRESS_SIZE,
        overflow: 'hidden',
      }}
    >
      <View
        style={{
          position: 'absolute',
          left: right ? -PROGRESS_HALF : 0,
          width: PROGRESS_SIZE,
          height: PROGRESS_SIZE,
          transform: [
            {
              rotate: `${angle}deg`,
            },
          ],
        }}
      >
        <View
          style={{
            position: 'absolute',
            left: right ? 0 : PROGRESS_HALF,
            width: PROGRESS_HALF,
            height: PROGRESS_SIZE,
            overflow: 'hidden',
          }}
        >
          <View
            style={{
              position: 'absolute',
              left: right ? 0 : -PROGRESS_HALF,
              width: PROGRESS_SIZE,
              height: PROGRESS_SIZE,
              borderRadius: PROGRESS_HALF,
              borderWidth: PROGRESS_STROKE,
              borderColor: color,
            }}
          />
        </View>
      </View>
    </View>
  )
}

export function DownloadProgress({
  progress,
  color = Colors.muted,
}: {
  progress?: number
  color?: string
}) {
  if (progress === undefined || !Number.isFinite(progress))
    return <ActivityIndicator size='small' color={color} />

  const value = Math.max(0, Math.min(1, progress))
  const angle = value * 360

  return (
    <View
      accessibilityRole='progressbar'
      accessibilityLabel='Progreso de descarga'
      accessibilityValue={{
        min: 0,
        max: 100,
        now: Math.round(value * 100),
      }}
      style={{
        width: PROGRESS_SIZE,
        height: PROGRESS_SIZE,
      }}
    >
      <View
        style={{
          position: 'absolute',
          width: PROGRESS_SIZE,
          height: PROGRESS_SIZE,
          borderRadius: PROGRESS_HALF,
          borderWidth: PROGRESS_STROKE,
          borderColor: color,
          opacity: 0.22,
        }}
      />
      <ProgressHalf right angle={Math.min(angle, 180)} color={color} />
      <ProgressHalf right={false} angle={Math.max(0, angle - 180)} color={color} />
    </View>
  )
}

export function useDownloadSummary(tracks: readonly PlayerTrack[]) {
  const records = useTrackDownloads((state) => state.records)
  const progress = useTrackDownloads((state) => state.progress)
  const found = useMemo(
    () => tracks.map((track) => findDownload(records, track.id, track.catalogItem)),
    [
      tracks,
      records,
    ],
  )
  const ready = found.filter((record) => record?.status === 'ready').length
  const pending = found.some(
    (record) =>
      record &&
      [
        'downloading',
        'queued',
        'waiting',
      ].includes(record.status),
  )
  const fraction = found.reduce(
    (total, record) =>
      total + (record?.status === 'ready' ? 1 : record ? (progress[record.trackId] ?? 0) : 0),
    0,
  )
  return {
    complete: tracks.length > 0 && ready === tracks.length,
    pending,
    allRequested: found.every(
      (record) => record && record.status !== 'failed' && record.status !== 'waiting',
    ),
    progress: tracks.length ? fraction / tracks.length : 0,
  }
}

export function DownloadTrackControl({
  track,
  color = Colors.muted,
}: {
  track: PlayerTrack
  color?: string
}) {
  const record = useTrackDownloads((state) =>
    findDownload(state.records, track.id, track.catalogItem),
  )
  const progress = useTrackDownloads((state) =>
    record ? state.progress[record.trackId] : undefined,
  )
  const request = useTrackDownloads((state) => state.request)
  const retry = useTrackDownloads((state) => state.retry)
  if (record?.status === 'ready') return null
  const pending = record?.status === 'queued' || record?.status === 'downloading'
  const failed = record?.status === 'failed' || record?.status === 'waiting'
  return (
    <Pressable
      className='w-[36px] h-[44px] items-center justify-center'
      accessibilityRole='button'
      accessibilityLabel={`${pending ? 'Descargando' : failed ? 'Reintentar descarga de' : 'Descargar'} ${track.title}`}
      accessibilityState={{
        busy: pending,
        disabled: pending,
      }}
      accessibilityValue={
        pending && progress !== undefined
          ? {
              min: 0,
              max: 100,
              now: Math.round(progress * 100),
            }
          : undefined
      }
      disabled={pending}
      onPress={() =>
        record
          ? retry(record.trackId)
          : request([
              track,
            ])
      }
    >
      {pending ? (
        <DownloadProgress progress={progress} color={color} />
      ) : (
        <Ionicons name={failed ? 'refresh-outline' : 'arrow-down'} size={23} color={color} />
      )}
    </Pressable>
  )
}

function DownloadFavorite({ track }: { track: PlayerTrack }) {
  const downloadedIds = useTrackDownloads((state) => state.trackIds)
  const { favorite } = useTrackLibraryStatus(track, downloadedIds)
  const toggleFavorite = useTrackLibrary((state) => state.toggleFavorite)
  return (
    <TrackFavoriteButton
      title={track.title}
      favorite={favorite}
      onPress={() => toggleFavorite(track.id, track.catalogItem)}
    />
  )
}

function TransferRow({ record }: { record: DownloadRecord }) {
  const item = readTrackItem(record.trackId)
  const progress = useTrackDownloads((state) => state.progress[record.trackId])
  const retry = useTrackDownloads((state) => state.retry)
  const remove = useTrackDownloads((state) => state.remove)
  if (!item) return null
  const track = catalogTrack(item)
  const label =
    record.status === 'failed'
      ? record.error || 'Error de descarga'
      : record.status === 'waiting'
        ? 'Esperando conexión'
        : record.status === 'queued'
          ? 'En cola'
          : 'Descargando…'
  return (
    <View className='py-[8px] border-b-hairline border-border gap-[4px]'>
      <View className='flex-row items-center gap-[8px]'>
        <TrackRowDetails track={track} />
        <DownloadFavorite track={track} />
        {record.status === 'downloading' && (
          <View className='w-[36px] h-[44px] items-center justify-center'>
            <DownloadProgress progress={progress} />
          </View>
        )}
        {(record.status === 'failed' || record.status === 'waiting') && (
          <Pressable
            className='w-[36px] h-[44px] items-center justify-center'
            accessibilityRole='button'
            accessibilityLabel={`Reintentar ${track.title}`}
            onPress={() => retry(record.trackId)}
          >
            <Ionicons name='refresh-outline' size={22} color={Colors.primary} />
          </Pressable>
        )}
        <Pressable
          className='w-[36px] h-[44px] items-center justify-center'
          accessibilityRole='button'
          accessibilityLabel={`Cancelar descarga de ${track.title}`}
          onPress={() => remove('track', record.trackId)}
        >
          <Ionicons name='close' size={22} color={Colors.muted} />
        </Pressable>
      </View>
      <Text className='font-inter-regular text-[11px] text-muted ml-[44px]' numberOfLines={2}>
        {label}
      </Text>
    </View>
  )
}

export function DownloadList({
  pending,
  ready,
  header,
  topInset,
}: {
  pending: DownloadRecord[]
  ready: PlayerTrack[]
  header?: ReactElement
  topInset?: number
}) {
  const [menuTrack, setMenuTrack] = useState<PlayerTrack>()
  const tracks = [
    ...pending.map((record) => ({
      key: record.trackId,
      record,
    })),
    ...ready.map((track) => ({
      key: track.id,
      track,
    })),
  ]
  return (
    <>
      <TabLegendList
        data={tracks}
        keyExtractor={(entry) => entry.key}
        estimatedItemSize={72}
        fadeEdges
        topInset={topInset}
        contentContainerStyle={{
          paddingHorizontal: 22,
        }}
        ListHeaderComponent={header}
        ListFooterComponent={
          tracks.length ? (
            <View className='pt-[18px] pb-[8px]'>
              <CollectionSummary tracks={ready} />
            </View>
          ) : undefined
        }
        ListEmptyComponent={
          <View className='pt-[60px] items-center gap-[8px]'>
            <Ionicons name='arrow-down' size={34} color={Colors.muted} />
            <Text className='font-inter-semibold text-[18px] text-primary'>Sin descargas</Text>
          </View>
        }
        renderItem={({ item }) =>
          'record' in item ? (
            <TransferRow record={item.record} />
          ) : (
            <View className='flex-row items-center gap-[8px] min-h-[62px] py-[8px] border-b-hairline border-border'>
              <Pressable
                className='flex-1 flex-row items-center gap-[8px] min-w-0'
                accessibilityRole='button'
                accessibilityLabel={`Reproducir ${item.track.title}`}
                onPress={() => {
                  const player = usePlayerStore.getState()
                  if (player.queue[player.trackIndex]?.id === item.track.id) player.togglePlaying()
                  else
                    player.playQueue(
                      ready,
                      ready.findIndex((track) => track.id === item.track.id),
                    )
                }}
              >
                <TrackRowDetails track={item.track} />
              </Pressable>
              <DownloadFavorite track={item.track} />
              <Pressable
                className='w-[36px] h-[44px] items-center justify-center'
                accessibilityRole='button'
                accessibilityLabel={`Opciones de ${item.track.title}`}
                onPress={() => setMenuTrack(item.track)}
              >
                <Ionicons name='ellipsis-horizontal' size={23} color={Colors.muted} />
              </Pressable>
            </View>
          )
        }
      />
      <TrackOptionsMenu track={menuTrack} onClose={() => setMenuTrack(undefined)} />
    </>
  )
}
