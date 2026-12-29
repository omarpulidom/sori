import { useSyncExternalStore } from 'react'
import type { StoreApi } from 'zustand'

function idleSubscribe() {
  return () => {}
}

export function useVisibleSnapshot<T>(
  visible: boolean,
  subscribe: (listener: () => void) => () => void,
  getSnapshot: () => T,
) {
  return useSyncExternalStore(visible ? subscribe : idleSubscribe, getSnapshot)
}

// Reconnect to the latest state on focus without replaying hidden updates.
// Selectors must return stable references or primitives.
export function useVisibleStore<S, T>(
  visible: boolean,
  store: Pick<StoreApi<S>, 'getState' | 'subscribe'>,
  select: (state: S) => T,
) {
  return useVisibleSnapshot(visible, store.subscribe, () => select(store.getState()))
}
