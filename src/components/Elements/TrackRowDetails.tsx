import { Ionicons } from '@expo/vector-icons'
import { Pressable, Text, View } from 'react-native'
import { Colors } from '@/components/colors'
import { ArtistCredit } from '@/components/Elements/ArtistCredit'
import { Artwork, useTrackArtwork } from '@/components/Elements/Artwork/Artwork'
import {
  PlaybackIndicator,
  type PlaybackIndicatorState,
} from '@/components/Elements/PlaybackIndicator'
import { useAppAccent } from '@/components/glossyStyles'
import { catalogCredit, useTranslation } from '@/lib/i18n'
import type { PlayerTrack } from '@/lib/musicData'

export const TRACK_ROW_HEIGHT = 62
export const TRACK_ROW_INSET = 22
export const TRACK_ROW_CLASS =
  'flex-row items-center gap-[8px] min-h-[62px] py-[8px] border-b-hairline border-border'
export const TRACK_DETAILS_CLASS = 'flex-1 min-w-0 flex-row items-center gap-[10px]'
export const TRACK_ACTIONS_CLASS = 'flex-row items-center gap-[2px]'
export const QUEUE_ROW_HEIGHT = 64
export const QUEUE_SECONDARY_COLOR = 'rgba(255, 255, 255, 0.76)'

export function TrackRowDetails({
  track,
  dark = false,
  trackNumber,
  linkArtists = false,
  playback,
  animatePlayback,
}: {
  track?: PlayerTrack
  dark?: boolean
  trackNumber?: number
  linkArtists?: boolean
  playback?: PlaybackIndicatorState
  animatePlayback?: boolean
}) {
  const t = useTranslation()

  const trackArtwork = useTrackArtwork(trackNumber === undefined ? track : undefined)
  const size = dark ? 44 : 36
  const secondary = dark ? QUEUE_SECONDARY_COLOR : Colors.muted
  const credit = track ? catalogCredit(t, track) : undefined
  const creditClassName = 'font-inter-regular text-[12px]'
  const creditStyle = {
    color: secondary,
  }
  return (
    <>
      <View pointerEvents='none' accessibilityElementsHidden={linkArtists}>
        {trackNumber !== undefined ? (
          <View
            className='items-center justify-center'
            style={{
              width: size,
              height: size,
            }}
          >
            {playback ? (
              <PlaybackIndicator state={playback} size='compact' animate={animatePlayback} />
            ) : (
              <Text
                className='font-inter-regular text-[12px]'
                style={{
                  color: secondary,
                }}
              >
                {trackNumber}
              </Text>
            )}
          </View>
        ) : track ? (
          <>
            <Artwork
              source={trackArtwork}
              size={size}
              className='rounded-[6px]'
              style={{
                width: size,
                height: size,
              }}
            />
            {playback && (
              <View
                className='absolute inset-0 rounded-[6px] items-center justify-center'
                style={{
                  backgroundImage:
                    'linear-gradient(160deg, rgba(24, 28, 39, 0.36) 0%, rgba(24, 28, 39, 0.78) 55%, rgba(24, 28, 39, 0.62) 100%)',
                }}
              >
                <PlaybackIndicator
                  state={playback}
                  contrast
                  size='thumbnail'
                  animate={animatePlayback}
                />
              </View>
            )}
          </>
        ) : (
          <View
            className='rounded-[6px] bg-surface items-center justify-center'
            style={{
              width: size,
              height: size,
            }}
          >
            <Ionicons name='musical-note-outline' size={20} color={secondary} />
          </View>
        )}
      </View>
      <View
        className={dark ? 'flex-1 min-w-0 gap-[3px]' : 'flex-1 min-w-0 gap-[4px]'}
        pointerEvents={linkArtists ? 'box-none' : undefined}
      >
        <Text
          className='font-inter-medium text-[14px]'
          pointerEvents='none'
          accessible={linkArtists ? false : undefined}
          style={{
            color: dark ? '#ffffff' : Colors.primary,
          }}
          numberOfLines={1}
        >
          {track?.title ?? t('Canción no disponible')}
        </Text>
        {linkArtists && credit ? (
          <ArtistCredit
            credit={credit}
            artists={track?.catalogItem?.artists}
            className={`${creditClassName} self-start max-w-full`}
            style={creditStyle}
          />
        ) : (
          <Text className={creditClassName} style={creditStyle} numberOfLines={1}>
            {credit}
          </Text>
        )}
      </View>
    </>
  )
}

export function TrackFavoriteButton({
  title,
  favorite,
  onPress,
}: {
  title: string
  favorite: boolean
  onPress: () => void
}) {
  const t = useTranslation()
  const { favoriteColor } = useAppAccent()

  const color = '#858d9a'
  return (
    <Pressable
      className='w-[36px] h-[44px] items-center justify-center'
      accessibilityRole='button'
      accessibilityLabel={`${favorite ? t('Quitar de favoritos') : t('Agregar a favoritos')} ${title}`}
      accessibilityState={{
        selected: favorite,
      }}
      onPress={onPress}
    >
      <Ionicons
        name={favorite ? 'heart' : 'heart-outline'}
        size={24}
        color={favorite ? (favoriteColor ?? Colors.muted) : color}
        style={
          favorite
            ? undefined
            : {
                textShadowColor: color,
                textShadowOffset: {
                  width: 0,
                  height: 0,
                },
                textShadowRadius: 0.55,
              }
        }
      />
    </Pressable>
  )
}
