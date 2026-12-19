import { Ionicons } from '@expo/vector-icons'
import MaskedView from '@react-native-masked-view/masked-view'
import { useIsFocused } from 'expo-router'
import { StatusBar } from 'expo-status-bar'
import {
  type ComponentProps,
  type ComponentType,
  type ReactElement,
  type ReactNode,
  useCallback,
  useState,
} from 'react'
import {
  type ImageSourcePropType,
  Pressable,
  StyleSheet,
  Text,
  View,
  type ViewProps,
} from 'react-native'
import Animated, {
  Extrapolation,
  interpolate,
  useAnimatedReaction,
  useAnimatedStyle,
  useDerivedValue,
  useSharedValue,
} from 'react-native-reanimated'
import { scheduleOnRN } from 'react-native-worklets'
import { Colors } from '@/components/colors'
import { Artwork } from '@/components/Elements/Artwork/Artwork'
import { COLLECTION_ARTWORK_FADE } from '@/components/Elements/CollectionTransition/CollectionTransition'
import { GlossyStyles } from '@/components/glossyStyles'

// MaskedView's declarations reference the removed React Native NativeMethods type.
const ArtworkMask = MaskedView as unknown as ComponentType<
  ViewProps & {
    maskElement: ReactElement
  }
>

export function useCollectionHeroMotion({
  active,
  compactArtwork = false,
  hasArtwork = true,
  width,
  height,
  topInset,
}: {
  active: boolean
  compactArtwork?: boolean
  hasArtwork?: boolean
  width: number
  height: number
  topInset: number
}) {
  const [toolbarOnArtwork, setToolbarOnArtwork] = useState(hasArtwork)
  const compact = compactArtwork || height < 620
  const coverHeight =
    topInset +
    Math.min(width, compactArtwork ? 112 : height * (height < 510 ? 0.23 : compact ? 0.28 : 0.43))
  const toolbarShadeHeight = topInset + 88
  const scrollOffset = useSharedValue(0)
  const toolbarShadeProgress = useDerivedValue(() =>
    hasArtwork
      ? interpolate(
          coverHeight - scrollOffset.value,
          [
            topInset,
            toolbarShadeHeight + coverHeight * 0.2,
          ],
          [
            0,
            1,
          ],
          Extrapolation.CLAMP,
        )
      : 0,
  )
  const artworkShadeOpacity = useAnimatedStyle(() => ({
    opacity: toolbarShadeProgress.value,
  }))
  const listShadeOpacity = useAnimatedStyle(() => ({
    opacity: 1 - toolbarShadeProgress.value,
  }))
  useAnimatedReaction(
    () => active && toolbarShadeProgress.value >= 0.5,
    (onArtwork, previous) => {
      if (active && onArtwork !== previous) scheduleOnRN(setToolbarOnArtwork, onArtwork)
    },
  )
  const blurProgress = useDerivedValue(() =>
    interpolate(
      scrollOffset.value,
      [
        coverHeight * 0.15,
        coverHeight * 0.68,
      ],
      [
        0,
        1,
      ],
      Extrapolation.CLAMP,
    ),
  )
  const sharpArtworkOpacity = useAnimatedStyle(() => ({
    opacity: interpolate(
      blurProgress.value,
      [
        0,
        0.55,
      ],
      [
        1,
        0,
      ],
      Extrapolation.CLAMP,
    ),
  }))
  const softArtworkOpacity = useAnimatedStyle(() => ({
    opacity: interpolate(
      blurProgress.value,
      [
        0,
        0.28,
        0.55,
        1,
      ],
      [
        0,
        1,
        1,
        0,
      ],
      Extrapolation.CLAMP,
    ),
  }))
  const reset = useCallback(() => {
    scrollOffset.value = 0
    setToolbarOnArtwork(hasArtwork)
  }, [
    hasArtwork,
    scrollOffset,
  ])

  return {
    width,
    coverHeight,
    compact,
    topInset,
    scrollOffset,
    toolbarShadeHeight,
    toolbarOnArtwork,
    artworkShadeOpacity,
    listShadeOpacity,
    sharpArtworkOpacity,
    softArtworkOpacity,
    reset,
  }
}

type CollectionHeroMotion = ReturnType<typeof useCollectionHeroMotion>

