import { useCallback, useEffect, useEffectEvent, useRef, useState } from 'react'
import { AppState, type AppStateStatus, StyleSheet, View } from 'react-native'
import WebView, { type WebViewMessageEvent } from 'react-native-webview'
import z from 'zod'
import type { WebPoJob } from '@/lib/audio/useWebPo'
import browserBundle from '@/lib/audio/webPoBrowser.bundle.json'
import { diagnostic } from '@/lib/diagnostics'
import { startupMark, startupOnce } from '@/lib/diagnostics/startup'
import { webTimingFields, webTimingScript } from '@/lib/diagnostics/webTiming'

const origin = 'https://www.youtube.com'
const foregroundProbeTimeoutMs = 1000
const duration = z.number().min(0).max(180000).optional()
const phaseSchema = z.object({
  bundleMs: duration,
  prepareMs: duration,
  challengeMs: duration,
  interpreterReady: z
    .union([
      z.literal(0),
      z.literal(1),
    ])
    .optional(),
  clientMs: duration,
  snapshotMs: duration,
  integrityMs: duration,
  minterMs: duration,
  mintMs: duration,
})
const messageSchema = z.object({
  requestId: z.number().int(),
  timing: z.unknown().optional(),
  stage: z.string().optional(),
  token: z.array(z.number().int().min(0).max(255)).min(1).max(4096).optional(),
  error: z.string().optional(),
  estimatedTtlSecs: z.number().optional(),
  mintRefreshThreshold: z.number().optional(),
})

