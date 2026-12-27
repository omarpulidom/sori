import { Ionicons } from '@expo/vector-icons'
import { Image } from 'expo-image'
import { useIsFocused } from 'expo-router'
import { useCallback, useMemo, useState } from 'react'
import { Pressable, Text, View } from 'react-native'
import { Gesture, GestureDetector } from 'react-native-gesture-handler'
import Animated, {
  type SharedValue,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
} from 'react-native-reanimated'
import { scheduleOnRN } from 'react-native-worklets'
import { Colors } from '@/components/colors'
import {
  PreferenceRow,
  PreferenceScreen,
} from '@/components/Elements/Preferences/PreferenceControls'
import { GlossyStyles } from '@/components/glossyStyles'
import {
  defaultHomeSectionOrder,
  type HomeSection,
  homeSectionLabels,
  moveHomeSection,
} from '@/lib/homeSections'
import { useLanguage, useTranslation } from '@/lib/i18n'
import { useViewPreferences } from '@/store/viewPreferences'

type Drag = {
  from: number
  to: number
  offset: number
}
const idle: Drag = {
  from: -1,
  to: -1,
  offset: 0,
}

export default function HomePreferences() {
  const t = useTranslation()
  const language = useLanguage()
  const focused = useIsFocused()
  const reduceMotion = useReducedMotion()
  const animatePreview = focused && !reduceMotion
  const preview =
    language === 'en'
      ? animatePreview
        ? require('../../assets/preferences/home-english.gif')
        : require('../../assets/preferences/home-english.webp')
      : animatePreview
        ? require('../../assets/preferences/home-spanish.gif')
        : require('../../assets/preferences/home-spanish.webp')
  const order = useViewPreferences((state) => state.homeSectionOrder)
  const saveOrder = useViewPreferences((state) => state.setHomeSectionOrder)
  const scrollGesture = useMemo(() => Gesture.Native(), [])
  const [heights, setHeights] = useState<Partial<Record<HomeSection, number>>>({})
  const drag = useSharedValue(idle)
  const rowHeights = useMemo(
    () => order.map((id) => heights[id] ?? 0),
    [
      heights,
      order,
    ],
  )

  const move = useCallback(
    (from: number, to: number) => {
      const next = moveHomeSection(order, from, to)
      if (next !== order) saveOrder(next)
    },
    [
      order,
      saveOrder,
    ],
  )

  return (
    <PreferenceScreen title={t('Orden de las secciones')} scrollGesture={scrollGesture}>
      <View className='gap-2'>
        {order.map((id, index) => (
          <SectionRow
            key={id}
            label={t(homeSectionLabels[id])}
            index={index}
            heights={rowHeights}
            drag={drag}
            scrollGesture={scrollGesture}
            onMove={move}
            onMeasure={(height) =>
              setHeights((previous) =>
                previous[id] === height
                  ? previous
                  : {
                      ...previous,
                      [id]: height,
                    },
              )
            }
          />
        ))}
      </View>
      <PreferenceRow
        label={t('Restablecer orden')}
        icon='refresh-outline'
        showChevron={false}
        onPress={() => saveOrder(defaultHomeSectionOrder)}
      />
      <Image
        source={preview}
        accessible
        accessibilityLabel={t('Demostración de cómo arrastrar una sección')}
        autoplay={animatePreview}
        contentFit='contain'
        style={{
          alignSelf: 'center',
          width: '100%',
          maxWidth: 280,
          height: 138,
        }}
      />
    </PreferenceScreen>
  )
}

function SectionRow({
  label,
  index,
  heights,
  drag,
  scrollGesture,
  onMove,
  onMeasure,
}: {
  label: string
  index: number
  heights: number[]
  drag: SharedValue<Drag>
  scrollGesture: ReturnType<typeof Gesture.Native>
  onMove: (from: number, to: number) => void
  onMeasure: (height: number) => void
}) {
  const t = useTranslation()
  const canMoveUp = index > 0
  const canMoveDown = index < heights.length - 1
  const gap = 8
  const top = heights.slice(0, index).reduce((offset, height) => offset + height + gap, 0)
  const bottom = heights.slice(index + 1).reduce((offset, height) => offset + height + gap, 0)
  const gesture = useMemo(
    () =>
      Gesture.Pan()
        .enabled(heights.every((height) => height > 0))
        .activeOffsetY([
          -4,
          4,
        ])
        .maxPointers(1)
        .blocksExternalGesture(scrollGesture)
        .onStart(() => {
          drag.value = {
            from: index,
            to: index,
            offset: 0,
          }
        })
        .onUpdate(({ translationY }) => {
          const offset = Math.min(bottom, Math.max(-top, translationY))
          let to = index
          let threshold = 0
          const direction = Math.sign(offset)
          for (
            let row = index + direction;
            direction && row >= 0 && row < heights.length;
            row += direction
          ) {
            const distance = heights[row] + gap
            if (Math.abs(offset) < threshold + distance / 2) break
            to = row
            threshold += distance
          }
          drag.value = {
            from: index,
            to,
            offset,
          }
        })
        .onEnd((_event, success) => {
          if (success) scheduleOnRN(onMove, index, drag.value.to)
        })
        .onFinalize(() => {
          if (drag.value.from !== index) return
          drag.value = idle
        }),
    [
      bottom,
      drag,
      heights,
      index,
      scrollGesture,
      onMove,
      top,
    ],
  )
  const animatedStyle = useAnimatedStyle(() => {
    const { from, to, offset } = drag.value
    let translateY = 0
    if (from === index) translateY = offset
    else if (from < index && index <= to) translateY = -(heights[from] + gap)
    else if (to <= index && index < from) translateY = heights[from] + gap
    return {
      zIndex: from === index ? 1 : 0,
      transform: [
        {
          translateY,
        },
      ],
    }
  })

  return (
    <Animated.View
      className='min-h-[54px] flex-row items-center gap-1 rounded-[12px] border border-border bg-elevated pl-3'
      onLayout={(event) => onMeasure(event.nativeEvent.layout.height)}
      style={animatedStyle}
    >
      <Text className='min-w-0 flex-1 py-2 font-inter-semibold text-[15px] text-primary'>
        {label}
      </Text>
      <MoveButton
        label={t('Subir {section}', {
          section: label,
        })}
        icon='chevron-up'
        disabled={!canMoveUp}
        onPress={() => onMove(index, index - 1)}
      />
      <MoveButton
        label={t('Bajar {section}', {
          section: label,
        })}
        icon='chevron-down'
        disabled={!canMoveDown}
        onPress={() => onMove(index, index + 1)}
      />
      <GestureDetector gesture={gesture}>
        <View
          collapsable={false}
          importantForAccessibility='no-hide-descendants'
          accessibilityElementsHidden
          className='h-[44px] w-[44px] items-center justify-center rounded-full'
          style={GlossyStyles.button}
        >
          <Ionicons name='reorder-three-outline' size={23} color={Colors.muted} />
        </View>
      </GestureDetector>
    </Animated.View>
  )
}

function MoveButton({
  label,
  icon,
  onPress,
  disabled,
}: {
  label: string
  icon: 'chevron-up' | 'chevron-down'
  onPress: () => void
  disabled: boolean
}) {
  return (
    <Pressable
      accessibilityRole='button'
      accessibilityLabel={label}
      accessibilityState={{
        disabled,
      }}
      disabled={disabled}
      onPress={onPress}
      className='h-[44px] w-[44px] items-center justify-center disabled:opacity-30'
    >
      <Ionicons name={icon} size={16} color={Colors.muted} />
    </Pressable>
  )
}
