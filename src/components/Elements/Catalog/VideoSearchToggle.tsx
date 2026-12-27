import { Ionicons } from '@expo/vector-icons'
import { Pressable } from 'react-native'
import { Colors } from '@/components/colors'
import { useTranslation } from '@/lib/i18n'

export function VideoSearchToggle({
  enabled,
  disabled = false,
  onPress,
}: {
  enabled: boolean
  disabled?: boolean
  onPress: () => void
}) {
  const t = useTranslation()

  return (
    <Pressable
      className={`ml-[10px] w-[44px] h-[44px] rounded-full items-center justify-center ${disabled ? 'opacity-40' : ''}`}
      accessibilityRole='switch'
      accessibilityLabel={t('Incluir canciones disponibles solo en video')}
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
