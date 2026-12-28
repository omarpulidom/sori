import { View } from 'react-native'
import { useNativeGesture } from 'react-native-gesture-handler'
import {
  PreferenceHeading,
  PreferenceScreen,
} from '@/components/Elements/Preferences/PreferenceControls'
import { PreferenceOrder } from '@/components/Elements/Preferences/PreferenceOrder'
import { dockTabs } from '@/lib/dockTabs'
import { useTranslation } from '@/lib/i18n'
import { useViewPreferences } from '@/store/viewPreferences'

export default function HomeScreenPreferences() {
  const t = useTranslation()
  const order = useViewPreferences((state) => state.dockTabOrder)
  const saveOrder = useViewPreferences((state) => state.setDockTabOrder)
  const scrollGesture = useNativeGesture({})

  return (
    <PreferenceScreen title={t('Pantalla de inicio')} scrollGesture={scrollGesture}>
      <View className='gap-4'>
        <PreferenceHeading>{t('Orden de las pestañas del dock')}</PreferenceHeading>
        <PreferenceOrder
          order={order}
          labelFor={(tab) => t(dockTabs[tab].label)}
          onChange={saveOrder}
          scrollGesture={scrollGesture}
        />
      </View>
    </PreferenceScreen>
  )
}
