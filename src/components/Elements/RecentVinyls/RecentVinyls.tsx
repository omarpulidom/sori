import { router } from 'expo-router'
import { memo, useCallback, useEffect, useRef, useState } from 'react'
import {
  Image,
  type ImageSourcePropType,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
  type ScrollViewInstance,
  useWindowDimensions,
  View,
} from 'react-native'
import Animated, {
  Extrapolation,
  interpolate,
  type SharedValue,
  useAnimatedScrollHandler,
  useAnimatedStyle,
  useDerivedValue,
  useReducedMotion,
  useSharedValue,
} from 'react-native-reanimated'
import { scheduleOnRN } from 'react-native-worklets'
import type { CatalogItem } from '@/api/Catalog/Catalog.Schemas'
import { Colors } from '@/components/colors'
import { Artwork } from '@/components/Elements/Artwork/Artwork'
import {
  useHomeAlbumArtwork,
  useHomeAlbumVisibility,
} from '@/components/Elements/HomeAlbumPreload/HomeAlbumPreload'
import { HomeSectionHeading } from '@/components/Elements/HomeSectionHeading'
import { Pressable } from '@/components/Elements/Pressable'
import { LibraryEmptyState } from '@/components/Elements/TabDock/LibraryEmptyState'
import { catalogCredit, useTranslation } from '@/lib/i18n'
import { getInitialVinylIndex } from '@/lib/musicData'

const VINYL_TEXTURE = require('../../../assets/images/vinyl-record.png')
const VINYL_SHADOW = require('../../../assets/images/vinyl-shadow.png')

export type VinylAlbum = {
  id: string
  title: string
  artist: string
  artwork: ImageSourcePropType
  catalogItem?: CatalogItem
  collectionView?: 'library'
}

type VinylItemProps = {
  album: VinylAlbum
  index: number
  itemWidth: number
  coverSize: number
  scrollX: SharedValue<number>
  selected: boolean
  onPress: (index: number) => void
}

