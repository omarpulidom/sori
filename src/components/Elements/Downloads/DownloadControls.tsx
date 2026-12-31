import { Ionicons } from '@expo/vector-icons'
import { LegendList, type LegendListRef } from '@legendapp/list/react-native'
import { type ReactElement, useMemo, useState } from 'react'
import { ActivityIndicator, Pressable, Text, useWindowDimensions, View } from 'react-native'
import { Colors } from '@/components/colors'
import { TrackOptionsMenu } from '@/components/Elements/OptionsMenu/TrackOptionsMenu'
import { useMenuTiming } from '@/components/Elements/OptionsMenu/useMenuTiming'
import { TabLegendList } from '@/components/Elements/TabDock/DockContext'
import { LibraryEmptyState } from '@/components/Elements/TabDock/LibraryEmptyState'
import {
  TRACK_ACTIONS_CLASS,
  TRACK_DETAILS_CLASS,
  TRACK_ROW_CLASS,
  TRACK_ROW_HEIGHT,
  TrackFavoriteButton,
  TrackRowDetails,
} from '@/components/Elements/TrackRowDetails'
import { CollectionSummary } from '@/components/Elements/TrackWheel/CollectionSummary'
import { knownMessage, useTranslation } from '@/lib/i18n'
import { catalogTrack, type PlayerTrack } from '@/lib/musicData'
import type { TransferRowData } from '@/lib/transferRows'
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

export function hasDownloadProgress(progress?: number): progress is number {
  return progress !== undefined && Number.isFinite(progress)
}

export function DownloadProgress({
  progress,
  color = Colors.muted,
}: {
  progress?: number
  color?: string
}) {
  const value = hasDownloadProgress(progress) ? Math.max(0, Math.min(1, progress)) : undefined

  return (
    <View
      className='items-center justify-center'
      accessibilityElementsHidden
      importantForAccessibility='no-hide-descendants'
      pointerEvents='none'
      style={{
        width: PROGRESS_SIZE,
        height: PROGRESS_SIZE,
      }}
    >
      {value === undefined ? (
        <ActivityIndicator size='small' color={color} />
      ) : (
        <>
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
          <ProgressHalf right angle={Math.min(value * 360, 180)} color={color} />
          <ProgressHalf right={false} angle={Math.max(0, value * 360 - 180)} color={color} />
          <View className='absolute inset-0 items-center justify-center'>
            <Ionicons name='stop' size={9} color={color} />
          </View>
        </>
      )}
    </View>
  )
}

export function useDownloadSummary(tracks: readonly PlayerTrack[], scope?: string) {
  const preparing = useTrackDownloads(
    (state) => scope !== undefined && state.preparing.some((job) => job.scope === scope),
  )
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
      scope !== undefined &&
      record.scopes.includes(scope) &&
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
    pending: preparing || pending,
    progress: preparing ? undefined : tracks.length ? fraction / tracks.length : 0,
  }
}

