import { Image } from 'expo-image'
import {
  PreferenceGroup,
  PreferenceRow,
  PreferenceScreen,
} from '@/components/Elements/Preferences/PreferenceControls'
import { useLanguage, useTranslation } from '@/lib/i18n'
import { useViewPreferences } from '@/store/viewPreferences'

export default function LanguagePreferences() {
  const t = useTranslation()
  const preference = useViewPreferences((state) => state.language)
  const language = useLanguage()
  const setLanguage = useViewPreferences((state) => state.setLanguage)

  return (
    <PreferenceScreen title={t('Idioma')}>
      <PreferenceGroup>
        <PreferenceRow
          label={t('Idioma del dispositivo')}
          value={preference === 'system' ? t(language === 'en' ? 'Inglés' : 'Español') : undefined}
          selected={preference === 'system'}
          onPress={() => setLanguage('system')}
          divider
        />
        <PreferenceRow
          label={t('Español')}
          selected={preference === 'es'}
          onPress={() => setLanguage('es')}
          divider
        />
        <PreferenceRow
          label={t('Inglés')}
          selected={preference === 'en'}
          onPress={() => setLanguage('en')}
        />
      </PreferenceGroup>
      <Image
        source={
          language === 'en'
            ? require('../../assets/preferences/english.webp')
            : require('../../assets/preferences/spanish.webp')
        }
        accessible
        accessibilityLabel={t(
          language === 'en'
            ? 'Vista previa de Preferencias en inglés'
            : 'Vista previa de Preferencias en español',
        )}
        contentFit='contain'
        style={{
          alignSelf: 'center',
          width: '100%',
          height: 232,
        }}
      />
    </PreferenceScreen>
  )
}
