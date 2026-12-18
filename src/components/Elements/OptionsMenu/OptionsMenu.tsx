import { type ReactNode, useLayoutEffect, useState } from 'react'
import { Modal, Pressable, View } from 'react-native'
import { GlossyStyles } from '@/components/glossyStyles'

type OptionsMenuProps = {
  visible: boolean
  onClose: () => void
  children: ReactNode
  anchor?: {
    top: number
    right: number
    width: number
  }
}

export function OptionsMenu({ visible, onClose, children, anchor }: OptionsMenuProps) {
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
      transparent
      animationType='fade'
      statusBarTranslucent
      onRequestClose={onClose}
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
          accessibilityLabel='Cerrar opciones'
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
