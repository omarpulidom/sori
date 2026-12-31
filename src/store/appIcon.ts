import { requireOptionalNativeModule } from 'expo'
import { AppState } from 'react-native'
import { create } from 'zustand'

export type ColoredAppIcon = 'Blue' | 'Lavender' | 'Pink'
export type AlternateAppIcon = ColoredAppIcon | `${'Gray' | ColoredAppIcon}Variant` | 'GrayClassic'

export function baseAppIconName(name: string | null) {
  return name?.replace(/(?:Variant|Classic)$/, '') ?? ''
}

type AlternateAppIconsModule = {
  supportsAlternateIcons: boolean
  getAppIconName: () => string | null
  setAlternateAppIcon: (name: AlternateAppIcon | null) => Promise<string | null>
}

const native = requireOptionalNativeModule<AlternateAppIconsModule>('ExpoAlternateAppIcons')
const appIcons = native?.supportsAlternateIcons ? native : null

export const supportsAlternateAppIcons = appIcons !== null

function currentAppIcon(fallback: string | null = null) {
  try {
    return appIcons?.getAppIconName() ?? null
  } catch {
    return fallback
  }
}

export const useAppIcon = create<{
  name: string | null
  changing: boolean
}>()(() => ({
  name: currentAppIcon(),
  changing: false,
}))

export function startAppIconSync() {
  if (!appIcons) return

  function refresh() {
    const { name, changing } = useAppIcon.getState()
    if (changing) return
    const current = currentAppIcon(name)
    if (current !== name)
      useAppIcon.setState({
        name: current,
      })
  }

  refresh()
  const listener = AppState.addEventListener('change', (state) => {
    if (state === 'active') refresh()
  })
  return () => listener.remove()
}

export async function selectAppIcon(name: AlternateAppIcon | null) {
  const state = useAppIcon.getState()
  if (!appIcons || state.changing) return false
  if (state.name === name) return true

  useAppIcon.setState({
    changing: true,
  })
  let completed = false
  try {
    await appIcons.setAlternateAppIcon(name)
    completed = true
  } catch {
    // Read the system selection even if applying the icon reported a failure.
  }

  const confirmed = currentAppIcon(state.name)
  useAppIcon.setState({
    name: confirmed,
    changing: false,
  })
  return completed && confirmed === name
}
