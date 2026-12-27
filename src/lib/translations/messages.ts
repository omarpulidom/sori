import { english } from './en'
import { spanish } from './es'

export type Language = 'es' | 'en'
export type Message = keyof typeof english
type TranslationValues = Record<string, string | number>
export type Translator = (message: Message, values?: TranslationValues) => string

function translate(language: Language, message: Message, values?: TranslationValues) {
  const text = language === 'en' ? english[message] : (spanish[message] ?? message)
  return values ? text.replace(/\{(\w+)\}/g, (token, key) => String(values[key] ?? token)) : text
}

export const translators: Record<Language, Translator> = {
  es: (message, values) => translate('es', message, values),
  en: (message, values) => translate('en', message, values),
}

export function collectionSummary(t: Translator, trackCount: number, durationMs: number) {
  const totalMinutes = Math.floor(durationMs / 60_000)
  const hours = Math.floor(totalMinutes / 60)
  const minutes = totalMinutes % 60
  const minutesLabel = t(minutes === 1 ? '{count} minuto' : '{count} minutos', {
    count: minutes,
  })
  const duration =
    hours > 0
      ? t('{hours} y {minutes}', {
          hours: t(hours === 1 ? '{count} hora' : '{count} horas', {
            count: hours,
          }),
          minutes: minutesLabel,
        })
      : minutesLabel
  const songs = t(trackCount === 1 ? '{count} canción' : '{count} canciones', {
    count: trackCount,
  })
  return `${songs}, ${duration}`
}

export function knownMessage(value: unknown, fallback: Message): Message {
  const message = value instanceof Error ? value.message : value
  return typeof message === 'string' && Object.hasOwn(english, message)
    ? (message as Message)
    : fallback
}

export function catalogMetadata(t: Translator, text?: string) {
  if (!text) return ''
  return text
    .split(/(\s*[·•]\s*)/)
    .map((part) => {
      const count =
        /^([\d][\d.,\s]*(?:mil|millones?|[kmb])?)\s+(usuarios mensuales|oyentes mensuales|monthly listeners|suscriptores|subscribers|reproducciones|views|canci[oó]n(?:es)?|songs?|videos?)$/iu.exec(
          part.trim(),
        )
      if (!count) return part
      const label = count[2].toLowerCase()
      const value = count[1]
        .trim()
        .replace(/\s*millones?$/i, ' M')
        .replace(/\s*mil$/i, ' K')
      if (/mensuales|monthly/.test(label))
        return t('{count} usuarios mensuales', {
          count: value,
        })
      if (/suscriptores|subscribers/.test(label))
        return t('{count} suscriptores', {
          count: value,
        })
      if (/canci|song/.test(label))
        return t(/^(?:canción|song)$/.test(label) ? '{count} canción' : '{count} canciones', {
          count: value,
        })
      if (/^videos?$/.test(label))
        return t(label === 'video' ? '{count} video' : '{count} videos', {
          count: value,
        })
      return t('{count} reproducciones', {
        count: value,
      })
    })
    .join('')
}

export function catalogCredit(
  t: Translator,
  item: {
    artist: string
    catalogItem?: {
      kind?: string
      subtitle?: string
    }
  },
) {
  const { artist, catalogItem } = item
  if (
    catalogItem &&
    (!catalogItem.subtitle || (catalogItem.kind === 'artist' && artist === 'Artista')) &&
    (artist === 'Canción' || artist === 'Artista' || artist === 'Álbum' || artist === 'Playlist')
  )
    return t(artist)
  return catalogMetadata(t, artist)
}
