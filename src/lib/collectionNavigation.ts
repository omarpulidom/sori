import { router, useNavigation, type useRootNavigationState } from 'expo-router'
import { useEffect, useRef } from 'react'
import type { TrackDestination } from '@/components/Elements/OptionsMenu/TrackOptionsMenu'

// Only consecutive player visits share a stack entry. Normal browsing, even
// from a player destination, starts a new return point.
export function openPlayerCollection(
  root: ReturnType<typeof useRootNavigationState>,
  destination: TrackDestination,
) {
  const stack = root.routes.find((route) => route.name === '__root')?.state ?? root
  const index = stack.index ?? stack.routes.length - 1
  function collectionAt(position: number) {
    const route = stack.routes[position]
    if (route?.name === 'collection') return route.params as Record<string, unknown> | undefined
  }
  const view = 'view' in destination ? destination.view : undefined
  function matches(params: ReturnType<typeof collectionAt>) {
    return params?.kind === destination.kind && params.id === destination.id && params.view === view
  }

  const current = collectionAt(index)
  if (matches(current)) return
  const href = {
    pathname: '/collection' as const,
    params: {
      ...destination,
      playerVisit: '1',
    },
  }
  if (current?.playerVisit !== '1') router.push(href)
  else if (matches(collectionAt(index - 1))) router.back()
  else router.replace(href)
}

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
