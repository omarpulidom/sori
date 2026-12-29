import { Ionicons } from '@expo/vector-icons'
import type { ComponentProps } from 'react'
import { Pressable, View } from 'react-native'
import { Colors } from '@/components/colors'
import {
  DownloadProgress,
  hasDownloadProgress,
  useDownloadSummary,
} from '@/components/Elements/Downloads/DownloadControls'
import { GlossyStyles, useAppAccent } from '@/components/glossyStyles'
import { useTranslation } from '@/lib/i18n'
import type { PlayerTrack } from '@/lib/musicData'
import { useTrackDownloads } from '@/store/trackDownloads'
import { useTrackLibrary, useTracksOutsideLibrary } from '@/store/trackLibrary'

export const COLLECTION_ACTION_SIZE = 44

type CollectionAction = {
  icon: ComponentProps<typeof Ionicons>['name']
  selectedIcon?: ComponentProps<typeof Ionicons>['name']
  label: string
  onPress: () => void
  disabled?: boolean
  selected?: boolean
  translucent?: boolean
  downloading?: boolean
  progress?: number
  onCancelDownload?: () => void
}

function HeroActionButton({
  action,
  grouped = false,
}: {
  action: CollectionAction
  grouped?: boolean
}) {
  const t = useTranslation()
  const { icon, selectedIcon, label, onPress, disabled, selected, translucent } = action
  const showingSpinner = action.downloading && !hasDownloadProgress(action.progress)
  const unavailable = disabled || showingSpinner
  const displayedIcon = selected && selectedIcon ? selectedIcon : icon
  const accent = useAppAccent()
  const highlighted = icon === 'play' || (translucent && selected)
  const color = highlighted ? '#fff' : grouped && disabled ? Colors.muted : Colors.primary
  const style = grouped
    ? undefined
    : highlighted
      ? accent.styles.button
      : translucent
        ? GlossyStyles.translucentButton
        : GlossyStyles.button

  return (
    <Pressable
      className={
        grouped
          ? 'flex-1 items-center justify-center'
          : showingSpinner
            ? 'w-[44px] h-[44px] items-center justify-center rounded-full'
            : 'w-[44px] h-[44px] items-center justify-center rounded-full disabled:opacity-40'
      }
      style={style}
      accessibilityRole='button'
      accessibilityLabel={showingSpinner ? t('Descargando') : label}
      accessibilityValue={
        action.downloading && hasDownloadProgress(action.progress)
          ? {
              min: 0,
              max: 100,
              now: Math.round(action.progress * 100),
            }
          : undefined
      }
      accessibilityState={{
        selected,
        disabled: unavailable,
        busy: action.downloading,
      }}
      disabled={unavailable}
      onPress={action.downloading ? action.onCancelDownload : onPress}
    >
      {action.downloading ? (
        <DownloadProgress progress={action.progress} color={color} />
      ) : icon === 'add' ? (
        <View className='w-[22px] h-[22px] items-center justify-center' pointerEvents='none'>
          <View
            style={{
              position: 'absolute',
              width: 15.5,
              height: 2.1,
              borderRadius: 1.05,
              backgroundColor: color,
            }}
          />
          <View
            style={{
              position: 'absolute',
              width: 2.1,
              height: 15.5,
              borderRadius: 1.05,
              backgroundColor: color,
            }}
          />
        </View>
      ) : (
        <Ionicons
          name={displayedIcon}
          size={icon === 'play' ? 23 : 22}
          color={displayedIcon === 'heart' ? (accent.favoriteColor ?? color) : color}
        />
      )}
    </Pressable>
  )
}

export function CollectionActions({
  leading,
  center = [],
  trailing,
  className = '',
}: {
  leading?: readonly CollectionAction[]
  center?: readonly CollectionAction[]
  trailing?: CollectionAction
  className?: string
}) {
  return (
    <View
      className={`self-stretch flex-row items-center gap-[8px] ${className}`}
      pointerEvents='box-none'
    >
      <View className='flex-1 flex-row items-center gap-[10px]' pointerEvents='box-none'>
        {leading?.map((action) => (
          <HeroActionButton key={action.icon} action={action} />
        ))}
      </View>
      {center.length > 0 && (
        <View
          className='flex-row h-[44px] rounded-full'
          style={[
            GlossyStyles.button,
            {
              width: center.length === 1 ? 44 : center.length * 58,
            },
          ]}
        >
          {center.map((action) => (
            <HeroActionButton key={action.icon} action={action} grouped />
          ))}
        </View>
      )}
      <View className='flex-1 items-end' pointerEvents='box-none'>
        {trailing && <HeroActionButton action={trailing} />}
      </View>
    </View>
  )
}

type SongActionsProps = {
  tracks: readonly PlayerTrack[]
  disabled: boolean
  shuffleActive: boolean
  onShuffle: () => void
  downloadId?: string
  onPlay: () => void
}

export function SongActions({
  tracks,
  disabled,
  shuffleActive,
  onShuffle,
  downloadId,
  onPlay,
}: SongActionsProps) {
  const t = useTranslation()

  const downloadedIds = useTrackDownloads((state) => state.trackIds)
  const missingTracks = useTracksOutsideLibrary(tracks, downloadedIds)
  const saveTracks = useTrackLibrary((state) => state.saveTracks)
  const inLibrary = missingTracks.length === 0
  const requestDownload = useTrackDownloads((state) => state.request)
  const removeDownload = useTrackDownloads((state) => state.remove)
  const summary = useDownloadSummary(tracks, downloadId ? `songs:${downloadId}` : undefined)
  const allDownloaded = summary.complete
  return (
    <CollectionActions
      leading={[
        {
          icon: 'shuffle',
          label: t('Reproducción aleatoria'),
          onPress: onShuffle,
          selected: shuffleActive,
          disabled,
          translucent: true,
        },
        ...(downloadId && !allDownloaded
          ? [
              {
                icon: inLibrary ? ('arrow-down' as const) : ('add' as const),
                label: summary.pending
                  ? t('Cancelar pendientes')
                  : inLibrary
                    ? t('Descargar canciones')
                    : t('Agregar canciones a biblioteca'),
                onPress: inLibrary
                  ? () => void requestDownload(tracks, `songs:${downloadId}`)
                  : () => saveTracks(missingTracks),
                onCancelDownload: () => removeDownload('songs', downloadId, 'pending'),
                disabled: !tracks.length,
                downloading: summary.pending,
                progress: summary.progress,
                translucent: true,
              },
            ]
          : []),
      ]}
      trailing={{
        icon: 'play',
        label: t('Reproducir canciones'),
        onPress: onPlay,
        disabled,
      }}
    />
  )
}

export const SONG_LIST_ACTION_BOTTOM_PADDING = 12

export function SongListActions({
  topPadding = 19,
  ...props
}: SongActionsProps & {
  topPadding?: number
}) {
  return (
    <View
      style={{
        paddingTop: topPadding,
        paddingBottom: SONG_LIST_ACTION_BOTTOM_PADDING,
      }}
    >
      <SongActions {...props} />
    </View>
  )
}
