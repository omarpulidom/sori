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

test('partial tracks show progress or leave room for retry without computing a subtotal', () => {
  const tracks = [
    {
      get durationMs() {
        throw new Error('partial duration')
      },
    },
  ]
  const loading = CollectionSummary({
    tracks,
    status: 'loading',
  })
  expect(loading.type).toBe('Spinner')
  expect(loading.props.accessibilityRole).toBe('progressbar')
  expect(
    CollectionSummary({
      tracks,
      status: 'error',
    }),
  ).toBeNull()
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
  for (const status of [
    'ready',
    undefined,
  ]) {
    const summary = CollectionSummary({
      tracks,
      status,
    })
    expect(summary.props.children).toBe('2 canciones, 5 minutos')
  }
})
