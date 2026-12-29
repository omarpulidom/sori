import { useEffect } from 'react'
import { useReleasePrefetch } from '@/api/Catalog/Catalog.ReleasePrefetch'
import { startLyricsPrefetch } from '@/api/Lyrics/Lyrics.Prefetch'
import { WebPoView } from '@/components/Providers/WebPoView'
import { startDownloads } from '@/lib/audio/downloads'
import { nativeAudioRegistry } from '@/lib/audio/nativeAudioRegistry'
import { startPlayback } from '@/lib/audio/playback'
import { useWebPo } from '@/lib/audio/useWebPo'
import { startupOnce } from '@/lib/diagnostics/startup'
import { usePlayerStore } from '@/store/player'

export function PlaybackProvider({
  appReady,
  onWebViewLoad,
}: {
  appReady: boolean
  onWebViewLoad: (status: 'ready' | 'failed', loadMs?: number) => void
}) {
  useReleasePrefetch(
    usePlayerStore((s) => (appReady && s.isPlaying ? s.queue[s.trackIndex] : undefined)),
    true,
  )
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
    if (!appReady) return
    startupOnce('player_begin')
    const stop = startPlayback(mintWebPo, resetWebPo)
    startupOnce('player_ready')
    return stop
  }, [
    appReady,
    mintWebPo,
    resetWebPo,
  ])
  useEffect(() => {
    if (!appReady) return
    startupOnce('downloads_begin')
    const stop = startDownloads(mintWebPo)
    startupOnce('downloads_ready')
    return stop
  }, [
    appReady,
    mintWebPo,
  ])
  useEffect(() => {
    if (!appReady) return
    startupOnce('lyrics_begin')
    const stop = startLyricsPrefetch()
    startupOnce('lyrics_ready')
    return stop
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
