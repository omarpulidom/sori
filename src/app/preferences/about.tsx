import {
  PreferenceGroup,
  PreferenceRow,
  PreferenceScreen,
} from '@/components/Elements/Preferences/PreferenceControls'
import { appVersion, buildVersion } from '@/lib/appVersion'

export default function AboutSori() {
  return (
    <PreferenceScreen title={'Acerca de Sori'}>
      <PreferenceGroup>
        <PreferenceRow label={'Versión'} value={appVersion ?? '—'} divider={!!buildVersion} />
        {!!buildVersion && <PreferenceRow label={'Compilación'} value={buildVersion} />}
      </PreferenceGroup>
      <PreferenceGroup>
        <PreferenceRow label={'Fuente del catálogo'} value='YouTube Music' divider />
        <PreferenceRow
          label={'Créditos'}
          value={
            'Las grabaciones, composiciones, portadas, letras y marcas pertenecen a sus respectivos titulares.'
          }
        />
      </PreferenceGroup>
    </PreferenceScreen>
  )
}
