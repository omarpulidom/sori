import { expect, test } from 'bun:test'
import {
  wheelDistance,
  wheelGeometry,
  wheelIndex,
  wheelWindowCenter,
  wheelWindowIndices,
} from '../src/components/Elements/TrackWheel/wheelGeometry'

const metrics = {
  width: 390,
  height: 780,
  rowHeight: 90,
  centerY: 390,
}

test('the initial and scrolling windows include every visible row, including at the ends', () => {
  for (const count of [
    0,
    1,
    8,
    31,
    5000,
  ]) {
    const end = Math.max(0, count - 1)
    for (let step = 0; step <= 160; step++) {
      for (const position of [
        Math.min(step / 8, end),
        Math.max(0, end - step / 8),
        end / 2,
      ]) {
        const focus = wheelIndex(position, count)
        const first = wheelWindowIndices(focus, count, false)
        const window = wheelWindowIndices(wheelWindowCenter(position, count), count, true)
        expect(first.length).toBeLessThanOrEqual(9)
        expect(window.length).toBeLessThanOrEqual(31)
        for (let i = Math.max(0, focus - 5); i <= Math.min(end, focus + 5) && i < count; i++) {
          if (wheelGeometry(wheelDistance(i, position), metrics).opacity > 0) {
            expect(first).toContain(i)
            expect(window).toContain(i)
          }
        }
      }
    }
  }
})

test('successive windows retain overlapping rows and handle long jumps', () => {
  const rows = (index) => wheelWindowIndices(wheelWindowCenter(index, 5000), 5000, true)
  const current = rows(120)
  expect(rows(126).filter((index) => current.includes(index))).toHaveLength(25)
  expect(rows(4999).at(-1)).toBe(4999)
  expect(rows(0)[0]).toBe(0)
})

test('P08 pending transfers share a batch and create rows only on demand in the nested window', async () => {
  const { mock } = await import('bun:test')
  const { pendingTransferRows } = await import('../src/lib/transferRows')
  const records = Array.from(
    {
      length: 1001,
    },
    (_, i) => ({
      trackId: String(i),
      status: i === 0 ? 'ready' : i % 2 ? 'queued' : 'downloading',
    }),
  )
  const readCatalogByIds = mock(
    (_kind, ids) =>
      new Map(
        ids.map((id) => [
          id,
          {
            id,
            title: id,
          },
        ]),
      ),
  )
  const rows = pendingTransferRows(
    {
      readCatalogByIds,
    },
    records,
  )
  expect(rows).toHaveLength(1000)
  expect(readCatalogByIds).toHaveBeenCalledTimes(1)
  expect(readCatalogByIds.mock.calls[0][1]).not.toContain('0')
  const catalogTrack = mock((item) => item)
  mock.module('react-native', () => ({
    View: 'View',
    Text: 'Text',
    Pressable: 'Pressable',
    ActivityIndicator: 'ActivityIndicator',
    useWindowDimensions: () => ({
      width: 390,
      fontScale: 2,
    }),
  }))
  mock.module('@legendapp/list/react-native', () => ({
    LegendList: 'LegendList',
  }))
  mock.module('@expo/vector-icons', () => ({
    Ionicons: 'Icon',
  }))
  mock.module('../src/lib/i18n', () => ({
    useTranslation: () => (text) => text,
    knownMessage: () => '',
  }))
  mock.module('../src/lib/musicData', () => ({
    catalogTrack,
  }))
  mock.module('../src/store/trackDownloads', () => ({
    useTrackDownloads: (selector) =>
      selector({
        progress: {},
      }),
    findDownload: () => undefined,
  }))
  mock.module('../src/store/player', () => ({
    usePlayerStore: () => null,
  }))
  mock.module('../src/store/trackLibrary', () => ({
    useTrackLibrary: () => null,
    useTrackLibraryStatus: () => ({}),
  }))
  mock.module('../src/components/colors', () => ({
    Colors: {},
  }))
  for (const [path, exports] of Object.entries({
    'OptionsMenu/TrackOptionsMenu': [
      'TrackOptionsMenu',
    ],
    'OptionsMenu/useMenuTiming': [
      'useMenuTiming',
    ],
    'TabDock/DockContext': [
      'TabLegendList',
    ],
    'TabDock/LibraryEmptyState': [
      'LibraryEmptyState',
    ],
    TrackRowDetails: [
      'TRACK_ACTIONS_CLASS',
      'TRACK_DETAILS_CLASS',
      'TRACK_ROW_CLASS',
      'TrackFavoriteButton',
      'TrackRowDetails',
    ],
    'TrackWheel/CollectionSummary': [
      'CollectionSummary',
    ],
  }))
    mock.module(`../src/components/Elements/${path}`, () =>
      Object.fromEntries(
        exports.map((name) => [
          name,
          name,
        ]),
      ),
    )
  const { DownloadProgress, PendingDownloadList } = await import(
    '../src/components/Elements/Downloads/DownloadControls'
  )
  const spinner = DownloadProgress({})
  expect(spinner.props.children.type).toBe('ActivityIndicator')
  const circle = DownloadProgress({
    progress: 0,
  })
  expect(circle.props.children.props.children.at(-1).props.children.props.name).toBe('stop')
  const list = PendingDownloadList({
    records: rows,
  })
  expect(list.type).toBe('LegendList')
  expect(list.props.nestedScrollEnabled).toBe(true)
  expect(list.props.style.height).toBe(150)
  expect(list.props.getFixedItemSize).toBeUndefined()
  expect(catalogTrack).not.toHaveBeenCalled()
  const window = Math.ceil(
    (list.props.style.height + 2 * list.props.drawDistance) / list.props.estimatedItemSize,
  )
  expect(window).toBeLessThanOrEqual(6)
  for (const start of [
    0,
    500,
    1000 - window,
  ]) {
    for (const item of list.props.data.slice(start, start + window)) {
      const row = list.props.renderItem({
        item,
      })
      row.type(row.props)
      expect(catalogTrack.mock.calls.at(-1)[0].id).toBe(list.props.keyExtractor(item))
    }
  }
  expect(catalogTrack).toHaveBeenCalledTimes(3 * window)
  expect(readCatalogByIds).toHaveBeenCalledTimes(1)
})
