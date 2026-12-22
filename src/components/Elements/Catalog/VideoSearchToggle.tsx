import { Ionicons } from '@expo/vector-icons'
import { Pressable } from 'react-native'
import { Colors } from '@/components/colors'

export function VideoSearchToggle({
  enabled,
  disabled = false,
  onPress,
}: {
  enabled: boolean
  disabled?: boolean
  onPress: () => void
}) {
  return (
    <Pressable
      className={`ml-[10px] w-[44px] h-[44px] rounded-full items-center justify-center ${disabled ? 'opacity-40' : ''}`}
      accessibilityRole='switch'
      accessibilityLabel='Incluir canciones disponibles solo en video'
      accessibilityState={{
        checked: enabled,
        disabled,
      }}
      disabled={disabled}
      onPress={onPress}
    >
      <Ionicons name='logo-youtube' size={23} color={enabled ? Colors.primary : Colors.muted} />
    </Pressable>
  )
}
