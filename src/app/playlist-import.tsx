import { FontAwesome, Ionicons } from '@expo/vector-icons'
import { LegendList } from '@legendapp/list/react-native'
import { requireOptionalNativeModule } from 'expo'
import { router, useIsFocused } from 'expo-router'
import { type ComponentRef, useEffect, useRef, useState } from 'react'
import {
  ActivityIndicator,
  Alert,
  Keyboard,
  Pressable,
  ScrollView,
  Text,
  TextInput,
  useWindowDimensions,
  View,
} from 'react-native'
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context'
import { playlistUrlService } from '@/api/PlaylistImport/PlaylistImport.Link'
import { importCounts } from '@/api/PlaylistImport/PlaylistImport.Progress'
import type { ImportDraft } from '@/api/PlaylistImport/PlaylistImport.Schemas'
import { PlaylistImportService } from '@/api/PlaylistImport/PlaylistImport.Service'
import { Colors } from '@/components/colors'
import { ArtworkBackdrop } from '@/components/Elements/Artwork/Artwork'
import { LocalBackGesture } from '@/components/Elements/LocalBackGesture'
import { MenuAction, OptionsMenu } from '@/components/Elements/OptionsMenu/OptionsMenu'
import {
  ActionButton,
  Cover,
  ImportHeader,
  RoundButton,
} from '@/components/Elements/PlaylistImport/ImportControls'
import { ImportReview } from '@/components/Elements/PlaylistImport/ImportReview'
import { GlossyStyles, useAppAccent } from '@/components/glossyStyles'
import { diagnostic, diagnosticFailure } from '@/lib/diagnostics'
import { knownMessage, type Message, useTranslation } from '@/lib/i18n'
import { usePlaylistImports } from '@/store/playlistImports'
import { useViewPreferences } from '@/store/viewPreferences'

function Preview({
  draft,
  onBack,
  onStart,
}: {
  draft: ImportDraft
  onBack: () => void
  onStart: (value: ImportDraft) => void
}) {
  const t = useTranslation()
  const { width, height } = useWindowDimensions()
  const size = Math.min(248, Math.round(width * 0.6), Math.round(height * 0.34))
  const { top } = useSafeAreaInsets()
  const [header, setHeader] = useState(top + 68)
  const failure = usePlaylistImports((s) => s.failure)
  const [title, setTitle] = useState(draft.title)
  const [edit, setEdit] = useState<string>()
  const autoDownload = useViewPreferences((s) => s.autoDownloadLibrary)
  const close = () => setEdit(undefined)
  function rename() {
    if (edit?.trim()) {
      setTitle(edit.trim())
      close()
    }
  }
  return (
    <>
      <ScrollView
        contentInsetAdjustmentBehavior='never'
        contentContainerStyle={{
          paddingTop: header,
          paddingBottom: 24,
        }}
      >
        <View className='items-center py-[28px]'>
          {!!draft.artworkUri && (
            <View
              className='absolute inset-0 overflow-hidden'
              style={{
                opacity: 0.38,
              }}
            >
              <ArtworkBackdrop
                source={{
                  uri: draft.artworkUri,
                }}
              />
              <View
                className='absolute inset-0'
                style={{
                  backgroundImage: `linear-gradient(to bottom, ${Colors.background}, transparent 46%, ${Colors.background})`,
                }}
              />
            </View>
          )}
          <View
            style={{
              boxShadow: '0px 10px 22px rgba(24,28,39,0.20)',
              borderRadius: 12,
            }}
          >
            <Cover draft={draft} size={size} />
          </View>
        </View>
        <View className='px-[24px] gap-[8px]'>
          <Text className='font-inter-bold text-[28px] text-center tracking-[-0.8px] text-primary'>
            {title}
          </Text>
          <Text className='text-center font-inter-medium text-[14px] text-muted'>
            {draft.source === 'spotify' ? 'Spotify' : 'YouTube Music'} ·{' '}
            {t(draft.tracks.length === 1 ? '{count} canción' : '{count} canciones', {
              count: draft.tracks.length,
            })}
          </Text>
          {autoDownload && (
            <Text className='text-center font-inter-regular text-muted text-[13px]'>
              {t(
                'Las canciones nuevas se descargarán automáticamente. Puedes cambiarlo en Preferencias.',
              )}
            </Text>
          )}
          {!!draft.warning && (
            <Text className='text-center font-inter-regular text-[13px] text-muted mt-[10px]'>
              {t(
                knownMessage(
                  draft.warning,
                  'Spotify no indicó el total de canciones. Comprueba la cantidad antes de guardar.',
                ),
              )}
            </Text>
          )}
          {failure?.id === draft.id && (
            <Text className='text-center font-inter-regular text-muted' accessibilityRole='alert'>
              {t(failure.message)}
            </Text>
          )}
          <View className='mt-[18px]'>
            <ActionButton
              label={t('Importar playlist')}
              disabled={!draft.tracks.length}
              onPress={() =>
                onStart({
                  ...draft,
                  title,
                })
              }
            />
          </View>
        </View>
      </ScrollView>
      <ImportHeader
        title={t('Vista previa')}
        onBack={onBack}
        height={header}
        onHeight={setHeader}
        action={
          <RoundButton
            icon='pencil'
            label={t('Nombre de la playlist')}
            onPress={() => setEdit(title)}
          />
        }
      />
      <OptionsMenu visible={edit !== undefined} onClose={close}>
        <View className='p-3 gap-3'>
          <Text className='font-inter-bold text-[17px] text-primary'>
            {t('Nombre de la playlist')}
          </Text>
          <TextInput
            autoFocus
            selectTextOnFocus
            accessibilityLabel={t('Nombre de la playlist')}
            value={edit}
            onChangeText={setEdit}
            onSubmitEditing={rename}
            returnKeyType='done'
            className='min-h-[48px] bg-surface rounded-[12px] px-3 font-inter-medium text-primary'
          />
          <ActionButton label={t('Listo')} onPress={rename} disabled={!edit?.trim()} />
        </View>
        <MenuAction label={t('Cancelar')} onPress={close} />
      </OptionsMenu>
    </>
  )
}

