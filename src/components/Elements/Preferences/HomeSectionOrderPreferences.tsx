import { View } from 'react-native'
import type { useNativeGesture } from 'react-native-gesture-handler'
import { homeSectionLabels } from '@/lib/homeSections'
import { useTranslation } from '@/lib/i18n'
import { useViewPreferences } from '@/store/viewPreferences'
import { PreferenceHeading } from './PreferenceControls'
import { PreferenceOrder } from './PreferenceOrder'

export function HomeSectionOrderPreferences({
  scrollGesture,
}: {
  scrollGesture: ReturnType<typeof useNativeGesture>
}) {
  const t = useTranslation()
  const order = useViewPreferences((state) => state.homeSectionOrder)
  const saveOrder = useViewPreferences((state) => state.setHomeSectionOrder)

  return (
    <View className='gap-4'>
      <PreferenceHeading>{t('Orden de las secciones')}</PreferenceHeading>
      <PreferenceOrder
        order={order}
        labelFor={(id) => t(homeSectionLabels[id])}
        onChange={saveOrder}
        scrollGesture={scrollGesture}
      />
    </View>
  )
}