export function DownloadTrackControl({
  track,
  color = Colors.muted,
}: {
  track: PlayerTrack
  color?: string
}) {
  const t = useTranslation()

  const record = useTrackDownloads((state) =>
    findDownload(state.records, track.id, track.catalogItem),
  )
  const progress = useTrackDownloads((state) =>
    record ? state.progress[record.trackId] : undefined,
  )
  const request = useTrackDownloads((state) => state.request)
  const retry = useTrackDownloads((state) => state.retry)
  const remove = useTrackDownloads((state) => state.remove)
  const preparing = useTrackDownloads((state) =>
    state.preparing.some((job) => job.tracks.length === 1 && job.tracks[0].id === track.id),
  )
  const offline = useTrackDownloads((s) => s.offline)
  const waiting = record?.status === 'waiting' || (offline && record?.status === 'queued')
  const pending =
    preparing || waiting || record?.status === 'queued' || record?.status === 'downloading'
  const canCancel = pending && !waiting && hasDownloadProgress(progress)
  const disabled = pending && !canCancel
  if (record?.status === 'ready') return null
  const failed = record?.status === 'failed'
  return (
    <Pressable
      className='w-[36px] h-[44px] items-center justify-center'
      accessibilityRole='button'
      accessibilityLabel={
        canCancel
          ? t('Cancelar descarga de {title}', {
              title: track.title,
            })
          : `${waiting ? t('Esperando conexión') : pending ? t('Descargando') : failed ? t('Reintentar descarga de') : t('Descargar')} ${track.title}`
      }
      accessibilityState={{
        busy: pending,
        disabled,
      }}
      accessibilityValue={
        canCancel
          ? {
              min: 0,
              max: 100,
              now: Math.round(progress * 100),
            }
          : undefined
      }
      disabled={disabled}
      onPress={() =>
        pending
          ? remove('track', preparing ? track.id : (record?.trackId ?? track.id), 'pending')
          : record
            ? retry(record.trackId)
            : request([
                track,
              ])
      }
    >
      {waiting ? (
        <Ionicons name='cloud-offline-outline' color={color} size={22} />
      ) : pending ? (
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

function TransferRow({ row: { record, item } }: { row: TransferRowData }) {
  const t = useTranslation()

  const offline = useTrackDownloads((state) => state.offline)
  const progress = useTrackDownloads((state) => state.progress[record.trackId])
  const retry = useTrackDownloads((state) => state.retry)
  const remove = useTrackDownloads((state) => state.remove)
  const track = catalogTrack(item)
  const downloading = record.status === 'downloading'
  const showingSpinner = downloading && !hasDownloadProgress(progress)
  const label =
    record.status === 'failed'
      ? t(knownMessage(record.error, 'Error de descarga'))
      : offline || record.status === 'waiting'
        ? t('Esperando conexión')
        : undefined
  return (
    <View className='py-[8px] border-b-hairline border-border gap-[4px]'>
      <View className='flex-row items-center gap-[8px]'>
        <View className={TRACK_DETAILS_CLASS}>
          <TrackRowDetails track={track} />
        </View>
        <View className={TRACK_ACTIONS_CLASS}>
          <DownloadFavorite track={track} />
          {!offline && record.status === 'failed' && (
            <Pressable
              className='w-[36px] h-[44px] items-center justify-center'
              accessibilityRole='button'
              accessibilityLabel={t('Reintentar {title}', {
                title: track.title,
              })}
              onPress={() => retry(record.trackId)}
            >
              <Ionicons name='refresh-outline' size={22} color={Colors.primary} />
            </Pressable>
          )}
          <Pressable
            className='w-[36px] h-[44px] items-center justify-center'
            accessibilityRole='button'
            accessibilityLabel={
              showingSpinner
                ? `${t('Descargando')} ${track.title}`
                : t('Cancelar descarga de {title}', {
                    title: track.title,
                  })
            }
            accessibilityState={{
              busy: downloading,
              disabled: showingSpinner,
            }}
            accessibilityValue={
              downloading && hasDownloadProgress(progress)
                ? {
                    min: 0,
                    max: 100,
                    now: Math.round(progress * 100),
                  }
                : undefined
            }
            disabled={showingSpinner}
            onPress={() => remove('track', record.trackId, 'pending')}
          >
            {downloading ? (
              <DownloadProgress progress={progress} />
            ) : (
              <Ionicons name='close' size={22} color={Colors.muted} />
            )}
          </Pressable>
        </View>
      </View>
      {label && (
        <Text className='font-inter-regular text-[11px] text-muted ml-[46px]' numberOfLines={2}>
          {label}
        </Text>
      )}
    </View>
  )
}

export function PreparingDownloads() {
  const t = useTranslation()
  const jobs = useTrackDownloads((s) => s.preparing)
  return jobs.map((job) => (
    <View key={job.id} className='flex-row items-center gap-3 px-5'>
      <Text
        accessibilityLiveRegion='polite'
        className='flex-1 text-muted font-inter-medium text-[13px]'
      >
        {t('Preparando descargas · {count} canciones', {
          count: job.tracks.length,
        })}
      </Text>
      <View className='w-[44px] h-[44px] items-center justify-center'>
        <DownloadProgress />
      </View>
    </View>
  ))
}

export function PendingDownloadList({ records: rows }: { records: TransferRowData[] }) {
  const { width } = useWindowDimensions()
  if (!rows.length) return null
  return (
    <LegendList
      data={rows}
      keyExtractor={(row) => row.key}
      renderItem={({ item }) => <TransferRow row={item} />}
      estimatedItemSize={84}
      drawDistance={150}
      estimatedListSize={{
        width,
        height: 150,
      }}
      style={{
        flexGrow: 0,
        height: 150,
      }}
      contentContainerStyle={{
        paddingHorizontal: 22,
      }}
      nestedScrollEnabled
    />
  )
}

export function DownloadList({
  listRef,
  initialScrollOffset,
  filtered,
  pending,
  ready,
  header,
  topInset,
}: {
  listRef?: React.Ref<LegendListRef>
  initialScrollOffset?: number
  filtered?: boolean
  pending: TransferRowData[]
  ready: PlayerTrack[]
  header?: ReactElement
  topInset?: number
}) {
  const t = useTranslation()
  const { fontScale } = useWindowDimensions()
  const readyRowHeight = fontScale <= 1 ? TRACK_ROW_HEIGHT : undefined

  const preparing = useTrackDownloads((s) => s.preparing.length > 0)
  const [menuTrack, setMenuTrack] = useState<PlayerTrack>()
  const menuTiming = useMenuTiming(!!menuTrack)
  const tracks = [
    ...pending,
    ...ready.map((track) => ({
      key: track.id,
      track,
    })),
  ]
  return (
    <>
      <TabLegendList
        ref={listRef}
        initialScrollOffset={initialScrollOffset}
        data={tracks}
        // The row moves and changes height when a transfer becomes a playable track.
        keyExtractor={(entry) =>
          'record' in entry ? `transfer:${entry.key}` : `ready:${entry.key}`
        }
        getItemType={(entry) => ('record' in entry ? 'transfer' : 'ready')}
        getFixedItemSize={(entry) => ('record' in entry ? undefined : readyRowHeight)}
        experimental_hideItemsUntilMeasured={pending.length > 0 || readyRowHeight === undefined}
        estimatedItemSize={72}
        fadeEdges
        topInset={topInset}
        contentContainerStyle={{
          paddingHorizontal: 22,
        }}
        ListHeaderComponent={
          <>
            <PreparingDownloads />
            {header}
          </>
        }
        ListFooterComponent={
          ready.length ? (
            <View className='pt-[18px] pb-[8px]'>
              <CollectionSummary tracks={ready} />
            </View>
          ) : undefined
        }
        ListEmptyComponent={
          preparing ? null : (
            <LibraryEmptyState
              icon='arrow-down'
              message={filtered ? t('Sin resultados') : t('Sin descargas')}
            />
          )
        }
        renderItem={({ item }) =>
          'record' in item ? (
            <TransferRow row={item} />
          ) : (
            <View
              className={TRACK_ROW_CLASS}
              style={{
                height: readyRowHeight,
              }}
            >
              <Pressable
                className={TRACK_DETAILS_CLASS}
                accessibilityRole='button'
                accessibilityLabel={t('Reproducir {title}', {
                  title: item.track.title,
                })}
                onPress={() => {
                  const player = usePlayerStore.getState()
                  if (player.queue[player.trackIndex]?.id === item.track.id) player.toggleTrackRow()
                  else
                    player.playQueue(
                      ready,
                      ready.findIndex((track) => track.id === item.track.id),
                    )
                }}
              >
                <TrackRowDetails track={item.track} />
              </Pressable>
              <View className={TRACK_ACTIONS_CLASS}>
                <DownloadFavorite track={item.track} />
                <Pressable
                  className='w-[36px] h-[44px] items-center justify-center'
                  accessibilityRole='button'
                  accessibilityLabel={t('Opciones de {title}', {
                    title: item.track.title,
                  })}
                  onPress={() => {
                    menuTiming.start()
                    setMenuTrack(item.track)
                  }}
                >
                  <Ionicons name='ellipsis-horizontal' size={23} color={Colors.muted} />
                </Pressable>
              </View>
            </View>
          )
        }
      />
      <TrackOptionsMenu
        onShow={menuTiming.shown}
        track={menuTrack}
        showFavorite={false}
        onClose={() => setMenuTrack(undefined)}
      />
    </>
  )
}
