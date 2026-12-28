import { Ionicons } from '@expo/vector-icons'
import { Image } from 'expo-image'
import { useEffect, useState } from 'react'
import { Pressable, Text, useWindowDimensions, View } from 'react-native'
import { Colors } from '@/components/colors'
import { appAccentForIcon, GlossyStyles } from '@/components/glossyStyles'
import { useTranslation } from '@/lib/i18n'
import {
  type AlternateAppIcon,
  selectAppIcon,
  supportsAlternateAppIcons,
  useAppIcon,
} from '@/store/appIcon'
import { PreferenceGroup, PreferenceHeading } from './PreferenceControls'

export type AlternateIconOption = {
  name: AlternateAppIcon
  label: string
  image: number
}

export function AppIconPreferences({ options }: { options: readonly AlternateIconOption[] }) {
  const t = useTranslation()
  const { width, fontScale } = useWindowDimensions()
  const tileWidth = width < 355 || fontScale > 1.25 ? '50%' : '25%'
  const confirmed = useAppIcon((state) => state.name)
  const changing = useAppIcon((state) => state.changing)
  const [pending, setPending] = useState<AlternateAppIcon | null>()
  const [failed, setFailed] = useState(false)
  const selected = pending === undefined ? confirmed : pending
  const busy = changing || pending !== undefined
  const accent = appAccentForIcon(selected)
  const icons = [
    {
      name: null,
      label: t('Gris'),
      image: require('../../../assets/appIcons/icon-gray.png'),
    },
    ...options,
  ]

  useEffect(() => {
    if (pending === undefined) return

    let mounted = true
    // Give React Native a frame to paint the selection before iOS presents its alert.
    let frame = requestAnimationFrame(() => {
      frame = requestAnimationFrame(async () => {
        const applied = await selectAppIcon(pending)
        if (!mounted) return
        setFailed(!applied)
        setPending(undefined)
      })
    })
    return () => {
      mounted = false
      cancelAnimationFrame(frame)
    }
  }, [
    pending,
  ])

  function select(name: AlternateAppIcon | null) {
    if (busy || selected === name) return
    setFailed(false)
    setPending(name)
  }

  if (!options.length) return null

  return (
    <View className='gap-4'>
      <PreferenceHeading>{t('Icono y tema')}</PreferenceHeading>
      {supportsAlternateAppIcons ? (
        <PreferenceGroup>
          <View className='gap-4 py-3'>
            <View
              accessible={false}
              accessibilityElementsHidden
              importantForAccessibility='no-hide-descendants'
              className='flex-row flex-wrap items-center justify-center gap-x-5 gap-y-3 rounded-[14px] border border-border bg-background px-3 py-4'
            >
              <View
                className='min-h-[38px] flex-row items-center gap-2 rounded-full px-3 py-2'
                style={accent.styles.selectedFilter}
              >
                <Ionicons name='heart' size={15} color='#fff' />
                <Text className='font-inter-semibold text-[13px] text-white'>{t('Favoritos')}</Text>
              </View>
              <View
                className='h-[38px] w-[38px] items-center justify-center rounded-full'
                style={accent.styles.button}
              >
                <Ionicons name='play' size={17} color='#fff' />
              </View>
              <View
                className='flex-row items-center gap-2 rounded-full p-1 pr-3'
                style={GlossyStyles.surface}
              >
                <View
                  className='h-[28px] w-[38px] items-center justify-center rounded-full'
                  style={accent.styles.dockSelection}
                >
                  <Ionicons name='home-outline' size={16} color='#fff' />
                </View>
                <Ionicons name='albums-outline' size={17} color={Colors.muted} />
                <Ionicons name='search-outline' size={17} color={Colors.muted} />
              </View>
            </View>
            <View accessibilityRole='radiogroup' className='flex-row flex-wrap gap-y-3'>
              {icons.map(({ name, label, image }) => {
                const checked = selected === name
                return (
                  <Pressable
                    key={name ?? 'default'}
                    accessibilityRole='radio'
                    accessibilityLabel={label}
                    accessibilityState={{
                      checked,
                      disabled: busy,
                    }}
                    disabled={busy}
                    onPress={() => select(name)}
                    className='items-center gap-1.5 px-1 py-1'
                    style={{
                      width: tileWidth,
                    }}
                  >
                    <View
                      className='rounded-[16px] border-2 p-0.5'
                      style={{
                        borderColor: checked ? accent.glassTint : 'transparent',
                      }}
                    >
                      <Image
                        source={image}
                        accessible={false}
                        style={{
                          width: 54,
                          height: 54,
                          borderRadius: 12,
                        }}
                      />
                    </View>
                    <Text className='text-center font-inter-semibold text-[13px] text-primary'>
                      {label}
                    </Text>
                  </Pressable>
                )
              })}
            </View>
          </View>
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
