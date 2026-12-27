import { router } from 'expo-router'
import {
  PreferenceGroup,
  PreferenceRow,
  PreferenceScreen,
} from '@/components/Elements/Preferences/PreferenceControls'
import { useLanguage, useTranslation } from '@/lib/i18n'
import { useViewPreferences } from '@/store/viewPreferences'

export default function PreferencesScreen() {
  const t = useTranslation()
  const preference = useViewPreferences((state) => state.language)
  const playerLayout = useViewPreferences((state) => state.playerLayout)
  const language = t(useLanguage() === 'en' ? 'Inglés' : 'Español')
  return (
    <PreferenceScreen title={t('Preferencias')}>
      <PreferenceGroup>
        <PreferenceRow
          label={t('Inicio')}
          value={t('Orden de las secciones')}
          icon='home-outline'
          onPress={() => router.push('/preferences/home')}
          divider
        />
        <PreferenceRow
          label={t('Vista de canciones')}
          icon='list-outline'
          onPress={() => router.push('/preferences/song-layout')}
          divider
        />
        <PreferenceRow
          label={t('Descargas y almacenamiento')}
          icon='download-outline'
          onPress={() => router.push('/preferences/downloads')}
          divider
        />
        <PreferenceRow
          label={t('Apariencia')}
          value={t(playerLayout === 'current' ? 'Actual' : 'Portada enfocada')}
          icon='color-palette-outline'
          onPress={() => router.push('/preferences/appearance')}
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
    </PreferenceScreen>
  )
}
