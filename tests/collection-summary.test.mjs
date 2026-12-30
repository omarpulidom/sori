import { expect, mock, test } from 'bun:test'
import { collectionSummary, translators } from '../src/lib/translations/messages'

mock.module('react-native', () => ({
  ActivityIndicator: 'Spinner',
  Text: 'Text',
}))
mock.module('../src/lib/i18n', () => ({
  collectionSummary,
  useTranslation: () => translators.es,
}))

const { CollectionSummary } = await import(
  '../src/components/Elements/TrackWheel/CollectionSummary'
)
const { CatalogLoading } = await import('../src/components/Elements/Catalog/CatalogLoading')

test('partial tracks leave the summary empty without computing a subtotal', () => {
  const tracks = [
    {
      get durationMs() {
        throw new Error('partial duration')
      },
    },
  ]
  expect(
    CollectionSummary({
      tracks,
      complete: false,
    }),
  ).toBeNull()
})

test('initial collection loading and fetching more songs have distinct announcements', () => {
  for (const [moreSongs, message] of [
    [
      false,
      'Cargando colección…',
    ],
    [
      true,
      'Cargando más canciones…',
    ],
  ]) {
    const loading = CatalogLoading({
      moreSongs,
    })
    expect(loading.type).toBe('Spinner')
    expect(loading.props.accessibilityRole).toBe('progressbar')
    expect(loading.props.accessibilityLabel).toBe(message)
  }
})

test('completed pages and local collections show the full count and duration', () => {
  const tracks = [
    {
      durationMs: 120000,
    },
    {
      durationMs: 180000,
    },
  ]
  for (const complete of [
    true,
    undefined,
  ]) {
    const summary = CollectionSummary({
      tracks,
      complete,
    })
    expect(summary.props.children).toBe('2 canciones, 5 minutos')
  }
})
