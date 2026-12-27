import {
  PreferenceGroup,
  PreferenceRow,
  PreferenceScreen,
} from '@/components/Elements/Preferences/PreferenceControls'
import { appVersion, buildVersion } from '@/lib/appVersion'
import { useTranslation } from '@/lib/i18n'

export default function AboutSori() {
  const t = useTranslation()
  return (
    <PreferenceScreen title={t('Acerca de Sori')}>
      <PreferenceGroup>
        <PreferenceRow label={t('Versión')} value={appVersion ?? '—'} divider={!!buildVersion} />
        {!!buildVersion && <PreferenceRow label={t('Compilación')} value={buildVersion} />}
      </PreferenceGroup>
      <PreferenceGroup>
        <PreferenceRow label={t('Fuente del catálogo')} value='YouTube Music' divider />
        <PreferenceRow
          label={t('Créditos')}
          value={t(
            'Las grabaciones, composiciones, portadas, letras y marcas pertenecen a sus respectivos titulares.',
          )}
        />
      </PreferenceGroup>
    </PreferenceScreen>
  )
}
