import { expect, test } from 'bun:test'
import { recentHomePlaylists } from '../src/lib/homeSections'

test('home includes a newly added playlist ahead of older plays and excludes removed lists', () => {
  const lists = [
    {
      id: 'old',
      addedAt: 1,
      lastPlayedAt: 10,
    },
    {
      id: 'played',
      addedAt: 2,
      lastPlayedAt: 30,
    },
    {
      id: 'other',
      addedAt: 3,
      lastPlayedAt: 20,
    },
    {
      id: 'added',
      addedAt: 40,
      lastPlayedAt: 0,
    },
    {
      id: 'removed',
      addedAt: 50,
      lastPlayedAt: 60,
      removedFromLibrary: true,
    },
  ]
  const recent = () => recentHomePlaylists(lists).map((list) => list.id)
  expect(recent()).toEqual([
    'added',
    'played',
    'other',
  ])
  lists[0].lastPlayedAt = 70
  expect(recent()).toEqual([
    'old',
    'added',
    'played',
  ])
})
