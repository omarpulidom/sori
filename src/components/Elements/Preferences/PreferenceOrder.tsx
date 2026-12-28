import { Ionicons } from '@expo/vector-icons'
import { useCallback, useMemo, useState } from 'react'
import { Text, View } from 'react-native'
import { GestureDetector, type useNativeGesture, usePanGesture } from 'react-native-gesture-handler'
import Animated, {
  type SharedValue,
  useAnimatedStyle,
  useSharedValue,
} from 'react-native-reanimated'
import { scheduleOnRN } from 'react-native-worklets'
import { Colors } from '@/components/colors'
import { useTranslation } from '@/lib/i18n'

const SECTION_ROW_GAP = 12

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

export function PreferenceOrder<Id extends string>({
  order,
  labelFor,
  onChange,
  scrollGesture,
}: {
  order: readonly Id[]
  labelFor: (id: Id) => string
  onChange: (order: Id[]) => void
  scrollGesture: ReturnType<typeof useNativeGesture>
}) {
  const [heights, setHeights] = useState<Partial<Record<Id, number>>>({})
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
      if (from === to || order[from] === undefined || order[to] === undefined) return
      const next = order.slice()
      next.splice(to, 0, next.splice(from, 1)[0])
      onChange(next)
    },
    [
      order,
      onChange,
    ],
  )

  return (
    <View
      style={{
        gap: SECTION_ROW_GAP,
      }}
    >
      {order.map((id, index) => (
        <SectionRow
          key={id}
          label={labelFor(id)}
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
  scrollGesture: ReturnType<typeof useNativeGesture>
  onMove: (from: number, to: number) => void
  onMeasure: (height: number) => void
}) {
  const t = useTranslation()
  const canMoveUp = index > 0
  const canMoveDown = index < heights.length - 1
  const top = heights
    .slice(0, index)
    .reduce((offset, height) => offset + height + SECTION_ROW_GAP, 0)
  const bottom = heights
    .slice(index + 1)
    .reduce((offset, height) => offset + height + SECTION_ROW_GAP, 0)
  const gesture = usePanGesture({
    enabled: heights.every((height) => height > 0),
    activeOffsetY: [
      -4,
      4,
    ],
    maxPointers: 1,
    shouldCancelWhenOutside: false,
    block: scrollGesture,
    onActivate: () => {
      if (drag.value.from >= 0) return
      drag.value = {
        from: index,
        to: index,
        offset: 0,
      }
    },
    onUpdate: ({ translationY }) => {
      if (drag.value.from !== index) return
      const offset = Math.min(bottom, Math.max(-top, translationY))
      let to = index
      let threshold = 0
      const direction = Math.sign(offset)
      for (
        let row = index + direction;
        direction && row >= 0 && row < heights.length;
        row += direction
      ) {
        const distance = heights[row] + SECTION_ROW_GAP
        if (Math.abs(offset) < threshold + distance / 2) break
        to = row
        threshold += distance
      }
      drag.value = {
        from: index,
        to,
        offset,
      }
    },
    onDeactivate: ({ canceled }) => {
      const { from, to } = drag.value
      if (from !== index) return
      if (!canceled && from !== to) scheduleOnRN(onMove, from, to)
      drag.value = idle
    },
  })
  const animatedStyle = useAnimatedStyle(() => {
    const { from, to, offset } = drag.value
    let translateY = 0
    if (from === index) translateY = offset
    else if (from < index && index <= to) translateY = -(heights[from] + SECTION_ROW_GAP)
    else if (to <= index && index < from) translateY = heights[from] + SECTION_ROW_GAP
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
      className='min-h-[54px] flex-row items-center gap-3 rounded-[12px] border border-border bg-elevated pl-4'
      onLayout={(event) => onMeasure(event.nativeEvent.layout.height)}
      style={animatedStyle}
    >
      <Text className='min-w-0 flex-1 py-2 font-inter-medium text-[15px] text-primary'>
        {label}
      </Text>
      <GestureDetector gesture={gesture}>
        <View
          collapsable={false}
          accessible
          accessibilityRole='adjustable'
          accessibilityLabel={label}
          accessibilityValue={{
            min: 1,
            max: heights.length,
            now: index + 1,
          }}
          accessibilityActions={[
            {
              name: 'decrement',
              label: t('Subir {section}', {
                section: label,
              }),
            },
            {
              name: 'increment',
              label: t('Bajar {section}', {
                section: label,
              }),
            },
          ]}
          onAccessibilityAction={({ nativeEvent: { actionName } }) => {
            if (actionName === 'decrement' && canMoveUp) onMove(index, index - 1)
            if (actionName === 'increment' && canMoveDown) onMove(index, index + 1)
          }}
          className='mr-1 h-[44px] w-[44px] items-center justify-center'
        >
          <Ionicons name='reorder-three-outline' size={23} color={Colors.muted} />
        </View>
      </GestureDetector>
    </Animated.View>
  )
}
