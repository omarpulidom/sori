import { Ionicons } from '@expo/vector-icons'
import { type ComponentProps, type ReactNode, useLayoutEffect, useState } from 'react'
import { Modal, Pressable, ScrollView, Text, useWindowDimensions, View } from 'react-native'
import { Colors } from '@/components/colors'
import { GlossyStyles, useAppAccent } from '@/components/glossyStyles'
import { useTranslation } from '@/lib/i18n'

type OptionsMenuProps = {
  visible: boolean
  onShow?: () => void
  onClose: () => void
  onDismiss?: () => void
  children: ReactNode
  anchor?: {
    top: number
    right: number
    width: number
  }
}

type MenuActionProps = {
  icon?: ComponentProps<typeof Ionicons>['name']
  label: string
  onPress: () => void
  compact?: boolean
  disabled?: boolean
  destructive?: boolean
  selected?: boolean
  accessibilityLabel?: string
  trailing?: ReactNode
}

export function MenuAction({
  icon,
  label,
  onPress,
  compact,
  disabled,
  destructive,
  selected,
  accessibilityLabel,
  trailing,
}: MenuActionProps) {
  const { favoriteColor } = useAppAccent()
  const color = destructive ? '#b42318' : Colors.primary

  return (
    <Pressable
      className={
        compact
          ? 'flex-1 items-center justify-center gap-[5px] rounded-[12px] px-[8px] py-[10px]'
          : 'flex-row items-center gap-[12px] rounded-[12px] px-[12px] py-[10px] disabled:opacity-40'
      }
      accessibilityRole='button'
      accessibilityLabel={accessibilityLabel ?? label}
      accessibilityState={{
        selected,
        disabled,
      }}
      disabled={disabled}
      onPress={onPress}
    >
      {icon && (
        <Ionicons
          name={icon}
          size={22}
          color={icon === 'heart' ? (favoriteColor ?? color) : color}
        />
      )}
      <Text
        className={
          compact
            ? 'text-center font-inter-medium text-[12px]'
            : 'flex-1 font-inter-medium text-[14px]'
        }
        style={{
          color,
        }}
      >
        {label}
      </Text>
      {trailing ?? (selected && <Ionicons name='checkmark' size={19} color={color} />)}
    </Pressable>
  )
}

export function MenuDivider() {
  return (
    <View
      style={{
        height: 1,
        marginHorizontal: 12,
        backgroundColor: Colors.border,
      }}
    />
  )
}

export function MusicMenuContent({
  title,
  subtitle,
  children,
}: {
  title: string
  subtitle: string
  children: ReactNode
}) {
  const { height } = useWindowDimensions()
  return (
    <ScrollView
      style={{
        maxHeight: height * 0.8,
      }}
      contentContainerClassName='gap-[4px]'
    >
      <Text
        className='font-inter-semibold text-[15px] text-primary px-[12px] pt-[10px]'
        numberOfLines={1}
      >
        {title}
      </Text>
      <Text
        className='font-inter-regular text-[12px] text-muted px-[12px] pb-[10px]'
        numberOfLines={1}
      >
        {subtitle}
      </Text>
      {children}
    </ScrollView>
  )
}

export function OptionsMenu({
  visible,
  onShow,
  onClose,
  onDismiss,
  children,
  anchor,
}: OptionsMenuProps) {
  const t = useTranslation()

  // Native modals continue drawing during their dismissal animation.
  const [retained, setRetained] = useState<ReactNode>(null)
  useLayoutEffect(() => {
    if (visible) setRetained(children)
  }, [
    visible,
    children,
  ])

  const content = visible ? children : retained

  return (
    <Modal
      visible={visible}
      onShow={onShow}
      transparent
      animationType='fade'
      statusBarTranslucent
      onRequestClose={onClose}
      onDismiss={onDismiss}
    >
      <View
        className={anchor ? 'flex-1' : 'flex-1 items-center justify-center px-[22px]'}
        pointerEvents={visible ? 'auto' : 'none'}
        accessibilityElementsHidden={!visible}
        importantForAccessibility={visible ? 'auto' : 'no-hide-descendants'}
      >
        <Pressable
          className='absolute inset-0 bg-primary/[0.08]'
          accessibilityRole='button'
          accessibilityLabel={t('Cerrar opciones')}
          onPress={onClose}
        />
        {content != null && (
          <View
            className={
              anchor
                ? 'absolute rounded-[18px] p-[6px] gap-[4px]'
                : 'w-full max-w-[280px] rounded-[18px] p-[6px]'
            }
            style={[
              GlossyStyles.surface,
              {
                boxShadow: [],
              },
              anchor,
            ]}
            accessibilityViewIsModal
          >
            {content}
          </View>
        )}
      </View>
    </Modal>
  )
}
