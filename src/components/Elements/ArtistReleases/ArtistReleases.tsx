import { ScrollView, Text, useWindowDimensions, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { type CatalogAlbum, catalogAlbums, type MusicArtist } from '@/assets/mock/homeMusic'
import { AlbumRow } from '@/components/Elements/TabDock/AlbumRow'

function ReleaseShelf({ title, albums }: { title: string; albums: CatalogAlbum[] }) {
  const { width } = useWindowDimensions()
  const insets = useSafeAreaInsets()
  const availableWidth = width - insets.left - insets.right
  const cardSize = Math.round(Math.min(156, Math.max(116, availableWidth * 0.35)))
  const trailingInset = albums.length > 1 ? Math.max(22, availableWidth - cardSize - 22) : 22

  return (
    <View className='gap-[12px]'>
      <Text
        accessibilityRole='header'
        className='font-inter-bold text-[20px] tracking-[-0.5px] text-primary'
      >
        {title}
      </Text>
      <ScrollView
        horizontal
        nestedScrollEnabled
        showsHorizontalScrollIndicator={false}
        className='grow-0 mx-[-22px]'
        snapToInterval={cardSize + 12}
        snapToAlignment='start'
        decelerationRate='fast'
        contentContainerStyle={{
          paddingLeft: 22,
          paddingRight: trailingInset,
          gap: 12,
          paddingBottom: 4,
        }}
      >
        {albums.map((album) => (
          <AlbumRow key={album.id} album={album} gridSize={cardSize} />
        ))}
      </ScrollView>
    </View>
  )
}

export function ArtistReleases({ artist }: { artist: MusicArtist }) {
  const releases = artist.albumIds.flatMap((id) => {
    const release = catalogAlbums.find((item) => item.id === id)
    return release
      ? [
          release,
        ]
      : []
  })
  const albums = releases.filter((release) => !release.releaseType)
  const singles = releases.filter((release) => release.releaseType)

  return (
    <View className='gap-[28px] pt-[24px] pb-[12px]'>
      {albums.length > 0 && <ReleaseShelf title='Álbumes' albums={albums} />}
      {singles.length > 0 && (
        <ReleaseShelf
          title={
            singles.some((release) => release.releaseType === 'ep') ? 'Sencillos y EP' : 'Sencillos'
          }
          albums={singles}
        />
      )}
    </View>
  )
}
