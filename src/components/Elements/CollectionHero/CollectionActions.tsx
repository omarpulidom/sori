import { Ionicons } from '@expo/vector-icons'
import type { ComponentProps } from 'react'
import { Pressable, View } from 'react-native'
import { Colors } from '@/components/colors'
import { GlossyStyles } from '@/components/glossyStyles'

export const COLLECTION_ACTION_SIZE = 44

type CollectionAction = {
  icon: ComponentProps<typeof Ionicons>['name']
  selectedIcon?: ComponentProps<typeof Ionicons>['name']
  label: string
  onPress: () => void
  disabled?: boolean
  selected?: boolean
  translucent?: boolean
}

function HeroActionButton({
  action,
  grouped = false,
}: {
  action: CollectionAction
  grouped?: boolean
}) {
  const { icon, selectedIcon, label, onPress, disabled, selected, translucent } = action
  const highlighted = translucent && selected
  const style = grouped
    ? undefined
    : highlighted
      ? GlossyStyles.translucentDarkButton
      : translucent
        ? GlossyStyles.translucentButton
        : GlossyStyles.button

  return (
    <Pressable
      className={
        grouped
          ? 'flex-1 items-center justify-center'
          : 'w-[44px] h-[44px] items-center justify-center rounded-full disabled:opacity-40'
      }
      style={style}
      accessibilityRole='button'
      accessibilityLabel={label}
      accessibilityState={{
        selected,
      }}
      disabled={disabled}
      onPress={onPress}
    >
      <Ionicons
        name={selected && selectedIcon ? selectedIcon : icon}
        size={icon === 'play' ? 23 : 22}
        color={highlighted ? Colors.onPrimary : grouped && disabled ? Colors.muted : Colors.primary}
      />
    </Pressable>
  )
}

export function CollectionActions({
  leading,
  center = [],
  trailing,
  className = '',
}: {
  leading?: readonly CollectionAction[]
  center?: readonly CollectionAction[]
  trailing?: CollectionAction
  className?: string
}) {
  return (
    <View
      className={`self-stretch flex-row items-center gap-[8px] ${className}`}
      pointerEvents='box-none'
    >
      <View className='flex-1 flex-row items-center gap-[10px]' pointerEvents='box-none'>
        {leading?.map((action) => (
          <HeroActionButton key={action.icon} action={action} />
        ))}
      </View>
      {center.length > 0 && (
        <View
          className='flex-row h-[44px] rounded-full'
          style={[
            GlossyStyles.button,
            {
              width: center.length === 1 ? 44 : center.length * 58,
            },
          ]}
        >
          {center.map((action) => (
            <HeroActionButton key={action.icon} action={action} grouped />
          ))}
        </View>
      )}
      <View className='flex-1 items-end' pointerEvents='box-none'>
        {trailing && <HeroActionButton action={trailing} />}
      </View>
    </View>
  )
}

type SongActionsProps = {
  disabled: boolean
  shuffleActive: boolean
  onShuffle: () => void
  onDownload: () => void
  onPlay: () => void
}

export function SongActions({
  disabled,
  shuffleActive,
  onShuffle,
  onDownload,
  onPlay,
}: SongActionsProps) {
  return (
    <CollectionActions
      leading={[
        {
          icon: 'shuffle',
          label: 'Reproducción aleatoria',
          onPress: onShuffle,
          selected: shuffleActive,
          disabled,
          translucent: true,
        },
        {
          icon: 'arrow-down',
          label: 'Descargar canciones',
          onPress: onDownload,
          disabled,
          translucent: true,
        },
      ]}
      trailing={{
        icon: 'play',
        label: 'Reproducir canciones',
        onPress: onPlay,
        disabled,
      }}
    />
  )
}

export function SongListActions(props: SongActionsProps) {
  return (
    <View className='pt-[19px] pb-[12px]'>
      <SongActions {...props} />
    </View>
  )
}
