import { ActivityIndicator, Text } from 'react-native'
import { Colors } from '@/components/colors'
import { collectionSummary, useTranslation } from '@/lib/i18n'
import type { PlayerTrack } from '@/lib/musicData'

export type SummaryStatus = 'loading' | 'error' | 'ready'

export function CollectionSummary({
  tracks,
  status = 'ready',
}: {
  tracks: PlayerTrack[]
  status?: SummaryStatus
}) {
  const t = useTranslation()

  if (status === 'error') return null
  if (status === 'loading')
    return (
      <ActivityIndicator
        size='small'
        color={Colors.muted}
        accessibilityRole='progressbar'
        accessibilityLabel={t('Cargando más canciones…')}
      />
    )

  const durationMs = tracks.reduce((total, track) => total + track.durationMs, 0)

  return (
    <Text className='font-inter-regular text-[13px] text-muted'>
      {collectionSummary(t, tracks.length, durationMs)}
    </Text>
  )
}
