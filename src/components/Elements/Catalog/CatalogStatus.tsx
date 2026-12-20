import { Pressable, Text, View } from 'react-native'
import { GlossyStyles } from '@/components/glossyStyles'

export function CatalogStatus({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <View className='items-center gap-[8px] py-[16px] px-[12px]'>
      <Text className='font-inter-regular text-[13px] text-muted text-center'>{message}</Text>
      {onRetry && (
        <Pressable
          className='rounded-full px-[14px] py-[8px]'
          style={GlossyStyles.button}
          accessibilityRole='button'
          onPress={onRetry}
        >
          <Text className='font-inter-medium text-[13px] text-primary'>Reintentar</Text>
        </Pressable>
      )}
    </View>
  )
}
