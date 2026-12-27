import { Stack } from 'expo-router'
import { Colors } from '@/components/colors'

export default function PreferencesLayout() {
  return (
    <Stack
      screenOptions={{
        headerShown: false,
        contentStyle: {
          backgroundColor: Colors.background,
        },
      }}
    />
  )
}
