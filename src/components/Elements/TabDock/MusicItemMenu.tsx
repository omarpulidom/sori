import type { Ionicons } from '@expo/vector-icons'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import type { ComponentProps, ReactNode } from 'react'
import { Text } from 'react-native'
import { detailOptions } from '@/api/Catalog/Catalog.Hooks'
import type { CatalogItem } from '@/api/Catalog/Catalog.Schemas'
import {
  MenuAction,
  MenuDivider,
  MusicMenuContent,
  OptionsMenu,
} from '@/components/Elements/OptionsMenu/OptionsMenu'
import { useTranslation } from '@/lib/i18n'
import { useAlbumLibrary } from '@/store/albumLibrary'
import { useArtistLibrary } from '@/store/artistLibrary'

function AddAlbumToLibrary({ album }: { album: CatalogItem }) {
  const t = useTranslation()
  const queryClient = useQueryClient()
  const saved = useAlbumLibrary((state) => state.addedAtById[album.id] !== undefined)
  const save = useMutation({
    mutationFn: async () => {
      const detail = await queryClient.fetchQuery(detailOptions(album))
      const tracks = detail.items.filter((item) => item.kind === 'song')
      if (!tracks.length) throw new Error('No se pudo guardar el álbum.')
      useAlbumLibrary.getState().addAlbum(album.id, detail.item, tracks)
    },
  })

  if (saved) return null
  return (
    <>
      <MenuAction
        icon='add-circle-outline'
        label={save.isPending ? t('Guardando…') : t('Agregar a biblioteca')}
        disabled={save.isPending}
        onPress={() => save.mutate()}
      />
      {save.isError && (
        <Text accessibilityLiveRegion='polite' className='px-[12px] text-[13px] text-muted'>
          {t('No se pudo guardar el álbum.')}
        </Text>
      )}
    </>
  )
}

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
      {kind === 'album' && item.catalogItem?.kind === 'album' && (
        <AddAlbumToLibrary key={item.id} album={item.catalogItem} />
      )}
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
        <MusicMenuContent title={item.title} subtitle={item.artist}>
          <MenuAction icon={icon} label={actionLabel} onPress={onSelect} />
          <CollectionLibraryActions item={item} kind={kind} onClose={onClose} />
          {additionalActions}
        </MusicMenuContent>
      )}
    </OptionsMenu>
  )
}
