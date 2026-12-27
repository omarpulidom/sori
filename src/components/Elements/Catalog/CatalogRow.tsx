import { Ionicons } from '@expo/vector-icons'
import { router } from 'expo-router'
import { Pressable, Text, View } from 'react-native'
import type { CatalogItem, CatalogKind } from '@/api/Catalog/Catalog.Schemas'
import { Colors } from '@/components/colors'
import { Artwork } from '@/components/Elements/Artwork/Artwork'
import { catalogMetadata, useTranslation } from '@/lib/i18n'

export const catalogLabels: Record<
  CatalogKind,
  'Canciones' | 'Álbumes' | 'Artistas' | 'Playlists'
> = {
  song: 'Canciones',
  album: 'Álbumes',
  artist: 'Artistas',
  playlist: 'Playlists',
}

export function openCatalogItem(item: CatalogItem) {
  router.push({
    pathname: '/collection',
    params: {
      kind: item.kind,
      id: item.id,
      catalogItem: JSON.stringify(item),
    },
  })
}

export function CatalogRow({
  item,
  onPress,
  added,
}: {
  item: CatalogItem
  onPress: () => void
  added?: boolean
}) {
  const t = useTranslation()

  const radius = item.kind === 'artist' ? 26 : 6
  const seconds = item.durationMs === undefined ? undefined : Math.floor(item.durationMs / 1000)
  const duration =
    seconds === undefined
      ? undefined
      : `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`
  return (
    <Pressable
      onPress={onPress}
      disabled={added}
      accessibilityRole='button'
      accessibilityLabel={
        added
          ? t('{title}, en playlist', {
              title: item.title,
            })
          : item.title
      }
      className='flex-row items-center gap-[12px] border-b-hairline border-border py-[9px]'
    >
      {item.artworkUri ? (
        <Artwork
          source={{
            uri: item.artworkUri,
          }}
          size={52}
          style={{
            width: 52,
            height: 52,
            borderRadius: radius,
          }}
        />
      ) : (
        <View
          className='w-[52px] h-[52px] bg-surface items-center justify-center'
          style={{
            borderRadius: radius,
          }}
        >
          <Ionicons
            name={item.kind === 'artist' ? 'person-outline' : 'musical-notes-outline'}
            size={23}
            color={Colors.muted}
          />
        </View>
      )}
      <View className='flex-1 min-w-0 gap-[4px]'>
        <Text className='font-inter-semibold text-[15px] text-primary' numberOfLines={1}>
          {item.title}
        </Text>
        {!!(item.subtitle || duration) && (
          <Text className='font-inter-regular text-[12px] text-muted' numberOfLines={1}>
            {[
              catalogMetadata(t, item.subtitle),
              duration,
            ]
              .filter(Boolean)
              .join(' · ')}
          </Text>
        )}
      </View>
      <Ionicons
        name={
          added === undefined
            ? 'chevron-forward'
            : added
              ? 'checkmark-circle'
              : 'add-circle-outline'
        }
        size={added === undefined ? 19 : 25}
        color={added ? Colors.primary : Colors.muted}
      />
    </Pressable>
  )
}
