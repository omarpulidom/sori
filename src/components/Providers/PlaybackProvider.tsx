import { useEffect } from 'react'
import { startLyricsPrefetch } from '@/api/Lyrics/Lyrics.Prefetch'
import { WebPoView } from '@/components/Providers/WebPoView'
import { startDownloads } from '@/lib/audio/downloads'
import { nativeAudioRegistry } from '@/lib/audio/nativeAudioRegistry'
import { startPlayback } from '@/lib/audio/playback'
import { useWebPo } from '@/lib/audio/useWebPo'

export function PlaybackProvider() {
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
  useEffect(
    () => startPlayback(mintWebPo, resetWebPo),
    [
      mintWebPo,
      resetWebPo,
    ],
  )
  useEffect(
    () => startDownloads(mintWebPo),
    [
      mintWebPo,
    ],
  )
  useEffect(startLyricsPrefetch, [])
  return <WebPoView key={webPoVersion} job={webPoJob} onContextLost={contextLost} />
}
