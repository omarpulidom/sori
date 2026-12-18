import { Ionicons } from '@expo/vector-icons'
import type { ComponentProps } from 'react'
import { Text } from 'react-native'
import { MenuAction, OptionsMenu } from '@/components/Elements/OptionsMenu/OptionsMenu'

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
    <OptionsMenu visible={item !== undefined} onClose={onClose}>
      {item && (
        <>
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
          <MenuAction icon={icon} label={actionLabel} onPress={onSelect} />
        </>
      )}
    </OptionsMenu>
  )
}
