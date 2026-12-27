import { requireOptionalNativeModule } from 'expo'
import { ProgressiveBlurView } from 'expo-backdrop'
import { type DimensionValue, StyleSheet, View } from 'react-native'
import { Colors } from '@/components/colors'

const hasNativeBackdrop = requireOptionalNativeModule('BlurView') != null

export const LIST_EDGE_BACKDROP_HEIGHT = 16
export const MUSIC_LIST_HEADER_CONTENT_HEIGHT = 120
export const MUSIC_LIST_HEADER_FADE_HEIGHT = 64

export function ScrollEdgeBackdrop({
  edge,
  height,
  dark = false,
  intensity = 45,
  tintColor = dark ? 'transparent' : `${Colors.background}cc`,
}: {
  edge: 'top' | 'bottom'
  height: DimensionValue
  dark?: boolean
  intensity?: number
  tintColor?: string
}) {
  return (
    <View
      pointerEvents='none'
      accessibilityElementsHidden
      importantForAccessibility='no-hide-descendants'
      style={[
        styles.edge,
        {
          [edge]: 0,
          height,
        },
      ]}
    >
      {hasNativeBackdrop ? (
        <ProgressiveBlurView
          edge={edge}
          intensity={intensity}
          scrollFallback={false}
          tint={dark ? 'systemUltraThinMaterialDark' : 'systemUltraThinMaterialLight'}
          tintColor={tintColor}
          fallbackColor={tintColor}
          style={StyleSheet.absoluteFill}
        />
      ) : (
        <View
          style={[
            StyleSheet.absoluteFill,
            {
              backgroundImage: `linear-gradient(to ${edge === 'top' ? 'bottom' : 'top'}, ${tintColor}, transparent)`,
            },
          ]}
        />
      )}
    </View>
  )
}

const styles = StyleSheet.create({
  edge: {
    position: 'absolute',
    left: 0,
    right: 0,
  },
})
