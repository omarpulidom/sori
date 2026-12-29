import type { Ionicons } from '@expo/vector-icons'
import type { ComponentProps, ReactNode } from 'react'
import { Text } from 'react-native'
import type { CatalogItem } from '@/api/Catalog/Catalog.Schemas'
import { MenuAction, MenuDivider, OptionsMenu } from '@/components/Elements/OptionsMenu/OptionsMenu'
import { useTranslation } from '@/lib/i18n'
import { useAlbumLibrary } from '@/store/albumLibrary'
import { useArtistLibrary } from '@/store/artistLibrary'

function CollectionLibraryActions({
  item,
  kind,
  onClose,
}: {
  onClose: () => void
  item: {
    id: string
    catalogItem?: CatalogItem
  }
  kind?: 'artist' | 'album' | 'playlist'
}) {
  const t = useTranslation()

  const albumFavorite = useAlbumLibrary((state) => state.favoriteIds.includes(item.id))
  const artistFavorite = useArtistLibrary((state) => state.favoriteIds.includes(item.id))
  const artistSaved = useArtistLibrary((state) => state.addedAtById[item.id] !== undefined)
  const toggleAlbumFavorite = useAlbumLibrary((state) => state.toggleFavorite)
  const toggleArtistFavorite = useArtistLibrary((state) => state.toggleFavorite)
  const addArtist = useArtistLibrary((state) => state.addArtist)
  const removeArtist = useArtistLibrary((state) => state.removeArtist)
  if (!kind || kind === 'playlist') return null
  const favorite = kind === 'album' ? albumFavorite : artistFavorite

  return (
    <>
      <MenuDivider />
      <MenuAction
        icon={favorite ? 'heart' : 'heart-outline'}
        label={favorite ? t('Quitar de favoritos') : t('Agregar a favoritos')}
        onPress={() => {
          if (kind === 'album') toggleAlbumFavorite(item.id, item.catalogItem)
          else toggleArtistFavorite(item.id, item.catalogItem)
        }}
      />
      {kind === 'artist' && (
        <MenuAction
          icon={artistSaved ? 'trash-outline' : 'add-circle-outline'}
          destructive={artistSaved}
          label={artistSaved ? t('Eliminar de la biblioteca') : t('Agregar a biblioteca')}
          onPress={() => {
            if (artistSaved) {
              removeArtist(item.id)
              onClose()
            } else addArtist(item.id, item.catalogItem)
          }}
        />
      )}
    </>
  )
}

export function MusicItemMenu({
  item,
  kind,
  actionLabel,
  icon,
  onSelect,
  onClose,
  additionalActions,
}: {
  item?: {
    id: string
    title: string
    artist: string
    catalogItem?: CatalogItem
  }
  kind?: 'artist' | 'album' | 'playlist'
  actionLabel: string
  icon: ComponentProps<typeof Ionicons>['name']
  onSelect: () => void
  onClose: () => void
  additionalActions?: ReactNode
}) {
  return (
    <OptionsMenu visible={item !== undefined} onClose={onClose}>
      {item && (
        <>
          <Text
            className='font-inter-semibold text-[15px] text-primary px-[12px] pt-[10px]'
            numberOfLines={1}
          >
            {item.title}
          </Text>
          <Text
            className='font-inter-regular text-[12px] text-muted px-[12px] pt-[4px] pb-[8px]'
            numberOfLines={1}
          >
            {item.artist}
          </Text>
          <MenuAction icon={icon} label={actionLabel} onPress={onSelect} />
          <CollectionLibraryActions item={item} kind={kind} onClose={onClose} />
          {additionalActions}
        </>
      )}
    </OptionsMenu>
  )
}
