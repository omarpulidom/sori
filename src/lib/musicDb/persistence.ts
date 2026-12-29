import type { StateCreator, StoreApi } from 'zustand'

type Persistence<State, Data extends Partial<State>> = {
  read: () => Data
  select: (state: State) => Data
  write: (next: Data, previous: Data) => void
}

// Preserve Zustand's synchronous action contracts. Commit SQLite before
// publishing the new state, so a failed write cannot leave the UI ahead of
// the database. A synchronous transaction also serializes adjacent actions.
export function withMusicPersistence<State, Data extends Partial<State>>(
  initializer: (
    ...args: [
      ...Parameters<StateCreator<State>>,
      reload: () => void,
    ]
  ) => State,
  persistence: Persistence<State, Data>,
): StateCreator<State> {
  return (set, get, api) => {
    const commit = ((
      partial: State | Partial<State> | ((state: State) => State | Partial<State>),
      replace?: boolean,
    ) => {
      const previous = get()
      const update =
        typeof partial === 'function'
          ? (partial as (state: State) => State | Partial<State>)(previous)
          : partial
      if (Object.is(previous, update)) return
      const next = replace
        ? (update as State)
        : {
            ...previous,
            ...update,
          }
      persistence.write(persistence.select(next), persistence.select(previous))
      set(next, true)
    }) as StoreApi<State>['setState']

    api.setState = commit
    const initial = initializer(commit, get, api, () => set(persistence.read()))
    return {
      ...initial,
      ...persistence.read(),
    }
  }
}
