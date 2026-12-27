import { useSyncExternalStore } from 'react'
import { AppState, I18nManager, Platform, Settings } from 'react-native'
import { useViewPreferences } from '@/store/viewPreferences'
import { type Language, type Translator, translators } from './translations/messages'

export type { Language, Message, Translator } from './translations/messages'
export {
  catalogCredit,
  catalogMetadata,
  collectionSummary,
  knownMessage,
} from './translations/messages'

function getDeviceLanguage(): Language {
  const fallbackLocale = Intl.DateTimeFormat().resolvedOptions().locale
  const preferences: unknown =
    Platform.OS === 'ios'
      ? (Settings.get('AppleLanguages') ?? [
          fallbackLocale,
        ])
      : [
          I18nManager.getConstants().localeIdentifier ?? fallbackLocale,
        ]

  if (!Array.isArray(preferences)) return 'es'
  for (const locale of preferences) {
    if (typeof locale !== 'string') continue
    const language = locale.toLowerCase().split(/[-_]/)[0]
    if (language === 'es' || language === 'en') return language
  }
  return 'es'
}

let deviceLanguage = getDeviceLanguage()
const listeners = new Set<() => void>()
let stopListening: (() => void) | undefined

function refreshDeviceLanguage() {
  const next = getDeviceLanguage()
  if (deviceLanguage === next) return
  deviceLanguage = next
  for (const listener of listeners) listener()
}

function subscribeToDeviceLanguage(onChange: () => void) {
  listeners.add(onChange)
  if (!stopListening) {
    const watchId =
      Platform.OS === 'ios'
        ? Settings.watchKeys('AppleLanguages', refreshDeviceLanguage)
        : undefined
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') refreshDeviceLanguage()
    })
    stopListening = () => {
      subscription.remove()
      if (watchId !== undefined) Settings.clearWatch(watchId)
    }
    refreshDeviceLanguage()
  }
  return () => {
    listeners.delete(onChange)
    if (!listeners.size) {
      stopListening?.()
      stopListening = undefined
    }
  }
}

function effectiveLanguage(preference: unknown): Language {
  if (preference === 'en' || preference === 'es') return preference
  return deviceLanguage
}

export function useLanguage(): Language {
  const preference = useViewPreferences((state) => state.language)
  return useSyncExternalStore<Language>(
    subscribeToDeviceLanguage,
    () => effectiveLanguage(preference),
    () => 'es',
  )
}

export function useTranslation() {
  return translators[useLanguage()]
}

export const translateNow: Translator = (message, values) => {
  const preference = useViewPreferences.getState().language
  return translators[effectiveLanguage(preference)](message, values)
}
