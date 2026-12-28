import MaskedView from '@react-native-masked-view/masked-view'
import { requireOptionalNativeModule } from 'expo'
import { BlurView, ProgressiveBlurView } from 'expo-backdrop'
import type { ComponentType, ReactElement } from 'react'
import { type DimensionValue, Platform, StyleSheet, View, type ViewProps } from 'react-native'
import { Colors } from '@/components/colors'

const hasNativeBackdrop = requireOptionalNativeModule('BlurView') != null
// MaskedView's declarations reference the removed React Native NativeMethods type.
const BackdropMask = MaskedView as unknown as ComponentType<
  ViewProps & {
    maskElement: ReactElement
  }
>
const BLUR_FADE_STOPS =
  '#000000 0%, #000000 40%, #000000e4 52%, #000000a5 64%, #0000005a 76%, #0000001b 88%, transparent 100%'

export const LIST_EDGE_BACKDROP_HEIGHT = 16
export const HEADER_BACKDROP_EXTENSION = 40
export const MUSIC_LIST_HEADER_CONTENT_HEIGHT = 120
export const MUSIC_LIST_HEADER_FADE_HEIGHT = 64

export function ScrollEdgeBackdrop({
  edge,
  height,
  dark = false,
  intensity = 45,
  tintColor = dark ? 'transparent' : `${Colors.background}cc`,
  trackScroll = true,
}: {
  edge: 'top' | 'bottom'
  height: DimensionValue
  dark?: boolean
  intensity?: number
  tintColor?: string
  trackScroll?: boolean
}) {
  const direction = edge === 'top' ? 'bottom' : 'top'
  const tint = dark ? 'systemUltraThinMaterialDark' : 'systemUltraThinMaterialLight'
  const tintStyle = {
    backgroundImage: `linear-gradient(to ${direction}, ${tintColor}, transparent)`,
  }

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
      {hasNativeBackdrop && !trackScroll ? (
        <>
          <BackdropMask
            style={StyleSheet.absoluteFill}
            maskElement={
              <View
                style={[
                  StyleSheet.absoluteFill,
                  {
                    backgroundImage: `linear-gradient(to ${direction}, ${BLUR_FADE_STOPS})`,
                  },
                ]}
              />
            }
          >
            <BlurView
              intensity={Platform.OS === 'ios' ? Math.min(100, intensity * 1.25) : intensity}
              tint={tint}
              style={StyleSheet.absoluteFill}
            />
          </BackdropMask>
          <View
            style={[
              StyleSheet.absoluteFill,
              tintStyle,
            ]}
          />
        </>
      ) : hasNativeBackdrop ? (
        <ProgressiveBlurView
          edge={edge}
          intensity={intensity}
          scrollFallback={false}
          tint={tint}
          tintColor={tintColor}
          fallbackColor={tintColor}
          style={StyleSheet.absoluteFill}
        />
      ) : (
        <View
          style={[
            StyleSheet.absoluteFill,
            tintStyle,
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
