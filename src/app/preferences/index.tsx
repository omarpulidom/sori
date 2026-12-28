import { Ionicons } from '@expo/vector-icons'
import { router } from 'expo-router'
import { Text, View } from 'react-native'
import { Colors } from '@/components/colors'
import {
  PreferenceGroup,
  PreferenceRow,
  PreferenceScreen,
} from '@/components/Elements/Preferences/PreferenceControls'
import { useAppAccent } from '@/components/glossyStyles'
import { useLanguage, useTranslation } from '@/lib/i18n'
import { useViewPreferences } from '@/store/viewPreferences'

export default function PreferencesScreen() {
  const t = useTranslation()
  const { favoriteColor } = useAppAccent()
  const preference = useViewPreferences((state) => state.language)
  const language = t(useLanguage() === 'en' ? 'Inglés' : 'Español')
  return (
    <PreferenceScreen title={t('Preferencias')}>
      <PreferenceGroup>
        <PreferenceRow
          label={t('Descargas y almacenamiento')}
          icon='download-outline'
          onPress={() => router.push('/preferences/downloads')}
          divider
        />
        <PreferenceRow
          label={t('Apariencia')}
          icon='color-palette-outline'
          onPress={() => router.push('/preferences/appearance')}
          divider
        />
        <PreferenceRow
          label={t('Pantalla de inicio')}
          icon='home-outline'
          onPress={() => router.push('/preferences/home-screen')}
          divider
        />
        <PreferenceRow
          label={t('Idioma')}
          value={
            preference === 'system'
              ? t('Dispositivo · {language}', {
                  language,
                })
              : language
          }
          icon='language-outline'
          onPress={() => router.push('/preferences/language')}
        />
      </PreferenceGroup>
      <PreferenceGroup>
        <PreferenceRow
          label={t('Acerca de Sori')}
          icon='information-circle-outline'
          onPress={() => router.push('/preferences/about')}
        />
      </PreferenceGroup>
      <View
        accessible
        accessibilityLabel='made with love by pm'
        accessibilityLanguage='en'
        className='flex-row flex-wrap items-center justify-center gap-1'
      >
        <Text className='font-inter-regular text-[13px] text-muted'>made with</Text>
        <Ionicons name='heart' size={13} color={favoriteColor ?? Colors.muted} />
        <Text className='font-inter-regular text-[13px] text-muted'>by pm</Text>
      </View>
    </PreferenceScreen>
  )
}
