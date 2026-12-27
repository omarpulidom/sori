import { Ionicons } from '@expo/vector-icons'
import { LegendList } from '@legendapp/list/react-native'
import { File } from 'expo-file-system'
import { router, useLocalSearchParams } from 'expo-router'
import { useDeferredValue, useEffect, useMemo, useRef, useState } from 'react'
import { ActivityIndicator, Alert, Pressable, Text, TextInput, View } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import { CatalogHooks } from '@/api/Catalog/Catalog.Hooks'
import type { CatalogItem } from '@/api/Catalog/Catalog.Schemas'
import { appendSearchResults } from '@/api/Catalog/Catalog.VideoFallback'
import {
  type ImportDraft,
  ImportDraftSchema,
  type ImportedTrack,
  type ImportSource,
  ImportSourceSchema,
} from '@/api/PlaylistImport/PlaylistImport.Schemas'
import { PlaylistImportService } from '@/api/PlaylistImport/PlaylistImport.Service'
import { Colors } from '@/components/colors'
import { Artwork } from '@/components/Elements/Artwork/Artwork'
import { CatalogStatus } from '@/components/Elements/Catalog/CatalogStatus'
import { VideoSearchToggle } from '@/components/Elements/Catalog/VideoSearchToggle'
import { MenuAction, MenuDivider, OptionsMenu } from '@/components/Elements/OptionsMenu/OptionsMenu'
import { GlossyStyles, useAppAccent } from '@/components/glossyStyles'
import { diagnostic, diagnosticFailure } from '@/lib/diagnostics'
import { knownMessage, type Message, useTranslation } from '@/lib/i18n'
import { catalogTrack } from '@/lib/musicData'
import { getMusicRepository } from '@/lib/musicDb/database'
import { usePlaylistStore } from '@/store/playlists'

const sources = [
  {
    id: 'spotify',
    title: 'Spotify',
    icon: 'musical-notes-outline',
  },
  {
    id: 'youtube',
    title: 'YouTube Music',
    icon: 'logo-youtube',
  },
  {
    id: 'file',
    title: 'Archivo CSV o JSON',
    icon: 'document-outline',
  },
] as const
const states: Record<ImportedTrack['state'], Message> = {
  pending: 'Pendiente',
  matched: 'Coincidencia encontrada',
  review: 'Revisar coincidencia',
  missing: 'Sin coincidencia',
  skipped: 'Omitida',
}

function readDrafts() {
  return getMusicRepository()
    .readPlaylistImports()
    .flatMap((row) => {
      if (row.playlistId) return []
      try {
        const result = ImportDraftSchema.safeParse(JSON.parse(row.draft))
        return result.success
          ? [
              result.data,
            ]
          : []
      } catch {
        return []
      }
    })
}

function ActionButton({
  label,
  onPress,
  disabled,
}: {
  label: string
  onPress: () => void
  disabled?: boolean
}) {
  const accent = useAppAccent()
  return (
    <Pressable
      className='rounded-full min-h-[44px] items-center justify-center px-[18px] disabled:opacity-40'
      style={accent.styles.button}
      accessibilityRole='button'
      disabled={disabled}
      onPress={onPress}
    >
      <Text className='font-inter-semibold text-white text-[14px]'>{label}</Text>
    </Pressable>
  )
}

