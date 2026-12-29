import { router, useNavigation } from 'expo-router'
import { useEffect, useRef } from 'react'

export function backFromCollection() {
  if (router.canGoBack()) router.back()
  else router.replace('/')
}

// Only leave after a transition on the same route. An empty first render can
// mean that data is still loading, or that a deep link is unavailable.
export function useBackWhenUnavailable(id: string | undefined, available: boolean) {
  const navigation = useNavigation()
  const previousId = useRef<string | undefined>(undefined)
  useEffect(() => {
    const removed = id !== undefined && previousId.current === id && !available
    previousId.current = available ? id : undefined
    if (removed && navigation.isFocused()) backFromCollection()
  }, [
    id,
    available,
    navigation,
  ])
}
