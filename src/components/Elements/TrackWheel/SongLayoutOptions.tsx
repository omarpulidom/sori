import { MenuAction } from '@/components/Elements/OptionsMenu/OptionsMenu'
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
        <MenuAction
          key={item.key}
          icon={item.icon}
          label={item.title}
          selected={layout === item.key}
          onPress={() => onSelect(item.key)}
        />
      ))}
    </>
  )
}
