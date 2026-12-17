import '../global.css'
import { useFonts } from '@expo-google-fonts/montserrat'
import { Stack } from 'expo-router'
import * as SplashScreen from 'expo-splash-screen'
import { StatusBar } from 'expo-status-bar'
import { useEffect } from 'react'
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
      <Stack
        screenOptions={{
          headerShown: false,
        }}
      />
    </AppProviders>
  )
}
