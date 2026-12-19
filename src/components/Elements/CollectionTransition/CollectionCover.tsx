import { Artwork } from '@/components/Elements/Artwork/Artwork'
import { useIsFocused } from 'expo-router'
import { type ComponentRef, useEffect, useRef, useState } from 'react'
import { type ImageSourcePropType, View } from 'react-native'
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
  const { activeKey, arrive, cancel } = useCollectionTransition()
  const focused = useIsFocused()
  const transitioning = focused && activeKey === collectionKey
  const target = useRef<ComponentRef<typeof View>>(null)
  const [measured, setMeasured] = useState(false)
  const source = playlistArtworks?.[0] ?? artwork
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
    const frame = requestAnimationFrame(() => {
      if (target.current)
        arrive(collectionKey, source, target.current, {
          radius,
          borderWidth: 0,
        })
    })
    return () => cancelAnimationFrame(frame)
  }, [
    transitioning,
    measured,
    source,
    radius,
    collectionKey,
    arrive,
    cancel,
  ])

  useEffect(
    () => () => cancel(collectionKey),
    [
      cancel,
      collectionKey,
    ],
  )

  return (
    <View onLayout={() => setMeasured(true)}>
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
          style={{
            width: size,
            height: bannerHeight ?? size,
            borderRadius: radius,
            opacity: transitioning ? 0 : 1,
          }}
        />
      ) : null}
    </View>
  )
}
