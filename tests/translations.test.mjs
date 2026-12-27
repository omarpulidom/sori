import { expect, test } from 'bun:test'
import { english } from '../src/lib/translations/en'
import {
  catalogCredit,
  catalogMetadata,
  collectionSummary,
  knownMessage,
  translators,
} from '../src/lib/translations/messages'

test('both languages preserve all interpolation placeholders', () => {
  const tokens = (text) => (text.match(/\{\w+\}/g) ?? []).sort()
  for (const message of Object.keys(english)) {
    expect(tokens(translators.en(message))).toEqual(tokens(message))
    expect(tokens(translators.es(message))).toEqual(tokens(message))
  }
})

test('home section titles and playlist labels follow the selected language', () => {
  expect(translators.es('Agregados recientemente')).toBe('Agregados recientemente')
  expect(translators.en('Agregados recientemente')).toBe('Recently added')
  expect(translators.es('Playlists')).toBe('Listas de reproducción')
  expect(translators.en('Playlists')).toBe('Playlists')
  for (const message of Object.keys(english).filter((key) => /\bplaylists?\b/i.test(key))) {
    expect(translators.es(message)).not.toMatch(/\bplaylists?\b/i)
  }
})

test('collection summaries localize the song count and every unit of duration', () => {
  const minute = 60_000
  expect(collectionSummary(translators.en, 1, minute)).toBe('1 song, 1 minute')
  expect(collectionSummary(translators.es, 1, minute)).toBe('1 canción, 1 minuto')
  expect(collectionSummary(translators.en, 12, 65 * minute)).toBe('12 songs, 1 hour and 5 minutes')
  expect(collectionSummary(translators.es, 12, 65 * minute)).toBe(
    '12 canciones, 1 hora y 5 minutos',
  )
  expect(collectionSummary(translators.en, 32, 121 * minute)).toBe('32 songs, 2 hours and 1 minute')
  expect(collectionSummary(translators.es, 32, 121 * minute)).toBe(
    '32 canciones, 2 horas y 1 minuto',
  )
  expect(collectionSummary(translators.en, 0, 0)).toBe('0 songs, 0 minutes')
})

test('the playback position announcement follows the selected language', () => {
  const values = {
    position: '0:20',
    duration: '3:10',
  }
  expect(translators.en('{position} de {duration}', values)).toBe('0:20 of 3:10')
  expect(translators.es('{position} de {duration}', values)).toBe('0:20 de 3:10')
})

test('catalog metadata localizes counts while keeping original names', () => {
  expect(catalogMetadata(translators.en, 'Artista invitado · 150 M usuarios mensuales')).toBe(
    'Artista invitado · 150 M monthly listeners',
  )
  expect(catalogMetadata(translators.es, 'Artist Name • 200 K subscribers')).toBe(
    'Artist Name • 200 K suscriptores',
  )
  expect(
    catalogCredit(translators.en, {
      artist: 'Canción',
      catalogItem: {},
    }),
  ).toBe('Song')
  expect(
    catalogCredit(translators.en, {
      artist: 'Canción',
      catalogItem: {
        subtitle: 'Canción',
      },
    }),
  ).toBe('Canción')
})

test('known errors localize and unknown provider messages use the localized fallback', () => {
  const fallback = 'No se pudo leer el archivo.'
  expect(translators.en(knownMessage(new Error('El archivo está vacío.'), fallback))).toBe(
    'The file is empty.',
  )
  expect(
    translators.es(knownMessage(new Error('Unexpected response from provider'), fallback)),
  ).toBe('No se pudo leer el archivo.')
})