function LinkEntry({
  onPreview,
  onOpen,
}: {
  onPreview: (draft: ImportDraft) => void
  onOpen: (id: string) => void
}) {
  const t = useTranslation()
  const accent = useAppAccent()
  const { top } = useSafeAreaInsets()
  const [height, setHeight] = useState(top + 138)
  const [link, setLink] = useState('')
  const [error, setError] = useState<Message>()
  const [busy, setBusy] = useState(false)
  const drafts = usePlaylistImports((s) => s.drafts)
  const active = usePlaylistImports((s) => s.active)
  const failure = usePlaylistImports((s) => s.failure)
  const remove = usePlaylistImports((s) => s.remove)
  const input = useRef<ComponentRef<typeof TextInput>>(null)
  const source = playlistUrlService(link)
  const [attempt, setAttempt] = useState(0)
  const focused = useIsFocused()
  useEffect(() => {
    if (!link.trim() || active || !focused) return
    if (!source) {
      const timer = setTimeout(
        () => setError('El enlace no corresponde a una playlist compatible.'),
        650,
      )
      return () => clearTimeout(timer)
    }
    const request = new AbortController()
    const timer = setTimeout(
      async () => {
        setBusy(true)
        setError(undefined)
        try {
          const draft = await PlaylistImportService.fromLink(source, link.trim(), request.signal)
          request.signal.throwIfAborted()
          Keyboard.dismiss()
          diagnostic('import', 'draft_loaded', {
            source,
            trackCount: draft.tracks.length,
          })
          const previous = usePlaylistImports
            .getState()
            .drafts.find((item) => item.sourceUrl && item.sourceUrl === draft.sourceUrl)
          if (previous) onOpen(previous.id)
          else onPreview(draft)
        } catch (cause) {
          if (!request.signal.aborted) {
            diagnosticFailure('import', 'failed', cause, {
              source,
            })
            setError(knownMessage(cause, 'No se pudo importar. Inténtalo de nuevo.'))
            setBusy(false)
          }
        }
      },
      attempt ? 0 : 350,
    )
    return () => {
      clearTimeout(timer)
      request.abort()
    }
  }, [
    source,
    link,
    active,
    onOpen,
    onPreview,
    focused,
    attempt,
  ])
  function change(text: string) {
    setBusy(false)
    setError(undefined)
    setAttempt(0)
    setLink(text)
  }
  async function paste() {
    try {
      const clipboard = await import('expo-clipboard')
      const value = await clipboard.getStringAsync()
      if (value.trim()) change(value.trim())
      else setError('El portapapeles está vacío.')
    } catch {
      setError('Pega el enlace manualmente.')
    }
  }
  return (
    <>
      <LegendList
        data={drafts}
        keyExtractor={(item) => item.id}
        estimatedItemSize={78}
        keyboardShouldPersistTaps='handled'
        keyboardDismissMode='on-drag'
        contentInsetAdjustmentBehavior='never'
        contentContainerStyle={{
          paddingTop: height + 8,
          paddingHorizontal: 22,
          paddingBottom: 24,
        }}
        ListHeaderComponent={
          <View className='gap-[16px]'>
            <View className='flex-row flex-wrap items-center justify-center gap-x-[18px] gap-y-[8px]'>
              <View className='flex-row items-center gap-[6px]'>
                <FontAwesome
                  name='spotify'
                  size={19}
                  color={source === 'spotify' ? accent.color : Colors.muted}
                />
                <Text className='text-muted font-inter-medium text-[13px]'>Spotify</Text>
              </View>
              <View className='flex-row items-center gap-[6px]'>
                <Ionicons
                  name='logo-youtube'
                  size={20}
                  color={source === 'youtube' ? accent.color : Colors.muted}
                />
                <Text className='text-muted font-inter-medium text-[13px]'>YouTube Music</Text>
              </View>
            </View>
            {!!active && (
              <Text className='text-center text-muted font-inter-regular text-[13px]'>
                {t('Hay una importación en curso.')}
              </Text>
            )}
            {busy && (
              <Text className='text-center font-inter-regular text-muted text-[14px]'>
                {t('Leyendo playlist…')}
              </Text>
            )}
            {!!error && (
              <View className='items-center'>
                <Text
                  accessibilityRole='alert'
                  className='font-inter-regular text-center text-muted'
                >
                  {t(error)}
                </Text>
                {source && (
                  <Pressable
                    accessibilityRole='button'
                    className='justify-center h-[44px]'
                    onPress={() => setAttempt((v) => v + 1)}
                  >
                    <Text className='font-inter-semibold text-primary'>{t('Reintentar')}</Text>
                  </Pressable>
                )}
              </View>
            )}
            {!!drafts.length && (
              <Text className='mt-[16px] mb-[8px] text-[21px] font-inter-bold text-primary'>
                {t('Importaciones pendientes')}
              </Text>
            )}
          </View>
        }
        renderItem={({ item }) => {
          const counts = importCounts(item)
          return (
            <View className='flex-row items-center gap-[8px] min-h-[78px] border-b-hairline border-border'>
              <Pressable
                className='flex-1 flex-row min-w-0 items-center gap-[12px] py-[10px]'
                accessibilityRole='button'
                onPress={() => onOpen(item.id)}
              >
                <Cover draft={item} size={54} />
                <View className='flex-1 min-w-0 gap-[4px]'>
                  <Text numberOfLines={1} className='text-primary font-inter-semibold text-[15px]'>
                    {item.title}
                  </Text>
                  <Text className='font-inter-regular text-muted text-[12px]'>
                    {failure?.id === item.id
                      ? t(failure.message)
                      : t('{count} de {total} canciones', {
                          count: counts.matched,
                          total: counts.total,
                        })}
                  </Text>
                </View>
                {active === item.id ? (
                  <ActivityIndicator color={accent.color} />
                ) : (
                  <Ionicons name='chevron-forward' color={Colors.muted} size={18} />
                )}
              </Pressable>
              {active !== item.id && (
                <Pressable
                  accessibilityRole='button'
                  accessibilityLabel={t('Eliminar borrador {title}', {
                    title: item.title,
                  })}
                  className='w-[44px] h-[44px] items-center justify-center'
                  onPress={() =>
                    Alert.alert(
                      t('Eliminar borrador {title}', {
                        title: item.title,
                      }),
                      undefined,
                      [
                        {
                          text: t('Cancelar'),
                          style: 'cancel',
                        },
                        {
                          text: t('Eliminar'),
                          style: 'destructive',
                          onPress: () => remove(item.id),
                        },
                      ],
                    )
                  }
                >
                  <Ionicons name='close' size={20} color={Colors.muted} />
                </Pressable>
              )}
            </View>
          )
        }}
      />
      <ImportHeader
        title={t('Importar playlist')}
        height={height}
        onHeight={setHeight}
        onBack={() => router.back()}
      >
        <View
          className='mt-[18px] pl-[16px] pr-[4px] flex-row items-center rounded-full gap-[10px] min-h-[52px]'
          style={GlossyStyles.button}
        >
          {busy ? (
            <ActivityIndicator color={accent.color} />
          ) : (
            <Ionicons name='link-outline' size={22} color={Colors.muted} />
          )}
          <TextInput
            ref={input}
            value={link}
            autoCorrect={false}
            autoCapitalize='none'
            keyboardType='url'
            returnKeyType='go'
            editable={!active}
            onChangeText={change}
            onSubmitEditing={() => setAttempt((v) => v + 1)}
            placeholder={t('Pega el enlace de la playlist')}
            placeholderTextColor={Colors.muted}
            accessibilityLabel={t('Enlace de playlist')}
            className='flex-1 min-w-0 py-[12px] text-primary text-[15px] font-inter-regular'
          />
          {link ? (
            <Pressable
              accessibilityRole='button'
              accessibilityLabel={t('Cerrar búsqueda')}
              className='w-[44px] h-[44px] items-center justify-center'
              onPress={() => {
                change('')
                input.current?.focus()
              }}
            >
              <Ionicons name='close-circle' size={21} color={Colors.muted} />
            </Pressable>
          ) : !active && requireOptionalNativeModule('ExpoClipboard') ? (
            <Pressable
              accessibilityRole='button'
              accessibilityLabel={t('Pegar enlace')}
              onPress={paste}
              className='w-[44px] h-[44px] items-center justify-center'
            >
              <Ionicons name='clipboard-outline' size={22} color={accent.color} />
            </Pressable>
          ) : null}
        </View>
      </ImportHeader>
    </>
  )
}

