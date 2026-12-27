import { Ionicons } from '@expo/vector-icons'
import { Text, View } from 'react-native'
import { Colors } from '@/components/colors'

export function LibraryEmptyState({
  icon,
  message,
  topOffset = 0,
}: {
  icon: keyof typeof Ionicons.glyphMap
  message: string
  topOffset?: number
}) {
  return (
    <View
      className='items-center gap-[8px]'
      style={{
        paddingTop: 60 + topOffset,
      }}
    >
      <Ionicons name={icon} size={34} color={Colors.muted} />
      <Text className='text-center font-inter-semibold text-[18px] text-primary'>{message}</Text>
    </View>
  )
}
