import { Platform, View } from 'react-native'
import { useNativeGesture } from 'react-native-gesture-handler'
import {
  type AppIconOption,
  AppIconPreferences,
} from '@/components/Elements/Preferences/AppIconPreferences'
import { HomeSectionOrderPreferences } from '@/components/Elements/Preferences/HomeSectionOrderPreferences'
import { PreferenceChoices } from '@/components/Elements/Preferences/PreferenceChoices'
import {
  PreferenceHeading,
  PreferenceScreen,
} from '@/components/Elements/Preferences/PreferenceControls'
import { SongLayoutPreferences } from '@/components/Elements/Preferences/SongLayoutPreferences'
import { useTranslation } from '@/lib/i18n'
import { type PlayerLayout, useViewPreferences } from '@/store/viewPreferences'

const currentPlayerPreview = require('../../assets/preferences/current.webp')
const focusedPlayerPreview = require('../../assets/preferences/focused.webp')

export default function AppearancePreferences() {
  const t = useTranslation()
  const scrollGesture = useNativeGesture({})
  const isIOS = Platform.OS === 'ios'
  const classicIcons: readonly AppIconOption[] = [
    {
      name: isIOS ? 'GrayClassic' : null,
      label: t('Gris'),
      image: require('../../assets/appIcons/icon-gray.png'),
    },
    {
      name: 'Blue',
      label: t('Azul'),
      image: require('../../assets/appIcons/icon-blue.png'),
    },
    {
      name: 'Lavender',
      label: t('Lavanda'),
      image: require('../../assets/appIcons/icon-lavender.png'),
    },
    {
      name: 'Pink',
      label: t('Rosa'),
      image: require('../../assets/appIcons/icon-pink.png'),
    },
  ]
  const iosIcons: readonly AppIconOption[] = [
    {
      name: null,
      label: t('Gris'),
      image: require('../../assets/appIcons/icon-gray-variant.png'),
    },
    {
      name: 'BlueVariant',
      label: t('Azul'),
      image: require('../../assets/appIcons/icon-blue-variant.png'),
    },
    {
      name: 'LavenderVariant',
      label: t('Lavanda'),
      image: require('../../assets/appIcons/icon-lavender-variant.png'),
    },
    {
      name: 'PinkVariant',
      label: t('Rosa'),
      image: require('../../assets/appIcons/icon-pink-variant.png'),
    },
    ...classicIcons.map((icon) => ({
      ...icon,
      label: `${icon.label} 2`,
    })),
  ]
  const layout = useViewPreferences((state) => state.playerLayout)
  const setLayout = useViewPreferences((state) => state.setPlayerLayout)

  return (
    <PreferenceScreen title={t('Apariencia')} scrollGesture={scrollGesture}>
      <View className='gap-4'>
        <PreferenceHeading>{t('Reproductor grande')}</PreferenceHeading>
        <PreferenceChoices<PlayerLayout>
          selected={layout}
          onSelect={setLayout}
          options={[
            {
              id: 'current',
              label: t('Actual'),
              image: currentPlayerPreview,
              icon: 'musical-notes-outline',
            },
            {
              id: 'focused-artwork',
              label: t('Portada enfocada'),
              image: focusedPlayerPreview,
              icon: 'image-outline',
            },
          ]}
        />
      </View>
      <View className='border-t border-border pt-5'>
        <AppIconPreferences options={isIOS ? iosIcons : classicIcons} />
      </View>
      <View className='border-t border-border pt-5'>
        <SongLayoutPreferences />
      </View>
      <View className='border-t border-border pt-5'>
        <HomeSectionOrderPreferences scrollGesture={scrollGesture} />
      </View>
    </PreferenceScreen>
  )
}
