import { useRef } from 'react'
import { StyleSheet, View } from 'react-native'
import WebView, { type WebViewMessageEvent } from 'react-native-webview'
import z from 'zod'
import browserBundle from '@/lib/diagnostics/webPoBrowser.bundle.json'

const origin = 'https://www.youtube.com'
const messageSchema = z.object({
  requestId: z.number().int(),
  stage: z.string().optional(),
  token: z.array(z.number().int().min(0).max(255)).min(1).max(4096).optional(),
  error: z.string().optional(),
})

export type WebPoJob = {
  id: number
  trackId: string
  onStage: (line: string) => void
  onToken: (token: Uint8Array) => void
  onError: (error: Error) => void
}

export function WebPoProbe({ job }: { job: WebPoJob }) {
  const view = useRef<WebView<object>>(null)
  const started = useRef(false)

  function onMessage(event: WebViewMessageEvent) {
    if (new URL(event.nativeEvent.url).origin !== origin) return
    let value: unknown
    try {
      value = JSON.parse(event.nativeEvent.data)
    } catch {
      return
    }
    const parsed = messageSchema.safeParse(value)
    if (!parsed.success || parsed.data.requestId !== job.id) return
    if (parsed.data.token) job.onToken(Uint8Array.from(parsed.data.token))
    else if (parsed.data.error) job.onError(new Error(parsed.data.error))
    else if (parsed.data.stage) job.onStage(parsed.data.stage)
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
        ref={view}
        source={{
          uri: `${origin}/?app=desktop`,
        }}
        originWhitelist={[
          '*',
        ]}
        onShouldStartLoadWithRequest={(request) => {
          if (request.isTopFrame === false) return true
          return request.url === 'about:blank' || new URL(request.url).origin === origin
        }}
        onLoadEnd={(event) => {
          if (started.current || new URL(event.nativeEvent.url).origin !== origin) return
          started.current = true
          view.current?.injectJavaScript(
            `${browserBundle.script}\nwindow.soriMintWebPo(${job.id}, ${JSON.stringify(job.trackId)}); true;`,
          )
        }}
        onError={() => job.onError(new Error('No se pudo cargar el contexto WebPO'))}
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
