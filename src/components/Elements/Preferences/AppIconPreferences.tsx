import { useState } from 'react'
import { Text, View } from 'react-native'
import { useTranslation } from '@/lib/i18n'
import {
  type AlternateAppIcon,
  selectAppIcon,
  supportsAlternateAppIcons,
  useAppIcon,
} from '@/store/appIcon'
import { PreferenceGroup, PreferenceHeading, PreferenceRow } from './PreferenceControls'

export type AlternateIconOption = {
  name: AlternateAppIcon
  label: string
  image: number
}

export function AppIconPreferences({ options }: { options: readonly AlternateIconOption[] }) {
  const t = useTranslation()
  const selected = useAppIcon((state) => state.name)
  const busy = useAppIcon((state) => state.changing)
  const [failed, setFailed] = useState(false)

  async function select(name: AlternateAppIcon | null) {
    setFailed(false)
    setFailed(!(await selectAppIcon(name)))
  }

  if (!options.length) return null

  return (
    <View className='gap-2'>
      <PreferenceHeading>{t('Icono de la app')}</PreferenceHeading>
      {supportsAlternateAppIcons ? (
        <PreferenceGroup>
          <PreferenceRow
            label={t('Gris')}
            image={require('../../../assets/appIcons/icon-gray.png')}
            selected={selected === null}
            disabled={busy}
            onPress={() => void select(null)}
            divider
          />
          {options.map(({ name, label, image }, index) => (
            <PreferenceRow
              key={name}
              label={label}
              image={image}
              selected={selected === name}
              disabled={busy}
              onPress={() => void select(name)}
              divider={index < options.length - 1}
            />
          ))}
        </PreferenceGroup>
      ) : (
        <Text className='font-inter-regular text-[13px] text-muted'>
          {t('Los iconos alternativos no están disponibles en esta compilación.')}
        </Text>
      )}
      {failed && (
        <Text
          accessibilityLiveRegion='polite'
          className='font-inter-regular text-[13px] text-muted'
        >
          {t('No se pudo cambiar el icono de Sori. Inténtalo de nuevo.')}
        </Text>
      )}
    </View>
  )
}
