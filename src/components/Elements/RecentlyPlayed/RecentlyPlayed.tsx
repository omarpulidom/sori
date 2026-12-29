import { Pressable, ScrollView, Text, useWindowDimensions, View } from 'react-native'
import { Artwork } from '@/components/Elements/Artwork/Artwork'
import {
  useHomeAlbumArtwork,
  useHomeAlbumVisibility,
} from '@/components/Elements/HomeAlbumPreload/HomeAlbumPreload'
import { HomeSectionEmptyState } from '@/components/Elements/HomeSectionEmptyState'
import { HomeSectionHeading } from '@/components/Elements/HomeSectionHeading'
import { diagnostic } from '@/lib/diagnostics'
import { homeArtworkRailHeight } from '@/lib/homeSections'
import { catalogCredit, useTranslation } from '@/lib/i18n'
import { catalogAlbum, readAlbumItem, readArtistItem } from '@/lib/musicData'
import { usePlayerStore } from '@/store/player'

let firstCollectionPress = true

export function RecentlyPlayed() {
  const t = useTranslation()
  const { artworkRef, openCollection, isArtworkHidden } = useHomeAlbumArtwork('recent')
  const { railRef, refresh } = useHomeAlbumVisibility('recent')
  const { width, fontScale } = useWindowDimensions()
  const cardWidth = Math.round(Math.min(122, Math.max(90, width * 0.275)))
  const railHeight = homeArtworkRailHeight(cardWidth, fontScale)
  const recent = usePlayerStore((state) => state.recentlyPlayed)
  const cards = recent.flatMap((entry) => {
    const artist = entry.kind === 'artist'
    const item = artist ? readArtistItem(entry.id) : readAlbumItem(entry.id)
    if (!item) return []
    const album = catalogAlbum(item)
    if (!album.artwork || !album.title) return []
    return [
      {
        entry,
        album,
        radius: artist ? cardWidth / 2 : 8,
      },
    ]
  })

  const first = cards[0]
  if (!first)
    return (
      <HomeSectionEmptyState
        title={t('Reproducidos recientemente')}
        icon='time-outline'
        message={t('Sin reproducciones recientes')}
        railHeight={railHeight}
      />
    )

  return (
    <View className='gap-[12px]'>
      <HomeSectionHeading
        title={t('Reproducidos recientemente')}
        destination={t('Abrir {title}', {
          title: first.album.title,
        })}
        onPress={() => openCollection(first.entry, first.album.artwork, first.radius)}
      />
      <ScrollView
        ref={railRef}
        horizontal
        nestedScrollEnabled
        showsHorizontalScrollIndicator={false}
        className='grow-0'
        onLayout={refresh}
        onScroll={refresh}
        scrollEventThrottle={64}
        contentContainerStyle={{
          paddingHorizontal: 16,
          paddingBottom: 4,
          minHeight: railHeight,
          gap: 12,
          alignItems: 'flex-start',
        }}
      >
        {cards.map(({ entry, album, radius }) => {
          const { artwork, title } = album
          const subtitle = catalogCredit(t, album)

          return (
            <Pressable
              key={`${entry.kind}-${entry.id}`}
              style={{
                width: cardWidth,
                flexShrink: 0,
              }}
              className='gap-[4px]'
              accessibilityRole='button'
              accessibilityLabel={`${title}, ${subtitle}`}
              onPress={(event) => {
                if (firstCollectionPress) {
                  firstCollectionPress = false
                  const inputDelayMs = performance.now() - event.nativeEvent.timestamp
                  diagnostic('app', 'startup_first_recent_press', {
                    inputDelayMs:
                      inputDelayMs >= 0 && inputDelayMs < 30_000 ? inputDelayMs : undefined,
                  })
                }
                openCollection(entry, artwork, radius)
              }}
            >
              <Artwork
                ref={artworkRef(entry, artwork)}
                source={artwork}
                size={cardWidth}
                resizeMode='cover'
                className='bg-surface'
                style={{
                  width: cardWidth,
                  height: cardWidth,
                  borderRadius: radius,
                  opacity: isArtworkHidden(entry) ? 0 : 1,
                }}
              />
              <View className='gap-[2px]'>
                <Text
                  className='font-inter-bold text-[13px] tracking-[-0.3px] text-primary'
                  numberOfLines={1}
                >
                  {title}
                </Text>
                <Text className='font-inter-regular text-[11px] text-muted' numberOfLines={1}>
                  {subtitle}
                </Text>
              </View>
            </Pressable>
          )
        })}
      </ScrollView>
    </View>
  )
}
