import { Ionicons } from '@expo/vector-icons'
import { Pressable, Text } from 'react-native'
import { Colors } from '@/components/colors'

export function HomeSectionHeading({ title, onPress }: { title: string; onPress?: () => void }) {
  const text = (
    <Text
      accessibilityRole='header'
      className={`shrink font-inter-extrabold text-3xl tracking-[-0.8px] text-primary ${onPress ? '' : 'mx-[16px]'}`}
    >
      {title.toLowerCase()}
    </Text>
  )

  if (!onPress) return text

  return (
    <Pressable
      accessibilityRole='link'
      accessibilityLabel={title}
      hitSlop={6}
      onPress={onPress}
      className='mx-[16px] self-start flex-row items-center gap-[6px]'
    >
      {text}
      <Ionicons
        name='chevron-forward'
        size={21}
        color={Colors.muted}
        style={{
          transform: [
            {
              translateY: 2,
            },
          ],
        }}
      />
    </Pressable>
  )
}
