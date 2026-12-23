import { Ionicons } from '@expo/vector-icons'
import { useAudioPlayer, useAudioPlayerStatus } from 'expo-audio'
import { Redirect, router, useLocalSearchParams } from 'expo-router'
import { type ReactNode, useCallback, useEffect, useRef, useState } from 'react'
import { AppState, Pressable, ScrollView, Text, TextInput, View } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import { CatalogHooks } from '@/api/Catalog/Catalog.Hooks'
import type { CatalogItem, CatalogKind } from '@/api/Catalog/Catalog.Schemas'
import { CatalogService } from '@/api/Catalog/Catalog.Service'
import { Colors } from '@/components/colors'
import { Artwork } from '@/components/Elements/Artwork/Artwork'
import { GlossyStyles } from '@/components/glossyStyles'
import { WebPoView } from '@/components/Providers/WebPoView'
import { useWebPo } from '@/lib/audio/useWebPo'
import { verifyArtworkCache } from './cache'
import {
  configureProbeAudio,
  createLocalAudio,
  downloadSample,
  getDownloadedAudio,
  SAMPLE_AUDIO,
  verifyAudioRanges,
  verifyDatabase,
  verifyPlayback,
  verifySabrPlayback,
} from './media'
import { verifyResolutionQueue } from './nativeResolutionQueue'
import { verifyNativeSabr } from './nativeSabr'
import { verifyNativeWebPo } from './nativeWebPo'
import { verifyNativeQueue, verifyPlayer } from './player'
import { verifyNativeRegistry, verifyProgressiveSabr, verifyProgressiveSeek } from './progressive'

const youtubeSample = {
  id: '2eZVbrO6Z1M',
  title: 'Monkeys Spinning Monkeys · Kevin MacLeod',
}

const shortYouTubeSample = {
  id: 'YCQFQk0CER8',
  title: 'Doh De Oh · Kevin MacLeod (CC BY 4.0)',
}

const categories: {
  kind: CatalogKind
  label: string
}[] = [
  {
    kind: 'song',
    label: 'Canciones',
  },
  {
    kind: 'album',
    label: 'Álbumes',
  },
  {
    kind: 'artist',
    label: 'Artistas',
  },
  {
    kind: 'playlist',
    label: 'Playlists',
  },
]

function errorMessage(error: unknown) {
  const message = error instanceof Error ? error.message : String(error)
  return message.replace(/https?:\/\/\S+/g, '[proveedor]').slice(0, 220)
}

function Action({
  children,
  onPress,
  disabled,
  selected,
}: {
  children: ReactNode
  onPress: () => void
  disabled?: boolean
  selected?: boolean
}) {
  return (
    <Pressable
      accessibilityRole='button'
      accessibilityState={{
        disabled,
        selected,
      }}
      onPress={onPress}
      disabled={disabled}
      className='min-h-[44px] px-[14px] py-[10px] rounded-full items-center justify-center disabled:opacity-40'
      style={selected ? GlossyStyles.selected : GlossyStyles.button}
    >
      <Text className='font-inter-medium text-primary text-[13px]'>{children}</Text>
    </Pressable>
  )
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <View className='gap-[12px] rounded-[18px] p-[14px] bg-surface'>
      <Text className='font-inter-semibold text-[19px] tracking-[-0.5px] text-primary'>
        {title}
      </Text>
      {children}
    </View>
  )
}

