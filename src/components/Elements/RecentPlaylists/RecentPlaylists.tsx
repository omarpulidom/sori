import { Ionicons } from '@expo/vector-icons'
import { Image, Pressable, ScrollView, Text, useWindowDimensions, View } from 'react-native'
import { getPlaylistTracks } from '@/assets/mock/playerTracks'
import type { RecentPlaylist } from '@/assets/mock/playlists'
import { Colors } from '@/components/colors'
import { useCollectionArtwork } from '@/components/Elements/CollectionTransition/CollectionTransition'
import { GlossyStyles } from '@/components/glossyStyles'
import { usePlayerStore } from '@/store/player'
import { usePlaylistStore } from '@/store/playlists'

const RECENT_PLAYLIST_LIMIT = 3

export function RecentPlaylists() {
  const { artworkRef, openCollection, isArtworkHidden } = useCollectionArtwork()
  const { width } = useWindowDimensions()
  const cardWidth = Math.round(Math.min(Math.max(width * 0.36, 140), 166))
  const artworkSize = Math.round(cardWidth * 0.65)
  const rearArtworkSize = Math.round(artworkSize * 0.9)
  const rearInset = Math.round(cardWidth * 0.13)
  const playlists = usePlaylistStore((state) => state.playlists)
  const markPlayed = usePlaylistStore((state) => state.markPlayed)
  const playQueue = usePlayerStore((state) => state.playQueue)
  const recent = [
    ...playlists,
  ]
    .sort((a, b) => b.lastPlayedAt - a.lastPlayedAt)
    .slice(0, RECENT_PLAYLIST_LIMIT)

  function playPlaylist(playlist: RecentPlaylist) {
    const tracks = getPlaylistTracks(playlist.trackAlbumIds)
    if (!tracks.length) return
    playQueue(tracks)
    markPlayed(playlist.id)
  }

  return (
    <View className='mt-[24px] gap-[14px]'>
      <Text
        accessibilityRole='header'
        className='font-inter-extrabold text-3xl tracking-[-0.8px] text-primary mx-[16px]'
      >
        playlists
      </Text>
      <ScrollView
        horizontal
        nestedScrollEnabled
        showsHorizontalScrollIndicator={false}
        className='grow-0'
        contentContainerClassName='px-[16px] gap-[10px] pb-[5px]'
      >
        {recent.map((playlist) => {
          const tracks = getPlaylistTracks(playlist.trackAlbumIds)
          const coverTracks = tracks.slice(0, 3)
          const frontTrack = coverTracks[0]
          const collection = {
            kind: 'playlist' as const,
            id: playlist.id,
          }

          return (
            <View
              key={playlist.id}
              className='gap-[6px]'
              style={{
                width: cardWidth,
                flexShrink: 0,
              }}
            >
              <Pressable
                accessibilityRole='button'
                accessibilityLabel={`Abrir playlist ${playlist.title}`}
                className='rounded-[14px] overflow-hidden bg-surface items-center justify-center'
                style={{
                  width: cardWidth,
                  height: cardWidth,
                }}
                onPress={() => openCollection(collection, frontTrack?.artwork, 11)}
              >
                {coverTracks.slice(1).map((track, index) => (
                  <Image
                    key={`${track.id}-${index}`}
                    source={track.artwork}
                    resizeMode='cover'
                    style={{
                      position: 'absolute',
                      top: (cardWidth - rearArtworkSize) / 2 + 5,
                      left: index === 0 ? rearInset : undefined,
                      right: index === 1 ? rearInset : undefined,
                      width: rearArtworkSize,
                      height: rearArtworkSize,
                      borderRadius: 9,
                      transform: [
                        {
                          rotate: index === 0 ? '-7deg' : '7deg',
                        },
                      ],
                      boxShadow: `0px 3px 7px ${Colors.shadowLight}`,
                    }}
                  />
                ))}
                {frontTrack ? (
                  <View
                    className='rounded-[11px] bg-elevated'
                    style={{
                      width: artworkSize,
                      height: artworkSize,
                      boxShadow: `0px 5px 12px ${Colors.shadow}`,
                    }}
                  >
                    <Image
                      ref={artworkRef(collection)}
                      source={frontTrack.artwork}
                      resizeMode='cover'
                      style={{
                        width: artworkSize,
                        height: artworkSize,
                        borderRadius: 11,
                        opacity: isArtworkHidden(collection) ? 0 : 1,
                      }}
                    />
                  </View>
                ) : (
                  <Ionicons name='musical-notes-outline' size={36} color={Colors.muted} />
                )}
              </Pressable>
              <View className='gap-[2px]'>
                <Pressable
                  onPress={() => openCollection(collection, frontTrack?.artwork, 11)}
                  accessibilityRole='button'
                >
                  <Text className='font-inter-semibold text-[12px] text-primary' numberOfLines={1}>
                    {playlist.title}
                  </Text>
                </Pressable>
                <View className='flex-row items-center justify-between gap-[4px]'>
                  <Text
                    className='font-inter-regular text-[10px] text-muted flex-1'
                    numberOfLines={1}
                  >
                    {playlist.trackAlbumIds.length}{' '}
                    {playlist.trackAlbumIds.length === 1 ? 'canción' : 'canciones'}
                  </Text>
                  <Pressable
                    accessibilityRole='button'
                    accessibilityLabel={`Reproducir ${playlist.title}`}
                    hitSlop={5}
                    className='w-[24px] h-[24px] items-center justify-center rounded-full'
                    style={GlossyStyles.darkButton}
                    onPress={() => playPlaylist(playlist)}
                  >
                    <Ionicons name='play' size={13} color={Colors.onPrimary} />
                  </Pressable>
                </View>
              </View>
            </View>
          )
        })}
      </ScrollView>
    </View>
  )
}
