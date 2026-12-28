import { Ionicons } from '@expo/vector-icons'
import { Text, View } from 'react-native'
import { Colors } from '@/components/colors'

export function LibraryEmptyState({
  icon,
  message,
  topOffset = 0,
  compact = false,
}: {
  icon: keyof typeof Ionicons.glyphMap
  message: string
  topOffset?: number
  compact?: boolean
}) {
  return (
    <View
      className='items-center gap-[8px]'
      style={{
        paddingTop: (compact ? 0 : 60) + topOffset,
        paddingHorizontal: compact ? 16 : undefined,
      }}
    >
      <Ionicons name={icon} size={compact ? 27 : 34} color={Colors.muted} />
      <Text
        className={`text-center font-inter-semibold text-primary ${compact ? 'text-[15px]' : 'text-[18px]'}`}
      >
        {message}
      </Text>
    </View>
  )
}
