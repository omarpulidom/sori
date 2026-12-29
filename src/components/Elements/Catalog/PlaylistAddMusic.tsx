import { Ionicons } from '@expo/vector-icons'
import { useMemo } from 'react'
import { Pressable, Text, View } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import { Colors } from '@/components/colors'
import { GlossyStyles, useAppAccent } from '@/components/glossyStyles'
import { backFromCollection, useBackWhenUnavailable } from '@/lib/collectionNavigation'
import { useTranslation } from '@/lib/i18n'
import { MUSIC_TRACK_PREFIX } from '@/lib/musicDb/models'
import { usePlaylistStore } from '@/store/playlists'
import { CatalogBrowser } from './CatalogBrowser'

export function PlaylistAddMusic({ id }: { id: string }) {
  const t = useTranslation()
  const accent = useAppAccent()

  const playlist = usePlaylistStore((state) =>
    state.playlists.find((item) => item.id === id && !item.removedFromLibrary),
  )
  useBackWhenUnavailable(id, !!playlist)
  const addCatalogSongs = usePlaylistStore((state) => state.addCatalogSongs)
  const addedIds = useMemo(
    () => new Set(playlist?.trackIds.map((id) => id.slice(MUSIC_TRACK_PREFIX.length)) ?? []),
    [
      playlist?.trackIds,
    ],
  )
  const header = (
    <View className='flex-row items-center px-[16px] pt-[10px] gap-[12px]'>
      <Pressable
        onPress={backFromCollection}
        accessibilityRole='button'
        accessibilityLabel={t('Volver')}
        className='w-[44px] h-[44px] rounded-full items-center justify-center'
        style={GlossyStyles.translucentButton}
      >
        <Ionicons name='chevron-back' size={26} color={Colors.primary} />
      </Pressable>
      <View className='flex-1 min-w-0 gap-[3px]'>
        <Text className='font-inter-bold text-[20px] text-primary' accessibilityRole='header'>
          {t('Agregar música')}
        </Text>
        <Text className='font-inter-regular text-[13px] text-muted' numberOfLines={1}>
          {playlist?.title ?? t('Playlist no disponible')}
        </Text>
      </View>
      <Pressable
        onPress={backFromCollection}
        accessibilityRole='button'
        className='px-[14px] h-[44px] justify-center rounded-full'
        style={accent.styles.button}
      >
        <Text className='font-inter-semibold text-[14px] text-white'>{t('Listo')}</Text>
      </Pressable>
    </View>
  )
  return (
    <SafeAreaView
      className='flex-1 bg-background'
      edges={
        playlist
          ? [
              'left',
              'right',
              'bottom',
            ]
          : undefined
      }
    >
      {playlist ? (
        <CatalogBrowser
          header={header}
          onChooseSong={(item) =>
            addCatalogSongs(id, [
              item,
            ])
          }
          addedIds={addedIds}
        />
      ) : (
        header
      )}
    </SafeAreaView>
  )
}
