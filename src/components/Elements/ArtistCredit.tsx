import { router } from 'expo-router'
import { type ReactNode, useState } from 'react'
import { Pressable, type StyleProp, Text, type TextStyle } from 'react-native'
import type { CatalogItem } from '@/api/Catalog/Catalog.Schemas'
import { Colors } from '@/components/colors'
import { useTranslation } from '@/lib/i18n'
import { artistDestination } from '@/lib/musicData'

type ArtistReference = NonNullable<CatalogItem['artists']>[number]
const nameCharacter = /[\p{L}\p{M}\p{N}]/u

function artistStart(credit: string, title: string, offset = 0) {
  let start = credit.indexOf(title, offset)
  while (start >= 0) {
    const before = credit[start - 1] ?? ''
    const after = credit[start + title.length] ?? ''
    if (!nameCharacter.test(before) && !nameCharacter.test(after)) return start
    start = credit.indexOf(title, start + title.length)
  }
  return -1
}

export function ArtistCredit({
  credit,
  artists = [],
  className,
  style,
  pressedColor = Colors.primary,
  numberOfLines = 1,
  singleHitSlop,
  singleAccessory,
  onNavigate,
}: {
  credit: string
  artists?: readonly ArtistReference[]
  className?: string
  style?: StyleProp<TextStyle>
  pressedColor?: string
  numberOfLines?: number
  singleHitSlop?: number
  singleAccessory?: ReactNode
  onNavigate?: (destination: ReturnType<typeof artistDestination>) => void
}) {
  const t = useTranslation()
  const [pressedId, setPressedId] = useState<string>()
  const display =
    artists.length && !artists.some(({ title }) => artistStart(credit, title) >= 0)
      ? artists.map(({ title }) => title).join(', ')
      : credit

  function link(artist: ArtistReference) {
    return {
      accessibilityRole: 'link' as const,
      accessibilityLabel: t('Ir al artista {artist}', {
        artist: artist.title,
      }),
      onPressIn: () => setPressedId(artist.id),
      onPressOut: () => setPressedId(undefined),
      onPress: () => {
        const destination = artistDestination(artist)
        if (onNavigate) onNavigate(destination)
        else
          router.push({
            pathname: '/collection',
            params: destination,
          })
      },
    }
  }

  const single = artists.length === 1 && artists[0].title === display ? artists[0] : undefined
  if (single && (singleHitSlop !== undefined || singleAccessory)) {
    return (
      <Pressable
        {...link(single)}
        hitSlop={singleHitSlop}
        className={singleAccessory ? 'max-w-full flex-row items-center gap-[4px]' : undefined}
      >
        <Text
          className={className}
          style={[
            style,
            pressedId === single.id && {
              color: pressedColor,
            },
          ]}
          numberOfLines={numberOfLines}
        >
          {display}
        </Text>
        {singleAccessory}
      </Pressable>
    )
  }

  // Preserve separators and credits without artist IDs in the provider's text.
  const parts: ReactNode[] = []
  const unmatched: ArtistReference[] = []
  let offset = 0
  function linkText(artist: ArtistReference, key: string | number) {
    return (
      <Text
        key={key}
        suppressHighlighting
        style={
          pressedId === artist.id && {
            color: pressedColor,
          }
        }
        {...link(artist)}
      >
        {artist.title}
      </Text>
    )
  }
  for (const artist of artists) {
    const start = artistStart(display, artist.title, offset)
    if (start < 0) unmatched.push(artist)
    else {
      parts.push(display.slice(offset, start), linkText(artist, start))
      offset = start + artist.title.length
    }
  }
  parts.push(display.slice(offset))
  for (const artist of unmatched) parts.push(', ', linkText(artist, artist.id))

  return (
    <Text
      className={className}
      style={style}
      numberOfLines={numberOfLines}
      pointerEvents={artists.length ? 'auto' : 'none'}
    >
      {parts}
    </Text>
  )
}
