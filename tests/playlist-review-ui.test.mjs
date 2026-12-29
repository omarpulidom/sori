import { expect, mock, test } from 'bun:test'

// Exercise the sheet's press handlers without mounting native views.
const slots = []
let cursor = 0
const react = await import('react')
mock.module('react', () => ({
  ...react,
  useState(initial) {
    const i = cursor++
    if (!(i in slots)) slots[i] = typeof initial === 'function' ? initial() : initial
    return [
      slots[i],
      (value) => {
        slots[i] = typeof value === 'function' ? value(slots[i]) : value
      },
    ]
  },
  useMemo: (read) => read(),
  useDeferredValue: (value) => value,
  useEffect: () => {},
  useRef: () => ({
    current: null,
  }),
}))
mock.module('react-native', () => ({
  View: 'View',
  Text: 'Text',
  Pressable: 'Pressable',
  ActivityIndicator: 'Spinner',
  BackHandler: {},
}))
mock.module('@expo/vector-icons', () => ({
  Ionicons: 'Icon',
}))
mock.module('@gorhom/bottom-sheet', () => ({
  BottomSheetModal: 'Sheet',
  BottomSheetTextInput: 'Input',
  BottomSheetBackdrop: 'Backdrop',
  useBottomSheetScrollableCreator: () => null,
}))
mock.module('@legendapp/list/react-native', () => ({
  LegendList: 'List',
}))
mock.module('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({
    top: 0,
    bottom: 0,
  }),
}))
mock.module('../src/api/Catalog/Catalog.Hooks', () => ({
  CatalogHooks: {
    useSearchWithVideos: () => ({
      incoming: [],
      results: {},
    }),
  },
}))
mock.module('../src/components/colors', () => ({
  Colors: {},
}))
mock.module('../src/components/Elements/Artwork/Artwork', () => ({
  Artwork: 'Artwork',
}))
mock.module('../src/components/Elements/Catalog/CatalogStatus', () => ({
  CatalogStatus: 'Status',
}))
mock.module('../src/components/Elements/Catalog/VideoSearchToggle', () => ({
  VideoSearchToggle: 'Toggle',
}))
mock.module('../src/components/Elements/PlaylistImport/ImportControls', () => ({
  ActionButton: 'Action',
}))
mock.module('../src/components/fonts/font-names', () => ({
  AppFontNames: {},
}))
mock.module('../src/components/glossyStyles', () => ({
  GlossyStyles: {},
  useAppAccent: () => ({}),
}))
mock.module('../src/lib/i18n', () => ({
  useTranslation: () => (key) => key,
}))
mock.module('../src/lib/musicData', () => ({
  catalogTrack: (item) => item,
}))
const { PlaylistMatchReview } = await import(
  '../src/components/Elements/PlaylistImport/PlaylistMatchReview'
)

function mount() {
  slots.length = 0
  const candidates = [
    {
      id: 'a',
      title: 'First',
    },
    {
      id: 'b',
      title: 'Second',
    },
  ]
  const track = {
    title: 'Original',
    state: 'missing',
    candidates,
  }
  const selected = []
  let closed = false
  function render() {
    cursor = 0
    const sheet = PlaylistMatchReview({
      track,
      onSelect: (item) => selected.push(item),
      onClose: () => {
        closed = true
      },
    })
    const [, list, footer] = sheet.props.children
    const row = (index) =>
      list.props.renderItem({
        item: list.props.data[index],
      }).props
    return {
      row,
      confirm: footer.props.children[0].props,
      dismiss: sheet.props.onDismiss,
    }
  }
  return {
    render,
    selected,
    candidates,
    isClosed: () => closed,
  }
}

test('only confirmation applies the latest candidate', () => {
  const { render, selected, candidates } = mount()
  expect(render().confirm.disabled).toBe(true)
  render().row(0).onPress()
  expect(render().row(0).accessibilityState.checked).toBe(true)
  render().row(1).onPress()
  expect(render().row(0).accessibilityState.checked).toBe(false)
  expect(render().row(1).accessibilityState.checked).toBe(true)
  expect(selected).toEqual([])
  expect(render().confirm.disabled).toBe(false)
  render().confirm.onPress()
  expect(selected).toEqual([
    candidates[1],
  ])
})
test('closing discards the provisional match', () => {
  const { render, selected, isClosed } = mount()
  render().row(0).onPress()
  render().dismiss()
  expect(isClosed()).toBe(true)
  expect(selected).toEqual([])
})