function PlaylistMatchReview({
  track,
  onClose,
  onSelect,
}: {
  track?: ImportedTrack
  onClose: () => void
  onSelect: (match?: CatalogItem) => void
}) {
  const t = useTranslation()

  const [reviewedTrack, setReviewedTrack] = useState(track)
  const initialQuery = [
    track?.title,
    track?.artist,
  ]
    .filter(Boolean)
    .join(' ')
  const [query, setQuery] = useState(initialQuery)
  const [submittedQuery, setSubmittedQuery] = useState('')
  const [videoSearchEnabled, setVideoSearchEnabled] = useState(false)

  if (reviewedTrack !== track) {
    setReviewedTrack(track)
    setQuery(initialQuery)
    setSubmittedQuery(videoSearchEnabled ? initialQuery : '')
  }

  const deferredVideoSearch = useDeferredValue(videoSearchEnabled)
  const term = track ? submittedQuery : ''
  const {
    results,
    incoming,
    videosPending,
    searchFailed,
    canLoadMore,
    canLoadMoreVideos,
    fetchingMore,
    retrySearch,
    loadMore,
  } = CatalogHooks.useSearchWithVideos(term, 'song', deferredVideoSearch)
  const searching =
    !!term && (results.isPending || results.isFetching || videosPending || fetchingMore)
  const suggestions = useMemo(
    () =>
      track?.candidates ??
      (track?.match
        ? [
            track.match,
          ]
        : []),
    [
      track,
    ],
  )
  const [ordered, setOrdered] = useState(() => ({
    track,
    term,
    incoming,
    items: appendSearchResults([], incoming),
  }))
  if (ordered.track !== track || ordered.term !== term || ordered.incoming !== incoming) {
    setOrdered({
      track,
      term,
      incoming,
      items: appendSearchResults(
        ordered.track === track && ordered.term === term ? ordered.items : [],
        incoming,
      ),
    })
  }
  const candidates = term && (results.data || ordered.items.length) ? ordered.items : suggestions

  function search() {
    const next = query.trim()
    if (!next) return
    if (next === term && searchFailed) retrySearch()
    setSubmittedQuery(next)
  }

  return (
    <OptionsMenu visible={track !== undefined} onClose={onClose}>
      <View className='p-[8px] gap-[8px]'>
        <Text className='font-inter-bold text-[15px] text-primary'>{t('Buscar coincidencia')}</Text>
        <View className='flex-row items-center bg-surface rounded-[12px]'>
          <TextInput
            value={query}
            onChangeText={setQuery}
            onSubmitEditing={search}
            returnKeyType='search'
            className='flex-1 min-w-0 pl-[12px] py-[12px] font-inter-regular text-[13px] text-primary'
            accessibilityLabel={t('Buscar canción')}
          />
          <VideoSearchToggle
            enabled={videoSearchEnabled}
            onPress={() => {
              setVideoSearchEnabled((enabled) => !enabled)
              setSubmittedQuery(query.trim())
            }}
          />
          <Pressable
            className='w-[44px] h-[44px] items-center justify-center'
            accessibilityRole='button'
            accessibilityLabel={t('Buscar')}
            onPress={search}
          >
            {searching ? (
              <ActivityIndicator color={Colors.primary} />
            ) : (
              <Ionicons name='search-outline' size={22} color={Colors.primary} />
            )}
          </Pressable>
        </View>
      </View>
      <LegendList
        style={{
          maxHeight: 320,
        }}
        keyboardShouldPersistTaps='handled'
        data={candidates}
        keyExtractor={(item) => item.id}
        estimatedItemSize={59}
        maintainVisibleContentPosition={false}
        renderItem={({ item }) => (
          <Pressable
            className='flex-row items-center gap-[10px] p-[10px]'
            accessibilityRole='button'
            onPress={() => onSelect(item)}
          >
            <Artwork
              source={catalogTrack(item).artwork}
              size={36}
              className='w-[36px] h-[36px] rounded-[6px]'
            />
            <View className='flex-1 min-w-0'>
              <Text className='font-inter-medium text-[14px] text-primary' numberOfLines={1}>
                {item.title}
              </Text>
              <Text className='font-inter-regular text-[12px] text-muted' numberOfLines={2}>
                {[
                  item.subtitle,
                  item.album?.title,
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </Text>
            </View>
          </Pressable>
        )}
        ListFooterComponent={
          <>
            {!!term && !searching && searchFailed ? (
              <CatalogStatus
                message='No se pudieron cargar algunos resultados'
                onRetry={retrySearch}
              />
            ) : !!term && searching && !candidates.length ? (
              <CatalogStatus message={'Buscando…'} />
            ) : !!term && !candidates.length ? (
              <CatalogStatus message={'Sin resultados'} />
            ) : null}
            {!!term && !searching && (canLoadMore || canLoadMoreVideos) && (
              <Pressable
                className='self-center rounded-full px-[14px] py-[8px] my-[10px]'
                style={GlossyStyles.button}
                accessibilityRole='button'
                onPress={loadMore}
              >
                <Text className='font-inter-medium text-[13px] text-primary'>
                  {t('Cargar más resultados')}
                </Text>
              </Pressable>
            )}
          </>
        }
      />
      <MenuDivider />
      <MenuAction
        icon='close-circle-outline'
        label={t('Omitir canción')}
        onPress={() => onSelect()}
      />
    </OptionsMenu>
  )
}

export default function PlaylistImportScreen() {
  const t = useTranslation()
  const accent = useAppAccent()

  const params = useLocalSearchParams<{
    source?: string
  }>()
  const initialSource = ImportSourceSchema.safeParse(params.source)
  const [source, setSource] = useState<ImportSource | undefined>(
    initialSource.success ? initialSource.data : undefined,
  )
  const [link, setLink] = useState('')
  const [drafts, setDrafts] = useState(readDrafts)
  const [draft, setDraft] = useState<ImportDraft>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<Message | ''>('')
  const [reviewIndex, setReviewIndex] = useState<number>()
  const controller = useRef<AbortController | undefined>(undefined)

  useEffect(
    () => () => {
      controller.current?.abort()
    },
    [],
  )

  function persist(value: ImportDraft) {
    getMusicRepository().writePlaylistImport(value.id, JSON.stringify(value))
    setDraft(value)
  }

  async function resolveDraft(value: ImportDraft, signal: AbortSignal, retry = false) {
    let current = value
    const resolved = new Map<string, Promise<ImportedTrack>>()
    const positions = current.tracks.flatMap((track, index) =>
      track.state === 'pending' ||
      (retry && (track.state === 'missing' || track.state === 'review'))
        ? [
            index,
          ]
        : [],
    )
    for (let offset = 0; offset < positions.length; offset += 2) {
      signal.throwIfAborted()
      const batch = positions.slice(offset, offset + 2)
      const results = await Promise.allSettled(
        batch.map(async (index) => {
          const track = current.tracks[index]
          const key = JSON.stringify([
            track.sourceId,
            track.youtubeId,
            track.title,
            track.artist,
            track.album,
            track.durationMs,
          ])
          let result = resolved.get(key)
          if (!result) {
            result = PlaylistImportService.resolve(track, signal)
            resolved.set(key, result)
          }
          return {
            index,
            track: await result,
          }
        }),
      )
      signal.throwIfAborted()
      const tracks = [
        ...current.tracks,
      ]
      for (const result of results) {
        if (result.status === 'fulfilled') tracks[result.value.index] = result.value.track
      }
      current = {
        ...current,
        tracks,
      }
      persist(current)
      const failure = results.find((result) => result.status === 'rejected')
      if (failure?.status === 'rejected') throw failure.reason
    }
  }

  async function run(load: (signal: AbortSignal) => Promise<ImportDraft>, retry = false) {
    if (controller.current) return
    const request = new AbortController()
    controller.current = request
    setBusy(true)
    setError('')
    diagnostic('import', 'started', {
      source,
      retry,
    })
    try {
      const value = await load(request.signal)
      request.signal.throwIfAborted()
      persist(value)
      diagnostic('import', 'draft_loaded', {
        source: value.source,
        trackCount: value.tracks.length,
      })
      await resolveDraft(value, request.signal, retry)
      diagnostic('import', 'resolution_completed', {
        source: value.source,
        trackCount: value.tracks.length,
      })
    } catch (cause) {
      diagnosticFailure(
        'import',
        request.signal.aborted ? 'cancelled' : 'failed',
        cause,
        {
          source,
        },
        request.signal.aborted ? 'info' : 'warn',
      )
      if (!request.signal.aborted)
        setError(knownMessage(cause, 'No se pudo importar. Inténtalo de nuevo.'))
    } finally {
      if (controller.current === request) {
        controller.current = undefined
        setBusy(false)
      }
    }
  }

  async function pickFile() {
    try {
      const result = await File.pickFileAsync({
        mimeTypes: [
          'text/*',
          'application/json',
          'application/octet-stream',
        ],
      })
      if (result.canceled) return
      if (result.result.size > 10 * 1024 * 1024)
        throw new Error('El archivo supera el tamaño admitido de 10 MB.')
      await run(async () =>
        PlaylistImportService.fromFile(await result.result.text(), result.result.name),
      )
    } catch (cause) {
      diagnosticFailure('import', 'file_read_failed', cause)
      setError(knownMessage(cause, 'No se pudo leer el archivo.'))
    }
  }

  function selectSource(value: ImportSource) {
    setSource(value)
    setLink('')
    setError('')
  }

  function closeReview() {
    setReviewIndex(undefined)
  }

  function openReview(index: number) {
    if (!draft || busy) return
    setReviewIndex(index)
  }

  function updateMatch(match?: CatalogItem) {
    if (!draft || reviewIndex === undefined) return
    const tracks = [
      ...draft.tracks,
    ]
    tracks[reviewIndex] = {
      ...tracks[reviewIndex],
      state: match ? 'matched' : 'skipped',
      match,
    }
    persist({
      ...draft,
      tracks,
    })
    closeReview()
  }

  const matched =
    draft?.tracks.filter((track) => track.state === 'matched' && track.match).length ?? 0
  const remaining =
    draft?.tracks.filter((track) => track.state !== 'matched' && track.state !== 'skipped')
      .length ?? 0

  function save() {
    if (!draft || !matched || busy) return
    const finish = () => {
      try {
        const value = {
          ...draft,
          title: draft.title.trim(),
          tracks: draft.tracks.map((track) =>
            track.state === 'matched'
              ? track
              : {
                  ...track,
                  state: 'skipped' as const,
                },
          ),
        }
        persist(value)
        const songs = value.tracks.flatMap((track) =>
          track.state === 'matched' && track.match
            ? [
                track.match,
              ]
            : [],
        )
        const id = usePlaylistStore.getState().finishImport(
          value.id,
          {
            title: value.title,
            artworkUri: value.artworkUri,
          },
          songs,
        )
        diagnostic('import', 'saved', {
          source: value.source,
          trackCount: songs.length,
        })
        router.replace({
          pathname: '/collection',
          params: {
            kind: 'playlist',
            id,
          },
        })
      } catch (cause) {
        diagnosticFailure('import', 'save_failed', cause)
        setError(knownMessage(cause, 'No se pudo guardar la playlist.'))
      }
    }
    if (remaining)
      Alert.alert(
        t('Canciones pendientes'),
        t('Se guardarán {matched} canciones y se omitirán {unmatched} sin resolver.', {
          matched: matched,
          unmatched: remaining,
        }),
        [
          {
            text: t('Revisar'),
            style: 'cancel',
          },
          {
            text: t('Guardar disponibles'),
            onPress: finish,
          },
        ],
      )
    else finish()
  }

  return (
    <SafeAreaView
      className='flex-1 bg-background'
      edges={[
        'top',
        'bottom',
      ]}
    >
      <View className='flex-row items-center px-[16px] py-[10px] gap-[12px]'>
        <Pressable
          className='w-[44px] h-[44px] rounded-full items-center justify-center'
          style={GlossyStyles.button}
          accessibilityRole='button'
          accessibilityLabel={t('Volver')}
          onPress={() => {
            if (draft && !busy) {
              setDraft(undefined)
              setDrafts(readDrafts())
              setError('')
            } else router.back()
          }}
        >
          <Ionicons name='chevron-back' size={22} color={Colors.primary} />
        </Pressable>
        <Text className='font-inter-extrabold text-3xl text-primary flex-1 tracking-[-0.8px]'>
          {t('importar playlist')}
        </Text>
      </View>
      {draft ? (
        <>
          <View className='mx-[22px] gap-[8px] pb-[12px]'>
            <TextInput
              value={draft.title}
              onChangeText={(title) =>
                setDraft({
                  ...draft,
                  title,
                })
              }
              onEndEditing={() => {
                if (draft.title.trim())
                  persist({
                    ...draft,
                    title: draft.title.trim(),
                  })
              }}
              editable={!busy}
              className='font-inter-bold text-[22px] text-primary'
              accessibilityLabel={t('Nombre de la playlist')}
            />
            <Text className='font-inter-regular text-[13px] text-muted'>
              {t('{matched} de {total} canciones · {remaining} pendientes', {
                matched,
                total: draft.tracks.length,
                remaining,
              })}
            </Text>
            {draft.warning && (
              <Text className='font-inter-regular text-[12px] text-muted'>
                {t(
                  knownMessage(
                    draft.warning,
                    'Spotify no indicó el total de canciones. Comprueba la cantidad antes de guardar.',
                  ),
                )}
              </Text>
            )}
            <View className='h-[4px] bg-border rounded-full overflow-hidden'>
              <View
                className='h-full rounded-full'
                style={{
                  backgroundColor: accent.color,
                  width: `${Math.round(((draft.tracks.length - remaining) / Math.max(1, draft.tracks.length)) * 100)}%`,
                }}
              />
            </View>
            {busy && (
              <View className='flex-row gap-[8px] items-center'>
                <ActivityIndicator color={Colors.primary} />
                <Text className='font-inter-medium text-[13px] text-muted'>
                  {t('Buscando coincidencias…')}
                </Text>
              </View>
            )}
            {!!error && (
              <Text className='font-inter-regular text-[13px] text-muted'>{t(error)}</Text>
            )}
          </View>
          <LegendList
            data={draft.tracks}
            keyExtractor={(_, index) => `${draft.id}:${index}`}
            estimatedItemSize={65}
            contentContainerStyle={{
              paddingHorizontal: 22,
              paddingBottom: 16,
            }}
            renderItem={({ item, index }) => (
              <Pressable
                className='min-h-[62px] py-[8px] flex-row items-center gap-[10px] border-b-hairline border-border'
                accessibilityRole='button'
                accessibilityLabel={t('Revisar {title}', {
                  title: item.title,
                })}
                disabled={busy}
                onPress={() => openReview(index)}
              >
                {item.match ? (
                  <Artwork
                    source={catalogTrack(item.match).artwork}
                    size={36}
                    className='w-[36px] h-[36px] rounded-[6px]'
                  />
                ) : (
                  <View className='w-[36px] h-[36px] rounded-[6px] bg-surface items-center justify-center'>
                    <Ionicons name='musical-note-outline' size={18} color={Colors.muted} />
                  </View>
                )}
                <View className='flex-1 min-w-0 gap-[3px]'>
                  <Text className='font-inter-medium text-[14px] text-primary' numberOfLines={1}>
                    {item.title}
                  </Text>
                  <Text className='font-inter-regular text-[12px] text-muted' numberOfLines={2}>
                    {[
                      item.artist,
                      t(states[item.state]),
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </Text>
                </View>
                <Ionicons
                  name={item.state === 'matched' ? 'checkmark-circle-outline' : 'chevron-forward'}
                  size={21}
                  color={Colors.muted}
                />
              </Pressable>
            )}
          />
          <View className='mx-[22px] pt-[8px] gap-[8px]'>
            {remaining > 0 && !busy && (
              <Pressable
                className='min-h-[44px] items-center justify-center rounded-full'
                style={GlossyStyles.button}
                accessibilityRole='button'
                onPress={() => void run(async () => draft, true)}
              >
                <Text className='font-inter-medium text-[14px] text-primary'>
                  {t('Resolver pendientes')}
                </Text>
              </Pressable>
            )}
            {busy ? (
              <ActionButton
                label={t('Pausar importación')}
                onPress={() => controller.current?.abort()}
              />
            ) : (
              <ActionButton
                label={t('Guardar playlist')}
                disabled={!matched || !draft.title.trim()}
                onPress={save}
              />
            )}
          </View>
        </>
      ) : (
        <LegendList
          data={drafts}
          keyExtractor={(draft) => draft.id}
          estimatedItemSize={60}
          extraData={busy}
          contentContainerStyle={{
            padding: 22,
          }}
          keyboardShouldPersistTaps='handled'
          ListHeaderComponent={
            <View className='gap-[16px]'>
              <View className='gap-[8px]'>
                {sources.map((option) => (
                  <Pressable
                    key={option.id}
                    className='flex-row items-center gap-[12px] rounded-[14px] p-[12px]'
                    style={source === option.id ? GlossyStyles.selected : GlossyStyles.button}
                    accessibilityRole='button'
                    accessibilityState={{
                      selected: source === option.id,
                    }}
                    disabled={busy}
                    onPress={() => selectSource(option.id)}
                  >
                    <Ionicons name={option.icon} size={23} color={Colors.primary} />
                    <Text className='font-inter-semibold text-[15px] text-primary flex-1'>
                      {t(option.title)}
                    </Text>
                    {source === option.id && (
                      <Ionicons name='checkmark' size={20} color={Colors.primary} />
                    )}
                  </Pressable>
                ))}
              </View>
              {source === 'file' ? (
                <ActionButton
                  label={t('Seleccionar archivo')}
                  disabled={busy}
                  onPress={() => void pickFile()}
                />
              ) : (
                source && (
                  <>
                    <TextInput
                      value={link}
                      onChangeText={setLink}
                      placeholder={t('Pega el enlace de la playlist')}
                      placeholderTextColor={Colors.muted}
                      autoCapitalize='none'
                      autoCorrect={false}
                      editable={!busy}
                      keyboardType='url'
                      className='rounded-[14px] bg-surface px-[14px] py-[14px] font-inter-regular text-primary'
                      accessibilityLabel={t('Enlace de playlist')}
                    />
                    <ActionButton
                      label={busy ? t('Leyendo playlist…') : t('Importar playlist')}
                      disabled={busy || !link.trim()}
                      onPress={() =>
                        void run((signal) => PlaylistImportService.fromLink(source, link, signal))
                      }
                    />
                  </>
                )
              )}
              {!!error && (
                <Text className='font-inter-regular text-[13px] text-muted'>{t(error)}</Text>
              )}
              {!!drafts.length && (
                <Text className='font-inter-bold text-[16px] text-primary mb-[8px]'>
                  {t('Importaciones pendientes')}
                </Text>
              )}
            </View>
          }
          renderItem={({ item: value }) => (
            <View className='flex-row items-center gap-[8px] border-b-hairline border-border py-[8px]'>
              <Pressable
                className='flex-1 min-h-[44px] justify-center'
                disabled={busy}
                accessibilityRole='button'
                onPress={() => void run(async () => value)}
              >
                <Text className='font-inter-medium text-[14px] text-primary' numberOfLines={1}>
                  {value.title}
                </Text>
                <Text className='font-inter-regular text-[12px] text-muted'>
                  {value.tracks.filter((track) => track.match).length} / {value.tracks.length}
                </Text>
              </Pressable>
              <Pressable
                className='w-[44px] h-[44px] items-center justify-center'
                accessibilityRole='button'
                accessibilityLabel={t('Eliminar borrador {title}', {
                  title: value.title,
                })}
                disabled={busy}
                onPress={() => {
                  getMusicRepository().removePlaylistImport(value.id)
                  setDrafts(readDrafts())
                }}
              >
                <Ionicons name='close' size={23} color={Colors.muted} />
              </Pressable>
            </View>
          )}
        />
      )}
      <PlaylistMatchReview
        track={reviewIndex === undefined ? undefined : draft?.tracks[reviewIndex]}
        onClose={closeReview}
        onSelect={updateMatch}
      />
    </SafeAreaView>
  )
}
