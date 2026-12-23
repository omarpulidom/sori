import { useEffect, useState } from 'react'
import { WebPoView } from '@/components/Providers/WebPoView'
import { startDownloads } from '@/lib/audio/downloads'
import { startPlayback } from '@/lib/audio/playback'
import { useWebPo } from '@/lib/audio/useWebPo'

export function PlaybackProvider() {
  const { webPoJob, mintWebPo, webPoVersion, resetWebPo, contextLost } = useWebPo()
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
  // Avoid opening the provider's WebView on an offline-only launch.
  const [requested, setRequested] = useState(false)
  useEffect(() => {
    if (webPoJob) setRequested(true)
  }, [
    webPoJob,
  ])
  return requested || webPoJob ? (
    <WebPoView key={webPoVersion} job={webPoJob} onContextLost={contextLost} />
  ) : null
}
