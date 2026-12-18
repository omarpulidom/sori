import { Tabs } from 'expo-router/js-tabs'
import { useReducedMotion } from 'react-native-reanimated'
import { Colors } from '@/components/colors'
import { DockProvider } from '@/components/Elements/TabDock/DockContext'
import { FloatingTabBar } from '@/components/Elements/TabDock/FloatingTabBar'

export default function TabsLayout() {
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
        tabBar={(props) => <FloatingTabBar {...props} />}
      >
        <Tabs.Screen
          name='index'
          options={{
            title: 'Inicio',
          }}
        />
        <Tabs.Screen
          name='library'
          options={{
            title: 'Biblioteca',
          }}
        />
        <Tabs.Screen
          name='search'
          options={{
            title: 'Buscar',
          }}
        />
      </Tabs>
    </DockProvider>
  )
}
