import { Ionicons } from '@expo/vector-icons'
import { LegendList } from '@legendapp/list/react-native'
import { useMemo, useState } from 'react'
import { ActivityIndicator, Alert, Keyboard, Pressable, ScrollView, Text, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import {
  chooseTrack,
  found,
  importCounts,
  needsReview,
} from '@/api/PlaylistImport/PlaylistImport.Progress'
import type { ImportDraft, ImportedTrack } from '@/api/PlaylistImport/PlaylistImport.Schemas'
import { Colors } from '@/components/colors'
import { Artwork } from '@/components/Elements/Artwork/Artwork'
import { MenuAction, OptionsMenu } from '@/components/Elements/OptionsMenu/OptionsMenu'
import { FilterStyles, useAppAccent } from '@/components/glossyStyles'
import { type Message, useTranslation } from '@/lib/i18n'
import { catalogTrack } from '@/lib/musicData'
import { usePlaylistImports } from '@/store/playlistImports'
import { ActionButton, Cover, ImportHeader, RoundButton } from './ImportControls'
import { PlaylistMatchReview } from './PlaylistMatchReview'

const states: Record<ImportedTrack['state'], Message> = {
  matched: 'Coincidencia encontrada',
  missing: 'Sin coincidencia',
  review: 'Revisar coincidencia',
  pending: 'Pendiente',
  skipped: 'Omitida',
}
const filters = [
  'all',
  'review',
  'matched',
] as const
type Filter = (typeof filters)[number]

export function ImportReview({ draft, onBack }: { draft: ImportDraft; onBack: () => void }) {
  const t = useTranslation()
  const accent = useAppAccent()
  const { top } = useSafeAreaInsets()
  const [height, setHeight] = useState(top + 190)
  const [selection, setSelection] = useState<Filter>()
  const [index, setIndex] = useState<number>()
  const [options, setOptions] = useState(false)
  const active = usePlaylistImports((s) => s.active)
  const processed = usePlaylistImports((s) => s.processed)
  const processing = usePlaylistImports((s) => s.processing)
  const failure = usePlaylistImports((s) => s.failure)
  const { pause, start, edit, save } = usePlaylistImports.getState()
  const busy = active === draft.id
  const counts = useMemo(
    () => importCounts(draft),
    [
      draft,
    ],
  )
  const { matched, review, pending, total } = counts
  const filter = busy
    ? 'all'
    : (selection === 'review' && !review) || (selection === 'matched' && !matched)
      ? 'all'
      : (selection ?? (review && !pending ? 'review' : 'all'))
  const rows = useMemo(
    () =>
      draft.tracks.flatMap((track, i) =>
        filter === 'all' || (filter === 'review' ? needsReview(track) : found(track))
          ? [
              {
                track,
                index: i,
              },
            ]
          : [],
      ),
    [
      draft.tracks,
      filter,
    ],
  )
  const labels = {
    all: t('Todo'),
    review: t('Revisar'),
    matched: t('Encontradas'),
  }
  const amounts = {
    all: total,
    review,
    matched,
  }
  function confirmSave() {
    if (matched === total) {
      save(draft)
      return
    }
    Alert.alert(
      t('Guardar playlist'),
      t('Se guardarán {matched} canciones y se omitirán {unmatched} sin resolver.', {
        matched,
        unmatched: total - matched,
      }),
      [
        {
          text: t('Revisar'),
          style: 'cancel',
          onPress: () => setSelection(review ? 'review' : 'all'),
        },
        {
          text: t('Guardar disponibles'),
          onPress: () => save(draft),
        },
      ],
    )
  }
  function resume(retry = false) {
    setOptions(false)
    setSelection(undefined)
    start(draft, retry)
  }
  return (
    <View className='flex-1'>
      <LegendList
        key={filter}
        data={rows}
        estimatedItemSize={62}
        extraData={{
          busy,
          processing,
        }}
        keyExtractor={(row) => `${draft.id}:${row.index}`}
        contentInsetAdjustmentBehavior='never'
        contentContainerStyle={{
          paddingTop: height + 4,
          paddingHorizontal: 22,
          paddingBottom: 16,
        }}
        ListEmptyComponent={
          <Text className='text-center text-muted font-inter-regular py-6'>
            {t('Sin canciones')}
          </Text>
        }
        renderItem={({ item }) => {
          const { track } = item
          const resolving = busy && processing.includes(item.index)
          return (
            <Pressable
              disabled={busy}
              accessibilityRole='button'
              accessibilityLabel={[
                t('Revisar {title}', {
                  title: track.title,
                }),
                track.artist,
                t(states[track.state]),
              ]
                .filter(Boolean)
                .join(', ')}
              onPress={() => setIndex(item.index)}
              className='flex-row items-center gap-[10px] min-h-[62px] py-[8px] border-b-hairline border-border'
            >
              {track.match ? (
                <Artwork
                  source={catalogTrack(track.match).artwork}
                  size={36}
                  className='w-[36px] h-[36px] rounded-[6px]'
                />
              ) : (
                <View className='w-[36px] h-[36px] bg-surface rounded-[6px] items-center justify-center'>
                  <Ionicons name='musical-note-outline' size={18} color={Colors.muted} />
                </View>
              )}
              <View className='flex-1 min-w-0 gap-[4px]'>
                <Text numberOfLines={1} className='font-inter-medium text-primary text-[14px]'>
                  {track.title}
                </Text>
                <Text numberOfLines={1} className='font-inter-regular text-muted text-[12px]'>
                  {[
                    track.artist,
                    track.state === 'skipped' || track.state === 'missing'
                      ? t(states[track.state])
                      : undefined,
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </Text>
              </View>
              <View className='w-[36px] items-center'>
                {resolving ? (
                  <ActivityIndicator color={accent.color} />
                ) : found(track) ? (
                  <Ionicons name='checkmark-circle' size={21} color={accent.color} />
                ) : !busy ? (
                  <Ionicons name='chevron-forward' size={18} color={Colors.muted} />
                ) : null}
              </View>
            </Pressable>
          )
        }}
      />
      <ImportHeader
        height={height}
        onHeight={setHeight}
        onBack={onBack}
        title={busy ? t('Importando') : t('Revisar playlist')}
        action={
          busy ? (
            <RoundButton icon='pause' label={t('Pausar importación')} onPress={pause} />
          ) : review && !active ? (
            <RoundButton
              icon='ellipsis-horizontal'
              label={t('Opciones de {title}', {
                title: draft.title,
              })}
              onPress={() => setOptions(true)}
            />
          ) : undefined
        }
      >
        <View className='flex-row items-center gap-[12px] mt-[14px]'>
          <Cover draft={draft} size={54} />
          <View className='flex-1 min-w-0 gap-[5px]'>
            <Text className='font-inter-bold text-primary text-[17px]' numberOfLines={1}>
              {draft.title}
            </Text>
            <Text className='font-inter-regular text-muted text-[13px]'>
              {busy
                ? t('{count} de {total} procesadas · {matched} encontradas', {
                    matched,
                    count: processed,
                    total,
                  })
                : t('{matched} de {total} encontradas', {
                    matched,
                    total,
                  })}
            </Text>
          </View>
        </View>
        {busy ? (
          <View
            className='mt-[16px] h-[4px] rounded-full overflow-hidden bg-border'
            accessibilityRole='progressbar'
            accessibilityValue={{
              min: 0,
              max: total,
              now: processed,
            }}
          >
            <View
              className='h-full rounded-full'
              style={{
                backgroundColor: accent.color,
                width: `${(processed * 100) / Math.max(1, total)}%`,
              }}
            />
          </View>
        ) : (
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            className='-mx-[22px]'
            contentContainerStyle={{
              gap: 8,
              paddingHorizontal: 22,
              paddingTop: 16,
              paddingBottom: 8,
            }}
          >
            {filters.map((value) => {
              const selected = value === filter
              return (
                <Pressable
                  key={value}
                  accessibilityRole='button'
                  accessibilityState={{
                    selected,
                  }}
                  disabled={!amounts[value]}
                  onPress={() => setSelection(value)}
                  className='rounded-full px-[15px] py-[9px] items-center justify-center disabled:opacity-50'
                  style={selected ? accent.styles.selectedFilter : FilterStyles.button}
                >
                  <Text
                    className={
                      selected
                        ? 'font-inter-semibold text-[14px] text-white'
                        : 'font-inter-medium text-[14px] text-primary'
                    }
                  >
                    {labels[value]} {amounts[value]}
                  </Text>
                </Pressable>
              )
            })}
          </ScrollView>
        )}
      </ImportHeader>
      {!busy && (
        <View className='px-[22px] gap-[8px] py-[10px]'>
          {failure?.id === draft.id && (
            <Text
              accessibilityRole='alert'
              className='text-center font-inter-regular text-[13px] text-muted'
            >
              {t(failure.message)}
            </Text>
          )}
          {pending > 0 ? (
            <ActionButton
              label={t('Reanudar importación')}
              disabled={!!active}
              onPress={() => resume()}
            />
          ) : (
            <ActionButton label={t('Guardar playlist')} onPress={confirmSave} disabled={!matched} />
          )}
        </View>
      )}
      <OptionsMenu visible={options} onClose={() => setOptions(false)}>
        <MenuAction
          icon='refresh-outline'
          label={t('Resolver pendientes')}
          onPress={() => resume(true)}
        />
        {pending > 0 && !!matched && (
          <MenuAction
            icon='checkmark-outline'
            label={t('Guardar disponibles')}
            onPress={() => {
              setOptions(false)
              confirmSave()
            }}
          />
        )}
      </OptionsMenu>
      {index !== undefined && (
        <PlaylistMatchReview
          track={draft.tracks[index]}
          onClose={() => setIndex(undefined)}
          onSelect={(match) => {
            const advance = needsReview(draft.tracks[index])
            const result = chooseTrack(draft, index, match)
            Keyboard.dismiss()
            if (!edit(result.draft)) {
              setIndex(undefined)
              return
            }
            setIndex(advance && result.next >= 0 ? result.next : undefined)
            if (result.next < 0) setSelection('all')
          }}
        />
      )}
    </View>
  )
}
