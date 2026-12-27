import { useEffect } from 'react'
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
  return <WebPoView key={webPoVersion} job={webPoJob} onContextLost={contextLost} />
}
