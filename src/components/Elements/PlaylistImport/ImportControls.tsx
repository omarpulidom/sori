import { Ionicons } from '@expo/vector-icons'
import type { ComponentProps, ReactNode } from 'react'
import { Pressable, Text, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import type { ImportDraft } from '@/api/PlaylistImport/PlaylistImport.Schemas'
import { Colors } from '@/components/colors'
import { Artwork } from '@/components/Elements/Artwork/Artwork'
import { CollectionBackButton } from '@/components/Elements/CollectionHero/CollectionBackButton'
import { PlaylistCover } from '@/components/Elements/RecentPlaylists/PlaylistCover'
import {
  HEADER_BACKDROP_EXTENSION,
  ScrollEdgeBackdrop,
} from '@/components/Elements/ScrollEdgeBackdrop'
import { GlossyStyles, useAppAccent } from '@/components/glossyStyles'
import { catalogTrack } from '@/lib/musicData'

export function Cover({ draft, size }: { draft: ImportDraft; size: number }) {
  if (draft.artworkUri)
    return (
      <Artwork
        source={{
          uri: draft.artworkUri,
        }}
        size={size}
        resizeMode='cover'
        style={{
          width: size,
          height: size,
          borderRadius: size > 80 ? 12 : 6,
        }}
      />
    )
  const artworks = []
  for (const track of draft.tracks) {
    if (track.match) artworks.push(catalogTrack(track.match).artwork)
    if (artworks.length === 3) break
  }
  return <PlaylistCover artworks={artworks} size={size} />
}

export function RoundButton({
  icon,
  label,
  onPress,
}: {
  icon: ComponentProps<typeof Ionicons>['name']
  label: string
  onPress: () => void
}) {
  return (
    <Pressable
      accessibilityRole='button'
      accessibilityLabel={label}
      onPress={onPress}
      className='rounded-full w-[44px] h-[44px] items-center justify-center'
      style={GlossyStyles.translucentButton}
    >
      <Ionicons name={icon} color={Colors.primary} size={22} />
    </Pressable>
  )
}

export function ActionButton({
  label,
  onPress,
  disabled = false,
}: {
  label: string
  onPress: () => void
  disabled?: boolean
}) {
  const accent = useAppAccent()
  return (
    <Pressable
      className='rounded-full min-h-[50px] py-[12px] items-center justify-center px-[18px] disabled:opacity-40'
      style={accent.styles.button}
      accessibilityRole='button'
      accessibilityState={{
        disabled,
      }}
      disabled={disabled}
      onPress={onPress}
    >
      <Text className='text-center font-inter-semibold text-white text-[15px]'>{label}</Text>
    </Pressable>
  )
}

export function ImportHeader({
  height,
  onHeight,
  onBack,
  title,
  action,
  children,
}: {
  height: number
  onHeight: (height: number) => void
  onBack: () => void
  title: string
  action?: ReactNode
  children?: ReactNode
}) {
  const { top } = useSafeAreaInsets()
  return (
    <>
      <ScrollEdgeBackdrop edge='top' height={height + HEADER_BACKDROP_EXTENSION} />
      <View
        className='absolute inset-x-0 top-0 px-[22px] pb-[12px]'
        pointerEvents='box-none'
        style={{
          paddingTop: top + 12,
        }}
        onLayout={(event) => onHeight(event.nativeEvent.layout.height)}
      >
        <View className='flex-row items-center gap-[12px]'>
          <CollectionBackButton onPress={onBack} />
          <Text
            className='flex-1 min-w-0 font-inter-extrabold text-[28px] tracking-[-0.8px] text-primary'
            accessibilityRole='header'
            numberOfLines={2}
            adjustsFontSizeToFit
            minimumFontScale={0.76}
          >
            {title}
          </Text>
          {action}
        </View>
        {children}
      </View>
    </>
  )
}
