export type SortCriterion =
  | 'title'
  | 'name'
  | 'addedAt'
  | 'artist'
  | 'year'
  | 'lastPlayedAt'
  | 'updatedAt'
export type SortDirection = 'asc' | 'desc'
export type SortPreference = {
  criterion: SortCriterion
  direction: SortDirection
}
export type SortSection = 'playlists' | 'artists' | 'albums' | 'songs'

export const SORT_CRITERIA: Record<SortSection, readonly SortCriterion[]> = {
  playlists: [
    'title',
    'addedAt',
    'lastPlayedAt',
    'updatedAt',
  ],
  artists: [
    'name',
  ],
  albums: [
    'title',
    'addedAt',
    'artist',
    'year',
  ],
  songs: [
    'title',
    'addedAt',
    'artist',
  ],
}

export const DEFAULT_SORT: SortPreference = {
  criterion: 'title',
  direction: 'asc',
}

export function isAlphabeticalSort(criterion: SortCriterion): boolean {
  return criterion === 'title' || criterion === 'name' || criterion === 'artist'
}

export function nextSort(
  current: SortPreference | undefined,
  criterion: SortCriterion,
): SortPreference {
  const defaultDirection = isAlphabeticalSort(criterion) ? 'asc' : 'desc'
  return {
    criterion,
    direction:
      current?.criterion === criterion
        ? current.direction === 'asc'
          ? 'desc'
          : 'asc'
        : defaultDirection,
  }
}

const collator = new Intl.Collator('es', {
  sensitivity: 'base',
  numeric: true,
})

type SortValue = string | number | undefined

export function sortMusic<T>(
  items: T[],
  preference: SortPreference | undefined,
  valueFor: (item: T, index: number, criterion: SortCriterion) => SortValue,
  tieBreak?: (a: T, b: T) => number,
): T[] {
  if (!preference) return items
  const direction = preference.direction === 'asc' ? 1 : -1
  return items
    .map((item, index) => ({
      item,
      value: valueFor(item, index, preference.criterion),
    }))
    .sort((a, b) => {
      if (a.value === undefined) return b.value === undefined ? 0 : 1
      if (b.value === undefined) return -1
      const comparison =
        typeof a.value === 'number' && typeof b.value === 'number'
          ? a.value - b.value
          : collator.compare(String(a.value), String(b.value))
      return comparison === 0 && tieBreak ? tieBreak(a.item, b.item) : direction * comparison
    })
    .map(({ item }) => item)
}

export function sortSongs<
  T extends {
    title: string
    artist: string
    addedAt?: number
    batchPosition?: number
  },
>(tracks: T[], preference: SortPreference | undefined, useListOrderForMissingDates = true): T[] {
  return sortMusic(
    tracks,
    preference,
    (track, index, criterion) => {
      if (criterion === 'title') return track.title
      if (criterion === 'artist') return track.artist
      if (criterion === 'addedAt')
        return track.addedAt ?? (useListOrderForMissingDates ? tracks.length - index : undefined)
      return undefined
    },
    preference?.criterion === 'addedAt' && !useListOrderForMissingDates
      ? (a, b) => (a.batchPosition ?? 0) - (b.batchPosition ?? 0)
      : undefined,
  )
}
