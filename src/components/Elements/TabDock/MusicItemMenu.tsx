import { Ionicons } from '@expo/vector-icons'
import type { ComponentProps } from 'react'
import { Modal, Pressable, Text, View } from 'react-native'
import { Colors } from '@/components/colors'
import { GlossyStyles } from '@/components/glossyStyles'

export function MusicItemMenu({
  item,
  actionLabel,
  icon,
  onSelect,
  onClose,
}: {
  item?: {
    title: string
    artist: string
  }
  actionLabel: string
  icon: ComponentProps<typeof Ionicons>['name']
  onSelect: () => void
  onClose: () => void
}) {
  return (
    <Modal
      visible={item !== undefined}
      transparent
      animationType='fade'
      statusBarTranslucent
      onRequestClose={onClose}
    >
      <View className='flex-1 items-center justify-center px-[22px]'>
        <Pressable
          className='absolute inset-0 bg-primary/[0.08]'
          accessibilityRole='button'
          accessibilityLabel='Cerrar opciones'
          onPress={onClose}
        />
        {item && (
          <View
            className='w-full max-w-[280px] rounded-[18px] p-[6px]'
            style={GlossyStyles.surface}
            accessibilityViewIsModal
          >
            <Text
              className='font-inter-semibold text-[15px] text-primary px-[12px] pt-[10px]'
              numberOfLines={1}
            >
              {item.title}
            </Text>
            <Text
              className='font-inter-regular text-[12px] text-muted px-[12px] pt-[4px] pb-[8px]'
              numberOfLines={1}
            >
              {item.artist}
            </Text>
            <Pressable
              className='flex-row items-center gap-[10px] px-[12px] py-[12px] rounded-[12px]'
              accessibilityRole='button'
              onPress={onSelect}
            >
              <Ionicons name={icon} size={21} color={Colors.primary} />
              <Text className='font-inter-medium text-[14px] text-primary'>{actionLabel}</Text>
            </Pressable>
          </View>
        )}
      </View>
    </Modal>
  )
}
