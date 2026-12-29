import { expect, mock, test } from 'bun:test'

const alerts = []
const actions = []
let fail = false
let history = true
mock.module('react-native', () => ({
  Alert: {
    alert: (...args) => alerts.push(args),
  },
}))
mock.module('expo-router', () => ({
  router: {
    canGoBack: () => history,
    back: () => actions.push('back'),
    replace: (route) => actions.push(route),
  },
  useNavigation: () => ({}),
}))
mock.module('../src/lib/i18n', () => ({
  useTranslation: () => (key) => key,
}))
const removeDownload = mock()
mock.module('../src/store/trackDownloads', () => ({
  useTrackDownloads: {
    getState: () => ({
      remove: removeDownload,
    }),
  },
}))
mock.module('../src/store/playlists', () => ({
  usePlaylistStore: (selector) =>
    selector({
      playlists: [
        {
          id: 'local',
        },
      ],
      removeFromLibrary: (id) => {
        if (fail) throw new Error('disk')
        actions.push(id)
      },
    }),
}))
mock.module('../src/components/Elements/OptionsMenu/OptionsMenu', () => ({
  MenuAction: 'Action',
  MenuDivider: 'Divider',
}))
mock.module('../src/components/Elements/OptionsMenu/CollectionMenuActions', () => ({
  CollectionDownloadAction: 'Download',
  CollectionQueueActions: 'Queue',
  RemoveDownloadAction: 'Remove',
}))
mock.module('../src/components/Elements/OptionsMenu/SortOptions', () => ({
  SortOptions: 'Sort',
}))

test('P08 cancellation and failure stay in detail, confirmation returns once or uses the safe route', async () => {
  const { PlaylistOptions } = await import('../src/components/Elements/OptionsMenu/PlaylistOptions')
  const { backFromCollection } = await import('../src/lib/collectionNavigation')
  function confirm(remote = false) {
    const options = PlaylistOptions({
      playlist: {
        id: 'local',
        title: 'Lista',
      },
      tracks: [],
      onClose: () => actions.push('close'),
      onRemoved: remote ? undefined : backFromCollection,
    })
    const remove = options.props.children
      .at(-1)
      .props.children.find((child) => child.props.destructive)
    remove.props.onPress()
    return alerts.at(-1)[2]
  }
  const buttons = confirm()
  buttons.find((b) => b.style === 'cancel').onPress?.()
  expect(actions).toEqual([])
  fail = true
  confirm()
    .find((b) => b.style === 'destructive')
    .onPress()
  expect(actions).toEqual([])
  expect(alerts.at(-1)[0]).toBe('No se pudo guardar la playlist.')
  expect(removeDownload).not.toHaveBeenCalled()
  fail = false
  confirm()
    .find((b) => b.style === 'destructive')
    .onPress()
  expect(actions.splice(0)).toEqual([
    'local',
    'close',
    'back',
  ])
  expect(removeDownload).toHaveBeenCalledTimes(1)
  expect(removeDownload).toHaveBeenCalledWith('playlist', 'local')
  history = false
  confirm()
    .find((b) => b.style === 'destructive')
    .onPress()
  expect(actions.splice(0)).toEqual([
    'local',
    'close',
    '/',
  ])
  confirm(true)
    .find((b) => b.style === 'destructive')
    .onPress()
  expect(actions.splice(0)).toEqual([
    'local',
    'close',
  ])
})
