import { Ionicons } from '@expo/vector-icons'
import { Pressable } from 'react-native'
import { Colors } from '@/components/colors'
import { GlossyStyles } from '@/components/glossyStyles'
import { useTranslation } from '@/lib/i18n'

export function CollectionBackButton({
  onPress,
  color = Colors.primary,
  compact = false,
}: {
  onPress: () => void
  color?: string
  compact?: boolean
}) {
  const t = useTranslation()

  return (
    <Pressable
      className={`items-center justify-center rounded-full ${compact ? 'h-[40px] w-[40px]' : 'h-[44px] w-[44px]'}`}
      style={GlossyStyles.translucentButton}
      accessibilityRole='button'
      accessibilityLabel={t('Volver')}
      onPress={onPress}
    >
      <Ionicons name='chevron-back' size={compact ? 28 : 25} color={color} />
    </Pressable>
  )
}
