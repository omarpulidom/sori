import { Ionicons } from '@expo/vector-icons'
import { router, useLocalSearchParams } from 'expo-router'
import { Pressable, Text, View } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import { catalogAlbums, musicArtists } from '@/assets/mock/homeMusic'
import { getAlbumTracks, getPlaylistTracks } from '@/assets/mock/playerTracks'
import { Colors } from '@/components/colors'
import { PLAYER_HEIGHT } from '@/components/Elements/TabDock/DockContext'
import { MiniPlayer } from '@/components/Elements/TabDock/MiniPlayer'
import { TrackWheel } from '@/components/Elements/TrackWheel/TrackWheel'
import { GlossyStyles } from '@/components/glossyStyles'
import { usePlayerStore } from '@/store/player'
import { usePlaylistStore } from '@/store/playlists'

export default function CollectionScreen() {
  const { kind, id } = useLocalSearchParams<{
    kind: string
    id: string
  }>()
  const album = kind === 'album' ? catalogAlbums.find((item) => item.id === id) : undefined
  const artist = kind === 'artist' ? musicArtists.find((item) => item.id === id) : undefined
  const playlist = usePlaylistStore((state) =>
    kind === 'playlist' ? state.playlists.find((item) => item.id === id) : undefined,
  )
  const markPlayed = usePlaylistStore((state) => state.markPlayed)
  const queue = usePlayerStore((state) => state.queue)
  const trackIndex = usePlayerStore((state) => state.trackIndex)
  const isPlaying = usePlayerStore((state) => state.isPlaying)
  const togglePlaying = usePlayerStore((state) => state.togglePlaying)
  const playQueue = usePlayerStore((state) => state.playQueue)
  const currentTrack = queue[trackIndex]
  const tracks = album
    ? getAlbumTracks(album.id)
    : artist
      ? artist.albumIds.flatMap(getAlbumTracks)
      : getPlaylistTracks(playlist?.trackAlbumIds ?? [])
  const sameQueue =
    tracks.length === queue.length && tracks.every((track, index) => track.id === queue[index].id)
  const initialIndex = Math.max(
    0,
    tracks.findIndex((track) => track.id === currentTrack.id),
  )

  function playTrack(index: number) {
    if (sameQueue && trackIndex === index) {
      togglePlaying()
      if (playlist && !isPlaying) markPlayed(playlist.id)
      return
    }
    playQueue(
      tracks,
      index,
      artist
        ? {
            kind: 'artist',
            id: artist.id,
          }
        : undefined,
    )
    if (playlist) markPlayed(playlist.id)
  }

  return (
    <SafeAreaView className='flex-1 bg-background'>
      <View className='flex-row items-start gap-[8px] px-[16px] pt-[12px] pb-[10px]'>
        <Pressable
          className='w-[40px] h-[40px] rounded-full items-center justify-center'
          style={GlossyStyles.button}
          accessibilityRole='button'
          accessibilityLabel='Volver'
          onPress={() => (router.canGoBack() ? router.back() : router.replace('/'))}
        >
          <Ionicons name='chevron-back' size={28} color={Colors.primary} />
        </Pressable>
        <View className='flex-1 gap-[5px] pt-[2px]'>
          <Text
            accessibilityRole='header'
            className='font-inter-semibold text-[27px] tracking-[-1px] text-primary'
          >
            {album?.title ?? artist?.name ?? playlist?.title ?? 'Colección'}
          </Text>
          <Text className='font-inter-regular text-[13px] text-muted'>
            {album?.artist ?? (artist ? 'Artista' : playlist ? 'Playlist' : '')}
            {album || artist || playlist ? ' · ' : ''}
            {tracks.length} {tracks.length === 1 ? 'canción' : 'canciones'}
          </Text>
        </View>
      </View>
      {tracks.length > 0 ? (
        <TrackWheel
          key={`${kind}-${id}`}
          tracks={tracks}
          initialIndex={initialIndex}
          playingTrackId={isPlaying && sameQueue ? currentTrack.id : undefined}
          onPlay={playTrack}
        />
      ) : (
        <View className='flex-1 items-center justify-center'>
          <Text className='font-inter-regular text-[15px] text-muted'>Sin canciones</Text>
        </View>
      )}
      <View
        className='self-center w-full max-w-[558px] px-[14px] mt-[8px] mb-[8px]'
        style={{
          height: PLAYER_HEIGHT,
        }}
      >
        <MiniPlayer />
      </View>
    </SafeAreaView>
  )
}
