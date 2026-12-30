import { ActivityIndicator } from 'react-native'
import { Colors } from '@/components/colors'
import { useTranslation } from '@/lib/i18n'

export function CatalogLoading({ moreSongs = false }: { moreSongs?: boolean }) {
  const t = useTranslation()
  return (
    <ActivityIndicator
      size='small'
      color={Colors.muted}
      accessibilityRole='progressbar'
      accessibilityLabel={t(moreSongs ? 'Cargando más canciones…' : 'Cargando colección…')}
    />
  )
}
