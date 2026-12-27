import { router } from 'expo-router'
import {
  PreferenceGroup,
  PreferenceRow,
  PreferenceScreen,
} from '@/components/Elements/Preferences/PreferenceControls'
import { useViewPreferences } from '@/store/viewPreferences'

export default function PreferencesScreen() {
  const playerLayout = useViewPreferences((state) => state.playerLayout)
  return (
    <PreferenceScreen title={'Preferencias'}>
      <PreferenceGroup>
        <PreferenceRow
          label={'Inicio'}
          value={'Orden de las secciones'}
          icon='home-outline'
          onPress={() => router.push('/preferences/home')}
          divider
        />
        <PreferenceRow
          label={'Vista de canciones'}
          icon='list-outline'
          onPress={() => router.push('/preferences/song-layout')}
          divider
        />
        <PreferenceRow
          label={'Descargas y almacenamiento'}
          icon='download-outline'
          onPress={() => router.push('/preferences/downloads')}
          divider
        />
        <PreferenceRow
          label={'Apariencia'}
          value={playerLayout === 'current' ? 'Actual' : 'Portada enfocada'}
          icon='color-palette-outline'
          onPress={() => router.push('/preferences/appearance')}
        />
      </PreferenceGroup>
      <PreferenceGroup>
        <PreferenceRow
          label={'Acerca de Sori'}
          icon='information-circle-outline'
          onPress={() => router.push('/preferences/about')}
        />
      </PreferenceGroup>
    </PreferenceScreen>
  )
}