export function WebPoView({
  job,
  onContextLost,
  onPageLoad,
}: {
  job: WebPoJob | null
  onContextLost?: (preservePending?: boolean) => void
  onPageLoad?: (status: 'ready' | 'failed', loadMs?: number) => void
}) {
  useEffect(() => startupOnce('web_mounted'), [])
  const navigation = useRef(0)
  const measured = useRef(-1)
  const domNavigation = useRef(-1)
  const view = useRef<WebView<object>>(null)
  const running = useRef<number | null>(null)
  const injected = useRef(false)
  const loadStartedAt = useRef<number | undefined>(undefined)
  const currentGeneration = useRef(0)
  const [loaded, setLoaded] = useState(false)
  const [failed, setFailed] = useState(false)
  const [generation, setGeneration] = useState(0)
  const [checking, setChecking] = useState(false)
  const returningFromBackground = useRef(AppState.currentState === 'background')
  const reloadingContext = useRef(false)
  const nextProbe = useRef(0)
  const probe = useRef<
    | {
        id: number
        timer: ReturnType<typeof setTimeout>
      }
    | undefined
  >(undefined)

  const finishProbe = useCallback(() => {
    if (!probe.current) return
    clearTimeout(probe.current.timer)
    probe.current = undefined
    setChecking(false)
  }, [])

  const onAppState = useEffectEvent((state: AppStateStatus) => {
    if (state !== 'active') {
      if (state === 'background') returningFromBackground.current = true
      finishProbe()
      return
    }
    if (!returningFromBackground.current) return
    returningFromBackground.current = false
    if (currentGeneration.current !== generation || loadStartedAt.current !== undefined) return
    if (failed) {
      handleContextLoss('foreground_invalid')
      return
    }
    if (!loaded || !view.current) return
    const id = ++nextProbe.current
    const timer = setTimeout(() => {
      if (probe.current?.id !== id || currentGeneration.current !== generation) return
      handleContextLoss('foreground_unresponsive')
    }, foregroundProbeTimeoutMs)
    probe.current = {
      id,
      timer,
    }
    setChecking(true)
    view.current.injectJavaScript(
      `window.ReactNativeWebView.postMessage(JSON.stringify({ type: 'soriForegroundReady', probeId: ${id} })); true;`,
    )
  })

  // biome-ignore lint/correctness/useExhaustiveDependencies: Effect Events read current state without resubscribing.
  useEffect(() => {
    const subscription = AppState.addEventListener('change', (state) => onAppState(state))
    return () => {
      subscription.remove()
      clearTimeout(probe.current?.timer)
    }
  }, [])

  useEffect(() => {
    if (currentGeneration.current !== generation) return
    if (running.current !== null && running.current !== job?.id) {
      // A canceled challenge must not interfere with a newer song.
      finishProbe()
      running.current = null
      injected.current = false
      setLoaded(false)
      setGeneration(++currentGeneration.current)
      return
    }
    if (!job?.isCurrent()) return
    if (failed) {
      setFailed(false)
      setLoaded(false)
      running.current = null
      injected.current = false
      setGeneration(++currentGeneration.current)
      return
    }
    if (!loaded || checking || probe.current || running.current !== null) return
    running.current = job.id
    const script = injected.current ? '' : browserBundle.script
    injected.current = true
    startupMark('web_job_dispatched', {
      navigation: navigation.current,
      freshBundle: !!script,
      jobId: job.id,
      generation,
    })
    diagnostic('webpo', 'job_dispatched', {
      jobId: job.id,
      generation,
    })
    view.current?.injectJavaScript(
      `(function () { var start = performance.now();\n${script}\nwindow.soriMintWebPo(${job.id}, ${JSON.stringify(job.trackId)}, false, ${script ? 'performance.now() - start' : 'undefined'}); })(); true;`,
    )
  }, [
    job,
    loaded,
    failed,
    generation,
    checking,
    finishProbe,
  ])

  function onMessage(event: WebViewMessageEvent) {
    if (currentGeneration.current !== generation) return
    if (new URL(event.nativeEvent.url).origin !== origin) return
    let value: unknown
    try {
      value = JSON.parse(event.nativeEvent.data)
    } catch {
      return
    }
    if (
      value &&
      typeof value === 'object' &&
      'type' in value &&
      value.type === 'soriForegroundReady'
    ) {
      if ('probeId' in value && probe.current && value.probeId === probe.current.id) {
        finishProbe()
        diagnostic('webpo', 'webview_foreground_ready', {
          generation,
        })
      }
      return
    }
    if (value && typeof value === 'object' && 'type' in value && value.type === 'soriDomReady') {
      if (domNavigation.current !== navigation.current) {
        domNavigation.current = navigation.current
        startupMark('web_dom_ready', {
          generation,
          navigation: navigation.current,
        })
      }
      return
    }
    const timing = webTimingFields(value)
    if (timing) {
      if (measured.current !== navigation.current) {
        measured.current = navigation.current
        startupMark('web_document', {
          generation,
          navigation: navigation.current,
          ...timing,
        })
      }
      return
    }
    const parsed = messageSchema.safeParse(value)
    if (
      !parsed.success ||
      !job?.isCurrent() ||
      parsed.data.requestId !== job.id ||
      running.current !== job.id
    )
      return
    if (parsed.data.token || parsed.data.error) {
      const phases = phaseSchema.safeParse(parsed.data.timing)
      if (phases.success) {
        startupMark('web_job_phases', {
          jobId: job.id,
          generation,
          navigation: navigation.current,
          succeeded: !!parsed.data.token,
          ...phases.data,
        })
      }
    }
    if (parsed.data.token) {
      diagnostic('webpo', 'attestation_validity', {
        jobId: job.id,
        providerId: job.trackId,
        estimatedTtlSecs: parsed.data.estimatedTtlSecs,
        mintRefreshThreshold: parsed.data.mintRefreshThreshold,
      })
      running.current = null
      job.onToken(Uint8Array.from(parsed.data.token), parsed.data.estimatedTtlSecs)
    } else if (parsed.data.error) {
      running.current = null
      setFailed(true)
      setLoaded(false)
      job.onError(new Error(parsed.data.error))
      onContextLost?.()
    } else if (parsed.data.stage) job.onStage(parsed.data.stage)
  }

  function handleContextLoss(
    reason:
      | 'navigation_error'
      | 'content_terminated'
      | 'renderer_gone'
      | 'foreground_invalid'
      | 'foreground_unresponsive',
  ) {
    if (currentGeneration.current !== generation) return
    const replaceContext =
      !reloadingContext.current &&
      (reason.startsWith('foreground_') ||
        reason === 'content_terminated' ||
        reason === 'renderer_gone')
    finishProbe()
    diagnostic(
      'webpo',
      'webview_context_lost',
      {
        jobId: job?.id,
        generation,
        reason,
        elapsedMs:
          loadStartedAt.current === undefined
            ? undefined
            : performance.now() - loadStartedAt.current,
      },
      'warn',
    )
    running.current = null
    injected.current = false
    loadStartedAt.current = undefined
    setLoaded(false)
    reloadingContext.current = replaceContext
    setFailed(!replaceContext)
    if (replaceContext) {
      const nextGeneration = ++currentGeneration.current
      setGeneration(nextGeneration)
      diagnostic('webpo', 'webview_reloading', {
        reason,
        generation: nextGeneration,
      })
    } else onPageLoad?.('failed')
    if (!replaceContext) job?.onError(new Error('No se pudo cargar el contexto WebPO'))
    onContextLost?.(replaceContext)
  }

  return (
    <View
      pointerEvents='none'
      accessible={false}
      importantForAccessibility='no-hide-descendants'
      accessibilityElementsHidden
      style={styles.container}
    >
      <WebView<object>
        key={generation}
        ref={view}
        source={{
          uri: `${origin}/?app=desktop`,
        }}
        originWhitelist={[
          '*',
        ]}
        onShouldStartLoadWithRequest={(request) => {
          if (request.isTopFrame === false) return true
          startupMark('web_policy_js', {
            generation,
          })
          return request.url === 'about:blank' || new URL(request.url).origin === origin
        }}
        injectedJavaScriptBeforeContentLoaded={webTimingScript}
        injectedJavaScriptBeforeContentLoadedForMainFrameOnly
        injectedJavaScript={webTimingScript}
        injectedJavaScriptForMainFrameOnly
        onLoadStart={() => {
          if (currentGeneration.current !== generation) return
          finishProbe()
          loadStartedAt.current = performance.now()
          navigation.current++
          startupMark('web_js_start', {
            generation,
            navigation: navigation.current,
          })
          injected.current = false
          running.current = null
          setLoaded(false)
        }}
        onLoad={(event) => {
          if (currentGeneration.current !== generation) return
          if (new URL(event.nativeEvent.url).origin === origin) {
            startupMark('web_js_finish', {
              generation,
              navigation: navigation.current,
            })
            const elapsedMs =
              loadStartedAt.current === undefined
                ? undefined
                : performance.now() - loadStartedAt.current
            diagnostic('webpo', 'webview_loaded', {
              generation,
              jobId: job?.id,
              elapsedMs,
            })
            loadStartedAt.current = undefined
            reloadingContext.current = false
            setLoaded(true)
            onPageLoad?.('ready', elapsedMs)
          }
        }}
        onError={() => handleContextLoss('navigation_error')}
        onContentProcessDidTerminate={() => handleContextLoss('content_terminated')}
        onRenderProcessGone={() => handleContextLoss('renderer_gone')}
        onMessage={onMessage}
        javaScriptEnabled
        javaScriptCanOpenWindowsAutomatically={false}
        setSupportMultipleWindows={false}
        allowFileAccess={false}
        allowFileAccessFromFileURLs={false}
        allowUniversalAccessFromFileURLs={false}
        sharedCookiesEnabled={false}
        thirdPartyCookiesEnabled={false}
        incognito
        mediaPlaybackRequiresUserAction
        style={styles.webView}
      />
    </View>
  )
}

const styles = StyleSheet.create({
  container: {
    position: 'absolute',
    width: 1,
    height: 1,
    opacity: 0,
    overflow: 'hidden',
  },
  webView: {
    width: 1,
    height: 1,
  },
})
