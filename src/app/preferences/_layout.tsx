import { Stack } from 'expo-router'
import { Colors } from '@/components/colors'

export default function PreferencesLayout() {
  return (
    <Stack
      screenOptions={{
        headerShown: false,
        gestureEnabled: true,
        gestureDirection: 'horizontal',
        fullScreenGestureEnabled: false,
        contentStyle: {
          backgroundColor: Colors.background,
        },
      }}
    />
  )
}
