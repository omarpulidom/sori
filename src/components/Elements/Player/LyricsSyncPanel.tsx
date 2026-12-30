import { Ionicons } from '@expo/vector-icons'
import { Pressable, StyleSheet, View } from 'react-native'
import {
  GestureDetector,
  useExclusiveGestures,
  usePanGesture,
  useTapGesture,
} from 'react-native-gesture-handler'
import { useSharedValue } from 'react-native-reanimated'
import { scheduleOnRN } from 'react-native-worklets'
import { Colors } from '@/components/colors'
import { GlossyStyles } from '@/components/glossyStyles'
import { useTranslation } from '@/lib/i18n'

const LIMIT_MS = 10_000
const STEP_MS = 250
const CENTER_SNAP_MS = 500

function snapOffset(value: number) {
  'worklet'
  return Math.max(-LIMIT_MS, Math.min(LIMIT_MS, Math.round(value / STEP_MS) * STEP_MS))
}

function offsetAt(x: number, width: number) {
  'worklet'
  const offset = ((2 * x) / width - 1) * LIMIT_MS
  return Math.abs(offset) <= CENTER_SNAP_MS ? 0 : snapOffset(offset)
}

export function LyricsSyncPanel({
  offsetMs,
  onPreview,
  onCommit,
  onDone,
}: {
  offsetMs: number
  onPreview: (value?: number) => void
  onCommit: (value: number) => void
  onDone: () => void
}) {
  const t = useTranslation()
  const width = useSharedValue(0)
  const lastPreview = useSharedValue(0)
  const pan = usePanGesture({
    activeOffsetX: [
      -4,
      4,
    ],
    failOffsetY: [
      -12,
      12,
    ],
    maxPointers: 1,
    shouldCancelWhenOutside: false,
    onActivate: (event) => {
      if (width.value <= 0) return
      lastPreview.value = offsetAt(event.x, width.value)
      scheduleOnRN(onPreview, lastPreview.value)
    },
    onUpdate: (event) => {
      if (width.value <= 0) return
      const offset = offsetAt(event.x, width.value)
      if (offset === lastPreview.value) return
      lastPreview.value = offset
      scheduleOnRN(onPreview, offset)
    },
    onDeactivate: (event) => {
      if (event.canceled || width.value <= 0) scheduleOnRN(onPreview)
      else scheduleOnRN(onCommit, offsetAt(event.x, width.value))
    },
  })
  const tap = useTapGesture({
    onDeactivate: (event) => {
      if (!event.canceled && width.value > 0) scheduleOnRN(onCommit, offsetAt(event.x, width.value))
    },
  })
  const gesture = useExclusiveGestures(pan, tap)
  const thumb = 50 + (offsetMs / LIMIT_MS) * 50
  const color = offsetMs === 0 ? Colors.onPrimaryMuted : Colors.onPrimary

  return (
    <View className='absolute inset-0 flex-row items-center gap-[14px]' pointerEvents='box-none'>
      <View
        className='min-w-0 flex-1 flex-row items-center rounded-full'
        style={GlossyStyles.translucentButton}
      >
        <Pressable
          className='h-[44px] w-[44px] items-center justify-center disabled:opacity-40'
          accessibilityRole='button'
          accessibilityLabel={t('Adelantar letra')}
          disabled={offsetMs <= -LIMIT_MS}
          onPress={() => onCommit(snapOffset(offsetMs - STEP_MS))}
        >
          <View
            pointerEvents='none'
            className='h-[30px] w-[30px] rounded-full items-center justify-center'
            style={GlossyStyles.translucentButton}
          >
            <Ionicons name='remove' color={Colors.onPrimary} size={19} />
          </View>
        </Pressable>
        <GestureDetector gesture={gesture}>
          <View
            collapsable={false}
            className='min-w-0 flex-1 h-[44px] justify-center'
            onLayout={(event) => {
              width.value = event.nativeEvent.layout.width
            }}
          >
            <View pointerEvents='none' className='h-[4px] rounded-full bg-white/25'>
              <View
                className='absolute inset-y-0 rounded-full'
                style={{
                  left: `${Math.min(50, thumb)}%`,
                  width: `${Math.abs(thumb - 50)}%`,
                  backgroundColor: color,
                }}
              />
              <View className='absolute left-1/2 w-[1px] h-[8px] -top-[2px] bg-white/60' />
              <View
                className='absolute rounded-full'
                style={[
                  styles.thumb,
                  {
                    left: `${thumb}%`,
                    backgroundColor: color,
                  },
                ]}
              />
            </View>
          </View>
        </GestureDetector>
        <Pressable
          className='h-[44px] w-[44px] items-center justify-center disabled:opacity-40'
          accessibilityRole='button'
          accessibilityLabel={t('Retrasar letra')}
          disabled={offsetMs >= LIMIT_MS}
          onPress={() => onCommit(snapOffset(offsetMs + STEP_MS))}
        >
          <View
            pointerEvents='none'
            className='h-[30px] w-[30px] rounded-full items-center justify-center'
            style={GlossyStyles.translucentButton}
          >
            <Ionicons name='add' color={Colors.onPrimary} size={19} />
          </View>
        </Pressable>
      </View>
      <Pressable
        className='h-[44px] w-[44px] rounded-full items-center justify-center'
        style={GlossyStyles.translucentSelectedButton}
        accessibilityRole='button'
        accessibilityLabel={t('Listo')}
        onPress={onDone}
      >
        <Ionicons name='checkmark' color={Colors.primary} size={21} />
      </Pressable>
    </View>
  )
}

const styles = StyleSheet.create({
  thumb: {
    width: 14,
    height: 14,
    top: -5,
    marginLeft: -7,
  },
})
