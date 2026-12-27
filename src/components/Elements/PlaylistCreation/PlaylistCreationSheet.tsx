import { Ionicons } from '@expo/vector-icons'
import {
  BottomSheetBackdrop,
  type BottomSheetBackdropProps,
  BottomSheetModal,
  BottomSheetScrollView,
  BottomSheetTextInput,
} from '@gorhom/bottom-sheet'
import {
  type ComponentRef,
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
} from 'react'
import {
  Alert,
  BackHandler,
  type ImageSourcePropType,
  Keyboard,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { Colors } from '@/components/colors'
import { Artwork } from '@/components/Elements/Artwork/Artwork'
import {
  PlaylistCover,
  PlaylistCoverEditButton,
} from '@/components/Elements/RecentPlaylists/PlaylistCover'
import { GlossyStyles, useAppAccent } from '@/components/glossyStyles'
import { knownMessage, type Message, translateNow, useTranslation } from '@/lib/i18n'
import type { PlayerTrack } from '@/lib/musicData'
import {
  pickPlaylistArtwork,
  removePlaylistArtwork,
  savePlaylistArtwork,
} from '@/lib/playlistArtwork'
import { usePlaylistStore } from '@/store/playlists'

type CreationRequest = {
  tracks?: readonly PlayerTrack[]
  onCreated?: (id: string) => void
}

const PlaylistCreationContext = createContext<((request?: CreationRequest) => void) | null>(null)
const SNAP_POINTS = [
  '100%',
]
const COVER_SIZE = 176

function defaultTitle() {
  const playlists = usePlaylistStore
    .getState()
    .playlists.filter((playlist) => !playlist.removedFromLibrary)
  const titles = new Set(playlists.map((playlist) => playlist.title))
  let number = playlists.length + 1
  while (
    titles.has(
      translateNow('Mi playlist #{number}', {
        number,
      }),
    )
  )
    number++
  return translateNow('Mi playlist #{number}', {
    number,
  })
}

function CreationBackdrop(props: BottomSheetBackdropProps) {
  return (
    <BottomSheetBackdrop
      {...props}
      appearsOnIndex={0}
      disappearsOnIndex={-1}
      opacity={0.32}
      pressBehavior='none'
      enableTouchThrough={false}
    />
  )
}

export function PlaylistCreationProvider({ children }: { children: ReactNode }) {
  const t = useTranslation()
  const accent = useAppAccent()

  const sheet = useRef<BottomSheetModal>(null)
  const input = useRef<ComponentRef<typeof BottomSheetTextInput>>(null)
  const request = useRef<CreationRequest | null>(null)
  const createdId = useRef<string | undefined>(undefined)
  const awaitingFocus = useRef(false)
  const busyRef = useRef(false)
  const [open, setOpen] = useState(false)
  const [title, setTitle] = useState('')
  const [artworks, setArtworks] = useState<readonly ImageSourcePropType[]>([])
  const [draftUri, setDraftUri] = useState<string>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<Message | ''>('')
  const insets = useSafeAreaInsets()

  const present = useCallback((options: CreationRequest = {}) => {
    if (request.current || !sheet.current) return
    request.current = options
    awaitingFocus.current = true
    createdId.current = undefined
    setTitle(defaultTitle())
    setArtworks(options.tracks?.slice(0, 3).map((track) => track.artwork) ?? [])
    setDraftUri(undefined)
    setError('')
    setOpen(true)
    sheet.current.present()
  }, [])

  const close = useCallback(() => {
    if (busyRef.current) return
    Keyboard.dismiss()
    sheet.current?.dismiss()
  }, [])

  function handleChange(index: number) {
    // The sheet input forwards the native TextInput instance.
    const field = input.current as unknown as {
      focus: () => void
    } | null
    if (index === 0 && awaitingFocus.current && field) {
      awaitingFocus.current = false
      field.focus()
    }
  }

  function handleDismiss() {
    const options = request.current
    const id = createdId.current
    request.current = null
    createdId.current = undefined
    awaitingFocus.current = false
    busyRef.current = false
    setBusy(false)
    setOpen(false)
    Keyboard.dismiss()
    if (id) options?.onCreated?.(id)
  }

  useEffect(() => {
    if (!open || Platform.OS !== 'android') return
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      close()
      return true
    })
    return () => subscription.remove()
  }, [
    open,
    close,
  ])

  async function chooseCover() {
    const options = request.current
    if (!options || busyRef.current) return
    busyRef.current = true
    setBusy(true)
    setError('')
    Keyboard.dismiss()
    try {
      const uri = await pickPlaylistArtwork()
      if (uri && request.current === options) setDraftUri(uri)
    } catch {
      if (request.current === options) setError('No se pudo abrir la galería.')
    } finally {
      if (request.current === options) {
        busyRef.current = false
        setBusy(false)
      }
    }
  }

  function editCover() {
    if (busyRef.current) return
    if (!draftUri) {
      void chooseCover()
      return
    }
    Keyboard.dismiss()
    Alert.alert(t('Portada de la playlist'), undefined, [
      {
        text: t('Elegir foto'),
        onPress: () => void chooseCover(),
      },
      {
        text: t('Quitar portada'),
        onPress: () => setDraftUri(undefined),
      },
      {
        text: t('Cancelar'),
        style: 'cancel',
      },
    ])
  }

  async function create() {
    const options = request.current
    const name = title.trim()
    if (!options || busyRef.current || !name || createdId.current) return
    busyRef.current = true
    setBusy(true)
    setError('')
    Keyboard.dismiss()
    let artworkUri: string | undefined
    try {
      if (draftUri) artworkUri = await savePlaylistArtwork(draftUri)
      if (request.current !== options) {
        removePlaylistArtwork(artworkUri)
        return
      }
      const songs =
        options.tracks?.flatMap((track) =>
          track.catalogItem
            ? [
                track.catalogItem,
              ]
            : [],
        ) ?? []
      createdId.current = usePlaylistStore.getState().createPlaylist(
        {
          title: name,
          artworkUri,
        },
        songs,
      )
      sheet.current?.dismiss()
    } catch (cause) {
      if (artworkUri) {
        try {
          removePlaylistArtwork(artworkUri)
        } catch {
          // Preserve the original creation error.
        }
      }
      if (request.current === options) {
        setError(knownMessage(cause, 'No se pudo crear la playlist.'))
        busyRef.current = false
        setBusy(false)
      }
    }
  }

  return (
    <PlaylistCreationContext.Provider value={present}>
      <View
        style={styles.root}
        pointerEvents={open ? 'none' : 'auto'}
        accessibilityElementsHidden={open}
        importantForAccessibility={open ? 'no-hide-descendants' : 'auto'}
      >
        {children}
      </View>
      <BottomSheetModal
        ref={sheet}
        name='playlist-creation'
        stackBehavior='push'
        index={0}
        snapPoints={SNAP_POINTS}
        topInset={insets.top + 8}
        enableDynamicSizing={false}
        enableOverDrag={false}
        enablePanDownToClose={!busy}
        enableDismissOnClose
        enableBlurKeyboardOnGesture
        keyboardBehavior='extend'
        keyboardBlurBehavior='restore'
        android_keyboardInputMode='adjustResize'
        handleComponent={null}
        backdropComponent={CreationBackdrop}
        backgroundStyle={[
          GlossyStyles.surface,
          styles.background,
        ]}
        style={styles.sheet}
        onChange={handleChange}
        onDismiss={handleDismiss}
      >
        <BottomSheetScrollView
          keyboardShouldPersistTaps='handled'
          showsVerticalScrollIndicator={false}
          contentContainerStyle={{
            flexGrow: 1,
            paddingTop: 12,
            paddingLeft: insets.left + 24,
            paddingRight: insets.right + 24,
            paddingBottom: Math.max(insets.bottom, 16),
          }}
        >
          <View className='items-end'>
            <Pressable
              className='w-[44px] h-[44px] rounded-full items-center justify-center disabled:opacity-40'
              style={GlossyStyles.button}
              accessibilityRole='button'
              accessibilityLabel={t('Cerrar')}
              disabled={busy}
              onPress={close}
            >
              <Ionicons name='close' size={26} color={Colors.primary} />
            </Pressable>
          </View>
          <View className='grow self-center w-full max-w-[480px] items-center gap-[14px] pt-[10px] pb-[12px]'>
            <View className='relative'>
              {draftUri ? (
                <Artwork
                  source={{
                    uri: draftUri,
                  }}
                  size={COVER_SIZE}
                  className='rounded-[14px]'
                  style={{
                    width: COVER_SIZE,
                    height: COVER_SIZE,
                  }}
                />
              ) : (
                <PlaylistCover artworks={artworks} size={COVER_SIZE} />
              )}
              <PlaylistCoverEditButton onPress={editCover} disabled={busy} />
            </View>
            <Text
              className='font-inter-semibold text-[20px] tracking-[-0.5px] text-primary text-center'
              accessibilityRole='header'
            >
              {t('Ponle nombre a tu playlist')}
            </Text>
            <BottomSheetTextInput
              ref={input}
              accessibilityLabel={t('Nombre de la playlist')}
              value={title}
              onChangeText={setTitle}
              placeholder={t('Nombre')}
              placeholderTextColor={Colors.muted}
              selectionColor={Colors.selected}
              cursorColor={Colors.primary}
              selectTextOnFocus
              autoCorrect={false}
              maxLength={100}
              returnKeyType='done'
              onSubmitEditing={() => void create()}
              editable={!busy}
              underlineColorAndroid='transparent'
              style={styles.titleInput}
            />
            {error && (
              <Text
                className='font-inter-regular text-[13px] text-primary text-center'
                accessibilityRole='alert'
              >
                {t(error)}
              </Text>
            )}
            <Pressable
              className='min-h-[44px] rounded-full px-[32px] items-center justify-center disabled:opacity-40'
              style={accent.styles.button}
              accessibilityRole='button'
              disabled={busy || !title.trim()}
              onPress={() => void create()}
            >
              <Text className='font-inter-semibold text-[16px] text-white'>
                {busy ? t('Guardando…') : t('Crear')}
              </Text>
            </Pressable>
          </View>
        </BottomSheetScrollView>
      </BottomSheetModal>
    </PlaylistCreationContext.Provider>
  )
}

export function usePlaylistCreation() {
  const present = useContext(PlaylistCreationContext)
  if (!present) throw new Error('Playlist creation must be used within PlaylistCreationProvider')
  return present
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
  },
  sheet: {
    borderTopLeftRadius: 28,
    borderTopRightRadius: 28,
    borderCurve: 'continuous',
    overflow: 'hidden',
  },
  background: {
    backgroundColor: Colors.background,
    borderTopLeftRadius: 28,
    borderTopRightRadius: 28,
  },
  titleInput: {
    alignSelf: 'stretch',
    borderBottomWidth: 1,
    borderBottomColor: Colors.border,
    paddingHorizontal: 4,
    paddingVertical: 8,
    backgroundColor: 'transparent',
    fontFamily: 'Inter_700Bold',
    fontSize: 34,
    letterSpacing: -1,
    textAlign: 'center',
    color: Colors.primary,
  },
})
