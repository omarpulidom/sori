import { Ionicons } from '@expo/vector-icons'
import { Pressable, ScrollView, Text, useWindowDimensions, View } from 'react-native'
import { Colors } from '@/components/colors'
import { Artwork } from '@/components/Elements/Artwork/Artwork'
import { useCollectionArtwork } from '@/components/Elements/CollectionTransition/CollectionTransition'
import { GlossyStyles } from '@/components/glossyStyles'
import { useTranslation } from '@/lib/i18n'
import { getPlaylistTracks } from '@/lib/musicData'
import type { MusicPlaylist as RecentPlaylist } from '@/lib/musicDb/models'
import { playlistArtwork } from '@/lib/playlistArtwork'
import { usePlayerStore } from '@/store/player'
import { usePlaylistStore } from '@/store/playlists'
import { PlaylistCover, playlistCoverRadius } from './PlaylistCover'

const RECENT_PLAYLIST_LIMIT = 3

export function RecentPlaylists() {
  const t = useTranslation()

  const { artworkRef, openCollection, isArtworkHidden } = useCollectionArtwork()
  const { width } = useWindowDimensions()
  const cardWidth = Math.round(Math.min(Math.max(width * 0.36, 140), 166))
  const playlists = usePlaylistStore((state) => state.playlists)
  const markPlayed = usePlaylistStore((state) => state.markPlayed)
  const playQueue = usePlayerStore((state) => state.playQueue)
  const recent = [
    ...playlists,
  ]
    .filter((playlist) => !playlist.removedFromLibrary)
    .sort((a, b) => b.lastPlayedAt - a.lastPlayedAt)
    .slice(0, RECENT_PLAYLIST_LIMIT)

  function playPlaylist(playlist: RecentPlaylist) {
    const tracks = getPlaylistTracks(playlist)
    if (!tracks.length) return
    playQueue(tracks)
    markPlayed(playlist.id)
  }

  if (!recent.length) return null

  return (
    <View className='mt-[24px] gap-[14px]'>
      <Text
        accessibilityRole='header'
        className='font-inter-extrabold text-3xl tracking-[-0.8px] text-primary mx-[16px]'
      >
        {t('Playlists').toLowerCase()}
      </Text>
      <ScrollView
        horizontal
        nestedScrollEnabled
        showsHorizontalScrollIndicator={false}
        className='grow-0'
        contentContainerClassName='px-[16px] gap-[10px] pb-[5px]'
      >
        {recent.map((playlist) => {
          const tracks = getPlaylistTracks(playlist)
          const artworks = tracks.slice(0, 3).map((track) => track.artwork)
          const customArtwork = playlistArtwork(playlist.artworkUri)
          const source = customArtwork ?? artworks[0]
          const radius = customArtwork ? 14 : playlistCoverRadius(cardWidth)
          const collection = {
            kind: 'playlist' as const,
            id: playlist.id,
          }

          return (
            <View
              key={playlist.id}
              className='gap-[4px]'
              style={{
                width: cardWidth,
                flexShrink: 0,
              }}
            >
              <Pressable
                accessibilityRole='button'
                accessibilityLabel={t('Abrir playlist {title}', {
                  title: playlist.title,
                })}
                onPress={() => openCollection(collection, source, radius)}
              >
                {customArtwork ? (
                  <Artwork
                    source={customArtwork}
                    size={cardWidth}
                    ref={artworkRef(collection)}
                    style={{
                      width: cardWidth,
                      height: cardWidth,
                      borderRadius: radius,
                      opacity: isArtworkHidden(collection) ? 0 : 1,
                    }}
                  />
                ) : (
                  <PlaylistCover
                    artworks={artworks}
                    size={cardWidth}
                    frontRef={artworkRef(collection)}
                    hideFront={isArtworkHidden(collection)}
                  />
                )}
              </Pressable>
              <View className='flex-row items-center gap-[8px]'>
                <View className='flex-1 min-w-0 gap-[2px]'>
                  <Pressable
                    onPress={() => openCollection(collection, source, radius)}
                    accessibilityRole='button'
                  >
                    <Text
                      className='font-inter-bold text-[13px] tracking-[-0.3px] text-primary'
                      numberOfLines={1}
                    >
                      {playlist.title}
                    </Text>
                  </Pressable>
                  <Text className='font-inter-regular text-[11px] text-muted' numberOfLines={1}>
                    {tracks.length} {tracks.length === 1 ? t('canción') : t('canciones')}
                  </Text>
                </View>
                <Pressable
                  accessibilityRole='button'
                  accessibilityLabel={t('Reproducir {title}', {
                    title: playlist.title,
                  })}
                  hitSlop={5}
                  className='w-[24px] h-[24px] items-center justify-center rounded-full'
                  style={GlossyStyles.translucentDarkButton}
                  onPress={() => playPlaylist(playlist)}
                >
                  <Ionicons name='play' size={13} color={Colors.onPrimary} />
                </Pressable>
              </View>
            </View>
          )
        })}
      </ScrollView>
    </View>
  )
}