export default function PlaylistImportScreen() {
  const t = useTranslation()
  const [preview, setPreview] = useState<ImportDraft>()
  const [id, setId] = useState<string>()
  const load = usePlaylistImports((s) => s.load)
  const start = usePlaylistImports((s) => s.start)
  const current = usePlaylistImports((s) => s.drafts.find((item) => item.id === id))
  const completed = usePlaylistImports((s) => s.completed)
  const focused = useIsFocused()
  useEffect(() => {
    if (!focused || !completed || usePlaylistImports.getState().notifiedId === completed.id) return
    usePlaylistImports.setState({
      notifiedId: completed.id,
    })
    if (id === completed.id) return
    Alert.alert(
      t('Lista guardada'),
      t('La importación terminó. Encontrarás la lista en Biblioteca.'),
      [
        {
          text: t('Listo'),
        },
        {
          text: t('Abrir'),
          onPress: () =>
            router.push({
              pathname: '/collection',
              params: {
                kind: 'playlist',
                id: completed.playlistId,
              },
            }),
        },
      ],
    )
  }, [
    t,
    completed,
    focused,
    id,
  ])
  useEffect(() => {
    load()
  }, [
    load,
  ])
  useEffect(() => {
    if (focused && completed && id === completed.id) {
      router.replace({
        pathname: '/collection',
        params: {
          kind: 'playlist',
          id: completed.playlistId,
        },
      })
    }
  }, [
    completed,
    id,
    focused,
  ])
  function leaveStep() {
    Keyboard.dismiss()
    setId(undefined)
    setPreview(undefined)
  }
  const inStep = !!current || (!!preview && !id)
  const content = (
    <SafeAreaView
      className='flex-1 bg-background'
      edges={[
        'left',
        'right',
        'bottom',
      ]}
    >
      {current ? (
        <ImportReview key={current.id} draft={current} onBack={leaveStep} />
      ) : preview && !id ? (
        <Preview
          draft={preview}
          onBack={leaveStep}
          onStart={(draft) => {
            start(draft)
            if (usePlaylistImports.getState().drafts.some((item) => item.id === draft.id))
              setId(draft.id)
          }}
        />
      ) : (
        <LinkEntry onOpen={setId} onPreview={setPreview} />
      )}
    </SafeAreaView>
  )
  return (
    <LocalBackGesture stackScreen onBack={inStep ? leaveStep : undefined}>
      {content}
    </LocalBackGesture>
  )
}