function CatalogRow({ item, onPress }: { item: CatalogItem; onPress: () => void }) {
  return (
    <Pressable
      accessibilityRole='button'
      accessibilityLabel={`Abrir ${item.title}`}
      className='flex-row min-h-[60px] items-center gap-[10px] border-b-hairline border-border py-[8px]'
      onPress={onPress}
    >
      {item.artworkUri ? (
        <Artwork
          source={{
            uri: item.artworkUri,
          }}
          size={48}
          className='w-[48px] h-[48px] rounded-[6px]'
        />
      ) : (
        <View className='w-[48px] h-[48px] rounded-[6px] bg-selected items-center justify-center'>
          <Ionicons name='musical-note' size={22} color={Colors.muted} />
        </View>
      )}
      <View className='flex-1 min-w-0 gap-[3px]'>
        <Text className='font-inter-semibold text-[15px] text-primary' numberOfLines={1}>
          {item.title}
        </Text>
        {item.subtitle && (
          <Text className='font-inter-regular text-[12px] text-muted' numberOfLines={1}>
            {item.subtitle}
          </Text>
        )}
      </View>
      <Ionicons name='chevron-forward' size={18} color={Colors.muted} />
    </Pressable>
  )
}

function DiagnosticsContent() {
  const { verify, background } = useLocalSearchParams<{
    verify?: string
    background?: string
  }>()
  const [query, setQuery] = useState('Rauw Alejandro')
  const [submitted, setSubmitted] = useState('')
  const [kind, setKind] = useState<CatalogKind>('song')
  const [selected, setSelected] = useState<CatalogItem | null>(null)
  const [notice, setNotice] = useState('')
  const [results, setResults] = useState<string[]>([])
  const [running, setRunning] = useState(false)
  const [downloaded, setDownloaded] = useState<string | null>(null)
  const [progress, setProgress] = useState<number | null>(null)
  const [source, setSource] = useState('Sin fuente seleccionada')
  const { webPoJob, mintWebPo, mintFreshWebPo, contextLost } = useWebPo()
  const operation = useRef<AbortController | null>(null)
  const autoStarted = useRef(false)
  const backgroundStarted = useRef(false)
  const player = useAudioPlayer(null, {
    updateInterval: 250,
  })
  const status = useAudioPlayerStatus(player)
  const search = CatalogHooks.useSearch(submitted, kind)
  const detail = CatalogHooks.useDetail(selected)

  useEffect(() => {
    let mounted = true
    void getDownloadedAudio()
      .then((uri) => {
        if (mounted) setDownloaded(uri)
      })
      .catch((error: unknown) => {
        if (mounted) setNotice(errorMessage(error))
      })
    return () => {
      mounted = false
      operation.current?.abort()
    }
  }, [])

  const execute = useCallback(async (action: (signal: AbortSignal) => Promise<void>) => {
    if (operation.current) return
    const controller = new AbortController()
    operation.current = controller
    setRunning(true)
    setNotice('')
    try {
      await action(controller.signal)
    } catch (error: unknown) {
      if (!controller.signal.aborted) {
        const message = errorMessage(error)
        console.log(`[Diagnostics] Error · ${message}`)
        setNotice(message)
      }
    } finally {
      if (operation.current === controller) {
        operation.current = null
        setRunning(false)
        setProgress(null)
      }
    }
  }, [])

  const verifyYouTubeAudio = useCallback(
    (
      track: {
        id: string
        title: string
      },
      ranges = false,
    ) => {
      void execute(async (signal) => {
        player.pause()
        player.setActiveForLockScreen(false)
        setSource(`Resolviendo ${track.title}…`)
        setResults([])
        try {
          const audio = await CatalogService.resolveAudio(track.id, signal)
          signal.throwIfAborted()
          const line = `URL resuelta · ${audio.mimeType} · ${new URL(audio.uri).hostname}`
          console.log(`[Diagnostics] ${line}`)
          setResults([
            line,
          ])
          setSource(track.title)
          if (ranges) {
            await verifyAudioRanges(audio, signal, (result) => {
              console.log(`[Diagnostics] ${result}`)
              setNotice((previous) => (previous ? `${previous}\n${result}` : result))
            })
            return
          }
          const duration = await verifyPlayback(
            player,
            {
              uri: audio.uri,
              headers: audio.headers,
            },
            signal,
          )
          const result = `Audio YouTube Music · ${duration} ms · play, pause, seek y finalización`
          console.log(`[Diagnostics] ${result}`)
          setResults((previous) => [
            ...previous,
            result,
          ])
        } catch (error) {
          player.pause()
          player.replace(null)
          setSource('Sin fuente seleccionada')
          throw error
        }
      })
    },
    [
      execute,
      player,
    ],
  )

  const verifySabr = useCallback(
    (mode: 'normal' | 'paced' | 'short' | 'webpo' = 'normal') => {
      void execute(async (signal) => {
        player.pause()
        player.setActiveForLockScreen(false)
        const sample = mode === 'short' ? shortYouTubeSample : youtubeSample
        setSource(`SABR · ${sample.title}`)
        setResults([])
        const report = (line: string) => {
          console.log(`[Diagnostics] ${line}`)
          setNotice((previous) => (previous ? `${previous}\n${line}` : line))
        }
        try {
          await verifySabrPlayback(
            player,
            sample.id,
            signal,
            report,
            mode === 'paced',
            mode === 'webpo' ? () => mintWebPo(sample.id, signal, report) : undefined,
          )
        } catch (error) {
          if (!signal.aborted) report(`Error: ${errorMessage(error)}`)
        }
      })
    },
    [
      execute,
      mintWebPo,
      player,
    ],
  )

  const runVerification = useCallback(
    (mode: 'all' | 'source' = 'all') => {
      void execute(async (signal) => {
        setResults([])
        const check = async (label: string, action: () => Promise<string>) => {
          signal.throwIfAborted()
          let line: string
          try {
            line = `${label} · ${await action()}`
          } catch (error: unknown) {
            line = `${label} · Error: ${errorMessage(error)}`
          }
          signal.throwIfAborted()
          console.log(`[Diagnostics] ${line}`)
          setResults((previous) => [
            ...previous,
            line,
          ])
        }

        if (mode === 'source') {
          const items = await CatalogService.search('Rauw Alejandro', 'song', signal)
          for (const item of items.slice(0, 3)) {
            await check(item.title, async () => {
              const result = await CatalogService.detail(item, signal)
              return `${result.providerStatus ?? 'Sin estado'} · formatos: ${result.reportedAudioFormats?.join(', ') || 'ninguno'} · URL directa sin DRM: ${result.directAudioFormats?.join(', ') || 'ninguna'} · ${result.audioOnlyAvailability ?? ''} · ${result.providerReason ?? ''}`
            })
          }
          return
        }

        await check('SQLite', async () => `${await verifyDatabase()} registros al reabrir`)
        await check('Audio local', async () => {
          const uri = await createLocalAudio()
          setSource('Tonos de prueba de Sori')
          return `${await verifyPlayback(player, uri, signal)} ms · play, pause, seek y finalización`
        })
        await check('Audio remoto CC0', async () => {
          setSource(SAMPLE_AUDIO.title)
          return `${await verifyPlayback(player, SAMPLE_AUDIO.uri, signal)} ms · play, pause, seek y finalización`
        })
        await check('Descarga y offline', async () => {
          await downloadSample(signal, setProgress)
          const uri = await getDownloadedAudio()
          if (!uri) throw new Error('No se recuperó el archivo registrado')
          setDownloaded(uri)
          setSource(`${SAMPLE_AUDIO.title} · local`)
          return `SHA-1 verificado · ${await verifyPlayback(player, uri, signal)} ms desde archivo`
        })
        for (const category of categories) {
          await check(`Catálogo · ${category.label}`, async () => {
            const items = await CatalogService.search('Rauw Alejandro', category.kind, signal)
            if (!items.length) throw new Error('Sin resultados musicales normalizados')
            const item = items[0]
            const result = await CatalogService.detail(item, signal)
            if (category.kind !== 'song' && !result.items.length)
              throw new Error('La colección no devolvió elementos musicales normalizados')
            const formats = result.reportedAudioFormats
              ? ` · ${result.reportedAudioFormats.length} formatos de audio`
              : ''
            return `${items.length} resultados · ${result.item.title} · ${result.items.length} elementos de detalle${result.providerStatus ? ` · ${result.providerStatus}` : ''}${formats}${result.providerReason ? ` · ${result.providerReason}` : ''}`
          })
        }
        console.log('[Diagnostics] Verificación finalizada')
      })
    },
    [
      execute,
      player,
    ],
  )

  useEffect(() => {
    if (autoStarted.current) return
    if (
      verify === 'sabr' ||
      verify === 'sabr-paced' ||
      verify === 'sabr-short' ||
      verify === 'sabr-webpo'
    ) {
      autoStarted.current = true
      verifySabr(
        verify === 'sabr-webpo'
          ? 'webpo'
          : verify === 'sabr-paced'
            ? 'paced'
            : verify === 'sabr-short'
              ? 'short'
              : 'normal',
      )
    } else if (verify === 'progressive' || verify === 'progressive-seek' || verify === 'n03') {
      autoStarted.current = true
      void execute(async (signal) => {
        setSource(verify === 'n03' ? 'Registro nativo · N03' : 'SABR progresivo · HLS')
        const report = (line: string) => {
          console.log('[Diagnostics]', line)
          setNotice((previous) => (previous ? `${previous}\n${line}` : line))
        }
        const verifyAudio =
          verify === 'n03'
            ? verifyNativeRegistry
            : verify === 'progressive-seek'
              ? verifyProgressiveSeek
              : verifyProgressiveSabr
        await verifyAudio(
          player,
          youtubeSample.id,
          signal,
          () => mintWebPo(youtubeSample.id, signal, report),
          report,
        )
      })
    } else if (
      verify === 'player' ||
      verify === 'player-background' ||
      verify === 'cache' ||
      verify === 'n01'
    ) {
      autoStarted.current = true
      void execute(async (signal) => {
        setResults([])
        setSource(verify === 'n01' ? 'Reproductor global · N01' : 'Reproductor global · F03')
        const report = (line: string) => {
          console.log('[Diagnostics]', line)
          setNotice((previous) => (previous ? `${previous}\n${line}` : line))
          setResults((previous) => [
            ...previous,
            line,
          ])
        }
        if (verify === 'cache') await verifyArtworkCache(report)
        await verifyPlayer(signal, report, verify === 'player-background', verify === 'n01')
      })
    } else if (verify === 'n06' || verify === 'n06-webpo') {
      autoStarted.current = true
      void execute(async (signal) => {
        setResults([])
        setSource('Preparación de fuentes · N06')
        const report = (line: string) => {
          console.log('[Diagnostics]', line)
          setNotice((previous) => (previous ? `${previous}\n${line}` : line))
          setResults((previous) => [
            ...previous,
            line,
          ])
        }
        if (verify === 'n06-webpo') {
          await verifyNativeWebPo(
            shortYouTubeSample.id,
            youtubeSample.id,
            signal,
            (id) => mintFreshWebPo(id, signal, report),
            report,
          )
        } else await verifyResolutionQueue(signal, report)
      })
    } else if (verify === 'n04') {
      autoStarted.current = true
      void execute(async (signal) => {
        setResults([])
        setSource('Transporte SABR · N04')
        const report = (line: string) => {
          console.log('[Diagnostics]', line)
          setNotice((previous) => (previous ? `${previous}\n${line}` : line))
          setResults((previous) => [
            ...previous,
            line,
          ])
        }
        await verifyNativeSabr(
          player,
          shortYouTubeSample.id,
          youtubeSample.id,
          signal,
          (providerId) => mintWebPo(providerId, signal, report),
          report,
        )
      })
    } else if (verify === 'n02') {
      autoStarted.current = true
      void execute(async (signal) => {
        setResults([])
        setSource('Cola nativa · N02')
        await verifyNativeQueue(signal, (line) => {
          console.log('[Diagnostics]', line)
          setNotice((previous) => (previous ? `${previous}\n${line}` : line))
          setResults((previous) => [
            ...previous,
            line,
          ])
        })
      })
    } else if (verify === 'resolve' || verify === 'ranges') {
      autoStarted.current = true
      verifyYouTubeAudio(youtubeSample, verify === 'ranges')
    } else if (verify === '1' || verify === 'source') {
      autoStarted.current = true
      runVerification(verify === 'source' ? 'source' : 'all')
    }
  }, [
    verify,
    player,
    mintWebPo,
    mintFreshWebPo,
    runVerification,
    verifyYouTubeAudio,
    verifySabr,
    execute,
  ])

  const playSource = useCallback(
    async (uri: string, title: string, artist = 'Sori · Diagnóstico') => {
      await configureProbeAudio()
      player.pause()
      player.loop = false
      player.replace({
        uri,
      })
      player.setActiveForLockScreen(true, {
        title,
        artist,
      })
      setSource(title)
      player.play()
    },
    [
      player,
    ],
  )

  useEffect(() => {
    let startPosition: number | undefined
    const listener = AppState.addEventListener('change', (state) => {
      if (state === 'background' && player.currentStatus.playing) {
        startPosition = player.currentTime
        console.log(`[Diagnostics] Segundo plano · posición inicial ${startPosition.toFixed(2)} s`)
      } else if (state === 'active' && startPosition !== undefined) {
        const position = player.currentTime
        console.log(
          `[Diagnostics] Retorno al primer plano · ${position.toFixed(2)} s · reproduciendo=${player.currentStatus.playing}`,
        )
        setNotice(`Segundo plano: ${startPosition.toFixed(2)} → ${position.toFixed(2)} s`)
        startPosition = undefined
      }
    })
    return () => listener.remove()
  }, [
    player,
  ])

  useEffect(() => {
    if (
      background === '1' &&
      !backgroundStarted.current &&
      ![
        '1',
        'source',
        'resolve',
        'ranges',
        'sabr',
        'sabr-paced',
        'sabr-short',
        'sabr-webpo',
      ].includes(verify ?? '')
    ) {
      backgroundStarted.current = true
      void execute(async () => {
        const uri = (await getDownloadedAudio()) ?? (await createLocalAudio())
        await playSource(uri, 'Prueba de audio en segundo plano')
        player.loop = true
      })
    }
  }, [
    background,
    verify,
    execute,
    playSource,
    player,
  ])

  function submit() {
    setSelected(null)
    if (query.trim() === submitted) void search.refetch()
    else setSubmitted(query.trim())
  }

  return (
    <SafeAreaView className='flex-1 bg-background'>
      <ScrollView
        contentContainerStyle={{
          padding: 20,
          gap: 18,
          paddingBottom: 32,
        }}
        keyboardShouldPersistTaps='handled'
      >
        <View className='flex-row items-center gap-[12px]'>
          <Pressable
            accessibilityRole='button'
            accessibilityLabel='Volver'
            onPress={() => (router.canGoBack() ? router.back() : router.replace('/'))}
            className='w-[44px] h-[44px] rounded-full items-center justify-center'
            style={GlossyStyles.button}
          >
            <Ionicons name='chevron-back' size={25} color={Colors.primary} />
          </Pressable>
          <View className='flex-1'>
            <Text className='font-inter-extrabold text-[28px] tracking-[-0.8px] text-primary'>
              Diagnóstico
            </Text>
            <Text className='font-inter-regular text-[13px] text-muted'>
              Prototipo técnico de Sori
            </Text>
          </View>
        </View>

        <Section title='Catálogo musical'>
          <View className='flex-row gap-[8px] items-center'>
            <TextInput
              value={query}
              onChangeText={setQuery}
              onSubmitEditing={submit}
              returnKeyType='search'
              placeholder='Canción, álbum o artista'
              placeholderTextColor={Colors.muted}
              accessibilityLabel='Buscar música real'
              className='flex-1 min-h-[44px] bg-elevated rounded-full px-[14px] font-inter-regular text-primary'
            />
            <Action onPress={submit}>Buscar</Action>
          </View>
          <View className='flex-row flex-wrap gap-[6px]'>
            {categories.map((category) => (
              <Action
                key={category.kind}
                selected={category.kind === kind}
                onPress={() => {
                  setKind(category.kind)
                  setSelected(null)
                }}
              >
                {category.label}
              </Action>
            ))}
          </View>
          {search.isFetching && (
            <Text className='font-inter-regular text-muted'>Buscando en YouTube Music…</Text>
          )}
          {search.error && (
            <Text className='font-inter-regular text-primary'>
              Error de catálogo: {errorMessage(search.error)}
            </Text>
          )}
          {submitted && search.isSuccess && !search.data.length && (
            <Text className='font-inter-regular text-muted'>Sin resultados musicales</Text>
          )}
          {search.data?.map((item) => (
            <CatalogRow
              key={`${item.kind}:${item.id}`}
              item={item}
              onPress={() => setSelected(item)}
            />
          ))}
          {selected && (
            <View className='rounded-[14px] bg-background p-[12px] gap-[8px]'>
              <Text className='font-inter-bold text-primary text-[17px]'>
                {detail.data?.item.title ?? selected.title}
              </Text>
              {detail.isFetching && (
                <Text className='text-muted font-inter-regular'>Cargando detalle…</Text>
              )}
              {detail.error && (
                <Text className='text-primary font-inter-regular'>
                  {errorMessage(detail.error)}
                </Text>
              )}
              {detail.data?.providerStatus && (
                <Text className='font-inter-regular text-muted text-[12px]'>
                  Estado del proveedor: {detail.data.providerStatus}
                </Text>
              )}
              {detail.data?.providerReason && (
                <Text className='font-inter-regular text-muted text-[12px]'>
                  {detail.data.providerReason}
                </Text>
              )}
              {detail.data?.reportedAudioFormats && (
                <Text className='font-inter-regular text-muted text-[12px]'>
                  Formatos de audio declarados:{' '}
                  {detail.data.reportedAudioFormats.join(', ') || 'Ninguno'}
                </Text>
              )}
              {detail.data?.directAudioFormats && (
                <Text className='font-inter-regular text-muted text-[12px]'>
                  Formatos con URL directa: {detail.data.directAudioFormats.join(', ') || 'Ninguno'}
                </Text>
              )}
              {detail.data?.audioOnlyAvailability && (
                <Text className='font-inter-regular text-muted text-[12px]'>
                  Disponibilidad indicada por el proveedor: {detail.data.audioOnlyAvailability}
                </Text>
              )}
              {selected.kind === 'song' && (
                <Action disabled={running} onPress={() => verifyYouTubeAudio(selected)}>
                  Resolver y probar audio
                </Action>
              )}
              {detail.data?.items.map((item, index) => (
                <CatalogRow
                  key={`${item.kind}:${item.id}:${index}`}
                  item={item}
                  onPress={() => setSelected(item)}
                />
              ))}
            </View>
          )}
        </Section>

        <Section title='Audio nativo'>
          <Text className='font-inter-semibold text-primary'>{source}</Text>
          {notice && (
            <Text selectable className='font-inter-medium text-[13px] text-primary'>
              {notice}
            </Text>
          )}
          <Text className='font-inter-regular text-muted text-[13px]'>
            {status.error ??
              (status.isBuffering
                ? 'Cargando audio…'
                : status.playing
                  ? 'Reproduciendo'
                  : status.isLoaded
                    ? 'En pausa'
                    : 'Sin audio')}{' '}
            · {Math.floor(status.currentTime)} / {Math.floor(status.duration)} s
          </Text>
          <View className='h-[5px] bg-border rounded-full overflow-hidden'>
            <View
              className='h-full bg-primary rounded-full'
              style={{
                width: `${status.duration > 0 ? Math.max(0, Math.min(100, (100 * status.currentTime) / status.duration)) : 0}%`,
              }}
            />
          </View>
          <View className='flex-row flex-wrap gap-[8px]'>
            <Action disabled={running} onPress={() => verifyYouTubeAudio(youtubeSample)}>
              Probar audio de YouTube Music
            </Action>
            <Action disabled={running} onPress={() => verifyYouTubeAudio(youtubeSample, true)}>
              Probar rangos de audio
            </Action>
            <Action disabled={running} onPress={() => verifySabr()}>
              Probar SABR sin WebPO
            </Action>
            <Action disabled={running} onPress={() => verifySabr('short')}>
              Probar SABR (muestra corta)
            </Action>
            <Action disabled={running} onPress={() => verifySabr('webpo')}>
              Probar SABR con WebPO
            </Action>
            <Action
              disabled={running}
              onPress={() =>
                void execute(async () =>
                  playSource(await createLocalAudio(), 'Tonos de prueba de Sori'),
                )
              }
            >
              Audio local
            </Action>
            <Action
              disabled={running}
              onPress={() =>
                void execute(async () => playSource(SAMPLE_AUDIO.uri, SAMPLE_AUDIO.title))
              }
            >
              Streaming CC0
            </Action>
            <Action
              disabled={running || !status.isLoaded}
              onPress={() => {
                if (status.playing) player.pause()
                else player.play()
              }}
            >
              {status.playing ? 'Pausar' : 'Reanudar'}
            </Action>
            <Action
              disabled={running || !status.isLoaded}
              onPress={() => void player.seekTo(Math.min(status.currentTime + 5, status.duration))}
            >
              +5 s
            </Action>
          </View>
          <Text className='font-inter-regular text-muted text-[12px]'>
            La muestra remota es Emotional piano, de triangelx (CC0). Prueba el segundo plano
            bloqueando la pantalla durante la reproducción.
          </Text>
        </Section>

        <Section title='SQLite y descargas'>
          <Text className='font-inter-regular text-muted text-[13px]'>
            {progress !== null
              ? `Descargando ${Math.round(progress * 100)}%`
              : downloaded
                ? 'Archivo verificado y registrado en SQLite'
                : 'Muestra offline pendiente de descarga'}
          </Text>
          <View className='flex-row flex-wrap gap-[8px]'>
            <Action
              disabled={running}
              onPress={() =>
                void execute(async () =>
                  setNotice(`SQLite: ${await verifyDatabase()} registros recuperados`),
                )
              }
            >
              Probar SQLite
            </Action>
            <Action
              disabled={running}
              onPress={() =>
                void execute(async (signal) => {
                  setDownloaded(await downloadSample(signal, setProgress))
                })
              }
            >
              Descargar muestra
            </Action>
            <Action
              disabled={!downloaded || running}
              onPress={() => {
                if (downloaded)
                  void execute(async () => playSource(downloaded, `${SAMPLE_AUDIO.title} · local`))
              }}
            >
              Reproducir offline
            </Action>
          </View>
        </Section>

        <Section title='Verificación'>
          <Action disabled={running} onPress={() => runVerification()}>
            {running ? 'Verificando…' : 'Ejecutar pruebas'}
          </Action>
          {running && <Action onPress={() => operation.current?.abort()}>Cancelar</Action>}
          {results.map((line, index) => (
            <Text
              key={`${index}:${line}`}
              selectable
              className='font-inter-regular text-[13px] text-primary'
            >
              {line}
            </Text>
          ))}
        </Section>
      </ScrollView>
      {webPoJob && <WebPoView key={webPoJob.id} job={webPoJob} onContextLost={contextLost} />}
    </SafeAreaView>
  )
}

export default function DiagnosticsScreen() {
  if (!__DEV__) return <Redirect href='/' />
  return <DiagnosticsContent />
}