export function CollectionHero({
  title,
  artwork,
  cover,
  motion,
  children,
  sectionHeader,
}: {
  title: string
  artwork?: ImageSourcePropType
  cover: ReactNode
  motion: CollectionHeroMotion
  children?: ReactNode
  sectionHeader?: ReactNode
}) {
  return (
    <View className='bg-background'>
      <View
        className='overflow-hidden'
        style={{
          height: motion.coverHeight,
        }}
      >
        {artwork && (
          <View pointerEvents='none' style={StyleSheet.absoluteFill}>
            <Artwork
              source={artwork}
              size={motion.width}
              blurRadius={48}
              style={StyleSheet.absoluteFill}
            />
          </View>
        )}
        {artwork && (
          <Animated.View
            pointerEvents='none'
            style={[
              StyleSheet.absoluteFill,
              motion.softArtworkOpacity,
            ]}
          >
            <Artwork
              source={artwork}
              size={motion.width}
              blurRadius={16}
              style={StyleSheet.absoluteFill}
            />
          </Animated.View>
        )}
        <Animated.View
          pointerEvents='none'
          style={[
            StyleSheet.absoluteFill,
            motion.sharpArtworkOpacity,
          ]}
        >
          <ArtworkMask
            style={StyleSheet.absoluteFill}
            maskElement={<View style={styles.artworkMask} />}
          >
            {cover}
          </ArtworkMask>
        </Animated.View>
        <View pointerEvents='none' style={styles.artworkFade} />
      </View>
      <View
        className='self-center w-full max-w-[480px] items-center gap-[5px] px-[20px] pb-[14px]'
        style={{
          marginTop: motion.compact ? -12 : -20,
        }}
      >
        <Text
          accessibilityRole='header'
          className='text-center font-inter-bold text-primary tracking-[-1px]'
          style={{
            fontSize: motion.compact ? 26 : 34,
          }}
          numberOfLines={motion.compact ? 1 : 2}
        >
          {title}
        </Text>
        {children}
      </View>
      {sectionHeader}
    </View>
  )
}

type CollectionHeroAction = {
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
  action: CollectionHeroAction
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

export function CollectionHeroActions({
  leading,
  center,
  trailing,
}: {
  leading?: CollectionHeroAction
  center: readonly CollectionHeroAction[]
  trailing?: CollectionHeroAction
}) {
  return (
    <View className='self-stretch flex-row items-center gap-[8px] mt-[7px]'>
      <View className='flex-1 items-start' pointerEvents='box-none'>
        {leading && <HeroActionButton action={leading} />}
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

export function CollectionHeroToolbar({
  motion,
  onBack,
  options,
}: {
  motion: CollectionHeroMotion
  onBack: () => void
  options?: {
    label: string
    onPress: () => void
  }
}) {
  const focused = useIsFocused()
  const color = motion.toolbarOnArtwork ? Colors.onPrimary : Colors.primary

  return (
    <>
      {focused && <StatusBar style={motion.toolbarOnArtwork ? 'light' : 'dark'} />}
      <View
        pointerEvents='none'
        style={[
          styles.toolbarShade,
          {
            height: motion.toolbarShadeHeight,
          },
        ]}
      >
        <Animated.View
          style={[
            StyleSheet.absoluteFill,
            styles.toolbarListShade,
            motion.listShadeOpacity,
          ]}
        />
        <Animated.View
          style={[
            StyleSheet.absoluteFill,
            styles.toolbarArtworkShade,
            motion.artworkShadeOpacity,
          ]}
        />
      </View>
      <View
        className='flex-row items-center justify-between px-[16px] py-[8px]'
        style={[
          styles.toolbar,
          {
            top: motion.topInset,
          },
        ]}
        pointerEvents='box-none'
      >
        <Pressable
          className='w-[44px] h-[44px] items-center justify-center rounded-full'
          style={GlossyStyles.translucentButton}
          accessibilityRole='button'
          accessibilityLabel='Volver'
          onPress={onBack}
        >
          <Ionicons name='chevron-back' size={25} color={color} />
        </Pressable>
        {options && (
          <Pressable
            className='w-[44px] h-[44px] items-center justify-center rounded-full'
            style={GlossyStyles.translucentButton}
            accessibilityRole='button'
            accessibilityLabel={options.label}
            onPress={options.onPress}
          >
            <Ionicons name='ellipsis-horizontal' size={23} color={color} />
          </Pressable>
        )}
      </View>
    </>
  )
}

const styles = StyleSheet.create({
  artworkMask: {
    flex: 1,
    backgroundImage:
      'linear-gradient(to bottom, #000000 73%, #000000e8 79%, #000000a6 85%, #00000052 91%, #00000014 96%, #00000000 100%)',
  },
  artworkFade: {
    ...StyleSheet.absoluteFill,
    backgroundImage: COLLECTION_ARTWORK_FADE,
  },
  toolbarShade: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    zIndex: 29,
  },
  toolbarArtworkShade: {
    backgroundImage:
      'linear-gradient(to bottom, rgba(0, 0, 0, 0.52) 0%, rgba(0, 0, 0, 0.44) 58%, rgba(0, 0, 0, 0) 100%)',
  },
  toolbarListShade: {
    backgroundImage: `linear-gradient(to bottom, ${Colors.background} 0%, ${Colors.background}f2 58%, ${Colors.background}00 100%)`,
  },
  toolbar: {
    position: 'absolute',
    left: 0,
    right: 0,
    zIndex: 30,
  },
})
