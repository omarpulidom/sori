import { Ionicons } from '@expo/vector-icons'
import { Image } from 'expo-image'
import { Image as NativeImage, Pressable, Text, useWindowDimensions, View } from 'react-native'
import { Colors } from '@/components/colors'
import { GlossyStyles } from '@/components/glossyStyles'

type Choice<T> = {
  id: T
  label: string
  icon: keyof typeof Ionicons.glyphMap
  image?: number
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
      {options.map(({ id, label, image, icon }) => {
        const checked = selected === id
        const preview = image === undefined ? undefined : NativeImage.resolveAssetSource(image)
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
            {preview?.width && preview.height ? (
              <Image
                source={preview}
                accessible={false}
                contentFit='contain'
                style={{
                  alignSelf: 'center',
                  aspectRatio: preview.width / preview.height,
                  maxWidth: '100%',
                  height: previewHeight,
                  borderTopLeftRadius: 6,
                  borderTopRightRadius: 6,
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
