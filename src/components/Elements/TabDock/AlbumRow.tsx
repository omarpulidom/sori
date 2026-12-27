import { Ionicons } from '@expo/vector-icons'
import { type ImageSourcePropType, Pressable, Text, View } from 'react-native'
import { Colors } from '@/components/colors'
import { Artwork } from '@/components/Elements/Artwork/Artwork'
import {
  type Collection,
  useCollectionArtwork,
} from '@/components/Elements/CollectionTransition/CollectionTransition'
import {
  PlaylistCover,
  playlistCoverRadius,
} from '@/components/Elements/RecentPlaylists/PlaylistCover'
import type { VinylAlbum } from '@/components/Elements/RecentVinyls/RecentVinyls'
import { catalogCredit, catalogMetadata, useTranslation } from '@/lib/i18n'

export function AlbumRow({ album, gridSize }: { album: VinylAlbum; gridSize?: number }) {
  const t = useTranslation()
  return (
    <CollectionRow
      collection={{
        kind: 'album',
        id: album.id,
        view: album.collectionView,
        ...(album.catalogItem
          ? {
              catalogItem: JSON.stringify(album.catalogItem),
            }
          : {}),
      }}
      title={album.title}
      subtitle={catalogCredit(t, album)}
      artwork={album.artwork}
      gridSize={gridSize}
    />
  )
}

export function CollectionRow({
  collection,
  title,
  subtitle,
  artwork,
  playlistArtworks,
  gridSize,
}: {
  collection: Collection
  title: string
  subtitle: string
  artwork?: ImageSourcePropType
  playlistArtworks?: readonly ImageSourcePropType[]
  gridSize?: number
}) {
  const t = useTranslation()
  const caption = catalogMetadata(t, subtitle)
  const { artworkRef, openCollection, isArtworkHidden } = useCollectionArtwork()
  const size = gridSize ?? 62
  const radius = playlistArtworks
    ? playlistCoverRadius(size)
    : collection.kind === 'artist'
      ? size / 2
      : gridSize
        ? 10
        : 5
  const source = playlistArtworks?.[0] ?? artwork
  return (
    <Pressable
      className={
        gridSize
          ? 'gap-[6px]'
          : 'flex-row items-center gap-[12px] py-[10px] border-b-hairline border-border'
      }
      style={
        gridSize
          ? {
              width: gridSize,
            }
          : undefined
      }
      accessibilityRole='button'
      accessibilityLabel={`${title}, ${caption}`}
      onPress={() => openCollection(collection, source, radius)}
    >
      {playlistArtworks ? (
        <PlaylistCover
          artworks={playlistArtworks}
          size={size}
          frontRef={artworkRef(collection)}
          hideFront={isArtworkHidden(collection)}
        />
      ) : artwork ? (
        <Artwork
          ref={artworkRef(collection)}
          source={artwork}
          size={size}
          resizeMode='cover'
          style={{
            width: size,
            height: size,
            borderRadius: radius,
            opacity: isArtworkHidden(collection) ? 0 : 1,
          }}
        />
      ) : (
        <View
          className='rounded-[5px] bg-surface items-center justify-center'
          style={{
            width: size,
            height: size,
          }}
        >
          <Ionicons name='musical-notes-outline' size={27} color={Colors.muted} />
        </View>
      )}
      <View className={gridSize ? 'min-w-0 gap-[2px]' : 'flex-1 min-w-0 gap-[4px]'}>
        <Text
          className={
            gridSize
              ? 'font-inter-semibold text-[15px] leading-[18px] text-primary'
              : 'font-inter-semibold text-[15px] text-primary'
          }
          numberOfLines={1}
        >
          {title}
        </Text>
        <Text
          className={
            gridSize
              ? 'font-inter-regular text-[12px] leading-[15px] text-muted'
              : 'font-inter-regular text-[12px] text-muted'
          }
          numberOfLines={1}
        >
          {caption}
        </Text>
      </View>
      {!gridSize && (
        <View className='w-[34px] h-[34px] items-center justify-center'>
          <Ionicons name='chevron-forward' size={19} color={Colors.muted} />
        </View>
      )}
    </Pressable>
  )
}
