import { Text } from 'react-native'
import { collectionSummary, useTranslation } from '@/lib/i18n'
import type { PlayerTrack } from '@/lib/musicData'

export function CollectionSummary({
  tracks,
  complete = true,
}: {
  tracks: PlayerTrack[]
  complete?: boolean
}) {
  const t = useTranslation()

  if (!complete) return null

  const durationMs = tracks.reduce((total, track) => total + track.durationMs, 0)

  return (
    <Text className='font-inter-regular text-[13px] text-muted'>
      {collectionSummary(t, tracks.length, durationMs)}
    </Text>
  )
}
