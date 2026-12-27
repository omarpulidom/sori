import { Ionicons } from '@expo/vector-icons'
import { Image } from 'expo-image'
import type { ReactNode } from 'react'
import { Pressable, Text, useWindowDimensions, View } from 'react-native'
import { Colors } from '@/components/colors'
import { GlossyStyles } from '@/components/glossyStyles'

type Choice<T> = {
  id: T
  label: string
  icon: keyof typeof Ionicons.glyphMap
  image?: number
  renderPreview?: (height: number) => ReactNode
}

export function PreferenceChoices<T extends string>({
  options,
  selected,
  onSelect,
}: {
  options: readonly Choice<T>[]
  selected: T
  onSelect: (choice: T) => void
}) {
  const { width, fontScale } = useWindowDimensions()
  const stacked = width < 350 || fontScale > 1.25
  const previewHeight = stacked ? 190 : 164
  return (
    <View accessibilityRole='radiogroup' className={stacked ? 'gap-3' : 'flex-row gap-3'}>
      {options.map(({ id, label, image, icon, renderPreview }) => {
        const checked = selected === id
        return (
          <Pressable
            key={id}
            accessibilityRole='radio'
            accessibilityLabel={label}
            accessibilityState={{
              checked,
            }}
            onPress={() => onSelect(id)}
            style={checked ? GlossyStyles.selected : GlossyStyles.button}
            className={`min-h-[56px] min-w-0 gap-2 rounded-[16px] p-3 ${stacked ? '' : 'flex-1'}`}
          >
            {renderPreview ? (
              renderPreview(previewHeight)
            ) : image !== undefined ? (
              <Image
                source={image}
                accessible={false}
                contentFit='contain'
                style={{
                  width: '100%',
                  height: previewHeight,
                  borderRadius: 10,
                }}
              />
            ) : null}
            <View className='flex-row items-center gap-2'>
              <Ionicons name={icon} size={18} color={Colors.primary} />
              <Text className='min-w-0 flex-1 font-inter-semibold text-[14px] text-primary'>
                {label}
              </Text>
              {checked && <Ionicons name='checkmark' size={17} color={Colors.primary} />}
            </View>
          </Pressable>
        )
      })}
    </View>
  )
}
