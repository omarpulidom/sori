import MaskedView from '@react-native-masked-view/masked-view'
import { Image } from 'expo-image'
import type { ComponentType, ReactElement } from 'react'
import { StyleSheet, View, type ViewProps } from 'react-native'
import {
  type AlternateIconOption,
  AppIconPreferences,
} from '@/components/Elements/Preferences/AppIconPreferences'
import { PreferenceChoices } from '@/components/Elements/Preferences/PreferenceChoices'
import {
  PreferenceHeading,
  PreferenceScreen,
} from '@/components/Elements/Preferences/PreferenceControls'
import { useTranslation } from '@/lib/i18n'
import { type PlayerLayout, useViewPreferences } from '@/store/viewPreferences'

const currentPlayerPreview = require('../../assets/preferences/current.webp')
const focusedPlayerPreview = require('../../assets/preferences/focused.webp')
const ArtworkMask = MaskedView as unknown as ComponentType<
  ViewProps & {
    maskElement: ReactElement
  }
>

function FocusedArtworkPreview({ height }: { height: number }) {
  return (
    <View
      pointerEvents='none'
      accessibilityElementsHidden
      importantForAccessibility='no-hide-descendants'
      style={{
        alignSelf: 'stretch',
        height,
      }}
    >
      <Image source={currentPlayerPreview} contentFit='contain' style={StyleSheet.absoluteFill} />
      <ArtworkMask
        style={StyleSheet.absoluteFill}
        maskElement={
          <View
            style={{
              flex: 1,
              backgroundImage: 'linear-gradient(to bottom, #000000 55%, rgba(0, 0, 0, 0) 63%)',
            }}
          />
        }
      >
        <Image source={focusedPlayerPreview} contentFit='contain' style={StyleSheet.absoluteFill} />
      </ArtworkMask>
    </View>
  )
}

export default function AppearancePreferences() {
  const t = useTranslation()
  const alternateIcons: readonly AlternateIconOption[] = [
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
  const layout = useViewPreferences((state) => state.playerLayout)
  const setLayout = useViewPreferences((state) => state.setPlayerLayout)

  return (
    <PreferenceScreen title={t('Apariencia')}>
      <View className='gap-2'>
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
              renderPreview: (height) => <FocusedArtworkPreview height={height} />,
              icon: 'image-outline',
            },
          ]}
        />
      </View>
      <AppIconPreferences options={alternateIcons} />
    </PreferenceScreen>
  )
}
