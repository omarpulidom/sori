import { Artwork } from '@/components/Elements/Artwork/Artwork'
import { Ionicons } from '@expo/vector-icons'
import { Pressable, ScrollView, Text, useWindowDimensions, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { lastReleases, musicArtists } from '@/assets/mock/homeMusic'
import { getAlbumTracks } from '@/assets/mock/playerTracks'
import { Colors } from '@/components/colors'
import {
  useHomeAlbumArtwork,
  useHomeAlbumVisibility,
} from '@/components/Elements/HomeAlbumPreload/HomeAlbumPreload'
import { GlossyStyles } from '@/components/glossyStyles'
import { usePlayerStore } from '@/store/player'

export function LastRelease() {
  const { artworkRef, openCollection, isArtworkHidden } = useHomeAlbumArtwork('releases')
  const { railRef, refresh } = useHomeAlbumVisibility('releases')
  const { width } = useWindowDimensions()
  const insets = useSafeAreaInsets()
  const cardWidth = Math.round(Math.min(370, Math.max(250, width * 0.83)))
  const trailingInset = Math.max(16, width - insets.left - insets.right - cardWidth - 16)
  const currentTrack = usePlayerStore((state) => state.queue[state.trackIndex])
  const isPlaying = usePlayerStore((state) => state.isPlaying)
  const togglePlaying = usePlayerStore((state) => state.togglePlaying)
  const playQueue = usePlayerStore((state) => state.playQueue)

  return (
    <View className='mt-[24px] gap-[12px]'>
      <Text
        accessibilityRole='header'
        className='font-inter-extrabold text-3xl tracking-[-0.8px] text-primary mx-[16px]'
      >
        last releases
      </Text>
      <ScrollView
        ref={railRef}
        horizontal
        nestedScrollEnabled
        showsHorizontalScrollIndicator={false}
        className='grow-0'
        onLayout={refresh}
        onScroll={refresh}
        scrollEventThrottle={64}
        snapToInterval={cardWidth + 12}
        snapToAlignment='start'
        decelerationRate='fast'
        contentContainerStyle={{
          paddingLeft: 16,
          paddingRight: trailingInset,
          paddingBottom: 4,
          gap: 12,
        }}
      >
        {lastReleases.map((release) => {
          const artist = musicArtists.find((item) => item.id === release.artistId)
          const tracks = getAlbumTracks(release.albumId)
          const track = tracks[0]
          if (!artist || !track) return null
          const artistCollection = {
            kind: 'artist' as const,
            id: artist.id,
          }
          const albumCollection = {
            kind: 'album' as const,
            id: release.albumId,
          }
          const playing = isPlaying && currentTrack.id === track.id
          const seconds = Math.floor((track.durationMs ?? 0) / 1000)
          const duration = `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`

          return (
            <View
              key={release.albumId}
              className='gap-[8px]'
              style={{
                width: cardWidth,
              }}
            >
              <Pressable
                className='flex-row items-center gap-[10px]'
                accessibilityRole='button'
                accessibilityLabel={`Abrir artista ${artist.name}`}
                onPress={() => openCollection(artistCollection, artist.artwork, 22)}
              >
                <Artwork
                  ref={artworkRef(artistCollection, artist.artwork)}
                  source={artist.artwork}
                  size={44}
                  className='w-[44px] h-[44px] rounded-full bg-surface'
                  style={{
                    opacity: isArtworkHidden(artistCollection) ? 0 : 1,
                  }}
                />
                <View className='gap-[3px]'>
                  <Text className='font-inter-bold text-[15px] text-primary'>{artist.name}</Text>
                  <Text className='font-inter-regular text-[11px] text-muted'>{release.date}</Text>
                </View>
              </Pressable>
              <View className='flex-row items-center rounded-[14px] bg-surface p-[12px] gap-[8px] min-h-[96px]'>
                <Pressable
                  className='flex-1 flex-row items-center gap-[12px] min-w-0'
                  accessibilityRole='button'
                  accessibilityLabel={`Abrir ${track.albumTitle}`}
                  onPress={() => openCollection(albumCollection, track.artwork, 7)}
                >
                  <Artwork
                    ref={artworkRef(albumCollection, track.artwork)}
                    source={track.artwork}
                    size={66}
                    className='w-[66px] h-[66px] rounded-[7px]'
                    style={{
                      opacity: isArtworkHidden(albumCollection) ? 0 : 1,
                    }}
                  />
                  <View className='flex-1 min-w-0 gap-[4px]'>
                    <Text className='font-inter-regular text-[12px] text-muted'>
                      {release.type}
                    </Text>
                    <Text
                      className='font-inter-bold text-[15px] tracking-[-0.3px] text-primary'
                      numberOfLines={2}
                    >
                      {track.title}
                    </Text>
                    <Text className='font-inter-regular text-[12px] text-muted'>{duration}</Text>
                  </View>
                </Pressable>
                <Pressable
                  className='w-[42px] h-[44px] items-center justify-center rounded-full'
                  style={GlossyStyles.translucentButton}
                  accessibilityRole='button'
                  accessibilityLabel={`${playing ? 'Pausar' : 'Reproducir'} ${track.title}`}
                  onPress={() => (playing ? togglePlaying() : playQueue(tracks))}
                >
                  <Ionicons name={playing ? 'pause' : 'play'} size={24} color={Colors.primary} />
                </Pressable>
              </View>
            </View>
          )
        })}
      </ScrollView>
    </View>
  )
}
