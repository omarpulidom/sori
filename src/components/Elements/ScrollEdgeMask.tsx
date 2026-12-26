import MaskedView from '@react-native-masked-view/masked-view'
import type { ComponentType, ReactElement, ReactNode } from 'react'
import { StyleSheet, View, type ViewProps } from 'react-native'

// MaskedView's declarations reference the removed React Native NativeMethods type.
const ContentMask = MaskedView as unknown as ComponentType<
  ViewProps & {
    maskElement: ReactElement
  }
>

const FADE_STOPS =
  '#00000000 0%, #0000001a 20%, #0000006b 45%, #000000c9 70%, #000000f7 90%, #000000 100%'

export function ScrollEdgeMask({
  children,
  fadeHeight,
  top = true,
  bottom = true,
}: {
  children: ReactNode
  fadeHeight: number
  top?: boolean
  bottom?: boolean
}) {
  return (
    <ContentMask
      style={styles.content}
      maskElement={
        <View collapsable={false} style={styles.content}>
          {top && (
            <View
              style={[
                styles.top,
                {
                  maxHeight: fadeHeight,
                },
              ]}
            />
          )}
          <View style={styles.center} />
          {bottom && (
            <View
              style={[
                styles.bottom,
                {
                  maxHeight: fadeHeight,
                },
              ]}
            />
          )}
        </View>
      }
    >
      {/* Keep the native mask's children stable while the scroll and wheel rows mount and recycle. */}
      <View collapsable={false} style={styles.content}>
        {children}
      </View>
    </ContentMask>
  )
}

const styles = StyleSheet.create({
  content: {
    flex: 1,
    minHeight: 0,
  },
  top: {
    height: '20%',
    backgroundImage: `linear-gradient(to bottom, ${FADE_STOPS})`,
  },
  center: {
    flex: 1,
    backgroundColor: '#000000',
  },
  bottom: {
    height: '20%',
    backgroundImage: `linear-gradient(to top, ${FADE_STOPS})`,
  },
})
