import { View } from 'react-native'
import { PreferenceChoices } from '@/components/Elements/Preferences/PreferenceChoices'
import {
  PreferenceHeading,
  PreferenceScreen,
} from '@/components/Elements/Preferences/PreferenceControls'
import { useTranslation } from '@/lib/i18n'
import { type CollectionLayout, useViewPreferences } from '@/store/viewPreferences'

export default function SongLayoutPreferences() {
  const t = useTranslation()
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
      image: require('../../assets/preferences/list.webp'),
      icon: 'list-outline',
    },
    {
      id: 'wheel',
      label: t('Rueda'),
      image: require('../../assets/preferences/wheel.webp'),
      icon: 'disc-outline',
    },
  ] as const

  return (
    <PreferenceScreen title={t('Vista de canciones')}>
      <View className='gap-2'>
        <PreferenceHeading>{t('Canciones de Biblioteca')}</PreferenceHeading>
        <PreferenceChoices<CollectionLayout>
          options={options}
          selected={library}
          onSelect={setLibrary}
        />
      </View>
      <View className='gap-2'>
        <PreferenceHeading>{t('Álbumes y playlists')}</PreferenceHeading>
        <PreferenceChoices<CollectionLayout>
          options={options}
          selected={collections}
          onSelect={setCollections}
        />
      </View>
      <View className='gap-2'>
        <PreferenceHeading>{t('Canciones de un artista')}</PreferenceHeading>
        <PreferenceChoices<CollectionLayout>
          options={options}
          selected={artist}
          onSelect={setArtist}
        />
      </View>
    </PreferenceScreen>
  )
}
