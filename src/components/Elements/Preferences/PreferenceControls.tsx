import { Ionicons } from '@expo/vector-icons'
import { Image } from 'expo-image'
import { router } from 'expo-router'
import { type ReactNode, useState } from 'react'
import { Pressable, ScrollView, Text, View } from 'react-native'
import { GestureDetector, type useNativeGesture } from 'react-native-gesture-handler'
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context'
import { Colors } from '@/components/colors'
import { CollectionBackButton } from '@/components/Elements/CollectionHero/CollectionBackButton'
import {
  HEADER_BACKDROP_EXTENSION,
  ScrollEdgeBackdrop,
} from '@/components/Elements/ScrollEdgeBackdrop'

type Icon = keyof typeof Ionicons.glyphMap

export function PreferenceScreen({
  title,
  children,
  scrollGesture,
}: {
  title: string
  children: ReactNode
  scrollGesture?: ReturnType<typeof useNativeGesture>
}) {
  const { top } = useSafeAreaInsets()
  const [headerContentHeight, setHeaderContentHeight] = useState(72)
  const headerHeight = top + headerContentHeight
  const content = (
    <ScrollView
      contentInsetAdjustmentBehavior='never'
      contentContainerClassName='gap-5 px-[22px] pb-8'
      contentContainerStyle={{
        paddingTop: headerHeight + 4,
      }}
    >
      {children}
    </ScrollView>
  )
  return (
    <SafeAreaView
      edges={[
        'left',
        'right',
        'bottom',
      ]}
      className='flex-1 bg-background'
    >
      {scrollGesture ? (
        <GestureDetector gesture={scrollGesture}>{content}</GestureDetector>
      ) : (
        content
      )}
      <ScrollEdgeBackdrop edge='top' height={headerHeight + HEADER_BACKDROP_EXTENSION} />
      <View
        className='absolute inset-x-0 z-30 flex-row items-center gap-3 px-[22px] pt-3 pb-4'
        pointerEvents='box-none'
        style={{
          top,
        }}
        onLayout={(event) => setHeaderContentHeight(event.nativeEvent.layout.height)}
      >
        <CollectionBackButton
          onPress={() => {
            if (router.canGoBack()) router.back()
            else router.replace('/')
          }}
        />
        <Text
          accessibilityRole='header'
          pointerEvents='none'
          className='flex-1 font-inter-extrabold text-[27px] tracking-[-0.8px] text-primary'
        >
          {title.slice(0, 1).toLowerCase() + title.slice(1)}
        </Text>
      </View>
    </SafeAreaView>
  )
}

export function PreferenceGroup({ children }: { children: ReactNode }) {
  return <View className='rounded-[18px] border border-border bg-elevated px-3'>{children}</View>
}

export function PreferenceRow({
  label,
  value,
  icon,
  image,
  disabled = false,
  onPress,
  selected,
  divider,
  showChevron = true,
}: {
  label: string
  value?: string
  icon?: Icon
  image?: number
  disabled?: boolean
  onPress?: () => void
  selected?: boolean
  divider?: boolean
  showChevron?: boolean
}) {
  const content = (
    <>
      {image !== undefined && (
        <Image
          source={image}
          accessible={false}
          style={{
            width: 36,
            height: 36,
            borderRadius: 8,
          }}
        />
      )}
      {icon && <Ionicons name={icon} size={21} color={Colors.primary} />}
      <View className='min-w-0 flex-1 gap-1'>
        <Text className='font-inter-semibold text-[15px] text-primary'>{label}</Text>
        {!!value && <Text className='font-inter-regular text-[13px] text-muted'>{value}</Text>}
      </View>
      {onPress && selected === undefined && showChevron && (
        <Ionicons name='chevron-forward' size={16} color={Colors.muted} />
      )}
      {selected && <Ionicons name='checkmark' size={20} color={Colors.primary} />}
    </>
  )
  const className = `min-h-[54px] flex-row items-center gap-3 px-1 py-3 ${divider ? 'border-b-hairline border-border' : ''}`
  return onPress ? (
    <Pressable
      accessibilityRole={selected === undefined ? 'button' : 'radio'}
      accessibilityState={{
        disabled,
        checked: selected,
      }}
      disabled={disabled}
      onPress={onPress}
      className={className}
    >
      {content}
    </Pressable>
  ) : (
    <View className={className}>{content}</View>
  )
}

export function PreferenceHeading({ children }: { children: string }) {
  return (
    <Text accessibilityRole='header' className='font-inter-bold text-[16px] text-primary'>
      {children}
    </Text>
  )
}
