import { Ionicons } from '@expo/vector-icons'
import { Image } from 'expo-image'
import { Pressable, Text, View } from 'react-native'
import { Colors } from '@/components/colors'
import { FilterStyles, useAppAccent } from '@/components/glossyStyles'
import { useTranslation } from '@/lib/i18n'
import { useViewPreferences } from '@/store/viewPreferences'
import { PreferenceGroup, PreferenceHeading } from './PreferenceControls'

export function SongLayoutPreferences() {
  const t = useTranslation()
  const accent = useAppAccent()
  const library = useViewPreferences((state) => state.librarySongLayout)
  const collections = useViewPreferences((state) => state.collectionLayout)
  const artist = useViewPreferences((state) => state.artistSongLayout)
  const setLibrary = useViewPreferences((state) => state.setLibrarySongLayout)
  const setCollections = useViewPreferences((state) => state.setCollectionLayout)
  const setArtist = useViewPreferences((state) => state.setArtistSongLayout)
  const options = [
    {
      id: 'list',
      label: t('Lista'),
      preview: require('../../../assets/preferences/list.webp'),
      icon: 'list-outline',
    },
    {
      id: 'wheel',
      label: t('Rueda'),
      preview: require('../../../assets/preferences/wheel.webp'),
      icon: 'disc-outline',
    },
  ] as const

  const sections = [
    {
      label: t('Canciones de Biblioteca'),
      selected: library,
      onSelect: setLibrary,
    },
    {
      label: t('Álbumes y playlists'),
      selected: collections,
      onSelect: setCollections,
    },
    {
      label: t('Canciones de un artista'),
      selected: artist,
      onSelect: setArtist,
    },
  ]

  return (
    <View className='gap-4'>
      <PreferenceHeading>{t('Vista de canciones')}</PreferenceHeading>
      <PreferenceGroup>
        <View className='flex-row gap-3 py-3'>
          {options.map(({ id, label, preview }) => (
            <View key={id} className='min-w-0 flex-1 items-center gap-2'>
              <Image
                source={preview}
                accessible={false}
                contentFit='contain'
                style={{
                  width: '100%',
                  height: 124,
                }}
              />
              <Text className='text-center font-inter-medium text-[13px] text-muted'>{label}</Text>
            </View>
          ))}
        </View>
      </PreferenceGroup>
      {sections.map(({ label: section, selected, onSelect }) => (
        <View key={section} className='gap-2'>
          <Text accessibilityRole='header' className='font-inter-medium text-[16px] text-primary'>
            {section}
          </Text>
          <View
            accessibilityRole='radiogroup'
            accessibilityLabel={section}
            className='flex-row gap-3'
          >
            {options.map(({ id, label, icon }) => {
              const checked = selected === id
              return (
                <Pressable
                  key={id}
                  accessibilityRole='radio'
                  accessibilityLabel={label}
                  accessibilityState={{
                    checked,
                  }}
                  onPress={() => onSelect(id)}
                  className='min-h-[44px] min-w-0 flex-1 flex-row items-center justify-center gap-[6px] rounded-full px-[14px] py-[9px]'
                  style={checked ? accent.styles.selectedFilter : FilterStyles.button}
                >
                  <Ionicons name={icon} size={17} color={checked ? '#fff' : Colors.primary} />
                  <Text
                    className={
                      checked
                        ? 'shrink text-center font-inter-semibold text-[14px] text-white'
                        : 'shrink text-center font-inter-medium text-[14px] text-primary'
                    }
                  >
                    {label}
                  </Text>
                </Pressable>
              )
            })}
          </View>
        </View>
      ))}
    </View>
  )
}
