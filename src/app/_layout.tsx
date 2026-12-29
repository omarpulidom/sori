import '../global.css'
import { useFonts } from '@expo-google-fonts/inter'
import { AdaptiveStatusBar } from '@rbayuokt/expo-adaptive-status-bar'
import { Stack, usePathname } from 'expo-router'
import * as SplashScreen from 'expo-splash-screen'
import { useCallback, useEffect, useRef, useState } from 'react'
import { AppState } from 'react-native'
import { CatalogService } from '@/api/Catalog/Catalog.Service'
import { Colors } from '@/components/colors'
import { CollectionTransitionProvider } from '@/components/Elements/CollectionTransition/CollectionTransition'
import { FloatingDockHost } from '@/components/Elements/TabDock/FloatingTabBar'
import { AppFonts } from '@/components/fonts/fonts'
import { AppProviders } from '@/components/Providers/AppProviders'
import { PlaybackProvider } from '@/components/Providers/PlaybackProvider'
import {
  initializeArtworkCache,
  refreshLibraryArtwork,
  resumeArtworkMaintenance,
  startArtworkMaintenance,
} from '@/lib/artworkCache'
import { diagnostic, diagnosticFailure, initializeDiagnostics } from '@/lib/diagnostics'
import { diagnosticCrash } from '@/lib/diagnostics/events'
import { sampleJsDelay } from '@/lib/diagnostics/jsDelay'
import { measureWork, performanceRecorder } from '@/lib/diagnostics/performance'
import { recordRuntimeTiming, startupMark, startupOnce } from '@/lib/diagnostics/startup'
import { startDiagnosticsSync } from '@/lib/diagnostics/sync'
import { preloadInitialHomeAlbumArtwork } from '@/lib/homeAlbumArtwork'
import { queryClient } from '@/lib/qc'
import { useAlbumLibrary } from '@/store/albumLibrary'
import { startAppIconSync } from '@/store/appIcon'
import { useArtistLibrary } from '@/store/artistLibrary'
import { usePlayerStore } from '@/store/player'
import { usePlaylistStore } from '@/store/playlists'
import { useTrackDownloads } from '@/store/trackDownloads'
import { useTrackLibrary } from '@/store/trackLibrary'

const splashStartedAt = performance.now()
startupMark('layout_evaluated', {}, splashStartedAt)
const splashExtraWaitMs = 2500
const prepareSessionAtLaunch = !__DEV__ || process.env.EXPO_PUBLIC_SORI_PROFILE_STARTUP !== '0'
void SplashScreen.preventAutoHideAsync()
AdaptiveStatusBar.enable({
  strategy: 'automatic',
  fallbackStyle: 'dark',
})

function logStartupReady(label: string, splashHiddenAt?: number, loadMs?: number) {
  if (!__DEV__) return
  const now = performance.now()
  const timing = loadMs === undefined ? '' : ` (carga: ${Math.round(loadMs)} ms)`
  const splash =
    splashHiddenAt === undefined
      ? 'antes de ocultar el splash'
      : `${Math.round(now - splashHiddenAt)} ms después de ocultar el splash`
  console.log(
    `[Sori][Startup] ${label} lista a los ${Math.round(now - splashStartedAt)} ms del arranque${timing} · ${splash}`,
  )
}

