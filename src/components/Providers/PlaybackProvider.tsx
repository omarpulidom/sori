import { useEffect } from 'react'
import { WebPoView } from '@/components/Providers/WebPoView'
import { startPlayback } from '@/lib/audio/playback'
import { useWebPo } from '@/lib/audio/useWebPo'

export function PlaybackProvider() {
  const { webPoJob, mintWebPo } = useWebPo()
  useEffect(
    () => startPlayback(mintWebPo),
    [
      mintWebPo,
    ],
  )
  return webPoJob ? <WebPoView key={webPoJob.id} job={webPoJob} /> : null
}
