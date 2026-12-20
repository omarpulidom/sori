import { Ionicons } from '@expo/vector-icons'
import { Pressable, Text, View } from 'react-native'
import type { CatalogItem } from '@/api/Catalog/Catalog.Schemas'
import { Colors } from '@/components/colors'

function searchKey(value: string) {
  return value
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLocaleLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
}

export function selectSearchSuggestions(
  query: string,
  suggestions: readonly string[],
  results: readonly CatalogItem[],
) {
  const term = searchKey(query)
  if (term.length < 2) return []
  const unique = new Map<string, string>()
  for (const suggestion of suggestions) {
    const text = suggestion.trim()
    const key = searchKey(text)
    if (key && key !== term && !unique.has(key)) unique.set(key, text)
  }
  const visible = [
    ...unique.entries(),
  ].slice(0, 3)
  const suggestionKeys = new Set([
    term,
    ...visible.map(([key]) => key),
  ])
  for (const result of results) {
    const fields = [
      result.title,
    ]
    const artists =
      result.artists?.map((artist) => artist.title) ??
      (result.kind === 'song' || result.kind === 'album'
        ? [
            result.subtitle ?? '',
          ]
        : [])
    for (const artist of artists) {
      if (!artist) continue
      fields.push(artist, `${artist} ${result.title}`, `${result.title} ${artist}`)
    }
    if (fields.some((field) => suggestionKeys.has(searchKey(field)))) return []
  }
  return visible.map(([, suggestion]) => suggestion)
}

export function SearchSuggestions({
  items,
  onSelect,
}: {
  items: readonly string[]
  onSelect: (query: string) => void
}) {
  return (
    <View className='pt-[6px] pb-[4px]'>
      {items.map((item) => (
        <Pressable
          key={item}
          accessibilityRole='button'
          accessibilityLabel={`Buscar ${item}`}
          onPress={() => onSelect(item)}
          className='flex-row items-center gap-[10px] min-h-[44px] border-b-hairline border-border'
        >
          <Ionicons name='search-outline' size={20} color={Colors.muted} />
          <Text className='flex-1 font-inter-medium text-[14px] text-primary' numberOfLines={1}>
            {item}
          </Text>
        </Pressable>
      ))}
    </View>
  )
}
