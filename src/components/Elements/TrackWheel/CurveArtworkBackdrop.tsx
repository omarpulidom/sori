import { type ImageSourcePropType, StyleSheet, View, type ViewStyle } from 'react-native'
import Animated, { type AnimatedStyle } from 'react-native-reanimated'
import { Colors } from '@/components/colors'
import { Artwork } from '@/components/Elements/Artwork/Artwork'

export function CurveArtworkBackdrop({
  artwork,
  width,
  topInset,
  artworkStyle,
}: {
  artwork: ImageSourcePropType
  width: number
  topInset: number
  artworkStyle: AnimatedStyle<ViewStyle>
}) {
  return (
    <View
      pointerEvents='none'
      style={[
        styles.backdrop,
        {
          top: -topInset,
        },
      ]}
    >
      <Animated.View
        style={[
          StyleSheet.absoluteFill,
          artworkStyle,
        ]}
      >
        <Artwork
          source={artwork}
          size={width}
          blurRadius={48}
          transition={120}
          style={StyleSheet.absoluteFill}
        />
      </Animated.View>
      <View style={styles.fade} />
    </View>
  )
}

const styles = StyleSheet.create({
  backdrop: {
    position: 'absolute',
    left: 0,
    right: 0,
    // The wheel starts below the toolbar, so this ends above its selection.
    bottom: '50%',
    overflow: 'hidden',
  },
  fade: {
    ...StyleSheet.absoluteFill,
    backgroundImage: `linear-gradient(to bottom, ${Colors.background}a6 0%, ${Colors.background}70 28%, ${Colors.background}d9 72%, ${Colors.background} 94%)`,
  },
})
