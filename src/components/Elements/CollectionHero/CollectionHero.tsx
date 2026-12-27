import { Ionicons } from '@expo/vector-icons'
import MaskedView from '@react-native-masked-view/masked-view'
import { type ComponentType, type ReactElement, type ReactNode, useCallback, useState } from 'react'
import {
  type ImageSourcePropType,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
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
import { GlossyStyles, useAppAccent } from '@/components/glossyStyles'
import { useTranslation } from '@/lib/i18n'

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

export function CollectionHeroTitle({
  title,
  compact,
  align = 'center',
  numberOfLines = compact ? 1 : 2,
}: {
  title: string
  compact: boolean
  align?: 'center' | 'left'
  numberOfLines?: number
}) {
  return (
    <Text
      accessibilityRole='header'
      className='font-inter-bold text-primary tracking-[-1px]'
      style={{
        fontSize: compact ? 26 : 34,
        textAlign: align,
      }}
      numberOfLines={numberOfLines}
      ellipsizeMode='tail'
    >
      {title}
    </Text>
  )
}

export function CollectionHeroEditableTitle({
  title,
  compact,
  editing,
  disabled,
  onChangeText,
}: {
  title: string
  compact: boolean
  editing: boolean
  disabled: boolean
  onChangeText: (title: string) => void
}) {
  const t = useTranslation()

  const textStyle = {
    fontSize: compact ? 26 : 34,
    lineHeight: compact ? 32 : 41,
    includeFontPadding: false,
  }
  const placeholder = t('Nombre de la playlist')

  return (
    <View
      className='self-stretch mb-[8px] pb-[4px] border-b'
      style={{
        borderBottomColor: editing ? Colors.border : 'transparent',
      }}
    >
      <View>
        <Text
          accessibilityRole='header'
          accessibilityElementsHidden={editing}
          importantForAccessibility={editing ? 'no-hide-descendants' : 'auto'}
          className='font-inter-bold text-primary tracking-[-1px] text-center'
          style={[
            textStyle,
            editing && {
              opacity: 0,
            },
          ]}
          numberOfLines={compact ? 1 : 2}
        >
          {title || placeholder}
        </Text>
        {editing && (
          <TextInput
            accessibilityLabel={placeholder}
            className='absolute inset-0 p-0 bg-transparent font-inter-bold text-primary tracking-[-1px] text-center'
            style={{
              ...textStyle,
              textAlignVertical: 'top',
            }}
            underlineColorAndroid='transparent'
            value={title}
            onChangeText={onChangeText}
            placeholder={placeholder}
            placeholderTextColor={Colors.muted}
            maxLength={100}
            editable={!disabled}
            multiline={!compact}
            returnKeyType='done'
            submitBehavior='blurAndSubmit'
          />
        )}
      </View>
    </View>
  )
}

export function CollectionHero({
  title,
  artwork,
  cover,
  coverAction,
  titleInput,
  motion,
  children,
  sectionHeader,
}: {
  title: string
  artwork?: ImageSourcePropType
  cover: ReactNode
  coverAction?: ReactNode
  titleInput?: ReactNode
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
        {coverAction && (
          <Animated.View
            pointerEvents='box-none'
            style={[
              StyleSheet.absoluteFill,
              motion.sharpArtworkOpacity,
            ]}
          >
            {coverAction}
          </Animated.View>
        )}
      </View>
      <View
        className='self-center w-full max-w-[480px] items-center gap-[5px] px-[20px] pb-[14px]'
        style={{
          marginTop: motion.compact ? -12 : -20,
        }}
      >
        {titleInput ?? <CollectionHeroTitle title={title} compact={motion.compact} />}
        {children}
      </View>
      {sectionHeader}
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
    icon?: React.ComponentProps<typeof Ionicons>['name']
    disabled?: boolean
    confirmation?: boolean
    onPress: () => void
  }
}) {
  const t = useTranslation()
  const accent = useAppAccent()

  const color = motion.toolbarOnArtwork ? Colors.onPrimary : Colors.primary

  return (
    <>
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
          accessibilityLabel={t('Volver')}
          onPress={onBack}
        >
          <Ionicons name='chevron-back' size={25} color={color} />
        </Pressable>
        {options && (
          <Pressable
            className='w-[44px] h-[44px] items-center justify-center rounded-full disabled:opacity-40'
            style={options.confirmation ? accent.styles.button : GlossyStyles.translucentButton}
            accessibilityRole='button'
            accessibilityLabel={options.label}
            disabled={options.disabled}
            onPress={options.onPress}
          >
            <Ionicons
              name={options.icon ?? 'ellipsis-horizontal'}
              size={23}
              color={options.confirmation ? '#fff' : color}
            />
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