export default function RootLayout() {
  const [loaded, error] = useFonts(AppFonts)
  const pathname = usePathname()
  const [catalogLoad, setCatalogLoad] = useState<'pending' | 'ready' | 'failed' | 'deferred'>(
    prepareSessionAtLaunch ? 'pending' : 'deferred',
  )
  const [webViewLoad, setWebViewLoad] = useState<'pending' | 'ready' | 'failed'>('pending')
  const splashHiddenAt = useRef<number | undefined>(undefined)
  const stopStartupSampling = useRef<(() => number) | undefined>(undefined)
  useEffect(() => {
    if (splashHiddenAt.current !== undefined) return
    const stop = sampleJsDelay()
    stopStartupSampling.current = stop
    return () => {
      if (stopStartupSampling.current === stop) stop()
    }
  }, [])
  const webViewLogged = useRef(false)
  const onWebViewLoad = useCallback((status: 'ready' | 'failed', loadMs?: number) => {
    if (status === 'ready' && !webViewLogged.current) {
      webViewLogged.current = true
      logStartupReady('WebView de WebPO', splashHiddenAt.current, loadMs)
    }
    setWebViewLoad((current) => (current === 'pending' ? status : current))
  }, [])
  const [splashWaitExpired, setSplashWaitExpired] = useState(false)
  const splashWaitStartedAt = useRef<number | undefined>(undefined)
  const startupFrameLogged = useRef(false)
  useEffect(() => {
    startupOnce('layout_mounted')
    recordRuntimeTiming()
  }, [])
  useEffect(() => {
    if (loaded || error)
      startupOnce('fonts_ready', {
        failed: !!error,
      })
  }, [
    loaded,
    error,
  ])
  useEffect(startDiagnosticsSync, [])
  useEffect(() => {
    if (process.env.EXPO_PUBLIC_PERFORMANCE_MODE === 'off') return
    const timer = setInterval(() => {
      if (AppState.currentState !== 'active') return
      measureWork('cache_sample', (fields) => {
        const queries = queryClient.getQueryCache().getAll()
        fields.count = queries.length
        let inactive = 0,
          search = 0,
          catalog = 0,
          lyrics = 0
        for (const q of queries) {
          if (!q.getObserversCount()) inactive++
          if (q.queryKey[2] === 'search') search++
          if (q.queryKey[0] === 'catalog') catalog++
          if (q.queryKey[0] === 'lyrics') lyrics++
        }
        Object.assign(fields, {
          inactive,
          search,
          catalog,
          lyrics,
        })
      })
      performanceRecorder.flush()
    }, 60000)
    const subscription = AppState.addEventListener('change', (state) => {
      if (state !== 'active') performanceRecorder.flush()
    })
    return () => {
      clearInterval(timer)
      subscription.remove()
      performanceRecorder.flush()
    }
  }, [])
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
    const unsubscribe = __DEV__
      ? CatalogService.subscribeToPlaybackSessionReady((loadMs) => {
          logStartupReady('Sesión de reproducción', splashHiddenAt.current, loadMs)
        })
      : undefined
    let active = true
    if (prepareSessionAtLaunch)
      void CatalogService.preparePlaybackSession().then(
        () => {
          if (active) setCatalogLoad('ready')
        },
        () => {
          if (active) setCatalogLoad('failed')
        },
      )
    return () => {
      active = false
      unsubscribe?.()
    }
  }, [])

  useEffect(() => {
    diagnostic('app', 'route_changed', {
      route: pathname,
    })
  }, [
    pathname,
  ])

  const [maintenanceReady, setMaintenanceReady] = useState(false)
  useEffect(() => {
    startupOnce('artwork_begin')
    try {
      initializeArtworkCache()
      startupOnce('artwork_ready')
      preloadInitialHomeAlbumArtwork()
      startupOnce('artwork_preload_scheduled')
    } catch (error) {
      diagnosticFailure('artwork', 'preload_failed', error, {}, 'warn')
    }
  }, [])
  useEffect(() => {
    if (!maintenanceReady) return
    const stop = startArtworkMaintenance({
      canRun: () => {
        const state = usePlayerStore.getState()
        return AppState.currentState === 'active' && (!state.playRequested || state.isPlaying)
      },
      queue: () => usePlayerStore.getState().queue,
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
        else if (
          state.playRequested !== previous.playRequested ||
          state.isPlaying !== previous.isPlaying
        )
          resumeArtworkMaintenance()
      }),
    ]
    const appState = AppState.addEventListener('change', (state) => {
      diagnostic('app', 'state_changed', {
        state,
      })
      if (state === 'active') refresh()
    })
    return () => {
      stop()
      appState.remove()
      for (const unsubscribe of subscriptions) unsubscribe()
    }
  }, [
    maintenanceReady,
  ])

  const appReady = loaded || !!error
  const warmupPending = catalogLoad === 'pending' || webViewLoad === 'pending'
  useEffect(() => {
    if (!appReady || startupFrameLogged.current) return
    startupOnce('app_ready')
    const frame = requestAnimationFrame(() => {
      startupOnce('js_frame')
      startupFrameLogged.current = true
      diagnostic('app', 'startup_ui_frame', {
        elapsedMs: performance.now() - splashStartedAt,
      })
    })
    return () => cancelAnimationFrame(frame)
  }, [
    appReady,
  ])
  useEffect(() => {
    if (!appReady || !warmupPending || splashHiddenAt.current !== undefined) return
    splashWaitStartedAt.current ??= performance.now()
    const timeout = setTimeout(() => setSplashWaitExpired(true), splashExtraWaitMs)
    return () => clearTimeout(timeout)
  }, [
    appReady,
    warmupPending,
  ])
  useEffect(() => {
    if (!appReady || (warmupPending && !splashWaitExpired) || splashHiddenAt.current !== undefined)
      return
    const now = performance.now()
    splashHiddenAt.current = now
    startupOnce('hide_requested')
    void SplashScreen.hideAsync()
    requestAnimationFrame(() => {
      startupOnce('js_frame_after_hide')
      setMaintenanceReady(true)
    })
    const startupJsDelayMs = stopStartupSampling.current?.()
    stopStartupSampling.current = undefined
    diagnostic('app', 'splash_hidden', {
      startupProfile: 3,
      startupJsDelayMs,
      elapsedMs: now - splashStartedAt,
      extraWaitMs:
        splashWaitStartedAt.current === undefined ? 0 : now - splashWaitStartedAt.current,
      catalogLoad,
      webViewLoad,
      waitExpired: splashWaitExpired,
    })
  }, [
    appReady,
    warmupPending,
    splashWaitExpired,
    catalogLoad,
    webViewLoad,
  ])

  return (
    <>
      <PlaybackProvider appReady={appReady} onWebViewLoad={onWebViewLoad} />
      {appReady && (
        <AppProviders>
          <CollectionTransitionProvider>
            <FloatingDockHost>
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
                    params.kind === 'artist' &&
                    params.view === 'songs' &&
                    typeof params.id === 'string'
                      ? `artist-songs:${params.id}`
                      : undefined
                  }
                  options={{
                    animation: 'fade',
                    animationDuration: 120,
                  }}
                />
              </Stack>
            </FloatingDockHost>
          </CollectionTransitionProvider>
        </AppProviders>
      )}
    </>
  )
}
