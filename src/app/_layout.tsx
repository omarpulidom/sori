import '../global.css'
import { useFonts } from '@expo-google-fonts/inter'
import { Stack } from 'expo-router'
import * as SplashScreen from 'expo-splash-screen'
import { StatusBar } from 'expo-status-bar'
import { useEffect } from 'react'
import { Colors } from '@/components/colors'
import { CollectionTransitionProvider } from '@/components/Elements/CollectionTransition/CollectionTransition'
import { AppFonts } from '@/components/fonts/fonts'
import { AppProviders } from '@/components/Providers/AppProviders'

void SplashScreen.preventAutoHideAsync()

export default function RootLayout() {
  const [loaded, error] = useFonts(AppFonts)

  useEffect(() => {
    if (loaded || error) {
      void SplashScreen.hideAsync()
    }
  }, [
    loaded,
    error,
  ])

  if (!loaded && !error) {
    return null
  }

  return (
    <AppProviders>
      <StatusBar style='dark' />
      <CollectionTransitionProvider>
        <Stack
          screenOptions={{
            headerShown: false,
            contentStyle: {
              backgroundColor: Colors.background,
            },
          }}
        >
          <Stack.Screen name='(tabs)' />
          <Stack.Screen
            name='collection'
            dangerouslySingular={(_, params) =>
              params.kind === 'artist' && params.view === 'songs' && typeof params.id === 'string'
                ? `artist-songs:${params.id}`
                : undefined
            }
            options={{
              animation: 'fade',
              animationDuration: 120,
            }}
          />
          <Stack.Screen
            name='player'
            options={{
              presentation: 'modal',
              animation: 'slide_from_bottom',
            }}
          />
        </Stack>
      </CollectionTransitionProvider>
    </AppProviders>
  )
}
