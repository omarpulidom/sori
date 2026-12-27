import { Pressable, Text, View } from 'react-native'
import { GlossyStyles } from '@/components/glossyStyles'
import { type Message, useTranslation } from '@/lib/i18n'

export function CatalogStatus({ message, onRetry }: { message: Message; onRetry?: () => void }) {
  const t = useTranslation()

  return (
    <View className='items-center gap-[8px] py-[16px] px-[12px]'>
      <Text className='font-inter-regular text-[13px] text-muted text-center'>{t(message)}</Text>
      {onRetry && (
        <Pressable
          className='rounded-full px-[14px] py-[8px]'
          style={GlossyStyles.button}
          accessibilityRole='button'
          onPress={onRetry}
        >
          <Text className='font-inter-medium text-[13px] text-primary'>{t('Reintentar')}</Text>
        </Pressable>
      )}
    </View>
  )
}