const VinylItem = memo(function VinylItem({
  album,
  index,
  itemWidth,
  coverSize,
  scrollX,
  selected,
  onPress,
}: VinylItemProps) {
  const t = useTranslation()

  const { artworkRef, openCollection, isArtworkHidden } = useHomeAlbumArtwork('vinyls')
  const collection = {
    kind: 'album' as const,
    id: album.id,
    view: album.collectionView,
    catalogItem: album.catalogItem ? JSON.stringify(album.catalogItem) : undefined,
  }
  const reveal = coverSize * 0.5
  const recordSize = coverSize * 0.98
  const labelSize = recordSize * 0.34

  const distance = useDerivedValue(() => Math.abs(scrollX.value - index * itemWidth) / itemWidth)

  const centered = useDerivedValue(() => {
    return interpolate(
      distance.value,
      [
        0,
        0.16,
        0.48,
      ],
      [
        1,
        0.85,
        0,
      ],
      Extrapolation.CLAMP,
    )
  })

  const sleeveStyle = useAnimatedStyle(() => ({
    transform: [
      {
        translateX: -reveal * centered.value * 0.5,
      },
      {
        translateY: interpolate(
          distance.value,
          [
            0,
            1,
          ],
          [
            0,
            -4,
          ],
          Extrapolation.CLAMP,
        ),
      },
      {
        scale: interpolate(
          distance.value,
          [
            0,
            1,
          ],
          [
            1,
            0.82,
          ],
          Extrapolation.CLAMP,
        ),
      },
    ],
  }))

  const recordStyle = useAnimatedStyle(() => ({
    transform: [
      {
        translateX: reveal * centered.value,
      },
    ],
  }))

  const contactShadowStyle = useAnimatedStyle(() => ({
    transform: [
      {
        scaleX: 1 + centered.value * (0.58 / 1.25),
      },
    ],
  }))

  return (
    <View
      className='justify-center'
      style={{
        width: itemWidth,
        height: coverSize + 28,
      }}
    >
      <Animated.View
        style={[
          {
            position: 'absolute',
            top: 12,
            left: (itemWidth - coverSize) / 2,
            width: coverSize,
            height: coverSize,
          },
          sleeveStyle,
        ]}
      >
        <Animated.Image
          pointerEvents='none'
          source={VINYL_SHADOW}
          resizeMode='stretch'
          style={[
            {
              position: 'absolute',
              opacity: 0.95,
              tintColor: Colors.primary,
              top: coverSize - 28,
              left: -coverSize * 0.14,
              height: Math.min(coverSize * 0.28, 40),
              width: coverSize * 1.25,
              transformOrigin: 'left center',
            },
            contactShadowStyle,
          ]}
        />
        <Animated.View
          pointerEvents='none'
          style={[
            {
              position: 'absolute',
              width: recordSize,
              height: recordSize,
              top: (coverSize - recordSize) / 2,
              left: (coverSize - recordSize) / 2,
            },
            recordStyle,
          ]}
        >
          <View
            className='flex-1 rounded-full bg-record items-center justify-center'
            style={{
              boxShadow: `0px 2px 5px ${Colors.shadowLight}`,
            }}
          >
            <Image source={VINYL_TEXTURE} className='absolute w-full h-full' resizeMode='contain' />
            <View
              className='overflow-hidden items-center justify-center rounded-full border-hairline border-record'
              style={{
                width: labelSize,
                height: labelSize,
              }}
            >
              <Artwork
                size={labelSize}
                source={album.artwork}
                className='w-full h-full'
                resizeMode='cover'
              />
              <View className='absolute w-[4px] h-[4px] rounded-full bg-recordCenter' />
            </View>
          </View>
        </Animated.View>
        <Pressable
          accessibilityRole='button'
          accessibilityLabel={`${selected ? t('Abrir álbum') : t('Seleccionar álbum')} ${album.title}, ${catalogCredit(t, album)}`}
          accessibilityState={{
            selected,
          }}
          onPress={() => (selected ? openCollection(collection, album.artwork, 2) : onPress(index))}
          className='flex-1 rounded-[2px] bg-shelfEdge'
          style={{
            boxShadow: `1px 3px 7px ${Colors.shadow}`,
          }}
        >
          <Artwork
            ref={artworkRef(collection, album.artwork)}
            size={coverSize}
            source={album.artwork}
            className='w-full h-full rounded-[2px]'
            style={{
              opacity: isArtworkHidden(collection) ? 0 : 1,
            }}
            resizeMode='cover'
          />
          <View
            pointerEvents='none'
            className='absolute inset-0 rounded-[2px] border-hairline border-shadowLight border-l-highlight'
          />
        </Pressable>
      </Animated.View>
    </View>
  )
})

export function RecentVinyls({ albums }: { albums: readonly VinylAlbum[] }) {
  const t = useTranslation()
  const { width: carouselWidth } = useWindowDimensions()
  const coverSize = Math.round(Math.min(carouselWidth * 0.36, 194))
  const hasAlbums = albums.length > 0
  const shelfTop = coverSize - 17
  const shelfSurfaceHeight = 34

  return (
    <View
      className='self-center'
      style={{
        width: carouselWidth,
      }}
    >
      <HomeSectionHeading
        title={t('Agregados recientemente')}
        onPress={
          hasAlbums
            ? () =>
                router.navigate({
                  pathname: '/(tabs)/library',
                  params: {
                    section: 'albums',
                  },
                })
            : undefined
        }
      />
      <View
        style={{
          height: coverSize + 40,
        }}
      >
        <View
          pointerEvents='none'
          className='absolute inset-x-0 h-[53px]'
          style={{
            top: shelfTop,
          }}
        >
          <View
            className='absolute inset-x-0 bottom-[19px] bg-shelf border-t-hairline border-shelfEdge'
            style={{
              height: shelfSurfaceHeight,
              backgroundImage: `linear-gradient(to bottom, ${Colors.shelfBack}, ${Colors.shelf})`,
            }}
          />
          <View
            className='absolute inset-x-0 bottom-0 h-[19px] bg-shelfFront border-y border-shelfEdge border-t-shelf'
            style={{
              backgroundImage: `linear-gradient(to bottom, ${Colors.elevated}, ${Colors.shelfFront})`,
              boxShadow: `0px 10px 16px ${Colors.shadow}`,
            }}
          />
        </View>
        {hasAlbums ? (
          <VinylCarousel albums={albums} carouselWidth={carouselWidth} coverSize={coverSize} />
        ) : (
          <View
            className='justify-center'
            style={{
              minHeight: shelfTop + shelfSurfaceHeight,
            }}
          >
            <LibraryEmptyState
              icon='disc-outline'
              message={t('Busca una canción y toca + para guardarla en Biblioteca.')}
              compact
            />
          </View>
        )}
      </View>
    </View>
  )
}

