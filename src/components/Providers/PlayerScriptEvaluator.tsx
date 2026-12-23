import { useCallback, useEffect, useRef, useState } from 'react'
import { StyleSheet, View } from 'react-native'
import WebView, { type WebViewMessageEvent } from 'react-native-webview'
import z from 'zod'
import { registerPlayerScriptEvaluator } from '@/lib/audio/playerScript'
import { advanceSourceContext } from '@/lib/audio/sourceResolution'
import { diagnostic } from '@/lib/diagnostics'

const origin = 'https://sori-evaluator.invalid/'

// The WebView only evaluates SDK-generated JavaScript in a disposable worker.
// Media requests and credentials remain outside this context.
const documentHtml = `<!doctype html><html><head>
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline' 'unsafe-eval'; worker-src blob:; connect-src 'none'; frame-src 'none'; base-uri 'none'; form-action 'none'">
</head><body><script>
  window.evaluatePlayerScript = function(id, script) {
    let worker;
    let timer;
    let blobUrl;
    let completed = false;
    function finish(payload) {
      if (completed) return;
      completed = true;
      clearTimeout(timer);
      if (worker) worker.terminate();
      if (blobUrl) URL.revokeObjectURL(blobUrl);
      window.ReactNativeWebView.postMessage(JSON.stringify({ id: id, ...payload }));
    }
    try {
      const workerCode = "self.onmessage = function(event) { try { const result = new Function(event.data)(); self.postMessage({ result: result }); } catch (error) { self.postMessage({ error: String(error.message || error) }); } };";
      blobUrl = URL.createObjectURL(new Blob([workerCode], { type: 'application/javascript' }));
      worker = new Worker(blobUrl);
      worker.onmessage = function(event) { finish(event.data); };
      worker.onerror = function(event) { finish({ error: event.message || 'Error del intérprete' }); };
      timer = setTimeout(function() { finish({ error: 'Tiempo de espera del intérprete' }); }, 10000);
      worker.postMessage(script);
    } catch (error) {
      finish({ error: String(error.message || error) });
    }
  };
</script></body></html>`

const resultSchema = z.object({
  sig: z.string().optional(),
  n: z.string().optional(),
})
const messageSchema = z.object({
  id: z.number().int(),
  result: resultSchema.optional(),
  error: z.string().optional(),
})

type Job = {
  script: string
  resolve: (result: z.infer<typeof resultSchema>) => void
  reject: (error: Error) => void
  timer: ReturnType<typeof setTimeout>
  dispatched: boolean
}

export function PlayerScriptEvaluator() {
  const view = useRef<WebView<object>>(null)
  const ready = useRef(false)
  const failed = useRef(false)
  const nextId = useRef(0)
  const jobs = useRef(new Map<number, Job>())
  const [generation, setGeneration] = useState(0)

  const failAll = useCallback((message: string) => {
    for (const job of jobs.current.values()) {
      clearTimeout(job.timer)
      job.reject(new Error(message))
    }
    jobs.current.clear()
  }, [])

  const reset = useCallback(() => {
    diagnostic(
      'evaluator',
      'context_reset',
      {
        pendingCount: jobs.current.size,
      },
      'warn',
    )
    ready.current = false
    failed.current = false
    advanceSourceContext()
    failAll('El intérprete del reproductor se renovó')
    setGeneration((value) => value + 1)
  }, [
    failAll,
  ])

  const dispatch = useCallback(() => {
    if (!ready.current || !view.current) return
    for (const [id, job] of jobs.current) {
      if (job.dispatched) continue
      job.dispatched = true
      view.current.injectJavaScript(
        `window.evaluatePlayerScript(${id}, ${JSON.stringify(job.script)}); true;`,
      )
    }
  }, [])

  useEffect(() => {
    const unregister = registerPlayerScriptEvaluator(
      (script) =>
        new Promise((resolve, reject) => {
          const id = ++nextId.current
          diagnostic('evaluator', 'job_queued', {
            jobId: id,
          })
          const timer = setTimeout(() => {
            jobs.current.delete(id)
            diagnostic(
              'evaluator',
              'job_timeout',
              {
                jobId: id,
              },
              'error',
            )
            reject(new Error('Tiempo de espera al resolver la fuente de audio'))
            reset()
          }, 15000)
          jobs.current.set(id, {
            script,
            resolve,
            reject,
            timer,
            dispatched: false,
          })
          if (failed.current) {
            failed.current = false
            setGeneration((value) => value + 1)
          } else dispatch()
        }),
      reset,
    )
    return () => {
      unregister()
      failAll('El intérprete del reproductor se cerró')
    }
  }, [
    dispatch,
    failAll,
    reset,
  ])

  function onMessage(event: WebViewMessageEvent) {
    let value: unknown
    try {
      value = JSON.parse(event.nativeEvent.data)
    } catch {
      return
    }
    const message = messageSchema.safeParse(value)
    if (!message.success) return
    const job = jobs.current.get(message.data.id)
    if (!job) return
    clearTimeout(job.timer)
    jobs.current.delete(message.data.id)
    if (!message.data.result) {
      diagnostic(
        'evaluator',
        'job_failed',
        {
          jobId: message.data.id,
        },
        'error',
      )
      job.reject(
        new Error(
          `Error del intérprete: ${(message.data.error ?? 'Respuesta inválida').replace(/https?:\/\/\S+/g, '[recurso]').slice(0, 150)}`,
        ),
      )
      return
    }
    diagnostic('evaluator', 'job_completed', {
      jobId: message.data.id,
    })
    job.resolve(message.data.result)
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
          html: documentHtml,
          baseUrl: origin,
        }}
        originWhitelist={[
          '*',
        ]}
        onShouldStartLoadWithRequest={(request) =>
          request.url === origin || request.url === 'about:blank'
        }
        javaScriptEnabled
        javaScriptCanOpenWindowsAutomatically={false}
        setSupportMultipleWindows={false}
        allowFileAccess={false}
        allowFileAccessFromFileURLs={false}
        allowUniversalAccessFromFileURLs={false}
        domStorageEnabled={false}
        incognito
        onLoadEnd={() => {
          if (failed.current) return
          ready.current = true
          dispatch()
        }}
        onLoadStart={() => {
          ready.current = false
        }}
        onError={() => {
          ready.current = false
          failed.current = true
          advanceSourceContext()
          failAll('No se pudo iniciar el intérprete JavaScript')
        }}
        onContentProcessDidTerminate={reset}
        onRenderProcessGone={reset}
        onMessage={onMessage}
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
