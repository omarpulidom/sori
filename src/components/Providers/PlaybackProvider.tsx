import { useEffect } from 'react'
import { startLyricsPrefetch } from '@/api/Lyrics/Lyrics.Prefetch'
import { WebPoView } from '@/components/Providers/WebPoView'
import { startDownloads } from '@/lib/audio/downloads'
import { nativeAudioRegistry } from '@/lib/audio/nativeAudioRegistry'
import { startPlayback } from '@/lib/audio/playback'
import { useWebPo } from '@/lib/audio/useWebPo'

export function PlaybackProvider({
  appReady,
  onWebViewLoad,
}: {
  appReady: boolean
  onWebViewLoad: (status: 'ready' | 'failed', loadMs?: number) => void
}) {
  const { webPoJob, mintWebPo, webPoVersion, resetWebPo, contextLost } = useWebPo()
  useEffect(() => {
    if (!__DEV__ || !nativeAudioRegistry?.supportsResumeFileSavedEvent?.()) return
    const subscription = nativeAudioRegistry.addListener?.('onResumeFileSaved', ({ bytes }) => {
      console.log(
        `[Sori][AudioCache] resume_file_saved: M4A completo guardado en caché persistente (${bytes} bytes)`,
      )
    })
    return () => subscription?.remove()
  }, [])
  useEffect(() => {
    if (appReady) return startPlayback(mintWebPo, resetWebPo)
  }, [
    appReady,
    mintWebPo,
    resetWebPo,
  ])
  useEffect(() => {
    if (appReady) return startDownloads(mintWebPo)
  }, [
    appReady,
    mintWebPo,
  ])
  useEffect(() => {
    if (appReady) return startLyricsPrefetch()
  }, [
    appReady,
  ])
  return (
    <WebPoView
      key={webPoVersion}
      job={webPoJob}
      onContextLost={contextLost}
      onPageLoad={onWebViewLoad}
    />
  )
}
