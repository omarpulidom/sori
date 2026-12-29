import { expect, mock, test } from 'bun:test'

const tabs = {
  name: '(tabs)',
  state: {
    index: 1,
    routes: [
      {
        name: 'index',
      },
      {
        name: 'library',
      },
    ],
  },
}
const collection = (params) => ({
  name: 'collection',
  params,
})
const routes = [
  tabs,
]
mock.module('expo-router', () => ({
  router: {
    push: ({ params }) => routes.push(collection(params)),
    replace: ({ params }) => routes.splice(-1, 1, collection(params)),
    canGoBack: () => routes.length > 1,
    back: () => routes.pop(),
  },
  useNavigation: () => ({}),
}))
const { openPlayerCollection, backFromCollection } = await import('../src/lib/collectionNavigation')
function visit(kind, id, wrapped = true) {
  const stack = {
    routes,
    index: routes.length - 1,
  }
  openPlayerCollection(
    wrapped
      ? {
          routes: [
            {
              name: '__root',
              state: stack,
            },
          ],
          index: 0,
        }
      : stack,
    {
      kind,
      id,
    },
  )
}
test('artist links and menu destinations share one return point above the original tab', () => {
  routes.splice(1)
  visit('artist', 'a')
  const first = routes.at(-1)
  visit('artist', 'a')
  expect(routes.at(-1)).toBe(first)
  visit('artist', 'b')
  visit('song', 'c')
  visit('album', 'd')
  expect(routes).toHaveLength(2)
  expect(routes.at(-1).params.id).toBe('d')
  backFromCollection()
  expect(routes).toHaveLength(1)
  expect(routes[0]).toBe(tabs)
})

test('a normal playlist or album remains the return point after player visits', () => {
  const playlist = collection({
    kind: 'playlist',
    id: 'list',
  })
  routes.splice(1, Infinity, playlist)
  visit('artist', 'a', false)
  visit('artist', 'b', false)
  const artist = routes.at(-1)
  const album = collection({
    kind: 'album',
    id: 'album',
  })
  routes.push(album)
  visit('artist', 'c')
  visit('artist', 'd')
  visit('album', 'album')
  expect(routes).toEqual([
    tabs,
    playlist,
    artist,
    album,
  ])
  expect(routes.at(-1)).toBe(album)
})

test('artist song lists remain distinct from artist profiles', () => {
  const songs = collection({
    kind: 'artist',
    id: 'a',
    view: 'songs',
  })
  routes.splice(1, Infinity, songs)
  visit('artist', 'a')
  expect(routes).toHaveLength(3)
  expect(routes[1]).toBe(songs)
  expect(routes[2].params.view).toBeUndefined()
})
