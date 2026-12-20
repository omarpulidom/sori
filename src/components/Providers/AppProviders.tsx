import { BottomSheetModalProvider } from '@gorhom/bottom-sheet'
import { QueryClientProvider } from '@tanstack/react-query'
import { GestureHandlerRootView } from 'react-native-gesture-handler'
import { SafeAreaProvider } from 'react-native-safe-area-context'
import { PlayerSheetProvider } from '@/components/Elements/Player/PlayerSheet'
import { PlaylistCreationProvider } from '@/components/Elements/PlaylistCreation/PlaylistCreationSheet'
import { PlaybackProvider } from '@/components/Providers/PlaybackProvider'
import { PlayerScriptEvaluator } from '@/components/Providers/PlayerScriptEvaluator'
import { queryClient } from '@/lib/qc'

export function AppProviders({ children }: { children: React.ReactNode }) {
  return (
    <GestureHandlerRootView
      style={{
        flex: 1,
      }}
    >
      <SafeAreaProvider>
        <QueryClientProvider client={queryClient}>
          <BottomSheetModalProvider>
            <PlaylistCreationProvider>
              <PlayerSheetProvider>
                {children}
                <PlayerScriptEvaluator />
                <PlaybackProvider />
              </PlayerSheetProvider>
            </PlaylistCreationProvider>
          </BottomSheetModalProvider>
        </QueryClientProvider>
      </SafeAreaProvider>
    </GestureHandlerRootView>
  )
}
