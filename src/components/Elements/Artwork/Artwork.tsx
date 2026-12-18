import { Image as ExpoImage, type ImageProps } from 'expo-image'
import { memo, type ComponentProps } from 'react'
import {
  Image,
  type ImageSourcePropType,
  type ImageURISource,
  StyleSheet,
  View,
} from 'react-native'

export function preloadArtwork(source: ImageSourcePropType) {
  if (typeof source !== 'number') return Promise.resolve(false)
  const uri = Image.resolveAssetSource(source)?.uri
  return uri ? ExpoImage.prefetch(uri, 'memory-disk').catch(() => false) : Promise.resolve(false)
}

function nativeSource(source: ImageSourcePropType): ImageProps['source'] {
  if (typeof source === 'number') return source
  return Array.isArray(source)
    ? [
        ...(source as readonly ImageURISource[]),
      ]
    : (source as ImageURISource)
}

type ArtworkProps = {
  source: ImageSourcePropType
  size?: number
  className?: string
  style?: ComponentProps<typeof View>['style']
  ref?: ComponentProps<typeof View>['ref']
  resizeMode?: 'cover' | 'contain' | 'stretch'
  onLoad?: ImageProps['onLoad']
}

export const Artwork = memo(function Artwork({
  source,
  size,
  className,
  style,
  ref,
  resizeMode = 'cover',
  onLoad,
}: ArtworkProps) {
  return (
    <View
      ref={ref}
      collapsable={false}
      className={className}
      style={[
        style,
        styles.clip,
      ]}
    >
      <ExpoImage
        source={nativeSource(source)}
        recyclingKey={typeof source === 'number' ? String(source) : JSON.stringify(source)}
        contentFit={resizeMode === 'stretch' ? 'fill' : resizeMode}
        cachePolicy='memory-disk'
        allowDownscaling
        enforceEarlyResizing={size !== undefined}
        transition={0}
        style={StyleSheet.absoluteFill}
        onLoad={onLoad}
      />
    </View>
  )
})

const styles = StyleSheet.create({
  clip: {
    overflow: 'hidden',
  },
})
