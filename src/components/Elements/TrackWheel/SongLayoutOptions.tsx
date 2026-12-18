import { Ionicons } from '@expo/vector-icons'
import { Pressable, Text } from 'react-native'
import { Colors } from '@/components/colors'
import type { CollectionLayout } from '@/store/viewPreferences'

const LAYOUTS = [
  {
    key: 'wheel',
    title: 'Vista curva',
    icon: 'disc-outline',
  },
  {
    key: 'list',
    title: 'Vista de lista',
    icon: 'list-outline',
  },
] as const

export function SongLayoutOptions({
  layout,
  onSelect,
}: {
  layout: CollectionLayout
  onSelect: (layout: CollectionLayout) => void
}) {
  return (
    <>
      {LAYOUTS.map((item) => (
        <Pressable
          key={item.key}
          className='flex-row items-center gap-[12px] px-[12px] py-[12px] rounded-[12px]'
          accessibilityRole='button'
          accessibilityState={{
            selected: layout === item.key,
          }}
          onPress={() => onSelect(item.key)}
        >
          <Ionicons name={item.icon} size={21} color={Colors.primary} />
          <Text className='flex-1 font-inter-medium text-[14px] text-primary'>{item.title}</Text>
          {layout === item.key && <Ionicons name='checkmark' size={19} color={Colors.primary} />}
        </Pressable>
      ))}
    </>
  )
}
