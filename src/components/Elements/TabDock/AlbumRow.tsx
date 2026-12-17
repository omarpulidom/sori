import { Ionicons } from '@expo/vector-icons'
import { Image, Pressable, Text, View } from 'react-native'
import { Colors } from '@/components/colors'
import { useCollectionArtwork } from '@/components/Elements/CollectionTransition/CollectionTransition'
import type { VinylAlbum } from '@/components/Elements/RecentVinyls/RecentVinyls'
import { GlossyStyles } from '@/components/glossyStyles'

export function AlbumRow({ album }: { album: VinylAlbum }) {
  const { artworkRef, openCollection, isArtworkHidden } = useCollectionArtwork()
  const collection = {
    kind: 'album' as const,
    id: album.id,
  }
  return (
    <Pressable
      className='flex-row items-center gap-[12px] py-[10px] border-b-hairline border-border'
      accessibilityRole='button'
      accessibilityLabel={`${album.title}, ${album.artist}`}
      onPress={() => openCollection(collection, album.artwork, 5)}
    >
      <Image
        ref={artworkRef(collection)}
        source={album.artwork}
        className='w-[62px] h-[62px] rounded-[5px]'
        style={{
          opacity: isArtworkHidden(collection) ? 0 : 1,
        }}
      />
      <View className='flex-1 min-w-0 gap-[4px]'>
        <Text className='font-inter-semibold text-[15px] text-primary' numberOfLines={1}>
          {album.title}
        </Text>
        <Text className='font-inter-regular text-[12px] text-muted' numberOfLines={1}>
          {album.artist}
        </Text>
      </View>
      <View
        className='w-[34px] h-[34px] rounded-full items-center justify-center'
        style={GlossyStyles.button}
      >
        <Ionicons name='chevron-forward' size={19} color={Colors.muted} />
      </View>
    </Pressable>
  )
}
