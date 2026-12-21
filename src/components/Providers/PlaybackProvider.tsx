import { useEffect } from 'react'
import { WebPoView } from '@/components/Providers/WebPoView'
import { startPlayback } from '@/lib/audio/playback'
import { useWebPo } from '@/lib/audio/useWebPo'

export function PlaybackProvider() {
  const { webPoJob, mintWebPo, webPoVersion, resetWebPo } = useWebPo()
  useEffect(
    () => startPlayback(mintWebPo, resetWebPo),
    [
      mintWebPo,
      resetWebPo,
    ],
  )
  return <WebPoView key={webPoVersion} job={webPoJob} />
}
