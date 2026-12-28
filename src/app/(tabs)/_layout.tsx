import { useRoute } from 'expo-router'
import { Tabs } from 'expo-router/js-tabs'
import { useReducedMotion } from 'react-native-reanimated'
import { Colors } from '@/components/colors'
import { DockProvider } from '@/components/Elements/TabDock/DockContext'
import { FloatingTabBar } from '@/components/Elements/TabDock/FloatingTabBar'
import { useTranslation } from '@/lib/i18n'

export default function TabsLayout() {
  const t = useTranslation()
  const { key } = useRoute()

  const reducedMotion = useReducedMotion()
  return (
    <DockProvider>
      <Tabs
        detachInactiveScreens={false}
        screenOptions={{
          headerShown: false,
          animation: reducedMotion ? 'none' : 'fade',
          sceneStyle: {
            backgroundColor: Colors.background,
          },
        }}
        tabBar={(props) => <FloatingTabBar {...props} routeKey={key} />}
      >
        <Tabs.Screen
          name='index'
          options={{
            title: t('Inicio'),
          }}
        />
        <Tabs.Screen
          name='library'
          options={{
            title: t('Biblioteca'),
          }}
        />
        <Tabs.Screen
          name='search'
          options={{
            title: t('Buscar'),
          }}
        />
      </Tabs>
    </DockProvider>
  )
}
