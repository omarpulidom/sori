import { Artwork } from '@/components/Elements/Artwork/Artwork'
import { useIsFocused } from 'expo-router'
import { type ComponentRef, useEffect, useRef, useState } from 'react'
import { type ImageSourcePropType, View } from 'react-native'
import Animated, { useAnimatedStyle } from 'react-native-reanimated'
import {
  PlaylistCover,
  playlistCoverRadius,
} from '@/components/Elements/RecentPlaylists/PlaylistCover'
import { useCollectionTransition } from './CollectionTransition'

export function CollectionCover({
  collectionKey,
  size,
  bannerHeight,
  artwork,
  playlistArtworks,
  circular = false,
}: {
  collectionKey: string
  size: number
  bannerHeight?: number
  artwork?: ImageSourcePropType
  playlistArtworks?: readonly ImageSourcePropType[]
  circular?: boolean
}) {
  const { activeKey, handoffOpacity, arrive, markBannerReady, cancel } = useCollectionTransition()
  const focused = useIsFocused()
  const transitioning = focused && activeKey === collectionKey
  const target = useRef<ComponentRef<typeof View>>(null)
  const [measured, setMeasured] = useState(false)
  const [loadedArtwork, setLoadedArtwork] = useState<ImageSourcePropType>()
  const source = playlistArtworks?.[0] ?? artwork
  const isBanner = bannerHeight !== undefined
  const CoverFrame = isBanner ? Animated.View : View
  const bannerOpacity = useAnimatedStyle(() => ({
    opacity: isBanner && transitioning ? handoffOpacity.value : 1,
  }))
  const radius = playlistArtworks
    ? playlistCoverRadius(size)
    : bannerHeight !== undefined
      ? 0
      : circular
        ? size / 2
        : 14

  useEffect(() => {
    if (!transitioning || !measured) return
    if (source === undefined) {
      cancel(collectionKey)
      return
    }
    const measureDestination = () => {
      if (target.current)
        arrive(collectionKey, source, target.current, {
          radius,
          borderWidth: 0,
          crossfadeToDestination: isBanner,
        })
    }
    if (isBanner) {
      measureDestination()
      return
    }
    const frame = requestAnimationFrame(measureDestination)
    return () => cancelAnimationFrame(frame)
  }, [
    transitioning,
    measured,
    source,
    isBanner,
    radius,
    collectionKey,
    arrive,
    cancel,
  ])

  useEffect(() => {
    if (isBanner && transitioning && source !== undefined && loadedArtwork === source)
      markBannerReady(collectionKey)
  }, [
    isBanner,
    transitioning,
    source,
    loadedArtwork,
    collectionKey,
    markBannerReady,
  ])

  useEffect(
    () => () => cancel(collectionKey),
    [
      cancel,
      collectionKey,
    ],
  )

  return (
    <CoverFrame onLayout={() => setMeasured(true)} style={isBanner ? bannerOpacity : undefined}>
      {playlistArtworks ? (
        <PlaylistCover
          artworks={playlistArtworks}
          size={size}
          frontRef={target}
          hideFront={transitioning}
        />
      ) : artwork ? (
        <Artwork
          ref={target}
          source={artwork}
          size={size}
          resizeMode='cover'
          onLoad={isBanner ? () => setLoadedArtwork(artwork) : undefined}
          style={{
            width: size,
            height: bannerHeight ?? size,
            borderRadius: radius,
            opacity: transitioning && !isBanner ? 0 : 1,
          }}
        />
      ) : null}
    </CoverFrame>
  )
}