function VinylCarousel({
  albums,
  carouselWidth,
  coverSize,
}: {
  albums: readonly VinylAlbum[]
  carouselWidth: number
  coverSize: number
}) {
  const itemWidth = Math.round(Math.min(carouselWidth * 0.59, coverSize * 1.65))
  const horizontalInset = (carouselWidth - itemWidth) / 2
  const initialIndex = getInitialVinylIndex(albums.length)
  const [activeIndex, setActiveIndex] = useState(initialIndex)
  const scrollRef = useRef<ScrollViewInstance>(null)
  const measuredItemWidth = useRef(0)
  const scrollX = useSharedValue(initialIndex * itemWidth)
  const reducedMotion = useReducedMotion()
  const { railRef, refresh } = useHomeAlbumVisibility('vinyls')
  const attachScrollView = useCallback(
    (view: ScrollViewInstance | null) => {
      scrollRef.current = view
      railRef(view)
    },
    [
      railRef,
    ],
  )

  const scrollHandler = useAnimatedScrollHandler<{
    lastActivityAt?: number
  }>({
    onScroll: (event, context) => {
      scrollX.value = event.contentOffset.x
      if (refresh) {
        const now = performance.now()
        if (now - (context.lastActivityAt ?? -Infinity) >= 64) {
          context.lastActivityAt = now
          scheduleOnRN(refresh)
        }
      }
    },
  })

  const selectIndex = useCallback(
    (index: number) => {
      scrollRef.current?.scrollTo({
        x: index * itemWidth,
        animated: !reducedMotion,
      })
      setActiveIndex(index)
    },
    [
      itemWidth,
      reducedMotion,
    ],
  )

  function syncInitialOffset() {
    if (measuredItemWidth.current === itemWidth) return

    measuredItemWidth.current = itemWidth
    const offset = activeIndex * itemWidth
    scrollRef.current?.scrollTo({
      x: offset,
      animated: false,
    })
    scrollX.value = offset
  }

  function settleScroll(event: NativeSyntheticEvent<NativeScrollEvent>) {
    const index = Math.round(event.nativeEvent.contentOffset.x / itemWidth)
    setActiveIndex(Math.max(0, Math.min(index, albums.length - 1)))
    refresh?.()
  }

  useEffect(() => {
    if (activeIndex >= albums.length && albums.length) selectIndex(albums.length - 1)
  }, [
    activeIndex,
    albums.length,
    selectIndex,
  ])

  return (
    <Animated.ScrollView
      ref={attachScrollView}
      horizontal
      showsHorizontalScrollIndicator={false}
      decelerationRate='fast'
      snapToInterval={itemWidth}
      snapToAlignment='start'
      disableIntervalMomentum
      bounces={false}
      overScrollMode='never'
      scrollEventThrottle={16}
      contentContainerStyle={{
        paddingHorizontal: horizontalInset,
      }}
      contentOffset={{
        x: initialIndex * itemWidth,
        y: 0,
      }}
      onContentSizeChange={syncInitialOffset}
      onLayout={refresh}
      onScroll={scrollHandler}
      onScrollEndDrag={settleScroll}
      onMomentumScrollEnd={settleScroll}
    >
      {albums.map((album, index) => (
        <VinylItem
          key={album.id}
          album={album}
          index={index}
          itemWidth={itemWidth}
          coverSize={coverSize}
          scrollX={scrollX}
          selected={index === activeIndex}
          onPress={selectIndex}
        />
      ))}
    </Animated.ScrollView>
  )
}
