import { Text } from 'react-native'
import type { PlayerTrack } from '@/assets/mock/playerTracks'

export function CollectionSummary({ tracks }: { tracks: PlayerTrack[] }) {
  const totalMinutes = Math.floor(
    tracks.reduce((total, track) => total + track.durationMs, 0) / 60000,
  )
  const hours = Math.floor(totalMinutes / 60)
  const minutes = totalMinutes % 60
  const duration = [
    hours > 0 ? `${hours} ${hours === 1 ? 'hora' : 'horas'}` : undefined,
    `${minutes} ${minutes === 1 ? 'minuto' : 'minutos'}`,
  ]
    .filter(Boolean)
    .join(' y ')

  return (
    <Text className='font-inter-regular text-[13px] text-muted'>
      {tracks.length} {tracks.length === 1 ? 'canción' : 'canciones'}, {duration}
    </Text>
  )
}
