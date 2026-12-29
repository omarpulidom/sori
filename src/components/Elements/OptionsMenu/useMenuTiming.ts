import { useEffect, useMemo } from 'react'
import { beginWork } from '@/lib/diagnostics/performance'

// One timer per menu owner. A recycled row may disappear before the modal appears.
export function useMenuTiming(visible: boolean) {
  const timing = useMemo(() => {
    let pending: ReturnType<typeof beginWork> | undefined
    function cancel() {
      pending?.finish('cancelled')
      pending = undefined
    }
    return {
      start() {
        cancel()
        pending = beginWork('menu_open', 'layout')
      },
      shown() {
        pending?.finish()
        pending = undefined
      },
      cancel,
    }
  }, [])
  useEffect(() => {
    if (!visible) timing.cancel()
  }, [
    visible,
    timing,
  ])
  useEffect(
    () => timing.cancel,
    [
      timing,
    ],
  )
  return timing
}
