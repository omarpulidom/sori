import '../global.css'
import { useFonts } from '@expo-google-fonts/inter'
import { AdaptiveStatusBar } from '@rbayuokt/expo-adaptive-status-bar'
import { Stack, usePathname } from 'expo-router'
import * as SplashScreen from 'expo-splash-screen'
import { useEffect, useState } from 'react'
import { AppState } from 'react-native'
import { Colors } from '@/components/colors'
import { CollectionTransitionProvider } from '@/components/Elements/CollectionTransition/CollectionTransition'
import { AppFonts } from '@/components/fonts/fonts'
import { AppProviders } from '@/components/Providers/AppProviders'
import { initializeArtworkCache, refreshLibraryArtwork } from '@/lib/artworkCache'
import { diagnostic, initializeDiagnostics } from '@/lib/diagnostics'
import { diagnosticCrash } from '@/lib/diagnostics/events'
import { startDiagnosticsSync } from '@/lib/diagnostics/sync'
import { preloadInitialHomeAlbumArtwork } from '@/lib/homeAlbumArtwork'
import { useAlbumLibrary } from '@/store/albumLibrary'
import { startAppIconSync } from '@/store/appIcon'
import { useArtistLibrary } from '@/store/artistLibrary'
import { usePlayerStore } from '@/store/player'
import { usePlaylistStore } from '@/store/playlists'
import { useTrackDownloads } from '@/store/trackDownloads'
import { useTrackLibrary } from '@/store/trackLibrary'

void SplashScreen.preventAutoHideAsync()
AdaptiveStatusBar.enable({
  strategy: 'automatic',
  fallbackStyle: 'dark',
})

export default function RootLayout() {
  const [loaded, error] = useFonts(AppFonts)
  const pathname = usePathname()
  useEffect(startDiagnosticsSync, [])
  useEffect(startAppIconSync, [])
  useEffect(() => {
    void initializeDiagnostics().catch(() => undefined)
    const errorUtils = (
      globalThis as typeof globalThis & {
        ErrorUtils?: {
          getGlobalHandler: () => (error: unknown, fatal?: boolean) => void
          setGlobalHandler: (handler: (error: unknown, fatal?: boolean) => void) => void
        }
      }
    ).ErrorUtils
    if (!errorUtils) return
    const previous = errorUtils.getGlobalHandler()
    const handler = (error: unknown, fatal?: boolean) => {
      try {
        const player = usePlayerStore.getState()
        diagnostic(
          'app',
          'uncaught_js_error',
          {
            ...diagnosticCrash(error),
            fatal: !!fatal,
            appState: AppState.currentState,
            playbackId: player.playbackId,
            occurrenceId: player.queueOccurrenceIds[player.trackIndex],
            positionMs: player.positionMs,
            intent: player.playRequested,
            playing: player.isPlaying,
          },
          'error',
        )
      } catch {
        // A failure in diagnostics must not replace the original exception.
      } finally {
        previous(error, fatal)
      }
    }
    errorUtils.setGlobalHandler(handler)
    return () => {
      if (errorUtils.getGlobalHandler() === handler) errorUtils.setGlobalHandler(previous)
    }
  }, [])
  useEffect(() => {
    diagnostic('app', 'route_changed', {
      route: pathname,
    })
  }, [
    pathname,
  ])

  const [cacheReady, setCacheReady] = useState(false)
  useEffect(() => {
    let mounted = true
    void initializeArtworkCache()
      .then(() => {
        if (!mounted) return
        preloadInitialHomeAlbumArtwork()
        setCacheReady(true)
      })
      .catch((error) => {
        if (__DEV__) console.log('[Artwork] Error al inicializar caché', error)
        if (mounted) setCacheReady(true)
      })
    const refresh = () => refreshLibraryArtwork()
    const subscriptions = [
      useAlbumLibrary.subscribe(refresh),
      useArtistLibrary.subscribe(refresh),
      useTrackLibrary.subscribe(refresh),
      useTrackDownloads.subscribe((state, previous) => {
        if (state.records !== previous.records) refresh()
      }),
      usePlaylistStore.subscribe(refresh),
      usePlayerStore.subscribe((state, previous) => {
        if (state.queue !== previous.queue) refresh()
      }),
    ]
    const appState = AppState.addEventListener('change', (state) => {
      diagnostic('app', 'state_changed', {
        state,
      })
      if (state === 'active') refresh()
    })
    return () => {
      mounted = false
      appState.remove()
      for (const unsubscribe of subscriptions) unsubscribe()
    }
  }, [])

  useEffect(() => {
    if (cacheReady && (loaded || error)) {
      void SplashScreen.hideAsync()
    }
  }, [
    loaded,
    error,
    cacheReady,
  ])

  if (!cacheReady || (!loaded && !error)) {
    return null
  }

  return (
    <AppProviders>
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
          <Stack.Screen name='playlist-import' />
          <Stack.Screen name='observability' />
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
        </Stack>
      </CollectionTransitionProvider>
    </AppProviders>
  )
}
