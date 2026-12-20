import { useEffect } from 'react'
import { WebPoProbe } from '@/components/Elements/YouTubePlayer/WebPoProbe'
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
  return webPoJob ? <WebPoProbe key={webPoJob.id} job={webPoJob} /> : null
}
