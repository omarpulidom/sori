import { Ionicons } from '@expo/vector-icons'
import type { ComponentProps } from 'react'
import { type ImageSourcePropType, Pressable, View } from 'react-native'
import { Colors } from '@/components/colors'
import { Artwork } from '@/components/Elements/Artwork/Artwork'
import { GlossyStyles } from '@/components/glossyStyles'
import { useTranslation } from '@/lib/i18n'

export function playlistCoverRadius(size: number) {
  return Math.min(11, Math.round((size * 11) / 140))
}

export function PlaylistCover({
  artworks,
  size,
  frontRef,
  hideFront = false,
}: {
  artworks: readonly ImageSourcePropType[]
  size: number
  frontRef?: ComponentProps<typeof View>['ref']
  hideFront?: boolean
}) {
  const artworkSize = Math.round(size * 0.65)
  const rearSize = Math.round(artworkSize * 0.9)
  const rearInset = Math.round(size * 0.13)
  const radius = playlistCoverRadius(size)

  return (
    <View
      className='overflow-hidden bg-surface items-center justify-center'
      style={{
        width: size,
        height: size,
        borderRadius: Math.min(14, Math.round(size * 0.1)),
      }}
    >
      {artworks.slice(1, 3).map((artwork, index) => (
        <Artwork
          key={index}
          source={artwork}
          size={rearSize}
          resizeMode='cover'
          style={{
            position: 'absolute',
            top: (size - rearSize) / 2 + Math.min(5, Math.round(size / 28)),
            left: index === 0 ? rearInset : undefined,
            right: index === 1 ? rearInset : undefined,
            width: rearSize,
            height: rearSize,
            borderRadius: Math.min(9, Math.round((size * 9) / 140)),
            transform: [
              {
                rotate: index === 0 ? '-7deg' : '7deg',
              },
            ],
            boxShadow: `0px 3px 7px ${Colors.shadowLight}`,
          }}
        />
      ))}
      {artworks[0] ? (
        <View
          className='bg-elevated'
          style={{
            width: artworkSize,
            height: artworkSize,
            borderRadius: radius,
            boxShadow: `0px 5px 12px ${Colors.shadow}`,
          }}
        >
          <Artwork
            ref={frontRef}
            source={artworks[0]}
            size={artworkSize}
            resizeMode='cover'
            style={{
              width: artworkSize,
              height: artworkSize,
              borderRadius: radius,
              opacity: hideFront ? 0 : 1,
            }}
          />
        </View>
      ) : (
        <Ionicons
          name='musical-notes-outline'
          size={Math.min(36, Math.round(size / 3))}
          color={Colors.muted}
        />
      )}
    </View>
  )
}

export function PlaylistCoverEditButton({
  onPress,
  disabled,
}: {
  onPress: () => void
  disabled?: boolean
}) {
  const t = useTranslation()

  return (
    <Pressable
      className='absolute bottom-[12px] right-[12px] w-[44px] h-[44px] rounded-full items-center justify-center disabled:opacity-40'
      style={GlossyStyles.button}
      accessibilityRole='button'
      accessibilityLabel={t('Cambiar portada')}
      disabled={disabled}
      onPress={onPress}
    >
      <Ionicons name='pencil' size={20} color={Colors.primary} />
    </Pressable>
  )
}
