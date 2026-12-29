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

test('P04 only three cards survive, with stable ties and no reads of playlist contents', () => {
  const lists = Array.from(
    {
      length: 1000,
    },
    (_, i) => ({
      id: String(i),
      title: `List ${i}`,
      addedAt: i % 12,
      lastPlayedAt: i % 17,
      removedFromLibrary: i % 7 === 0,
      get trackIds() {
        throw Error('ranking should only inspect playlist headers')
      },
    }),
  )
  const expected = lists
    .filter((p) => !p.removedFromLibrary)
    .sort(
      (a, b) =>
        Math.max(b.addedAt, b.lastPlayedAt) - Math.max(a.addedAt, a.lastPlayedAt) ||
        b.addedAt - a.addedAt,
    )
  const cards = recentHomePlaylists(lists)
  expect(cards).toHaveLength(3)
  for (const [i, card] of cards.entries()) expect(card).toBe(expected[i])
  lists[1].lastPlayedAt = 100
  expect(recentHomePlaylists(lists)[0]).toBe(lists[1])
})
