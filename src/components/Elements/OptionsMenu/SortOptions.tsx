import { Ionicons } from '@expo/vector-icons'
import { Text } from 'react-native'
import { Colors } from '@/components/colors'
import { type Message, useTranslation } from '@/lib/i18n'
import {
  isAlphabeticalSort,
  SORT_CRITERIA,
  type SortCriterion,
  type SortPreference,
  type SortSection,
} from '@/lib/musicSorting'
import { MenuAction } from './OptionsMenu'

const LABELS: Record<SortCriterion, Message> = {
  title: 'Título',
  name: 'Nombre',
  addedAt: 'Fecha de adición',
  artist: 'Artista',
  year: 'Año',
  lastPlayedAt: 'Última reproducción',
  updatedAt: 'Fecha de actualización',
}

export function SortOptions({
  section,
  preference,
  onSelect,
}: {
  section: SortSection
  preference?: SortPreference
  onSelect: (criterion: SortCriterion) => void
}) {
  const t = useTranslation()

  return (
    <>
      <Text className='font-inter-medium text-[11px] text-muted px-[12px] pt-[6px]'>
        {t('Ordenar por')}
      </Text>
      {SORT_CRITERIA[section].map((criterion) => {
        const selected = preference?.criterion === criterion
        const alphabetical = isAlphabeticalSort(criterion)
        return (
          <MenuAction
            key={criterion}
            label={t(LABELS[criterion])}
            selected={selected}
            accessibilityLabel={
              selected
                ? `${t(LABELS[criterion])}, ${preference.direction === 'asc' ? t('ascendente') : t('descendente')}`
                : t(LABELS[criterion])
            }
            onPress={() => onSelect(criterion)}
            trailing={
              selected &&
              (alphabetical ? (
                <Text className='font-inter-medium text-[11px] text-muted'>
                  {preference.direction === 'asc' ? 'A–Z' : 'Z–A'}
                </Text>
              ) : (
                <Ionicons
                  name={preference.direction === 'asc' ? 'arrow-up' : 'arrow-down'}
                  size={17}
                  color={Colors.primary}
                />
              ))
            }
          />
        )
      })}
    </>
  )
}
